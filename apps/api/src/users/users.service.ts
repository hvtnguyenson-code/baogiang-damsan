import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditResult, Prisma, UserStatus } from '@prisma/client';
import { UserManagementListResponse, UserManagementRecord, type SchoolAccountRole } from '@baogiang/contracts';
import { assignSchoolRole, readSchoolRole, SCHOOL_ROLE_RECORD, SCHOOL_ROLE_VERSION } from './school-account-role';
import { AuditService } from '../audit/audit.service';
import { RequestMeta } from '../auth/auth.types';
import { PasswordService } from '../auth/password.service';
import { PrismaService } from '../prisma/prisma.service';
import { AccessBaselineService } from '../capabilities/access-baseline.service';
import { CapabilityAuthorizationService } from '../authorization/capability-authorization.service';
import { materializeTemplateGrants } from '../capabilities/responsibility-template-catalog';
import { CreateUserDto } from './dto/create-user.dto';
import { ListUsersDto } from './dto/list-users.dto';
import { StaffProfileDto } from './dto/staff-profile.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { ResetUserPasswordDto } from './dto/reset-user-password.dto';

const userWithProfile = Prisma.validator<Prisma.UserDefaultArgs>()({ include: { profile: true } });
type UserWithProfile = Prisma.UserGetPayload<typeof userWithProfile>;

export function normalizeUsername(value: string): string {
  return value.trim().toLowerCase();
}

export function normalizeStaffCode(value: string): string {
  return value.trim().toUpperCase();
}

