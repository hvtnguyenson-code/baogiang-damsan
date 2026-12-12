import { ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, ProgrammeKind } from '@prisma/client';
import { isSchoolAcademicDeputy } from '../users/school-subject-leader';
import { AuditService } from '../audit/audit.service';
import { CapabilityAuthorizationService } from '../authorization/capability-authorization.service';
import { PrismaService } from '../prisma/prisma.service';

export type ProgrammeAuthorityType = 'COORDINATOR' | 'BGH_PRINCIPAL' | 'BGH_VICE_PRINCIPAL';

export interface ProgrammeAuthorityDecision {
  qualified: boolean;
  authorityType?: ProgrammeAuthorityType;
  capabilityKey?: string;
  scope?: string;
  resourceId?: string | null;
  reasonCode?: string;
}

export interface ProgrammeAuditContext {
  route?: string;
  method?: string;
}

@Injectable()
export class ProgrammePlanningAuthorizationService {
  private readonly logger = new Logger(ProgrammePlanningAuthorizationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: CapabilityAuthorizationService,
    private readonly audit: AuditService,
  ) {}

  // Direct school workflow: the PHT assigns only the coordinator authority for
  // this existing programme. No generic account/grant management access.
  async coordinatorOptions(actorId: string, masterId: string) {
    return this.prisma.$transaction(async tx => {
      if (!await isSchoolAcademicDeputy(tx, actorId)) throw new ForbiddenException('Chỉ PHT chuyên môn được phân công điều phối.');
      const master = await tx.programmeMaster.findUnique({ where: { id: masterId }, select: { id: true, kind: true } });
      if (!master) throw new NotFoundException('Không tìm thấy chương trình.');
      const key = master.kind === 'GDDP' ? 'GDDP_COORDINATOR' : 'HĐTN_COORDINATOR';
      const now = new Date();
      const [users, grants] = await Promise.all([
        tx.user.findMany({ where: { id: { not: actorId }, status: 'ACTIVE', profile: { isTeachingStaff: true } },
          select: { id: true, username: true, profile: { select: { displayName: true } } },
          orderBy: [{ profile: { displayName: 'asc' } }, { username: 'asc' }] }),
        tx.capabilityGrant.findMany({ where: { capabilityKey: key, scopeType: 'ACTIVITY', scopeResourceId: master.id,
          revokedAt: null, OR: [{ validUntil: null }, { validUntil: { gt: now } }] },
          select: { id: true, userId: true, validFrom: true, validUntil: true, coordinateId: true,
            _count: { select: { legacySources: true } },
            user: { select: { username: true, profile: { select: { displayName: true } } } } },
          orderBy: [{ validFrom: 'asc' }, { id: 'asc' }] }),
      ]);
      return {
        candidates: users.map(user => ({ id: user.id, username: user.username, displayName: user.profile?.displayName ?? user.username })),
        assignments: grants.map(grant => ({
          id: grant.id, userId: grant.userId, displayName: grant.user.profile?.displayName ?? grant.user.username,
          username: grant.user.username, validFrom: grant.validFrom.toISOString(), validUntil: grant.validUntil?.toISOString() ?? null,
          removable: grant.userId !== actorId && !grant.coordinateId && grant._count.legacySources === 0,
        })),
      };
    });
  }

