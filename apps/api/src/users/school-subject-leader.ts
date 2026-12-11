import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { AuditResult, Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import type { B1SubjectLeaderCommand, B1SubjectLeaderReceipt } from '../capabilities/b1-role-command-writer';
import { materializeTemplateGrants } from '../capabilities/responsibility-template-catalog';
import { isGenericB1CutoverEnabled } from '../capabilities/sensitive-generic-writer-gate';
import { SCHOOL_ROLE_RECORD, SCHOOL_ROLE_VERSION, readSchoolRole } from './school-account-role';

export const schoolLeaderKey = (groupId: string) => 'SCHOOL_SUBJECT_LEADER:' + groupId.toLowerCase();
export async function isSchoolAcademicDeputy(tx: Prisma.TransactionClient, userId: string): Promise<boolean> {
  if (isGenericB1CutoverEnabled()) return false;
  const now = new Date();
  const actor = await tx.user.findUnique({ where: { id: userId }, select: {
    status: true, mustChangePassword: true, lockedUntil: true,
    roleAppointments: { where: { templateKey: SCHOOL_ROLE_RECORD, templateVersion: SCHOOL_ROLE_VERSION,
      validFrom: { lte: now }, validUntil: null, cancelledAt: null }, select: { templateSnapshot: true }, take: 2 },
    capabilityGrants: { where: { capabilityKey: 'APPROVAL_VICE_PRINCIPAL', scopeType: 'SCHOOL_WIDE', scopeResourceId: null,
      validFrom: { lte: now }, revokedAt: null, OR: [{ validUntil: null }, { validUntil: { gt: now } }],
      capability: { isActive: true, allowedScopeTypes: { has: 'SCHOOL_WIDE' } } }, select: { id: true }, take: 1 },
  } });
  return actor?.status === 'ACTIVE' && !actor.mustChangePassword && (!actor.lockedUntil || actor.lockedUntil <= now) &&
    actor.roleAppointments.length === 1 && readSchoolRole(actor.roleAppointments[0].templateSnapshot) === 'VICE_PRINCIPAL_ACADEMIC' &&
    actor.capabilityGrants.length === 1;
}

function ownedIds(value: Prisma.JsonValue): string[] {
  const ids = (value as { ownedGrantIds?: string[] } | null)?.ownedGrantIds;
  if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string')) throw new ConflictException('Không đọc được quyền tổ trưởng đã giao.');
  return ids;
}
const keyOf = (g: { capabilityKey: string; scopeType: string; scopeResourceId?: string | null }) =>
  JSON.stringify([g.capabilityKey, g.scopeType, g.scopeResourceId ?? null]);

/** PHT directly appoints an actual member of the chosen group.
 * Scope grants remain independent of personal teaching grants. */
export async function setSchoolSubjectLeader(
  tx: Prisma.TransactionClient,
  input: B1SubjectLeaderCommand, actorId: string, requestId?: string,
): Promise<B1SubjectLeaderReceipt> {
  actorId = actorId.toLowerCase();
  input = { ...input, targetUserId: input.targetUserId.toLowerCase(), subjectGroupId: input.subjectGroupId.toLowerCase(),
    ...(input.subjectIds ? { subjectIds: input.subjectIds.map(id => id.toLowerCase()) } : {}),
    ...(input.expectedAppointmentId ? { expectedAppointmentId: input.expectedAppointmentId.toLowerCase() } : {}) };
  const { targetUserId, subjectGroupId, operation, requestKey } = input;
  if (actorId === targetUserId) throw new ForbiddenException('Không tự bổ nhiệm mình.');
  if (operation === 'APPOINT' && input.expectedAppointmentId !== undefined ||
      operation === 'DISMISS' && (!input.expectedAppointmentId || input.subjectIds !== undefined)) {
    throw new BadRequestException('Thao tác giao chức trách không hợp lệ.');
  }
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(152075, 10)::text AS locked`;
  await tx.$queryRaw`SELECT id FROM users WHERE id IN (${Prisma.join([actorId, targetUserId].sort().map(id => Prisma.sql`${id}::uuid`))}) ORDER BY id FOR UPDATE`;
  if (!await isSchoolAcademicDeputy(tx, actorId)) throw new ForbiddenException('Chỉ PHT phụ trách chuyên môn được giao chức trách tổ trưởng.');
  const at = new Date();
  const templateKey = schoolLeaderKey(subjectGroupId);
  const type = 'SCHOOL_SUBJECT_LEADER_' + operation;
  const fingerprint = createHash('sha256').update(JSON.stringify([targetUserId, subjectGroupId, operation, [...(input.subjectIds ?? [])].sort(), input.expectedAppointmentId ?? null])).digest('hex');
  const previous = await tx.accessCommand.findUnique({ where: { actorUserId_commandType_requestKey: { actorUserId: actorId, commandType: type, requestKey } } });
  if (previous) {
    if (previous.fingerprint !== fingerprint) throw new ConflictException('Yêu cầu đã được dùng cho thao tác khác.');
    return previous.result as unknown as B1SubjectLeaderReceipt;
  }
  const holders = await tx.roleAppointment.findMany({ where: {
    OR: [{ templateKey }, { templateKey: 'SUBJECT_LEADER', seat: { key: 'SUBJECT_LEADER:' + subjectGroupId } }],
    validFrom: { lte: at }, validUntil: null, cancelledAt: null,
  }, take: 2 });
  if (holders.length > 1 || holders.some(h => h.templateKey !== templateKey)) throw new ConflictException('Tổ có chức trách cũ cần đối soát.');
  const holder = holders[0];
  const records = await tx.roleAppointment.findMany({ where: {
    userId: targetUserId, templateVersion: SCHOOL_ROLE_VERSION, templateKey: { startsWith: 'SCHOOL_SUBJECT_LEADER:' },
    validUntil: null, cancelledAt: null,
  }, select: { id: true, templateSnapshot: true } });
  const otherOwned = new Set(records.filter(r => r.id !== holder?.id).flatMap(r => ownedIds(r.templateSnapshot)));
  const commandId = randomUUID();
  let appointmentId: string | null = null;
  const owned: string[] = [];
  let created = 0, revoked = 0;
  if (operation === 'APPOINT') {
    if (holder) throw new ConflictException('Tổ đã có tổ trưởng.');
    const otherLeader = await tx.capabilityGrant.findFirst({ where: {
      userId: { not: targetUserId }, capabilityKey: 'SUBJECT_GROUP_LEAD', scopeType: 'SUBJECT_GROUP',
      scopeResourceId: subjectGroupId, revokedAt: null, OR: [{ validUntil: null }, { validUntil: { gt: at } }],
    }, select: { id: true } });
    if (otherLeader) throw new ConflictException('Tổ đã có quyền tổ trưởng từ trước. Cần miễn nhiệm người đang giữ quyền trước.');
    const subjects = input.subjectIds ?? [];
    if (new Set(subjects).size !== subjects.length) throw new BadRequestException('Danh sách môn học trùng lặp.');
    const group = await tx.subjectGroup.findUnique({ where: { id: subjectGroupId } });
    const membership = await tx.subjectGroupMembership.findFirst({ where: {
      userId: targetUserId, subjectGroupId, validFrom: { lte: at }, OR: [{ validUntil: null }, { validUntil: { gt: at } }],
      user: { status: 'ACTIVE', profile: { isTeachingStaff: true } },
    } });
    if (group?.status !== 'ACTIVE' || !membership) throw new ConflictException('Chọn giáo viên đang hoạt động thuộc tổ.');
    if (await tx.subject.count({ where: { id: { in: subjects }, status: 'ACTIVE' } }) !== subjects.length) throw new BadRequestException('Môn học không hợp lệ.');
    const specs = materializeTemplateGrants({ templateKey: 'SUBJECT_LEADER', subjectGroupId, resolvedSubjectIds: subjects }).filter(g => g.scopeType !== 'PERSONAL');
    const defs = await tx.capabilityDefinition.findMany({ where: { key: { in: specs.map(g => g.capabilityKey) } } });
    if (specs.some(s => !defs.some(d => d.key === s.capabilityKey && d.isActive && d.allowedScopeTypes.includes(s.scopeType)))) throw new ConflictException('Danh mục quyền chưa đầy đủ.');
    const grants = await tx.capabilityGrant.findMany({ where: { userId: targetUserId, revokedAt: null } });
    for (const spec of specs) {
      const matching = grants.filter(g => keyOf(g) === keyOf(spec) && (!g.validUntil || g.validUntil > at));
      if (matching.some(g => g.coordinateId) || matching.length > 1 || matching.some(g => g.validFrom > at || g.validUntil)) throw new ConflictException('Quyền môn/tổ hiện có cần đối soát.');
      if (matching.length) {
        if (otherOwned.has(matching[0].id)) owned.push(matching[0].id);
        continue;
      }
      const g = await tx.capabilityGrant.create({ data: {
        userId: targetUserId, capabilityKey: spec.capabilityKey, scopeType: spec.scopeType, scopeResourceId: spec.scopeResourceId,
        validFrom: at, grantedByUserId: actorId,
      } });
      owned.push(g.id); created++;
    }
    appointmentId = randomUUID();
  } else {
    if (!holder || holder.userId !== targetUserId || holder.id !== input.expectedAppointmentId || holder.validFrom >= at) throw new ConflictException('Chức trách đã thay đổi. Tải lại danh sách.');
    const ids = ownedIds(holder.templateSnapshot).filter(id => !otherOwned.has(id));
    const result = await tx.capabilityGrant.updateMany({ where: { id: { in: ids }, userId: targetUserId, revokedAt: null, coordinateId: null }, data: {
      revokedAt: at, revokedByUserId: actorId, revokeReason: 'Miễn nhiệm tổ trưởng chuyên môn',
    } });
    revoked = result.count;
    await tx.roleAppointment.update({ where: { id: holder.id }, data: { validUntil: at } });
  }
  const receipt: B1SubjectLeaderReceipt = {
    state: 'APPLIED', commandId, role: 'SUBJECT_LEADER', operation, subjectGroupId, targetUserId,
    previousUserId: operation === 'DISMISS' ? targetUserId : null, appointmentId, effectiveAt: at.toISOString(),
    sourcesOpened: operation === 'APPOINT' ? owned.length : 0,
    sourcesClosed: operation === 'DISMISS' ? ownedIds(holder.templateSnapshot).length : 0, grantsCreated: created, grantsRevoked: revoked,
  };
  await tx.accessCommand.create({ data: { id: commandId, actorUserId: actorId, targetUserId, commandType: type,
    requestKey, fingerprint, effectiveAt: at, result: { ...receipt } } });
  if (appointmentId) await tx.roleAppointment.create({ data: {
    id: appointmentId, userId: targetUserId, templateKey, templateVersion: SCHOOL_ROLE_VERSION,
    templateSnapshot: { subjectGroupId, subjectIds: input.subjectIds ?? [], ownedGrantIds: owned }, validFrom: at, createdCommandId: commandId,
  } });
  await tx.auditEvent.create({ data: { actorUserId: actorId, entityType: 'AccessCommand', entityId: commandId,
    action: type, result: AuditResult.SUCCESS, requestId: requestId?.slice(0, 100), metadata: { targetUserId, subjectGroupId, created, revoked } } });
  return receipt;
}
