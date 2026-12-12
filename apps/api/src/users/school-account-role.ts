import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { Prisma, UserStatus } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import type { SchoolAccountRole, ResponsibilityTemplateGrantSpec } from '@baogiang/contracts';
import { materializeTemplateGrants } from '../capabilities/responsibility-template-catalog';
import type { CapabilityAuthorizationService } from '../authorization/capability-authorization.service';
import { assertGenericTemplateSourceSafe, isGenericB1CutoverEnabled } from '../capabilities/sensitive-generic-writer-gate';

export const SCHOOL_ROLE_RECORD = 'SCHOOL_ACCOUNT_ROLE';
export const SCHOOL_ROLE_VERSION = 'school-role-v1';
export const schoolRoleTitles: Record<SchoolAccountRole, string> = {
  TECHNICAL_ACCOUNT_ADMIN: 'Quản trị tài khoản & kỹ thuật',
  PRINCIPAL: 'Hiệu trưởng',
  VICE_PRINCIPAL_ACADEMIC: 'Phó Hiệu trưởng phụ trách chuyên môn',
  VICE_PRINCIPAL_OTHER: 'Phó Hiệu trưởng khác',
  TEACHER: 'Giáo viên',
  STAFF: 'Nhân viên',
};
const schoolGrant = (key: ResponsibilityTemplateGrantSpec['capabilityKey']): ResponsibilityTemplateGrantSpec => ({
  capabilityKey: key, scopeType: 'SCHOOL_WIDE', scopeResourceId: null, category: 'PRODUCT_OPERABILITY',
  description: 'Vai trò nghiệp vụ nhà trường',
});
export function schoolRoleGrants(role: SchoolAccountRole, teaches: boolean): ResponsibilityTemplateGrantSpec[] {
  if (role === 'TEACHER' && !teaches) throw new BadRequestException('Giáo viên phải tham gia giảng dạy.');
  let grants: ResponsibilityTemplateGrantSpec[] = [];
  if (role === 'PRINCIPAL' || role === 'VICE_PRINCIPAL_ACADEMIC' || role === 'TECHNICAL_ACCOUNT_ADMIN') {
    grants = materializeTemplateGrants({ templateKey: role }).filter(g => g.scopeType === 'SCHOOL_WIDE');
  }
  // The school account role is for technical account administration only.
  // Preserve the legacy template catalog and independently assigned grants.
  if (role === 'TECHNICAL_ACCOUNT_ADMIN') grants = grants.filter(g => g.capabilityKey !== 'ADDITIONAL_DUTY_CATALOG_MANAGE');
  if (role === 'VICE_PRINCIPAL_ACADEMIC') grants.push(schoolGrant('ADDITIONAL_DUTY_CATALOG_MANAGE'));
  if (role === 'VICE_PRINCIPAL_OTHER') grants.push(schoolGrant('REPORTING_READ'), schoolGrant('REPORTING_STATEMENT_READ'));
  if (teaches) grants.push(...materializeTemplateGrants({ templateKey: 'TEACHER' }));
  return grants;
}
type Snapshot = { role: SchoolAccountRole; teaches: boolean; ownedGrantIds: string[] };
const keyOf = (g: { capabilityKey: string; scopeType: string; scopeResourceId?: string | null }) =>
  JSON.stringify([g.capabilityKey, g.scopeType, g.scopeResourceId ?? null]);
export function readSchoolRole(snapshot: Prisma.JsonValue): SchoolAccountRole | undefined {
  const value = snapshot as Partial<Snapshot> | null;
  return value && typeof value.role === 'string' && Object.prototype.hasOwnProperty.call(schoolRoleTitles, value.role)
    ? value.role : undefined;
}

/** Called under the target user row lock; protect required role grants without
 * blocking unrelated independent rights or historical grant management. */
