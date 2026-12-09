/**
 * P5-057 / WS1 — STAGED B1 transactional role writer.
 *
 * Deliberately NOT an Injectable, Controller, module provider, CLI job or route.
 * No production caller. This is a source-aware command implementation using
 * existing B1 Prisma models, not a separate grant evaluator.
 *
 * Activation requires legacy inventory/reconciliation, full PG16/17 simulation,
 * direct-API bypass closure, 7-persona UAT and separate PO-approved cutover.
 */
import { createHash, randomUUID } from 'node:crypto';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { AuditResult, Prisma, PrismaClient, UserStatus } from '@prisma/client';
import { CapabilityKey } from '@baogiang/contracts';
import { materializeTemplateGrants } from './responsibility-template-catalog';
import {
  B1_APPROVED_ROLE_SOURCE_KEYS as roles, B1_SUPPORTED_SEATS_FOR_KEY as supportedSeatsForKey,
  B1PolicyRole, materializeB1RoleGrants,
} from './b1-approved-role-policy';

export type B1Role = B1PolicyRole;
export type B1RoleOperation = 'APPOINT' | 'DISMISS' | 'TRANSFER';
export interface B1RoleCommandInput {
  operation: B1RoleOperation;
  role: B1Role;
  targetUserId: string; // NEW holder on TRANSFER; current holder on DISMISS
  previousUserId?: string; // mandatory only on TRANSFER
  expectedAppointmentId?: string; // mandatory on DISMISS/TRANSFER
  expectedSeatVersion: string; // authority policy version
  expectedAuthorizationEpoch: string; // compare actual B1 mutation epoch
  requestKey: string; // client idempotency token; never an authority signal
}
export interface B1TrustedActor {
  userId: string; // MUST be supplied by verified session, never request body
  requestId?: string;
}
export interface B1SubjectLeaderCommand {
  operation: 'APPOINT' | 'DISMISS';
  targetUserId: string;
  subjectGroupId: string;
  subjectIds?: string[];
  expectedAppointmentId?: string;
  requestKey: string;
}

export interface B1SubjectLeaderReceipt extends Omit<B1RoleReceipt, 'role' | 'operation'> {
  role: 'SUBJECT_LEADER';
  operation: 'APPOINT' | 'DISMISS';
  subjectGroupId: string;
}

export interface B1RoleReceipt {
  state: 'APPLIED';
  commandId: string;
  role: B1Role;
  operation: B1RoleOperation;
  targetUserId: string;
  previousUserId: string | null;
  appointmentId: string | null;
  effectiveAt: string;
  sourcesOpened: number;
  sourcesClosed: number;
  grantsCreated: number;
  grantsRevoked: number;
}


export const B1_STAGED_SOURCE_KEYS: Readonly<Record<B1Role, readonly CapabilityKey[]>> = roles;