export function toUserManagementRecord(user: UserWithProfile & { roleAppointments?: { templateSnapshot: Prisma.JsonValue }[] }): UserManagementRecord {
  return {
    id: user.id,
    ...(user.roleAppointments?.length === 1 ? { schoolRole: readSchoolRole(user.roleAppointments[0].templateSnapshot) } : {}),
    username: user.username,
    status: user.status,
    mustChangePassword: user.mustChangePassword,
    ...(user.lockedUntil ? { lockedUntil: user.lockedUntil.toISOString() } : {}),
    ...(user.lastLoginAt ? { lastLoginAt: user.lastLoginAt.toISOString() } : {}),
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
    profile: user.profile ? {
      id: user.profile.id,
      userId: user.profile.userId,
      ...(user.profile.staffCode ? { staffCode: user.profile.staffCode } : {}),
      displayName: user.profile.displayName,
      ...(user.profile.email ? { email: user.profile.email } : {}),
      ...(user.profile.phone ? { phone: user.profile.phone } : {}),
      ...(user.profile.positionTitle ? { positionTitle: user.profile.positionTitle } : {}),
      isTeachingStaff: user.profile.isTeachingStaff,
      createdAt: user.profile.createdAt.toISOString(),
      updatedAt: user.profile.updatedAt.toISOString(),
    } : null,
  };
}

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly audit: AuditService,
    private readonly accessBaseline: AccessBaselineService,
  ) {}

  async create(dto: CreateUserDto, actorUserId: string, meta: RequestMeta, authorization?: CapabilityAuthorizationService): Promise<UserManagementRecord> {
    if (dto.schoolRole && (!dto.profile?.displayName || !authorization)) throw new BadRequestException('Cần hồ sơ và vai trò hợp lệ.');
    if ((dto as { profile?: unknown }).profile === null) throw new BadRequestException('Hồ sơ nhân sự không hợp lệ.');
    const username = normalizeUsername(dto.username);
    if (!username) throw new BadRequestException('Tên đăng nhập không được để trống.');
    this.validateProfileForCreate(dto.profile);
    try {
      this.passwords.validatePolicy(dto.password);
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : 'Mật khẩu không hợp lệ.');
    }
    const passwordHash = await this.passwords.hash(dto.password);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            username,
            passwordHash,
            status: UserStatus.PENDING,
            mustChangePassword: true,
            failedLoginCount: 0,
            lockedUntil: null,
            ...(dto.profile ? { profile: { create: this.profileCreateData(dto.profile) } } : {}),
          },
          include: { profile: true },
        });
        await this.writeAudit('USER_CREATED', user.id, actorUserId, meta, undefined, tx);
        if (dto.schoolRole && authorization) {
          await assignSchoolRole(tx, user.id, actorUserId, dto.schoolRole, dto.profile?.isTeachingStaff ?? dto.schoolRole === 'TEACHER', authorization);
          await this.writeAudit('SCHOOL_ROLE_ASSIGNED', user.id, actorUserId, meta, { role: dto.schoolRole }, tx);
          return this.getWithSchoolRole(tx, user.id);
        }
        return toUserManagementRecord(user);
      });
    } catch (error) {
      this.rethrowKnownConflict(error);
    }
  }

  async list(query: ListUsersDto): Promise<UserManagementListResponse> {
    const [items, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        orderBy: [{ username: 'asc' }, { id: 'asc' }],
        include: { profile: true, roleAppointments: { where: { templateKey: SCHOOL_ROLE_RECORD, templateVersion: SCHOOL_ROLE_VERSION, validUntil: null, cancelledAt: null }, select: { templateSnapshot: true }, take: 2 } },
      }),
      this.prisma.user.count(),
    ]);
    return { items: items.map(toUserManagementRecord), page: query.page, pageSize: query.pageSize, total };
  }

  async get(id: string): Promise<UserManagementRecord> {
    return this.getWithSchoolRole(this.prisma, id);
  }

  private async getWithSchoolRole(tx: Prisma.TransactionClient, id: string): Promise<UserManagementRecord> {
    const user = await tx.user.findUnique({ where: { id }, include: {
      profile: true, roleAppointments: { where: { templateKey: SCHOOL_ROLE_RECORD, templateVersion: SCHOOL_ROLE_VERSION,
        validUntil: null, cancelledAt: null }, select: { templateSnapshot: true }, take: 2 },
    } });
    if (!user) throw new NotFoundException('Không tìm thấy người dùng.');
    return toUserManagementRecord(user);
  }

  async setSchoolRole(id: string, role: SchoolAccountRole, teaches: boolean, actorUserId: string,
    meta: RequestMeta, authorization: CapabilityAuthorizationService): Promise<UserManagementRecord> {
    return this.prisma.$transaction(async tx => {
      await assignSchoolRole(tx, id, actorUserId, role, teaches, authorization);
      await this.writeAudit('SCHOOL_ROLE_ASSIGNED', id, actorUserId, meta, { role, teaches }, tx);
      return this.getWithSchoolRole(tx, id);
    });
  }

  async update(id: string, dto: UpdateUserDto, actorUserId: string, meta: RequestMeta): Promise<UserManagementRecord> {
    if ((dto as { profile?: unknown }).profile === null) throw new BadRequestException('Hồ sơ nhân sự không hợp lệ.');
    if (dto.username === undefined && dto.profile === undefined) {
      throw new BadRequestException('Yêu cầu cập nhật phải có ít nhất một trường thay đổi.');
    }
    if (dto.profile && Object.keys(dto.profile).length === 0 && dto.username === undefined) {
      throw new BadRequestException('Yêu cầu cập nhật phải có ít nhất một trường thay đổi.');
    }
    const username = dto.username === undefined ? undefined : normalizeUsername(dto.username);
    if (username === '') throw new BadRequestException('Tên đăng nhập không được để trống.');
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM users WHERE id = ${id}::uuid FOR UPDATE`;
        const existing = await tx.user.findUnique({ where: { id }, include: { profile: true } });
        if (!existing) throw new NotFoundException('Không tìm thấy người dùng.');
        const changesTeaching = dto.profile?.isTeachingStaff !== undefined &&
          dto.profile.isTeachingStaff !== (existing.profile?.isTeachingStaff ?? false);
        const changesTitle = dto.profile?.positionTitle !== undefined &&
          dto.profile.positionTitle !== (existing.profile?.positionTitle ?? null);
        if ((changesTeaching || changesTitle) && await tx.roleAppointment.count({ where: {
          userId: id, templateVersion: SCHOOL_ROLE_VERSION, validUntil: null, cancelledAt: null,
          OR: [{ templateKey: SCHOOL_ROLE_RECORD }, { templateKey: { startsWith: 'SCHOOL_SUBJECT_LEADER:' } }],
        } })) {
          throw new ConflictException('Thay đổi chức danh hoặc trạng thái giảng dạy tại chức năng Gán vai trò.');
        }
        const profileData = dto.profile ? this.profileUpdateData(dto.profile) : undefined;
        const profileCreated = !!dto.profile && !existing.profile;
        if (profileCreated && !dto.profile?.displayName) {
          throw new BadRequestException('Cần displayName khi tạo hồ sơ nhân sự.');
        }
        const user = await tx.user.update({
          where: { id },
          data: {
            ...(username !== undefined ? { username } : {}),
            ...(dto.profile ? {
              profile: existing.profile
                ? { update: profileData }
                : { create: this.profileCreateData(dto.profile) },
            } : {}),
          },
          include: { profile: true },
        });
        await this.writeAudit('USER_UPDATED', id, actorUserId, meta, {
          changedFields: [
            ...(username !== undefined ? ['username'] : []),
            ...(dto.profile && profileData && Object.keys(profileData).length > 0 ? ['profile'] : []),
          ],
          profileCreated,
        }, tx);
        const wasTeachingStaff = existing.profile?.isTeachingStaff ?? false;
        const willBeTeachingStaff = user.profile?.isTeachingStaff ?? false;
        if (user.status === UserStatus.ACTIVE && !wasTeachingStaff && willBeTeachingStaff) {
          await this.accessBaseline.ensureProfessionalBaseline(id, actorUserId, meta, tx, 'PROFILE_UPDATE');
        }
        return this.getWithSchoolRole(tx, user.id);
      });
    } catch (error) {
      this.rethrowKnownConflict(error);
    }
  }

  async resetPassword(id: string, dto: ResetUserPasswordDto, actorUserId: string, meta: RequestMeta): Promise<UserManagementRecord> {
    if (id === actorUserId) {
      throw new ConflictException('Không thể tự đặt lại mật khẩu tại trang quản trị; hãy dùng chức năng đổi mật khẩu.');
    }
    try {
      this.passwords.validatePolicy(dto.newPassword);
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : 'Mật khẩu mới không hợp lệ.');
    }

    const target = await this.prisma.user.findUnique({
      where: { id }, select: { status: true, passwordHash: true },
    });
    if (!target) throw new NotFoundException('Không tìm thấy người dùng.');
    if (target.status !== UserStatus.ACTIVE) {
      throw new ConflictException('Chỉ đặt lại mật khẩu cho tài khoản đang hoạt động.');
    }
    if (await this.passwords.verify(target.passwordHash, dto.newPassword)) {
      throw new BadRequestException('Mật khẩu khởi tạo mới phải khác mật khẩu đang sử dụng.');
    }
    const passwordHash = await this.passwords.hash(dto.newPassword);

    return this.prisma.$transaction(async (tx) => {
      // Compare-and-swap prevents a concurrent password change/reset from
      // being silently overwritten. Updating the user row serializes with login.
      const updated = await tx.user.updateMany({
        where: { id, status: UserStatus.ACTIVE, passwordHash: target.passwordHash },
        data: {
          passwordHash,
          mustChangePassword: true,
          failedLoginCount: 0,
          lockedUntil: null,
        },
      });
      if (updated.count !== 1) {
        throw new ConflictException('Tài khoản đã thay đổi trong lúc xử lý. Hãy tải lại và thử lại.');
      }
      const now = new Date();
      const revoked = await tx.authSession.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: now },
      });
      await this.writeAudit('USER_PASSWORD_RESET', id, actorUserId, meta, {
        revokedSessionCount: revoked.count,
      }, tx);
      return toUserManagementRecord(await tx.user.findUniqueOrThrow({
        where: { id }, include: { profile: true },
      }));
    });
  }

  async activate(id: string, actorUserId: string, meta: RequestMeta): Promise<UserManagementRecord> {
    return this.changeState(id, actorUserId, meta, 'USER_ACTIVATED', async (tx, user) => {
      if (user.status === UserStatus.LOCKED) throw new ConflictException('Không thể kích hoạt tài khoản đang ở trạng thái LOCKED.');
      let activeUser = user;
      if (user.status === UserStatus.PENDING || user.status === UserStatus.DISABLED) {
        activeUser = await tx.user.update({ where: { id }, data: { status: UserStatus.ACTIVE }, include: { profile: true } });
      }
      if (activeUser.profile && activeUser.profile.isTeachingStaff === true) {
        await this.accessBaseline.ensureProfessionalBaseline(id, actorUserId, meta, tx, 'USER_ACTIVATION');
      }
      return activeUser;
    });
  }

  /** Initial teacher setup only: the existing fixed PERSONAL template and
   * activation commit together. No leadership or arbitrary role input. */
  async activateTeacher(id: string, actorUserId: string, meta: RequestMeta,
    authorization: CapabilityAuthorizationService): Promise<UserManagementRecord> {
    if (id === actorUserId) throw new ForbiddenException('Không được tự giao quyền cho chính mình.');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const ids = [id, actorUserId].sort();
        await tx.$queryRaw`SELECT id FROM users WHERE id IN (${Prisma.join(ids.map((uid) => Prisma.sql`${uid}::uuid`))}) ORDER BY id FOR UPDATE`;
        const actor = await tx.user.findUnique({ where: { id: actorUserId }, select: { mustChangePassword: true } });
        if (!actor || actor.mustChangePassword) throw new ForbiddenException('Tài khoản xác nhận không hợp lệ.');
        // The evaluator reads grants and definitions, not just users. Hold row
        // locks on the exact authorization inputs until commit. If a concurrent
        // revocation changed a snapshot row, SERIALIZABLE fails rather than
        // permitting a decision based on stale authority.
        await tx.$queryRaw`SELECT key FROM capability_definitions WHERE key IN ('CAPABILITY_GRANT', 'USER_MANAGE') ORDER BY key FOR SHARE`;
        await tx.$queryRaw`SELECT id FROM capability_grants WHERE user_id = ${actorUserId}::uuid AND capability_key IN ('CAPABILITY_GRANT', 'USER_MANAGE') AND scope_type = 'SCHOOL_WIDE' AND scope_resource_id IS NULL AND revoked_at IS NULL ORDER BY id FOR SHARE`;
        const atTime = new Date();
        for (const capabilityKey of ['USER_MANAGE', 'CAPABILITY_GRANT'] as const) {
          if (!(await authorization.hasCapability({ userId: actorUserId, capabilityKey, requestedScope: 'SCHOOL_WIDE', atTime }, tx))) {
            throw new ForbiddenException('Không đủ thẩm quyền kích hoạt và giao quyền giáo viên.');
          }
        }
        const user = await tx.user.findUnique({ where: { id }, include: { profile: true } });
        if (!user) throw new NotFoundException('Không tìm thấy người dùng.');
        if (user.status !== UserStatus.PENDING || user.profile?.isTeachingStaff !== true) {
          throw new ConflictException('Chỉ áp dụng cho tài khoản giảng dạy mới đang chờ kích hoạt.');
        }
        const specs = materializeTemplateGrants({ templateKey: 'TEACHER' });
        const allowed = new Set(['TEACHER_BASE', 'TEACHING_EXECUTION_RECORD', 'REPORTING_STATEMENT_SUBMIT', 'REPORTING_STATEMENT_READ']);
        if (specs.length !== allowed.size || new Set(specs.map((s) => s.capabilityKey)).size !== allowed.size ||
            specs.some((s) => !allowed.has(s.capabilityKey) || s.scopeType !== 'PERSONAL' || s.scopeResourceId !== null)) {
          throw new ConflictException('Mẫu quyền giáo viên không còn khớp phạm vi khởi tạo đã xác nhận.');
        }
        const active = await tx.user.update({ where: { id }, data: { status: UserStatus.ACTIVE }, include: { profile: true } });
        await this.accessBaseline.applyTemplate(id, { templateKey: 'TEACHER' }, actorUserId, meta, tx);
        await this.writeAudit('USER_ACTIVATED', id, actorUserId, meta, { initialTemplate: 'TEACHER' }, tx);
        return toUserManagementRecord(active);
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      // Only known aborted transaction conflicts are safe to report as retryable.
      // Never silently replay a privileged write or hide an unknown failure.
      if ((error instanceof Prisma.PrismaClientKnownRequestError &&
          (error.code === 'P2034' || (error.code === 'P2010' &&
            ['40001', '40P01'].includes(String(error.meta?.code))))) ||
          (error instanceof Prisma.PrismaClientUnknownRequestError && /\b(?:40001|40P01)\b/u.test(error.message))) {
        throw new ConflictException('Trạng thái tài khoản hoặc quyền vừa thay đổi. Tải lại hồ sơ và xác nhận lại.');
      }
      throw error;
    }
  }

  async disable(id: string, actorUserId: string, meta: RequestMeta): Promise<UserManagementRecord> {
    return this.changeState(id, actorUserId, meta, 'USER_DISABLED', async (tx, user) => {
      const now = new Date();
      const revoked = await tx.authSession.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: now } });
      const updated = user.status === UserStatus.DISABLED
        ? user
        : await tx.user.update({ where: { id }, data: { status: UserStatus.DISABLED }, include: { profile: true } });
      await this.writeAudit('USER_DISABLED', id, actorUserId, meta, { previousStatus: user.status, newStatus: UserStatus.DISABLED, revokedSessionCount: revoked.count }, tx);
      return updated;
    }, true);
  }

  async unlock(id: string, actorUserId: string, meta: RequestMeta): Promise<UserManagementRecord> {
    return this.changeState(id, actorUserId, meta, 'USER_UNLOCKED', async (tx, user) => {
      if (user.status !== UserStatus.ACTIVE) throw new ConflictException('Chỉ có thể mở khóa tài khoản ACTIVE.');
      return tx.user.update({ where: { id }, data: { lockedUntil: null, failedLoginCount: 0 }, include: { profile: true } });
    });
  }

  private async changeState(
    id: string, actorUserId: string, meta: RequestMeta, action: string,
    mutate: (tx: Prisma.TransactionClient, user: UserWithProfile) => Promise<UserWithProfile>,
    auditWritten = false,
  ): Promise<UserManagementRecord> {
    return this.prisma.$transaction(async (tx) => {
      // Serialize lifecycle transitions with clean-slate deletion before reading
      // eligibility; an activation must not operate on a stale user snapshot.
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${id}::uuid FOR UPDATE`;
      const existing = await tx.user.findUnique({ where: { id }, include: { profile: true } });
      if (!existing) throw new NotFoundException('Không tìm thấy người dùng.');
      const user = await mutate(tx, existing);
      if (!auditWritten) await this.writeAudit(action, id, actorUserId, meta, undefined, tx);
      return toUserManagementRecord(user);
    });
  }

  private validateProfileForCreate(profile?: StaffProfileDto): void {
    if (profile && !profile.displayName) throw new BadRequestException('Cần displayName khi tạo hồ sơ nhân sự.');
  }

  private profileCreateData(profile: StaffProfileDto): Prisma.StaffProfileCreateWithoutUserInput {
    if (!profile.displayName) throw new BadRequestException('Cần displayName khi tạo hồ sơ nhân sự.');
    return { displayName: profile.displayName, ...this.profileUpdateData(profile) };
  }

  private profileUpdateData(profile: StaffProfileDto): {
    staffCode?: string | null;
    displayName?: string;
    email?: string | null;
    phone?: string | null;
    positionTitle?: string | null;
    isTeachingStaff?: boolean;
  } {
    return {
      ...(profile.staffCode !== undefined ? { staffCode: profile.staffCode === null ? null : normalizeStaffCode(profile.staffCode) } : {}),
      ...(profile.displayName !== undefined ? { displayName: profile.displayName } : {}),
      ...(profile.email !== undefined ? { email: profile.email } : {}),
      ...(profile.phone !== undefined ? { phone: profile.phone } : {}),
      ...(profile.positionTitle !== undefined ? { positionTitle: profile.positionTitle } : {}),
      ...(profile.isTeachingStaff !== undefined ? { isTeachingStaff: profile.isTeachingStaff } : {}),
    };
  }

  private async writeAudit(action: string, userId: string, actorUserId: string, meta: RequestMeta, metadata?: Record<string, unknown>, db?: Prisma.TransactionClient): Promise<void> {
    await this.audit.write({ actorUserId, action, entityType: 'User', entityId: userId, requestId: meta.requestId, result: AuditResult.SUCCESS, metadata }, db);
  }

  private rethrowKnownConflict(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictException('Tên đăng nhập hoặc mã nhân sự đã tồn tại.');
    }
    throw error;
  }
}