export async function assertSchoolRoleGrantRevocable(
  tx: Prisma.TransactionClient,
  grant: { userId: string; capabilityKey: string; scopeType: string; scopeResourceId: string | null; validFrom: Date; validUntil: Date | null },
): Promise<void> {
  const now = new Date();
  if (grant.validFrom > now || (grant.validUntil && grant.validUntil <= now)) return;
  const records = await tx.roleAppointment.findMany({ where: {
    userId: grant.userId, templateVersion: SCHOOL_ROLE_VERSION, validFrom: { lte: now }, validUntil: null, cancelledAt: null,
    OR: [{ templateKey: SCHOOL_ROLE_RECORD }, { templateKey: { startsWith: 'SCHOOL_SUBJECT_LEADER:' } }],
  }, select: { templateKey: true, templateSnapshot: true } });
  for (const record of records) {
    const snapshot = record.templateSnapshot as Partial<Snapshot & { subjectGroupId: string; subjectIds: string[] }> | null;
    let required: ResponsibilityTemplateGrantSpec[];
    if (record.templateKey === SCHOOL_ROLE_RECORD) {
      const role = readSchoolRole(record.templateSnapshot);
      if (!role || typeof snapshot?.teaches !== 'boolean') throw new ConflictException('Vai trò hiện tại cần đối soát.');
      required = schoolRoleGrants(role, snapshot.teaches);
    } else {
      if (typeof snapshot?.subjectGroupId !== 'string' || record.templateKey !== 'SCHOOL_SUBJECT_LEADER:' + snapshot.subjectGroupId ||
          !Array.isArray(snapshot.subjectIds) || snapshot.subjectIds.some(id => typeof id !== 'string')) {
        throw new ConflictException('Chức trách tổ trưởng hiện tại cần đối soát.');
      }
      required = materializeTemplateGrants({ templateKey: 'SUBJECT_LEADER', subjectGroupId: snapshot.subjectGroupId,
        resolvedSubjectIds: snapshot.subjectIds }).filter(spec => spec.scopeType !== 'PERSONAL');
    }
    if (required.some(spec => keyOf(spec) === keyOf(grant))) {
      throw new ForbiddenException('Quyền thuộc vai trò đang đảm nhiệm. Hãy thay đổi vai trò hoặc miễn nhiệm tổ trưởng tại đúng chức năng.');
    }
  }
}

/** Same grant store and runtime authorization as the existing application.
 * A role record retains only grants owned by this workflow. Existing grants
 * are never silently adopted or revoked. No B1 bootstrap/seat prerequisite. */