  async changeCoordinator(actorId: string, masterId: string, userId: string, removeGrantId?: string) {
    actorId = actorId.toLowerCase();
    userId = userId.toLowerCase();
    masterId = masterId.toLowerCase();
    if (actorId === userId) throw new ForbiddenException('Không tự giao hoặc thu hồi nhiệm vụ của mình.');
    try {
      return await this.prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM users WHERE id IN (${Prisma.join([actorId, userId].sort().map(id => Prisma.sql`${id}::uuid`))}) ORDER BY id FOR UPDATE`;
        if (!await isSchoolAcademicDeputy(tx, actorId)) throw new ForbiddenException('Chỉ PHT chuyên môn được phân công điều phối.');
        const master = await tx.programmeMaster.findUnique({ where: { id: masterId }, select: { id: true, kind: true } });
        if (!master) throw new NotFoundException('Không tìm thấy chương trình.');
        const key = master.kind === 'GDDP' ? 'GDDP_COORDINATOR' : 'HĐTN_COORDINATOR';
        const now = new Date();
        const scope = { userId, capabilityKey: key, scopeType: 'ACTIVITY', scopeResourceId: master.id };
        const rows = await tx.capabilityGrant.findMany({ where: { ...scope, revokedAt: null,
          OR: [{ validUntil: null }, { validUntil: { gt: now } }] },
          select: { id: true, validFrom: true, validUntil: true, coordinateId: true, _count: { select: { legacySources: true } } } });
        let id: string;
        if (removeGrantId) {
          const grant = rows.find(row => row.id === removeGrantId.toLowerCase());
          if (!grant) throw new ConflictException('Phân công đã thay đổi. Tải lại danh sách.');
          if (grant.coordinateId || grant._count.legacySources) throw new ConflictException('Phân công thuộc nguồn quyền cũ cần được xử lý tại chức năng quản trị nâng cao.');
          await tx.capabilityGrant.update({ where: { id: grant.id }, data: {
            revokedAt: now, revokedByUserId: actorId, revokeReason: 'Kết thúc phân công điều phối',
          } });
          id = grant.id;
        } else {
          const user = await tx.user.findUnique({ where: { id: userId }, select: { status: true, profile: { select: { isTeachingStaff: true } } } });
          if (user?.status !== 'ACTIVE' || !user.profile?.isTeachingStaff) throw new ConflictException('Chọn giáo viên đang hoạt động.');
          if (rows.some(row => row.validFrom <= now && !row.validUntil)) return { id: rows.find(row => row.validFrom <= now && !row.validUntil)!.id };
          if (rows.length) throw new ConflictException('Giáo viên đã có phân công có thời hạn. Kiểm tra danh sách trước khi giao lại.');
          if (await tx.accessCoordinate.findFirst({ where: scope, select: { id: true } })) throw new ConflictException('Phân công thuộc nguồn quyền cũ cần được giữ nguyên.');
          const definition = await tx.capabilityDefinition.findUnique({ where: { key } });
          if (!definition?.isActive || !definition.allowedScopeTypes.includes('ACTIVITY')) throw new ConflictException('Chưa có cấu hình quyền điều phối.');
          id = (await tx.capabilityGrant.create({ data: { ...scope, validFrom: now, grantedByUserId: actorId } })).id;
        }
        await this.audit.write({ actorUserId: actorId, action: removeGrantId ? 'CAPABILITY_REVOKED' : 'CAPABILITY_GRANTED',
          entityType: 'CapabilityGrant', entityId: id, result: 'SUCCESS',
          metadata: { targetUserId: userId, capabilityKey: key, scopeType: 'ACTIVITY', scopeResourceId: master.id, workflow: 'PROGRAMME_COORDINATOR' } }, tx);
        return { id };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError &&
          (error.code === 'P2002' || (error.code === 'P2004' && JSON.stringify(error.meta ?? {}).includes('capability_grants_no_active_overlap')))) {
        throw new ConflictException('Phân công đã thay đổi. Tải lại danh sách.');
      }
      throw error;
    }
  }

  /**
   * Deterministic resolution of programme authority for an exact ProgrammeMaster.
   * Precedence order:
   * 1. Exact programme coordinator (GDDP_COORDINATOR for GDDP, HĐTN_COORDINATOR for HDTN_HN);
   * 2. APPROVAL_PRINCIPAL / SCHOOL_WIDE;
   * 3. APPROVAL_VICE_PRINCIPAL / SCHOOL_WIDE.
   * Fail-closed on mustChangePassword === true, inactive status, or lock.
   */
  async resolveProgrammeAuthority(
    actorUserId: string,
    master: { id: string; kind: ProgrammeKind },
    atTime?: Date,
  ): Promise<ProgrammeAuthorityDecision> {
    const user = await this.prisma.user.findUnique({
      where: { id: actorUserId },
      select: { status: true, mustChangePassword: true, lockedUntil: true },
    });

    if (!user || user.status !== 'ACTIVE') {
      return { qualified: false, reasonCode: 'USER_INACTIVE' };
    }
    if (user.mustChangePassword) {
      return { qualified: false, reasonCode: 'PASSWORD_CHANGE_REQUIRED' };
    }
    const evalTime = atTime ?? new Date();
    if (user.lockedUntil && user.lockedUntil > evalTime) {
      return { qualified: false, reasonCode: 'USER_LOCKED' };
    }

    const coordinatorKey = master.kind === 'GDDP' ? 'GDDP_COORDINATOR' : 'HĐTN_COORDINATOR';

    // 1. Coordinator check: ACTIVITY scope with exact ProgrammeMaster.id
    const coordinatorDecision = await this.authorization.evaluate({
      userId: actorUserId,
      capabilityKey: coordinatorKey,
      requestedScope: 'ACTIVITY',
      resourceId: master.id,
      atTime: evalTime,
    });
    if (coordinatorDecision.allowed) {
      return {
        qualified: true,
        authorityType: 'COORDINATOR',
        capabilityKey: coordinatorKey,
        scope: 'ACTIVITY',
        resourceId: master.id,
        reasonCode: 'ALLOWED',
      };
    }

    // 2. BGH Principal check: APPROVAL_PRINCIPAL / SCHOOL_WIDE
    const principalDecision = await this.authorization.evaluate({
      userId: actorUserId,
      capabilityKey: 'APPROVAL_PRINCIPAL',
      requestedScope: 'SCHOOL_WIDE',
      atTime: evalTime,
    });
    if (principalDecision.allowed) {
      return {
        qualified: true,
        authorityType: 'BGH_PRINCIPAL',
        capabilityKey: 'APPROVAL_PRINCIPAL',
        scope: 'SCHOOL_WIDE',
        resourceId: null,
        reasonCode: 'ALLOWED',
      };
    }

    // 3. BGH Vice Principal check: APPROVAL_VICE_PRINCIPAL / SCHOOL_WIDE
    const vicePrincipalDecision = await this.authorization.evaluate({
      userId: actorUserId,
      capabilityKey: 'APPROVAL_VICE_PRINCIPAL',
      requestedScope: 'SCHOOL_WIDE',
      atTime: evalTime,
    });
    if (vicePrincipalDecision.allowed) {
      return {
        qualified: true,
        authorityType: 'BGH_VICE_PRINCIPAL',
        capabilityKey: 'APPROVAL_VICE_PRINCIPAL',
        scope: 'SCHOOL_WIDE',
        resourceId: null,
        reasonCode: 'ALLOWED',
      };
    }

    return {
      qualified: false,
      reasonCode: coordinatorDecision.reasonCode ?? 'FORBIDDEN',
    };
  }

  /**
   * Asserts programme authority or throws ForbiddenException with denial audit.
   */
  async requireProgrammeAuthority(
    actorUserId: string,
    master: { id: string; kind: ProgrammeKind },
    auditContext?: ProgrammeAuditContext,
    atTime?: Date,
  ): Promise<ProgrammeAuthorityDecision> {
    const decision = await this.resolveProgrammeAuthority(actorUserId, master, atTime);
    if (decision.qualified) {
      return decision;
    }

    const coordinatorKey = master.kind === 'GDDP' ? 'GDDP_COORDINATOR' : 'HĐTN_COORDINATOR';
    try {
      await this.audit.write({
        actorUserId,
        action: 'AUTHORIZATION_DENIED',
        entityType: 'CapabilityDefinition',
        entityId: coordinatorKey,
        result: 'DENIED',
        metadata: {
          capabilityKey: coordinatorKey,
          scope: 'ACTIVITY',
          resourceId: master.id,
          reasonCode: decision.reasonCode ?? 'FORBIDDEN',
          route: auditContext?.route,
          method: auditContext?.method,
        },
      });
    } catch (error) {
      this.logger.error(`Failed to persist programme authorization denial audit: ${error instanceof Error ? error.message : 'unknown error'}`);
    }

    throw new ForbiddenException('Bạn không có quyền thực hiện thao tác này.');
  }

  /**
   * Asserts BGH professional authority for bootstrap ProgrammeMaster creation.
   * Only APPROVAL_PRINCIPAL or APPROVAL_VICE_PRINCIPAL with SCHOOL_WIDE scope qualifies.
   */
  async requireBghAuthority(
    actorUserId: string,
    auditContext?: ProgrammeAuditContext,
    atTime?: Date,
  ): Promise<{ authorityType: 'BGH_PRINCIPAL' | 'BGH_VICE_PRINCIPAL'; capabilityKey: string }> {
    const user = await this.prisma.user.findUnique({
      where: { id: actorUserId },
      select: { status: true, mustChangePassword: true, lockedUntil: true },
    });

    const evalTime = atTime ?? new Date();
    const isUserValid = user && user.status === 'ACTIVE' && !user.mustChangePassword && (!user.lockedUntil || user.lockedUntil <= evalTime);

    if (isUserValid) {
      const principal = await this.authorization.evaluate({
        userId: actorUserId,
        capabilityKey: 'APPROVAL_PRINCIPAL',
        requestedScope: 'SCHOOL_WIDE',
        atTime: evalTime,
      });
      if (principal.allowed) {
        return { authorityType: 'BGH_PRINCIPAL', capabilityKey: 'APPROVAL_PRINCIPAL' };
      }

      const vicePrincipal = await this.authorization.evaluate({
        userId: actorUserId,
        capabilityKey: 'APPROVAL_VICE_PRINCIPAL',
        requestedScope: 'SCHOOL_WIDE',
        atTime: evalTime,
      });
      if (vicePrincipal.allowed) {
        return { authorityType: 'BGH_VICE_PRINCIPAL', capabilityKey: 'APPROVAL_VICE_PRINCIPAL' };
      }
    }

    try {
      await this.audit.write({
        actorUserId,
        action: 'AUTHORIZATION_DENIED',
        entityType: 'CapabilityDefinition',
        entityId: 'APPROVAL_PRINCIPAL',
        result: 'DENIED',
        metadata: {
          capabilityKey: 'APPROVAL_PRINCIPAL',
          scope: 'SCHOOL_WIDE',
          reasonCode: user?.mustChangePassword ? 'PASSWORD_CHANGE_REQUIRED' : 'FORBIDDEN',
          route: auditContext?.route,
          method: auditContext?.method,
        },
      });
    } catch (error) {
      this.logger.error(`Failed to persist BGH authorization denial audit: ${error instanceof Error ? error.message : 'unknown error'}`);
    }

    throw new ForbiddenException('Bạn không có quyền thực hiện thao tác này.');
  }

  /**
   * Qualification seam for P4-040 attestation validation.
   * Returns provenance information without persisting any attestation record.
   */
  async isQualifyingProgrammeAttestor(
    actorUserId: string,
    master: { id: string; kind: ProgrammeKind },
    atTime?: Date,
  ): Promise<ProgrammeAuthorityDecision> {
    return this.resolveProgrammeAuthority(actorUserId, master, atTime);
  }
}