/** Shares the same policy-key list between full writer and advisory preview. */
export function b1FullRoleSourceKeys(role: B1Role): readonly CapabilityKey[] {
  const catalogKeys = materializeB1RoleGrants(role)
    .filter((spec) => spec.scopeType === 'SCHOOL_WIDE' && spec.scopeResourceId === null)
    .map((spec) => spec.capabilityKey);
  const keys = [...new Set([...roles[role], ...catalogKeys])].sort();
  if (keys.length < 2 || keys.length > 32) error('FULL_ROLE_TEMPLATE_OUT_OF_BOUNDS');
  return keys;
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const token = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
function error(reason: string): never { throw new ConflictException(reason); }
const current = (from: Date, until: Date | null, at: Date): boolean =>
  from instanceof Date && Number.isFinite(from.getTime()) && from <= at &&
  (until === null || until instanceof Date && Number.isFinite(until.getTime()) && at < until);

type Tx = Prisma.TransactionClient;
type CoordinateScope = { scopeType: 'SCHOOL_WIDE' | 'SUBJECT_GROUP' | 'SUBJECT'; scopeResourceId: string | null };
type ScopedRoleSpec = CoordinateScope & { capabilityKey: string };
const schoolScope: CoordinateScope = { scopeType: 'SCHOOL_WIDE', scopeResourceId: null };
const groupSeatKey = (id: string) => 'SUBJECT_LEADER:' + id;
const specKey = (spec: ScopedRoleSpec) => JSON.stringify([spec.capabilityKey, spec.scopeType, spec.scopeResourceId]);
const sortedSpecs = (specs: ScopedRoleSpec[]) => specs.sort((a, b) => specKey(a).localeCompare(specKey(b)));
type SourceRev = { sourceId: string; revisionId: string; validFrom: Date; validUntil: Date | null };
type Summary = {
  sourcesOpened: number; sourcesClosed: number; grantsCreated: number; grantsRevoked: number;
};

function fingerprint(input: B1RoleCommandInput, actorUserId: string): string {
  const normalized = [
    actorUserId, input.operation, input.role, input.targetUserId,
    input.previousUserId ?? null, input.expectedAppointmentId ?? null,
    input.expectedSeatVersion, input.expectedAuthorizationEpoch,
  ];
  return createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}
function validate(input: B1RoleCommandInput, actor: B1TrustedActor): void {
  if (!uuid.test(actor.userId || '') || !uuid.test(input.targetUserId || '') ||
      actor.userId === input.targetUserId || !token.test(input.requestKey || '') ||
      !Object.prototype.hasOwnProperty.call(roles, input.role) ||
      !['APPOINT', 'DISMISS', 'TRANSFER'].includes(input.operation) ||
      !/^[1-9][0-9]{0,17}$/.test(input.expectedSeatVersion) ||
      !/^(0|[1-9][0-9]{0,18})$/.test(input.expectedAuthorizationEpoch)) {
    throw new ForbiddenException('Yêu cầu chức trách không hợp lệ hoặc tự thay đổi quyền.');
  }
  if (input.operation === 'APPOINT' &&
      (input.previousUserId !== undefined || input.expectedAppointmentId !== undefined)) {
    throw new ForbiddenException('Bổ nhiệm mới không sử dụng nguồn cũ.');
  }
  if (input.operation === 'DISMISS' && (input.previousUserId !== undefined ||
      !uuid.test(input.expectedAppointmentId ?? ''))) {
    throw new ForbiddenException('Miễn nhiệm cần chỉ rõ bản ghi bổ nhiệm.');
  }
  if (input.operation === 'TRANSFER' && (!uuid.test(input.previousUserId ?? '') ||
      !uuid.test(input.expectedAppointmentId ?? '') ||
      input.previousUserId === actor.userId || input.previousUserId === input.targetUserId)) {
    throw new ForbiddenException('Chuyển giao phải chỉ rõ người cũ và bản ghi bổ nhiệm.');
  }
}
function initSummary(): Summary {
  return { sourcesOpened: 0, sourcesClosed: 0, grantsCreated: 0, grantsRevoked: 0 };
}

/** A real mutating class, intentionally unreachable from the running app. */
export class B1RoleCommandWriter {
  constructor(private readonly prisma: PrismaClient, private readonly fullTemplate = false) {}

  /** B1-owned authority and school-wide operability from the existing
   * responsibility template. Teacher PERSONAL baselines are independent. */
  private roleKeys(role: B1Role): readonly CapabilityKey[] {
    if (!this.fullTemplate) return roles[role];
    return b1FullRoleSourceKeys(role);
  }

  private seatMaySource(key: string, seatKey: string): boolean {
    if (seatKey === 'TECHNICAL_ACCOUNT_ADMIN') {
      return supportedSeatsForKey[key]?.includes(seatKey) ?? false;
    }
    if (seatKey !== 'PRINCIPAL' && seatKey !== 'VICE_PRINCIPAL_ACADEMIC') return false;
    return this.roleKeys(seatKey).some((candidate) => candidate === key);
  }

  private async verifyRoleOperabilityPrerequisites(
    tx: Tx, role: B1Role, userId: string, at: Date,
  ): Promise<void> {
    if (!this.fullTemplate) return;
    const keys = this.roleKeys(role);
    const definitions = await tx.capabilityDefinition.findMany({
      where: { key: { in: [...keys] } },
      select: { key: true, isActive: true, allowedScopeTypes: true },
    });
    if (definitions.length !== keys.length || definitions.some((d) =>
      !d.isActive || !d.allowedScopeTypes.includes('SCHOOL_WIDE'))) {
      error('FULL_ROLE_CAPABILITY_CATALOG_NOT_READY');
    }
    // Personal teacher capabilities are not role sources. They must be
    // present independently and can never be revoked by B1 dismissal.
    const personal = materializeB1RoleGrants(role)
      .filter((spec) => spec.scopeType === 'PERSONAL');
    const personalKeys = [...new Set(personal.map((spec) => spec.capabilityKey))];
    const personalDefs = await tx.capabilityDefinition.findMany({
      where: { key: { in: personalKeys } },
      select: { key: true, isActive: true, allowedScopeTypes: true },
    });
    if (personalDefs.length !== personalKeys.length || personalDefs.some((d) =>
      !d.isActive || !d.allowedScopeTypes.includes('PERSONAL'))) {
      error('PERSONAL_BASELINE_CATALOG_NOT_READY');
    }
    for (const spec of personal) {
      const active = await tx.capabilityGrant.findMany({
        where: { userId, capabilityKey: spec.capabilityKey,
          scopeType: 'PERSONAL', scopeResourceId: null, revokedAt: null,
          validFrom: { lte: at },
          OR: [{ validUntil: null }, { validUntil: { gt: at } }] },
        select: { id: true }, take: 2,
      });
      if (active.length !== 1) error('INDEPENDENT_TEACHER_BASELINE_NOT_READY');
    }
  }

  async execute(input: B1RoleCommandInput, actor: B1TrustedActor): Promise<B1RoleReceipt> {
    validate(input, actor);
    const digest = fingerprint(input, actor.userId);
    const commandType = `B1_${input.operation}_ROLE`;
    const oldUserId = input.operation === 'TRANSFER' ? input.previousUserId! :
      input.operation === 'DISMISS' ? input.targetUserId : null;

    return this.prisma.$transaction(async (tx) => {
      if (this.fullTemplate) {
        await tx.$executeRaw`SET LOCAL statement_timeout = '8000ms'`;
      } else {
        await tx.$executeRaw`SET LOCAL statement_timeout = '5000ms'`;
      }
      // Seat -> sorted users -> sorted coordinates is the common lock order.
      const lockedSeats = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM authority_seats WHERE key = ${input.role} FOR UPDATE
      `;
      if (lockedSeats.length > 1) error('AUTHORITY_SEAT_NOT_UNIQUE');
      let seat = await tx.authoritySeat.findUnique({ where: { key: input.role } });
      // Only a first full-role appointment may initialize an unused seat.
      // It is created after actual issuer proof below and rolls back on failure.
      if (!seat) {
        if (!this.fullTemplate || input.operation !== 'APPOINT' || input.expectedSeatVersion !== '1') {
          error('AUTHORITY_SEAT_NOT_INITIALIZED');
        }
        const [lock] = await tx.$queryRaw<Array<{ locked: boolean }>>`
          SELECT pg_try_advisory_xact_lock(152075, ${input.role === 'PRINCIPAL' ? 2 : 3}::int) AS "locked"
        `;
        if (!lock?.locked) error('B1_CONCURRENT_COMMAND_CONFLICT');
      }

      const people = [...new Set([actor.userId, input.targetUserId, ...(oldUserId ? [oldUserId] : [])])].sort();
      await tx.$queryRaw`
        SELECT id FROM users WHERE id IN (${Prisma.join(people.map((id) => Prisma.sql`${id}::uuid`))})
        ORDER BY id FOR UPDATE
      `;
      const dbUsers = await tx.user.findMany({ where: { id: { in: people } }, select: {
        id: true, status: true, mustChangePassword: true, lockedUntil: true,
        profile: { select: { isTeachingStaff: true } },
      } });
      if (dbUsers.length !== people.length) error('USER_MISSING');
      const userStatus = new Map(dbUsers.map((u) => [u.id, u]));
      const actorRow = userStatus.get(actor.userId)!;
      if (actorRow.status !== UserStatus.ACTIVE || actorRow.mustChangePassword ||
          (actorRow.lockedUntil && actorRow.lockedUntil > new Date())) {
        throw new ForbiddenException('Admin chưa đủ điều kiện xác nhận.');
      }
      if (input.operation !== 'DISMISS') {
        const candidate = userStatus.get(input.targetUserId)!;
        if (candidate.status !== UserStatus.ACTIVE && candidate.status !== UserStatus.PENDING) {
          error('TARGET_NOT_APPOINTABLE');
        }
        if (candidate.profile?.isTeachingStaff !== true) {
          error('TARGET_NOT_TEACHING_STAFF');
        }
      }

      // Bind the decision to the actual current technical grants, not only an
      // earlier HTTP guard. A concurrent revoke must abort or serialize.
      await tx.$queryRaw`SELECT key FROM capability_definitions WHERE key IN ('USER_MANAGE', 'CAPABILITY_GRANT') ORDER BY key FOR SHARE NOWAIT`;
      await tx.$queryRaw`SELECT id FROM capability_grants WHERE user_id = ${actor.userId}::uuid AND capability_key IN ('USER_MANAGE', 'CAPABILITY_GRANT') ORDER BY id FOR SHARE NOWAIT`;
      const technicalDefinitions = await tx.capabilityDefinition.findMany({ where: { key: { in: ['USER_MANAGE', 'CAPABILITY_GRANT'] } } });
      if (technicalDefinitions.length !== 2 || technicalDefinitions.some((d) => !d.isActive || !d.allowedScopeTypes.includes('SCHOOL_WIDE'))) {
        throw new ForbiddenException('Danh mục quyền kỹ thuật chưa hợp lệ.');
      }
      const clock = await tx.$queryRaw<Array<{ at: Date }>>`SELECT clock_timestamp() AS "at"`;
      if (clock.length !== 1 || !(clock[0].at instanceof Date)) error('CLOCK_UNAVAILABLE');
      const at = clock[0].at;

      // Initial bootstrap technical grants are necessary but insufficient.
      // Only a *verified active B1 technical seat* may issue this command.
      const actorSeats = await tx.roleAppointment.findMany({
        where: {
          userId: actor.userId, templateKey: 'TECHNICAL_ACCOUNT_ADMIN',
          cancelledAt: null, validFrom: { lte: at },
          OR: [{ validUntil: null }, { validUntil: { gt: at } }],
        },
        include: { seat: true, command: true },
        take: 3,
      });
      if (actorSeats.length !== 1 || actorSeats[0].seat?.enabled !== true ||
          actorSeats[0].seat.key !== 'TECHNICAL_ACCOUNT_ADMIN' ||
          actorSeats[0].seat.policyVersion < 1n ||
          actorSeats[0].command.targetUserId !== actor.userId ||
          actorSeats[0].command.actorUserId === actor.userId) {
        throw new ForbiddenException('Không có nguồn chức trách Admin hợp lệ.');
      }
      const technicalGrants = await tx.capabilityGrant.findMany({
        where: {
          userId: actor.userId, revokedAt: null,
          capabilityKey: { in: ['USER_MANAGE', 'CAPABILITY_GRANT'] },
          scopeType: 'SCHOOL_WIDE', scopeResourceId: null,
          validFrom: { lte: at },
          OR: [{ validUntil: null }, { validUntil: { gt: at } }],
        },
        select: { capabilityKey: true },
        take: 16,
      });
      if (technicalGrants.length >= 16 ||
          !['USER_MANAGE', 'CAPABILITY_GRANT'].every((key) =>
            technicalGrants.some((g) => g.capabilityKey === key))) {
        throw new ForbiddenException('Thiếu quyền kỹ thuật hợp lệ.');
      }

      if (!seat) {
        if (await tx.roleAppointment.count({ where: { templateKey: input.role } }) !== 0) {
          error('ROLE_SOURCE_POLICY_RECONCILIATION_REQUIRED');
        }
        seat = await tx.authoritySeat.create({ data: { key: input.role, policyVersion: 1n, enabled: true } });
      }
      const existingCommand = await tx.accessCommand.findUnique({
        where: { actorUserId_commandType_requestKey: {
          actorUserId: actor.userId, commandType, requestKey: input.requestKey,
        } },
      });
      if (existingCommand) {
        if (existingCommand.fingerprint !== digest || existingCommand.targetUserId !== input.targetUserId) {
          error('IDEMPOTENCY_KEY_CONFLICT');
        }
        const persisted = existingCommand.result as unknown as B1RoleReceipt;
        if (!persisted || persisted.state !== 'APPLIED' || persisted.commandId !== existingCommand.id) {
          error('IDEMPOTENCY_RECEIPT_INVALID');
        }
        return persisted;
      }

      if (!seat || !seat.enabled || seat.policyVersion.toString() !== input.expectedSeatVersion) {
        error('STALE_OR_DISABLED_AUTHORITY_SEAT');
      }
      const currentState = await tx.authorizationState.findUnique({
        where: { id: 'B1_GLOBAL' }, select: { epoch: true },
      });
      if ((currentState?.epoch ?? 0n).toString() !== input.expectedAuthorizationEpoch) {
        error('STALE_AUTHORIZATION_EPOCH');
      }
      const roleAppointments = await tx.roleAppointment.findMany({
        where: {
          seatId: seat.id, templateKey: input.role,
          cancelledAt: null, validFrom: { lte: at },
          OR: [{ validUntil: null }, { validUntil: { gt: at } }],
        },
        orderBy: { userId: 'asc' }, take: 32,
      });
      if (roleAppointments.length >= 32) error('SEAT_INVENTORY_UNBOUNDED');
      const oldAppointment = oldUserId
        ? roleAppointments.find((a) => a.userId === oldUserId && a.id === input.expectedAppointmentId)
        : null;
      if (oldUserId && !oldAppointment) error('APPOINTMENT_NOT_CURRENT_OR_STALE');
      if (input.operation !== 'DISMISS' &&
          roleAppointments.some((a) => a.userId === input.targetUserId)) {
        error('TARGET_ALREADY_APPOINTED');
      }
      if (input.role === 'PRINCIPAL' &&
          ((input.operation === 'APPOINT' && roleAppointments.length !== 0) ||
            (input.operation === 'TRANSFER' && roleAppointments.length !== 1))) {
        error('PRINCIPAL_SEAT_OCCUPANCY_CONFLICT');
      }

      // Revalidate all role-owned school-wide capabilities and independent
      // personal teacher baseline in the same SERIALIZABLE transaction.
      if (input.operation !== 'DISMISS') {
        await this.verifyRoleOperabilityPrerequisites(tx, input.role, input.targetUserId, at);
      }
      if (this.fullTemplate && oldAppointment) {
        const oldSnapshot = oldAppointment.templateSnapshot as {
          sensitiveOnly?: unknown; capabilityKeys?: unknown;
        } | null;
        const snapshotKeys = Array.isArray(oldSnapshot?.capabilityKeys)
          ? oldSnapshot.capabilityKeys as string[] : null;
        const currentKeys = this.roleKeys(input.role);
        if (oldSnapshot?.sensitiveOnly !== false || !snapshotKeys ||
            snapshotKeys.length !== currentKeys.length ||
            currentKeys.some((key) => !snapshotKeys.includes(key))) {
          error('ROLE_SOURCE_POLICY_RECONCILIATION_REQUIRED');
        }
      }

      // AccessCommand is append-only: plan an immutable successful receipt first.
      // Any later failure rolls back the command and every other write together.
      const planned = await this.planSummary(tx, input.role, input.operation,
        input.targetUserId, oldAppointment?.id ?? null, oldUserId, at);
      const commandId = randomUUID();
      const appointmentIdPlanned = input.operation === 'DISMISS' ? null : randomUUID();
      const receipt: B1RoleReceipt = {
        state: 'APPLIED', commandId, role: input.role, operation: input.operation,
        targetUserId: input.targetUserId, previousUserId: oldUserId,
        appointmentId: appointmentIdPlanned, effectiveAt: at.toISOString(), ...planned,
      };
      const command = await tx.accessCommand.create({
        data: {
          id: commandId,
          actorUserId: actor.userId,
          targetUserId: input.targetUserId,
          ...(oldUserId ? { peerUserId: oldUserId } : {}),
          commandType, requestKey: input.requestKey, fingerprint: digest,
          effectiveAt: at, result: receipt as unknown as Prisma.InputJsonValue,
        },
      });
      const summary = initSummary();
      if (oldAppointment) await this.closeAppointment(tx, oldAppointment.id, oldUserId!, input.role, at, command.id, summary);

      let appointmentId: string | null = null;
      if (input.operation !== 'DISMISS') {
        const appointment = await tx.roleAppointment.create({
          data: {
            id: appointmentIdPlanned!,
            userId: input.targetUserId, seatId: seat.id,
            templateKey: input.role, templateVersion: this.fullTemplate ? 'WS1-B1-v2' : 'WS1-B1-v1',
            templateSnapshot: { key: input.role, version: this.fullTemplate ? 'WS1-B1-v2' : 'WS1-B1-v1', capabilityKeys: [...this.roleKeys(input.role)], sensitiveOnly: !this.fullTemplate },
            validFrom: at, validUntil: null, createdCommandId: command.id,
          },
        });
        appointmentId = appointment.id;
        for (const key of this.roleKeys(input.role)) {
          await this.openSource(tx, input.targetUserId, key, appointmentId, at, command.id, summary);
        }
      }
      await tx.authorizationState.upsert({
        where: { id: 'B1_GLOBAL' },
        create: { id: 'B1_GLOBAL', epoch: 1n, lastMutationAt: at },
        update: { epoch: { increment: 1n }, lastMutationAt: at },
      });
      if (appointmentId !== receipt.appointmentId ||
          (Object.keys(summary) as Array<keyof Summary>).some((key) => summary[key] !== planned[key])) {
        error('B1_PLAN_ACTUAL_RESULT_MISMATCH');
      }
      await tx.auditEvent.create({ data: {
        actorUserId: actor.userId,
        action: `B1_ROLE_${input.operation}`,
        entityType: 'AccessCommand', entityId: command.id,
        requestId: actor.requestId?.slice(0, 100),
        result: AuditResult.SUCCESS,
        metadata: {
          role: input.role, operation: input.operation, targetUserId: input.targetUserId,
          ...(oldUserId ? { previousUserId: oldUserId } : {}), appointmentId,
          sourcesOpened: summary.sourcesOpened, sourcesClosed: summary.sourcesClosed,
          grantsCreated: summary.grantsCreated, grantsRevoked: summary.grantsRevoked,
        },
      } });
      return receipt;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: this.fullTemplate ? 4000 : 2000, timeout: this.fullTemplate ? 30000 : 12000 });
  }

  /**
   * Check issuer authority at the original B1 source creation timestamp.
   * Bootstrap/legacy lacking retained evidence cannot be inferred as valid.
   */
  private async wasTechnicalIssuer(tx: Tx, issuerId: string, at: Date): Promise<boolean> {
    const seats = await tx.roleAppointment.findMany({
      where: {
        userId: issuerId, templateKey: 'TECHNICAL_ACCOUNT_ADMIN',
        cancelledAt: null, validFrom: { lte: at },
        OR: [{ validUntil: null }, { validUntil: { gt: at } }],
      },
      include: { seat: true, command: true }, take: 3,
    });
    if (seats.length !== 1 || seats[0].seat?.key !== 'TECHNICAL_ACCOUNT_ADMIN' ||
        seats[0].command.targetUserId !== issuerId ||
        seats[0].command.actorUserId === issuerId) return false;
    const techGrants = await tx.capabilityGrant.findMany({
      where: {
        userId: issuerId, capabilityKey: { in: ['USER_MANAGE', 'CAPABILITY_GRANT'] },
        scopeType: 'SCHOOL_WIDE', scopeResourceId: null,
        validFrom: { lte: at },
        AND: [
          { OR: [{ validUntil: null }, { validUntil: { gt: at } }] },
          { OR: [{ revokedAt: null }, { revokedAt: { gt: at } }] },
        ],
      },
      select: { capabilityKey: true }, take: 16,
    });
    return techGrants.length < 16 &&
      ['USER_MANAGE', 'CAPABILITY_GRANT'].every((key) =>
        techGrants.some((g) => g.capabilityKey === key));
  }

  /** PHT records a bounded appointment; personal teacher rights stay independent. */
  async executeSubjectLeader(input: B1SubjectLeaderCommand, actor: B1TrustedActor): Promise<B1SubjectLeaderReceipt> {
    const { operation, targetUserId, subjectGroupId, requestKey, expectedAppointmentId } = input;
    if (!this.fullTemplate || !uuid.test(actor.userId || '') || !uuid.test(targetUserId || '') ||
        actor.userId === targetUserId || !uuid.test(subjectGroupId || '') || !token.test(requestKey || '') ||
        !['APPOINT', 'DISMISS'].includes(operation) ||
        (operation === 'APPOINT' && expectedAppointmentId !== undefined) ||
        (operation === 'DISMISS' && (!uuid.test(expectedAppointmentId ?? '') || input.subjectIds !== undefined))) {
      throw new ForbiddenException('Yêu cầu giao chức trách tổ trưởng không hợp lệ.');
    }
    const requestedSubjects = input.subjectIds ?? [];
    const requestedSpecs = this.subjectLeaderSpecs(subjectGroupId, requestedSubjects);
    const seatKey = groupSeatKey(subjectGroupId);
    const commandType = 'B1_' + operation + '_SUBJECT_LEADER';
    const digest = createHash('sha256').update(JSON.stringify([
      actor.userId, operation, targetUserId, subjectGroupId, [...requestedSubjects].sort(), expectedAppointmentId ?? null,
    ])).digest('hex');
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL statement_timeout = '8000ms'`;
      const groups = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM subject_groups WHERE id = ${subjectGroupId}::uuid FOR UPDATE NOWAIT
      `;
      if (groups.length !== 1) error('SUBJECT_GROUP_NOT_FOUND');
      const ids = [actor.userId, targetUserId].sort();
      await tx.$queryRaw`SELECT id FROM users WHERE id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))}) ORDER BY id FOR UPDATE NOWAIT`;
      await tx.$queryRaw`SELECT id FROM capability_grants WHERE user_id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))}) ORDER BY id FOR UPDATE NOWAIT`;
      const at = new Date();
      const users = await tx.user.findMany({ where: { id: { in: ids } }, include: { profile: true } });
      const issuer = users.find((user) => user.id === actor.userId);
      const target = users.find((user) => user.id === targetUserId);
      await tx.$queryRaw`SELECT key FROM capability_definitions WHERE key = 'APPROVAL_VICE_PRINCIPAL' FOR SHARE NOWAIT`;
      const vpDefinition = await tx.capabilityDefinition.findUnique({ where: { key: 'APPROVAL_VICE_PRINCIPAL' } });
      if (!issuer || issuer.status !== UserStatus.ACTIVE || issuer.mustChangePassword ||
          (issuer.lockedUntil && issuer.lockedUntil > at) ||
          !vpDefinition?.isActive || !vpDefinition.allowedScopeTypes.includes('SCHOOL_WIDE') ||
          !await this.wasVicePrincipalIssuer(tx, actor.userId, at) ||
          !(await this.coordinate(tx, actor.userId, 'APPROVAL_VICE_PRINCIPAL', at)).grantId) {
        throw new ForbiddenException('Chỉ PHT phụ trách chuyên môn có chức trách đang hiệu lực được xác nhận.');
      }
      if (!target) error('USER_MISSING');
      const previous = await tx.accessCommand.findUnique({
        where: { actorUserId_commandType_requestKey: { actorUserId: actor.userId, commandType, requestKey } },
      });
      if (previous) {
        const receipt = previous.result as unknown as B1SubjectLeaderReceipt;
        if (previous.fingerprint !== digest || previous.targetUserId !== targetUserId ||
            receipt.state !== 'APPLIED' || receipt.commandId !== previous.id || receipt.subjectGroupId !== subjectGroupId) {
          error('IDEMPOTENCY_KEY_CONFLICT');
        }
        return receipt;
      }
      let seat = await tx.authoritySeat.findUnique({ where: { key: seatKey } });
      if (!seat && operation === 'APPOINT') {
        seat = await tx.authoritySeat.create({ data: { key: seatKey, enabled: true, policyVersion: 1n } });
      }
      if (!seat?.enabled || seat.policyVersion !== 1n) error('SUBJECT_LEADER_SEAT_NOT_READY');
      const holders = await tx.roleAppointment.findMany({ where: {
        seatId: seat.id, templateKey: 'SUBJECT_LEADER', cancelledAt: null,
        validFrom: { lte: at }, OR: [{ validUntil: null }, { validUntil: { gt: at } }],
      }, take: 2 });
      if (holders.length > 1) error('SUBJECT_LEADER_MULTIPLE_HOLDERS');
      const holder = holders[0];
      if (operation === 'APPOINT' && holder) error('SUBJECT_LEADER_ALREADY_APPOINTED');
      if (operation === 'DISMISS' && (!holder || holder.userId !== targetUserId || holder.id !== expectedAppointmentId)) {
        error('SUBJECT_LEADER_APPOINTMENT_STALE');
      }
      const specs = operation === 'APPOINT' ? requestedSpecs : this.subjectLeaderSnapshot(holder.templateSnapshot, seatKey);
      const planned = await this.planSubjectLeader(tx, operation, targetUserId, subjectGroupId, requestedSubjects, specs, target, holder?.id, at);
      const commandId = randomUUID();
      const appointmentId = operation === 'APPOINT' ? randomUUID() : null;
      const receipt: B1SubjectLeaderReceipt = { state: 'APPLIED', commandId, role: 'SUBJECT_LEADER',
        operation, targetUserId, subjectGroupId, previousUserId: operation === 'DISMISS' ? targetUserId : null,
        appointmentId, effectiveAt: at.toISOString(), ...planned };
      await tx.accessCommand.create({ data: { id: commandId, actorUserId: actor.userId, targetUserId,
        commandType, requestKey, fingerprint: digest, effectiveAt: at, result: receipt as unknown as Prisma.InputJsonValue } });
      const summary = initSummary();
      if (operation === 'APPOINT') {
        await tx.roleAppointment.create({ data: {
          id: appointmentId!, userId: targetUserId, seatId: seat.id, templateKey: 'SUBJECT_LEADER',
          templateVersion: 'WS1-B1-SUBJECT-LEADER-v1',
          templateSnapshot: { subjectGroupId, subjectIds: [...requestedSubjects].sort(), specs },
          validFrom: at, createdCommandId: commandId,
        } });
        for (const { capabilityKey, ...scope } of specs) {
          await this.openSource(tx, targetUserId, capabilityKey, appointmentId!, at, commandId, summary, scope);
        }
      } else {
        await this.closeAppointment(tx, holder.id, targetUserId, 'SUBJECT_LEADER', at, commandId, summary, specs);
      }
      await tx.authorizationState.upsert({ where: { id: 'B1_GLOBAL' },
        create: { id: 'B1_GLOBAL', epoch: 1n, lastMutationAt: at },
        update: { epoch: { increment: 1n }, lastMutationAt: at } });
      if ((Object.keys(summary) as Array<keyof Summary>).some((key) => summary[key] !== planned[key])) error('B1_PLAN_ACTUAL_RESULT_MISMATCH');
      await tx.auditEvent.create({ data: { actorUserId: actor.userId, action: commandType,
        entityType: 'AccessCommand', entityId: commandId, requestId: actor.requestId?.slice(0, 100),
        result: AuditResult.SUCCESS, metadata: { targetUserId, subjectGroupId, appointmentId, ...summary } } });
      return receipt;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 4000, timeout: 30000 });
  }

  private async planSubjectLeader(
    tx: Tx, operation: 'APPOINT' | 'DISMISS', userId: string, groupId: string,
    subjectIds: string[], specs: ScopedRoleSpec[],
    target: { status: UserStatus; profile: { isTeachingStaff: boolean } | null },
    appointmentId: string | undefined, at: Date,
  ): Promise<Summary> {
    const planned = initSummary();
    if (operation === 'APPOINT') {
      if (target.status !== UserStatus.ACTIVE || target.profile?.isTeachingStaff !== true) error('TARGET_NOT_TEACHING_STAFF');
      const group = await tx.subjectGroup.findUnique({ where: { id: groupId } });
      if (group?.status !== 'ACTIVE') error('SUBJECT_GROUP_NOT_ACTIVE');
      await tx.$queryRaw`SELECT id FROM subject_group_memberships WHERE user_id = ${userId}::uuid AND subject_group_id = ${groupId}::uuid FOR SHARE NOWAIT`;
      const membership = await tx.subjectGroupMembership.findFirst({ where: {
        userId, subjectGroupId: groupId, validFrom: { lte: at },
        OR: [{ validUntil: null }, { validUntil: { gt: at } }],
      } });
      if (!membership) error('SUBJECT_LEADER_NOT_GROUP_MEMBER');
      if (subjectIds.length > 0) {
        await tx.$queryRaw`SELECT id FROM subjects WHERE id IN (${Prisma.join(subjectIds.map((id) => Prisma.sql`${id}::uuid`))}) ORDER BY id FOR SHARE NOWAIT`;
        const subjects = await tx.subject.count({ where: { id: { in: subjectIds }, status: 'ACTIVE' } });
        if (subjects !== subjectIds.length) error('SUBJECT_LEADER_SUBJECT_NOT_ACTIVE');
      }
      // The PHT explicitly selects the subjects; there is no direct subject-group
      // ownership FK in the existing catalog. Do not infer scope from a title.
      const personal = materializeTemplateGrants({ templateKey: 'TEACHER' });
      const required = [...specs, ...personal];
      const keys = [...new Set(required.map((spec) => spec.capabilityKey))].sort();
      await tx.$queryRaw`SELECT key FROM capability_definitions WHERE key IN (${Prisma.join(keys)}) ORDER BY key FOR SHARE NOWAIT`;
      const defs = await tx.capabilityDefinition.findMany({ where: { key: { in: keys } } });
      if (required.some((spec) => !defs.some((d) => d.key === spec.capabilityKey && d.isActive &&
          d.allowedScopeTypes.includes(spec.scopeType)))) error('SUBJECT_LEADER_CAPABILITY_CATALOG_NOT_READY');
      for (const spec of personal) {
        const grants = await tx.capabilityGrant.count({ where: {
          userId, capabilityKey: spec.capabilityKey, scopeType: 'PERSONAL', scopeResourceId: null,
          revokedAt: null, validFrom: { lte: at }, OR: [{ validUntil: null }, { validUntil: { gt: at } }],
        } });
        if (grants !== 1) error('INDEPENDENT_TEACHER_BASELINE_NOT_READY');
      }
      for (const { capabilityKey, ...scope } of specs) {
        const before = await this.coordinate(tx, userId, capabilityKey, at, scope);
        planned.sourcesOpened++;
        if (!before.grantId) planned.grantsCreated++;
      }
    } else {
      const sources = await tx.grantSource.findMany({ where: { appointmentId }, take: specs.length + 1 });
      if (!appointmentId || sources.length !== specs.length) error('SOURCE_INVENTORY_NEEDS_RECONCILIATION');
      for (const { capabilityKey, ...scope } of specs) {
        const before = await this.coordinate(tx, userId, capabilityKey, at, scope);
        const source = sources.find((s) => s.coordinateId === before.coordinateId && s.userId === userId && s.kind === 'ROLE_TEMPLATE');
        if (!source || !before.active.some((s) => s.sourceId === source.id)) error('SOURCE_NOT_CURRENT_FOR_APPOINTMENT');
        planned.sourcesClosed++;
        if (before.active.length === 1) planned.grantsRevoked++;
      }
    }
    return planned;
  }

  async subjectLeaderIssuerReady(userId: string): Promise<boolean> {
    const at = new Date();
    return this.wasVicePrincipalIssuer(this.prisma, userId, at);
  }

  private subjectLeaderSpecs(groupId: string, subjectIds: string[]): ScopedRoleSpec[] {
    if (!uuid.test(groupId) || !Array.isArray(subjectIds) || subjectIds.length > 20 ||
        new Set(subjectIds).size !== subjectIds.length || subjectIds.some((id) => !uuid.test(id))) {
      error('SUBJECT_LEADER_SCOPE_INVALID');
    }
    const specs = sortedSpecs(materializeTemplateGrants({
      templateKey: 'SUBJECT_LEADER', subjectGroupId: groupId, resolvedSubjectIds: [...subjectIds].sort(),
    }).filter((spec) => spec.scopeType !== 'PERSONAL').map((spec) => {
      if ((spec.scopeType !== 'SUBJECT_GROUP' && spec.scopeType !== 'SUBJECT') ||
          !spec.scopeResourceId || !uuid.test(spec.scopeResourceId) ||
          !['SUBJECT_GROUP_LEAD', 'ADDITIONAL_DUTY_ASSIGNMENT_MANAGE', 'PPCT_MANAGE',
            'TEACHING_OPERATION_MANAGE', 'TEACHING_EXECUTION_MANAGE', 'REPORTING_READ',
            'REPORTING_STATEMENT_READ'].includes(spec.capabilityKey) ||
          (spec.scopeType === 'SUBJECT_GROUP' && spec.scopeResourceId !== groupId) ||
          (spec.scopeType === 'SUBJECT' && !subjectIds.includes(spec.scopeResourceId))) {
        error('SUBJECT_LEADER_POLICY_DRIFT');
      }
      return { capabilityKey: spec.capabilityKey, scopeType: spec.scopeType, scopeResourceId: spec.scopeResourceId };
    }));
    const expected = [
      ...['SUBJECT_GROUP_LEAD', 'ADDITIONAL_DUTY_ASSIGNMENT_MANAGE'].map((capabilityKey) =>
        specKey({ capabilityKey, scopeType: 'SUBJECT_GROUP', scopeResourceId: groupId })),
      ...subjectIds.flatMap((subjectId) => ['PPCT_MANAGE', 'TEACHING_OPERATION_MANAGE',
        'TEACHING_EXECUTION_MANAGE', 'REPORTING_READ', 'REPORTING_STATEMENT_READ'].map((capabilityKey) =>
          specKey({ capabilityKey, scopeType: 'SUBJECT', scopeResourceId: subjectId }))),
    ].sort();
    const actual = specs.map(specKey).sort();
    if (actual.length !== expected.length || actual.some((key, i) => key !== expected[i])) error('SUBJECT_LEADER_POLICY_DRIFT');
    return specs;
  }

  private subjectLeaderSnapshot(value: Prisma.JsonValue, seatKey: string): ScopedRoleSpec[] {
    const snapshot = value as { subjectGroupId?: string; subjectIds?: string[]; specs?: ScopedRoleSpec[] } | null;
    if (!snapshot || !snapshot.subjectGroupId || !Array.isArray(snapshot.subjectIds) ||
        seatKey !== groupSeatKey(snapshot.subjectGroupId) || !Array.isArray(snapshot.specs)) {
      error('SUBJECT_LEADER_SOURCE_RECONCILIATION_REQUIRED');
    }
    const expected = this.subjectLeaderSpecs(snapshot.subjectGroupId, snapshot.subjectIds);
    if (expected.length !== snapshot.specs.length ||
        expected.some((spec, i) => !snapshot.specs![i] || specKey(spec) !== specKey(snapshot.specs![i]))) {
      error('SUBJECT_LEADER_SOURCE_POLICY_DRIFT');
    }
    return expected;
  }

  private validSubjectLeaderSource(appointment: {
    templateSnapshot: Prisma.JsonValue; templateVersion: string; seat: { key: string } | null;
  }, key: string, scope: CoordinateScope): boolean {
    if (appointment.templateVersion !== 'WS1-B1-SUBJECT-LEADER-v1' || !appointment.seat ||
        scope.scopeType === 'SCHOOL_WIDE') return false;
    return this.subjectLeaderSnapshot(appointment.templateSnapshot, appointment.seat.key)
      .some((spec) => specKey(spec) === specKey({ capabilityKey: key, ...scope }));
  }

  /** Historical proof is deliberately based on the actual PHT role source,
   * not current job title or an unlinked legacy capability. */
  private async wasVicePrincipalIssuer(tx: Tx, userId: string, at: Date): Promise<boolean> {
    const appointments = await tx.roleAppointment.findMany({
      where: { userId, templateKey: 'VICE_PRINCIPAL_ACADEMIC', cancelledAt: null,
        validFrom: { lte: at }, OR: [{ validUntil: null }, { validUntil: { gt: at } }] },
      include: { seat: true, command: true }, take: 2,
    });
    if (appointments.length !== 1) return false;
    const appointment = appointments[0];
    if (appointment.seat?.key !== 'VICE_PRINCIPAL_ACADEMIC' ||
        appointment.templateVersion !== 'WS1-B1-v2' ||
        appointment.command.targetUserId !== userId ||
        !['B1_APPOINT_ROLE', 'B1_TRANSFER_ROLE'].includes(appointment.command.commandType) ||
        !await this.wasTechnicalIssuer(tx, appointment.command.actorUserId, appointment.command.effectiveAt)) return false;
    const sources = await tx.grantSource.findMany({
      where: { appointmentId: appointment.id, userId, kind: 'ROLE_TEMPLATE',
        coordinate: { capabilityKey: 'APPROVAL_VICE_PRINCIPAL', scopeType: 'SCHOOL_WIDE', scopeResourceId: null } },
      include: { revisions: { orderBy: { revision: 'asc' }, take: 1 } }, take: 2,
    });
    if (sources.length !== 1 || sources[0].createdCommandId !== appointment.createdCommandId ||
        sources[0].legacyGrantId !== null || sources[0].revisions[0]?.disposition !== 'ACCEPTED' ||
        sources[0].revisions[0].commandId !== appointment.createdCommandId ||
        !current(sources[0].revisions[0].validFrom, sources[0].revisions[0].validUntil, at)) return false;
    const grants = await tx.capabilityGrant.findMany({
      where: { userId, capabilityKey: 'APPROVAL_VICE_PRINCIPAL', scopeType: 'SCHOOL_WIDE', scopeResourceId: null,
        coordinateId: sources[0].coordinateId, validFrom: { lte: at },
        AND: [{ OR: [{ validUntil: null }, { validUntil: { gt: at } }] },
          { OR: [{ revokedAt: null }, { revokedAt: { gt: at } }] }] },
      take: 2,
    });
    return grants.length === 1;
  }

  /**
   * Calculate and freeze the command receipt before its append-only INSERT.
   * Serialisable locks + actual summary check prevent a false persisted receipt.
   */
  private async planSummary(tx: Tx, role: B1Role, operation: B1RoleOperation,
    targetId: string, oldAppointmentId: string | null,
    oldUserId: string | null, at: Date): Promise<Summary> {
    const planned = initSummary();
    if (oldUserId && oldAppointmentId) {
      const sources = await tx.grantSource.findMany({
        where: { appointmentId: oldAppointmentId }, take: this.roleKeys(role).length + 1,
      });
      if (sources.length !== this.roleKeys(role).length) error('SOURCE_INVENTORY_NEEDS_RECONCILIATION');
      for (const key of this.roleKeys(role)) {
        const before = await this.coordinate(tx, oldUserId, key, at);
        const source = sources.find((s) => s.coordinateId === before.coordinateId &&
          s.userId === oldUserId && s.kind === 'ROLE_TEMPLATE');
        if (!source || !before.active.some((s) => s.sourceId === source.id)) {
          error('SOURCE_NOT_CURRENT_FOR_APPOINTMENT');
        }
        planned.sourcesClosed++;
        if (before.active.length === 1) planned.grantsRevoked++;
      }
    }
    if (operation !== 'DISMISS') {
      for (const key of this.roleKeys(role)) {
        const before = await this.coordinate(tx, targetId, key, at);
        planned.sourcesOpened++;
        if (!before.grantId) planned.grantsCreated++;
      }
    }
    return planned;
  }

  /** Only current, linked, fully B1-supported grants may be changed. */
  private async coordinate(tx: Tx, userId: string, key: string, at: Date, scope: CoordinateScope = schoolScope): Promise<{
    coordinateId: string; version: bigint; grantId: string | null; active: SourceRev[];
  }> {
    const coordinates = await tx.accessCoordinate.findMany({
      where: { userId, capabilityKey: key, ...scope }, take: 3,
    });
    if (coordinates.length > 1) error('DUPLICATE_COORDINATES_NEEDS_RECONCILIATION');
    const grants = await tx.capabilityGrant.findMany({
      where: {
        userId, capabilityKey: key, ...scope,
        revokedAt: null, OR: [{ validUntil: null }, { validUntil: { gt: at } }],
      },
      take: 4,
    });
    if (grants.length > 1) error('OVERLAPPING_GRANTS_NEEDS_RECONCILIATION');
    if (grants.length === 1 && grants[0].validFrom > at) error('FUTURE_GRANT_NEEDS_RECONCILIATION');
    let coordinate = coordinates[0];
    if (grants.some((g) => !coordinate || g.coordinateId !== coordinate.id)) {
      error('LEGACY_OR_FOREIGN_GRANT_NEEDS_RECONCILIATION');
    }
    if (!coordinate) {
      coordinate = await tx.accessCoordinate.create({ data: {
        userId, capabilityKey: key, ...scope,
      } });
    }
    const sources = await tx.grantSource.findMany({
      where: { coordinateId: coordinate.id }, include: {
        revisions: { orderBy: { revision: 'desc' }, take: 2 },
        appointment: { include: { seat: true, command: true } }, command: true,
      }, take: 33,
    });
    if (sources.length >= 33) error('SOURCE_HISTORY_LIMIT_NEEDS_RECONCILIATION');
    const active: SourceRev[] = [];
    for (const s of sources) {
      if (s.userId !== userId || s.legacyGrantId !== null ||
          s.command.targetUserId !== userId || s.command.actorUserId === userId ||
          s.revisions.length === 0 ||
          (s.revisions[0].disposition === 'ACCEPTED' &&
            s.revisions[0].commandId !== s.createdCommandId)) {
        error('SOURCE_LINEAGE_NEEDS_RECONCILIATION');
      }
      if (s.kind === 'ROLE_TEMPLATE') {
        const scoped = s.appointment?.templateKey === 'SUBJECT_LEADER';
        if (!s.appointment || !s.appointment.seat ||
            (scoped ? (s.command.commandType !== 'B1_APPOINT_SUBJECT_LEADER' || !this.validSubjectLeaderSource(s.appointment, key, scope)) :
              (scope.scopeType !== 'SCHOOL_WIDE' || s.appointment.templateKey !== s.appointment.seat.key ||
                !this.seatMaySource(key, s.appointment.templateKey))) ||
            s.createdCommandId !== s.appointment.createdCommandId ||
            s.command.id !== s.appointment.command.id ||
            s.appointment.userId !== userId ||
            s.appointment.command.targetUserId !== userId ||
            s.appointment.command.actorUserId === userId) {
          error('ROLE_SOURCE_ISSUER_OR_SEAT_MISMATCH');
        }
        if (scoped ? !await this.wasVicePrincipalIssuer(tx, s.command.actorUserId, s.command.effectiveAt)
          : (s.appointment.templateKey !== 'TECHNICAL_ACCOUNT_ADMIN' &&
            !await this.wasTechnicalIssuer(tx, s.command.actorUserId, s.command.effectiveAt))) {
          error('ROLE_SOURCE_ISSUER_NOT_PROVEN');
        }
      } else if (s.kind === 'TECHNICAL_DIRECT') {
        if (scope.scopeType !== 'SCHOOL_WIDE' || !['AUDIT_VIEW', 'ADDITIONAL_DUTY_CATALOG_MANAGE'].includes(key) ||
            s.appointment !== null ||
            s.command.commandType !== 'B1_TECHNICAL_DIRECT_GRANT' ||
            !await this.wasTechnicalIssuer(tx, s.command.actorUserId, s.command.effectiveAt)) {
          error('TECHNICAL_SOURCE_ISSUER_NOT_PROVEN');
        }
      } else {
        error('UNSUPPORTED_SOURCE_KIND_NEEDS_RECONCILIATION');
      }
      const last = s.revisions[0];
      const roleAppointment = s.kind === 'ROLE_TEMPLATE' ? s.appointment : null;
      const roleSourceActive = Boolean(roleAppointment &&
        roleAppointment.cancelledAt === null &&
        current(roleAppointment.validFrom, roleAppointment.validUntil, at) &&
        roleAppointment.seat?.enabled);
      const directSourceActive = s.kind === 'TECHNICAL_DIRECT';
      if (last.disposition === 'ACCEPTED' &&
          current(last.validFrom, last.validUntil, at) &&
          (roleSourceActive || directSourceActive)) {
        active.push({
          sourceId: s.id, revisionId: last.id,
          validFrom: last.validFrom, validUntil: last.validUntil,
        });
      } else if (last.disposition !== 'CANCELLED' && last.disposition !== 'ENDED' && last.disposition !== 'ACCEPTED') {
        error('UNKNOWN_SOURCE_DISPOSITION');
      }
    }
    const grant = grants[0] ?? null;
    const latest = await tx.grantProjectionRevision.findFirst({
      where: { coordinateId: coordinate.id }, orderBy: { version: 'desc' },
      include: { slices: { include: { supports: true } } },
    });
    if ((latest?.version ?? 0n) !== coordinate.version) error('STALE_PROJECTION_VERSION');
    if (grant) {
      if (active.length === 0 || !latest) error('GRANT_WITHOUT_PROVEN_SOURCE');
      const relevant = latest.slices.filter((slice) => slice.grantId === grant.id &&
        current(slice.validFromSnapshot, slice.validUntilSnapshot, at));
      if (relevant.length !== 1) error('MISSING_CURRENT_PROJECTION_SLICE');
      const ids = relevant[0].supports.filter((support) =>
        current(support.coveredFrom, support.coveredUntil, at)).map((support) => support.sourceRevisionId).sort();
      const expected = active.map((s) => s.revisionId).sort();
      if (ids.length !== expected.length || ids.some((id, index) => id !== expected[index])) {
        error('PROJECTION_SUPPORT_MISMATCH_NEEDS_RECONCILIATION');
      }
    } else if (active.length > 0) {
      error('ACTIVE_SOURCE_WITHOUT_GRANT');
    }
    return { coordinateId: coordinate.id, version: coordinate.version, grantId: grant?.id ?? null, active };
  }

  private async writeProjection(tx: Tx, coordinateId: string, version: bigint,
    grantId: string | null, sources: SourceRev[], at: Date, commandId: string): Promise<void> {
    const updated = await tx.accessCoordinate.updateMany({
      where: { id: coordinateId, version }, data: { version: { increment: 1n } },
    });
    if (updated.count !== 1) error('STALE_COORDINATE_CAS');
    const projection = await tx.grantProjectionRevision.create({
      data: { coordinateId, version: version + 1n, commandId, effectiveAt: at },
    });
    if (!grantId) {
      if (sources.length > 0) error('SOURCES_WITHOUT_GRANT');
      return;
    }
    if (sources.length === 0) error('GRANT_WITHOUT_SOURCES');
    const grant = await tx.capabilityGrant.findUnique({ where: { id: grantId } });
    if (!grant || grant.coordinateId !== coordinateId || grant.revokedAt !== null) error('GRANT_REVOKED_BEFORE_PROJECTION');
    const slice = await tx.grantProjectionSlice.create({ data: {
      projectionRevisionId: projection.id, coordinateId, grantId,
      validFromSnapshot: grant.validFrom, validUntilSnapshot: grant.validUntil,
    } });
    for (const source of sources) {
      await tx.grantSupport.create({ data: {
        sliceId: slice.id, coordinateId, sourceRevisionId: source.revisionId,
        coveredFrom: source.validFrom, coveredUntil: source.validUntil,
      } });
    }
  }

  private async openSource(tx: Tx, userId: string, key: string, appointmentId: string,
    at: Date, commandId: string, summary: Summary, scope: CoordinateScope = schoolScope): Promise<void> {
    const context = await this.coordinate(tx, userId, key, at, scope);
    const source = await tx.grantSource.create({ data: {
      coordinateId: context.coordinateId, userId, kind: 'ROLE_TEMPLATE',
      appointmentId, createdCommandId: commandId,
    } });
    const revision = await tx.grantSourceRevision.create({ data: {
      sourceId: source.id, coordinateId: context.coordinateId,
      revision: 1n, validFrom: at, validUntil: null,
      disposition: 'ACCEPTED', commandId,
    } });
    let grantId = context.grantId;
    if (!grantId) {
      const grant = await tx.capabilityGrant.create({ data: {
        userId, capabilityKey: key, ...scope,
        validFrom: at, validUntil: null, grantedByUserId: (await tx.accessCommand.findUniqueOrThrow({ where: { id: commandId } })).actorUserId,
        coordinateId: context.coordinateId,
      } });
      grantId = grant.id;
      summary.grantsCreated++;
    }
    await this.writeProjection(tx, context.coordinateId, context.version, grantId, [
      ...context.active, { sourceId: source.id, revisionId: revision.id, validFrom: at, validUntil: null },
    ], at, commandId);
    summary.sourcesOpened++;
  }

  private async closeAppointment(tx: Tx, appointmentId: string, userId: string, role: B1Role | 'SUBJECT_LEADER',
    at: Date, commandId: string, summary: Summary, scopedSpecs?: ScopedRoleSpec[]): Promise<void> {
    const specs = scopedSpecs ?? this.roleKeys(role as B1Role).map((capabilityKey) => ({ capabilityKey, ...schoolScope }));
    const appointment = await tx.roleAppointment.findUnique({ where: { id: appointmentId } });
    if (!appointment || appointment.userId !== userId || appointment.templateKey !== role ||
        appointment.cancelledAt !== null || !current(appointment.validFrom, appointment.validUntil, at) ||
        at <= appointment.validFrom) {
      error('INVALID_APPOINTMENT_TO_CLOSE');
    }
    const sources = await tx.grantSource.findMany({ where: { appointmentId }, orderBy: { id: 'asc' } });
    if (sources.length !== specs.length ||
        sources.some((source) => source.userId !== userId ||
          source.kind !== 'ROLE_TEMPLATE' || source.legacyGrantId !== null)) {
      error('INCOMPLETE_ROLE_SOURCES_NEEDS_RECONCILIATION');
    }
    // Prevalidate all coordinates before changing any source.
    const details = [];
    for (const { capabilityKey: key, ...scope } of specs) {
      const coords = await tx.accessCoordinate.findMany({ where: {
        userId, capabilityKey: key, ...scope,
      }, take: 3 });
      if (coords.length !== 1) error('MISSING_ROLE_COORDINATE');
      const source = sources.find((s) => s.coordinateId === coords[0].id);
      if (!source) error('ROLE_SOURCE_COORDINATE_MISMATCH');
      const before = await this.coordinate(tx, userId, key, at, scope);
      if (!before.active.some((s) => s.sourceId === source.id)) {
        error('ROLE_SOURCE_NOT_CURRENT');
      }
      details.push({ before, source });
    }
    const updated = await tx.roleAppointment.updateMany({
      where: { id: appointmentId, version: appointment.version, cancelledAt: null },
      data: { validUntil: at, version: { increment: 1n } },
    });
    if (updated.count !== 1) error('APPOINTMENT_CAS_CONFLICT');
    for (const { before, source } of details) {
      const existing = await tx.grantSourceRevision.findFirst({
        where: { sourceId: source.id }, orderBy: { revision: 'desc' },
      });
      if (!existing || existing.disposition !== 'ACCEPTED' ||
          !current(existing.validFrom, existing.validUntil, at) ||
          at <= existing.validFrom) error('SOURCE_REVISION_STALE');
      await tx.grantSourceRevision.create({ data: {
        sourceId: source.id, coordinateId: before.coordinateId,
        revision: existing.revision + 1n, validFrom: existing.validFrom,
        validUntil: at, disposition: 'ENDED', commandId,
      } });
      const remaining = before.active.filter((s) => s.sourceId !== source.id);
      let grantId = before.grantId;
      if (remaining.length === 0) {
        if (!grantId) error('ACTIVE_SOURCE_WITHOUT_GRANT');
        const result = await tx.capabilityGrant.updateMany({
          where: { id: grantId, coordinateId: before.coordinateId, revokedAt: null },
          data: { revokedAt: at, revokedByUserId: (await tx.accessCommand.findUniqueOrThrow({ where: { id: commandId } })).actorUserId },
        });
        if (result.count !== 1) error('GRANT_REVOKE_CAS_CONFLICT');
        grantId = null;
        summary.grantsRevoked++;
      }
      await this.writeProjection(tx, before.coordinateId, before.version, grantId, remaining, at, commandId);
      summary.sourcesClosed++;
    }
  }
}