export async function assignSchoolRole(
  tx: Prisma.TransactionClient, userId: string, actorId: string, role: SchoolAccountRole, teaches: boolean,
  authorization: CapabilityAuthorizationService,
): Promise<void> {
  userId = userId.toLowerCase();
  actorId = actorId.toLowerCase();
  if (userId === actorId) throw new ForbiddenException('Không tự thay đổi vai trò của mình.');
  if (isGenericB1CutoverEnabled()) throw new ConflictException('Cần đối soát dữ liệu chức trách đã chuyển đổi trước khi sử dụng luồng tài khoản mới.');
  if (!Object.prototype.hasOwnProperty.call(schoolRoleTitles, role)) throw new BadRequestException('Vai trò không hợp lệ.');
  const specs = schoolRoleGrants(role, teaches);
  assertGenericTemplateSourceSafe(specs);
  // One lock for the rare account/leadership assignment operation, not for normal reporting.
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(152075, 10)::text AS locked`;
  const ids = [userId, actorId].sort();
  await tx.$queryRaw`SELECT id FROM users WHERE id IN (${Prisma.join(ids.map(id => Prisma.sql`${id}::uuid`))}) ORDER BY id FOR UPDATE`;
  const now = new Date();
  const actor = await tx.user.findUnique({ where: { id: actorId }, select: { mustChangePassword: true } });
  if (!actor || actor.mustChangePassword ||
      !await authorization.hasCapability({ userId: actorId, capabilityKey: 'USER_MANAGE', requestedScope: 'SCHOOL_WIDE' }, tx) ||
      !await authorization.hasCapability({ userId: actorId, capabilityKey: 'CAPABILITY_GRANT', requestedScope: 'SCHOOL_WIDE' }, tx)) {
    throw new ForbiddenException('Chỉ Admin có quyền quản lý tài khoản và gán vai trò.');
  }
  const user = await tx.user.findUnique({ where: { id: userId }, include: { profile: true } });
  if (!user?.profile || (user.status !== UserStatus.ACTIVE && user.status !== UserStatus.PENDING)) {
    throw new ConflictException('Chỉ giao vai trò cho tài khoản có hồ sơ, đang hoạt động hoặc chờ kích hoạt.');
  }
  const previous = await tx.roleAppointment.findMany({ where: {
    userId, templateKey: SCHOOL_ROLE_RECORD, templateVersion: SCHOOL_ROLE_VERSION, cancelledAt: null, validUntil: null,
  }, take: 2 });
  if (previous.length > 1) throw new ConflictException('Vai trò hiện tại cần đối soát.');
  const old = previous[0];
  const snapshot = old?.templateSnapshot as Snapshot | undefined;
  if (old && (!readSchoolRole(old.templateSnapshot) || !Array.isArray(snapshot?.ownedGrantIds))) {
    throw new ConflictException('Không đọc được vai trò hiện tại.');
  }
  if (role === 'PRINCIPAL' || role === 'VICE_PRINCIPAL_ACADEMIC') {
    const approvalKey = role === 'PRINCIPAL' ? 'APPROVAL_PRINCIPAL' : 'APPROVAL_VICE_PRINCIPAL';
    const other = await tx.capabilityGrant.findFirst({ where: {
      userId: { not: userId }, capabilityKey: approvalKey, scopeType: 'SCHOOL_WIDE', scopeResourceId: null,
      revokedAt: null, OR: [{ validUntil: null }, { validUntil: { gt: now } }],
    }, select: { id: true } });
    const otherRole = await tx.roleAppointment.findFirst({ where: {
      userId: { not: userId }, templateKey: SCHOOL_ROLE_RECORD, templateVersion: SCHOOL_ROLE_VERSION,
      validUntil: null, cancelledAt: null, templateSnapshot: { path: ['role'], equals: role },
    }, select: { id: true } });
    if (other || otherRole) throw new ConflictException('Chức trách này đã có người đảm nhiệm. Điều chỉnh người đang giữ chức trách trước.');
  }
  const definitions = await tx.capabilityDefinition.findMany({ where: { key: { in: specs.map(s => s.capabilityKey) } } });
  if (specs.some(s => !definitions.some(d => d.key === s.capabilityKey && d.isActive && d.allowedScopeTypes.includes(s.scopeType)))) {
    throw new ConflictException('Danh mục quyền của vai trò chưa đầy đủ.');
  }
  const grants = await tx.capabilityGrant.findMany({ where: { userId, revokedAt: null } });
  const desired = new Set(specs.map(keyOf));
  const owned = new Set(snapshot?.ownedGrantIds ?? []);
  const retained: string[] = [];
  const revoked: string[] = [];
  const existing = new Map(grants.filter(g => g.validFrom <= now && (!g.validUntil || g.validUntil > now)).map(g => [keyOf(g), g]));
  if (!teaches && await tx.roleAppointment.count({ where: { userId, templateKey: { startsWith: 'SCHOOL_SUBJECT_LEADER:' }, validUntil: null, cancelledAt: null } })) {
    throw new ConflictException('Cần miễn nhiệm tổ trưởng trước khi ngừng giảng dạy.');
  }
  // Do not write over a previously source-managed B1 coordinate.
  if (grants.some(g => g.coordinateId && (owned.has(g.id) || desired.has(keyOf(g))))) {
    throw new ConflictException('Tài khoản có quyền theo nguồn chức trách cũ cần giữ nguyên khi chuyển đổi.');
  }
  for (const grant of grants) {
    if (!owned.has(grant.id)) continue;
    if (desired.has(keyOf(grant)) && !grant.validUntil && grant.validFrom <= now) retained.push(grant.id);
    else if (!desired.has(keyOf(grant))) {
      await tx.capabilityGrant.update({ where: { id: grant.id }, data: {
        revokedAt: now, revokedByUserId: actorId, revokeReason: 'Thay đổi vai trò nhà trường',
      } });
      revoked.push(grant.id);
    }
  }
  for (const spec of specs) {
    const oldGrant = existing.get(keyOf(spec));
    if (oldGrant && !oldGrant.validUntil) continue;
    // Do not silently extend an independently time-limited/future grant.
    if (grants.some(g => keyOf(g) === keyOf(spec) && (!g.validUntil || g.validUntil > now))) {
      throw new ConflictException('Quyền hiện có giới hạn thời gian; cần kiểm tra trước khi đổi vai trò.');
    }
    const grant = await tx.capabilityGrant.create({ data: {
      userId, capabilityKey: spec.capabilityKey, scopeType: spec.scopeType, scopeResourceId: spec.scopeResourceId,
      validFrom: now, grantedByUserId: actorId,
    } });
    retained.push(grant.id);
  }
  const roleData: Snapshot = { role, teaches, ownedGrantIds: retained };
  const commandId = randomUUID();
  await tx.accessCommand.create({ data: {
    id: commandId, actorUserId: actorId, targetUserId: userId, commandType: 'SCHOOL_ROLE_ASSIGN',
    requestKey: randomUUID(), fingerprint: createHash('sha256').update(JSON.stringify([userId, roleData])).digest('hex'),
    effectiveAt: now, result: { role, teaches, revokedGrantIds: revoked, ownedGrantIds: retained },
  } });
  if (old) {
    if (old.validFrom >= now) throw new ConflictException('Vai trò vừa thay đổi. Vui lòng thử lại.');
    await tx.roleAppointment.update({ where: { id: old.id }, data: { validUntil: now } });
  }
  await tx.roleAppointment.create({ data: {
    userId, templateKey: SCHOOL_ROLE_RECORD, templateVersion: SCHOOL_ROLE_VERSION,
    templateSnapshot: roleData, validFrom: now, createdCommandId: commandId,
  } });
  await tx.user.update({ where: { id: userId }, data: {
    status: UserStatus.ACTIVE, profile: { update: { positionTitle: schoolRoleTitles[role], isTeachingStaff: teaches } },
  } });
}
