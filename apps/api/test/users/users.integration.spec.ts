import { Phase01Harness } from '../helpers/phase01-test-harness';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient, UserStatus } from '@prisma/client';
import request, { Agent } from 'supertest';
import { AppModule } from '../../src/app.module';
import { PasswordService } from '../../src/auth/password.service';
import { UsersService } from '../../src/users/users.service';
import { schoolRoleGrants } from '../../src/users/school-account-role';
import { materializeTemplateGrants } from '../../src/capabilities/responsibility-template-catalog';

const testDatabaseUrl = process.env['TEST_DATABASE_URL'];
const integration = testDatabaseUrl ? describe : describe.skip;
const origin = 'http://127.0.0.1:5173';
const password = 'UsersIntegrationPassword9';

integration('Users API (isolated PostgreSQL integration)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let passwords: PasswordService;

  beforeAll(async () => {
    process.env['DATABASE_URL'] = testDatabaseUrl;
    process.env['NODE_ENV'] = 'test';
    process.env['CORS_ORIGINS'] = origin;
    process.env['AUTH_COOKIE_SECURE'] = 'false';
    process.env['AUTH_LOGIN_RATE_LIMIT_MAX'] = '100';
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
    passwords = app.get(PasswordService);
  });

  beforeEach(async () => {
    // Use the complete migration-aware cleanup; partial user teardown depends
    // on Jest suite order once retained domain/notification records exist.
    const cleanup = new Phase01Harness();
    cleanup.prisma = prisma;
    await cleanup.clean();
    await prisma.capabilityDefinition.createMany({ data: [
      { key: 'USER_MANAGE', description: 'manage', allowedScopeTypes: ['SCHOOL_WIDE'] },
      { key: 'SYSTEM_ADMIN', description: 'technical', allowedScopeTypes: ['SCHOOL_WIDE'] },
      { key: 'TEACHER_BASE', description: 'teacher base', allowedScopeTypes: ['PERSONAL'] },
    ] });
  });

  afterAll(async () => { await prisma?.$disconnect(); await app?.close(); });

  async function actor(options: { capability?: 'USER_MANAGE' | 'SYSTEM_ADMIN' | 'CAPABILITY_GRANT'; capabilities?: Array<'USER_MANAGE' | 'SYSTEM_ADMIN' | 'CAPABILITY_GRANT'>; mustChangePassword?: boolean } = {}): Promise<{ agent: Agent; user: { id: string } }> {
    const user = await prisma.user.create({ data: {
      username: `manager-${crypto.randomUUID().slice(0, 8)}`,
      passwordHash: await passwords.hash(password), status: UserStatus.ACTIVE,
      mustChangePassword: options.mustChangePassword ?? false,
      profile: { create: { displayName: 'Manager' } },
    } });
    for (const capabilityKey of options.capabilities ?? (options.capability ? [options.capability] : [])) {
      await prisma.capabilityGrant.create({ data: {
        userId: user.id, capabilityKey, scopeType: 'SCHOOL_WIDE', validFrom: new Date(Date.now() - 1_000),
      } });
    }
    const agent = request.agent(app.getHttpServer());
    expect((await agent.post('/api/auth/login').send({ username: user.username, password })).status).toBe(200);
    return { agent, user };
  }

  const createPayload = (suffix: string, profile = true) => ({
    username: `  user-${suffix}  `, password,
    ...(profile ? { profile: { staffCode: ` st-${suffix} `, displayName: `User ${suffix}`, isTeachingStaff: false } } : {}),
  });

  it('enforces session, capability, password-change and CSRF boundaries', async () => {
    expect((await request(app.getHttpServer()).get('/api/users')).status).toBe(401);
    const denied = await actor();
    expect((await denied.agent.get('/api/users')).status).toBe(403);
    expect(await prisma.auditEvent.count({ where: { action: 'AUTHORIZATION_DENIED', actorUserId: denied.user.id } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { action: { in: ['USER_CREATED', 'USER_UPDATED', 'USER_ACTIVATED', 'USER_DISABLED', 'USER_UNLOCKED'] }, actorUserId: denied.user.id } })).toBe(0);
    expect((await (await actor({ capability: 'SYSTEM_ADMIN' })).agent.get('/api/users')).status).toBe(403);
    expect((await (await actor({ capability: 'USER_MANAGE', mustChangePassword: true })).agent.get('/api/users')).status).toBe(403);
    const manager = await actor({ capability: 'USER_MANAGE' });
    expect((await manager.agent.get('/api/users')).status).toBe(200);
    expect((await manager.agent.post('/api/users').send(createPayload('csrf'))).status).toBe(403);
    expect((await manager.agent.post('/api/users').set('Origin', origin).send(createPayload('csrf'))).status).toBe(201);
  });

  it('creates an immediately usable PHT, keeps teaching independent, and lets only that PHT appoint a group leader', async () => {
    const allSpecs = [
      ...schoolRoleGrants('VICE_PRINCIPAL_ACADEMIC', false),
      ...schoolRoleGrants('PRINCIPAL', false),
      ...schoolRoleGrants('TEACHER', true),
      ...materializeTemplateGrants({ templateKey: 'SUBJECT_LEADER', subjectGroupId: crypto.randomUUID(), resolvedSubjectIds: [crypto.randomUUID()] }),
    ];
    for (const key of new Set([...allSpecs.map(s => s.capabilityKey), 'CAPABILITY_GRANT'])) {
      const definition = await prisma.capabilityDefinition.findUnique({ where: { key } });
      const scopes = [...new Set([...(definition?.allowedScopeTypes ?? []), ...allSpecs.filter(s => s.capabilityKey === key).map(s => s.scopeType), ...(key === 'CAPABILITY_GRANT' ? ['SCHOOL_WIDE'] : [])])];
      await prisma.capabilityDefinition.upsert({ where: { key }, create: { key, description: 'Fixture role', allowedScopeTypes: scopes }, update: { allowedScopeTypes: scopes } });
    }
    const admin = await actor({ capabilities: ['USER_MANAGE', 'CAPABILITY_GRANT'] });
    const limited = await actor({ capability: 'USER_MANAGE' });
    const input = { username: 'fixture-pht', password, schoolRole: 'VICE_PRINCIPAL_ACADEMIC', profile: { displayName: 'PHT Fixture', isTeachingStaff: false } };
    expect((await limited.agent.post('/api/users').set('Origin', origin).send(input)).status).toBe(403);
    expect(await prisma.user.count({ where: { username: input.username } })).toBe(0);
    expect((await admin.agent.post('/api/users/' + admin.user.id.toUpperCase() + '/school-role').set('Origin', origin).send({ schoolRole: 'STAFF', isTeachingStaff: false })).status).toBe(403);
    const future = await prisma.capabilityGrant.create({ data: { userId: limited.user.id, capabilityKey: 'APPROVAL_VICE_PRINCIPAL', scopeType: 'SCHOOL_WIDE', validFrom: new Date(Date.now() + 86400000) } });
    expect((await admin.agent.post('/api/users').set('Origin', origin).send(input)).status).toBe(409);
    expect(await prisma.user.count({ where: { username: input.username } })).toBe(0);
    await prisma.capabilityGrant.update({ where: { id: future.id }, data: { revokedAt: new Date() } });
    const created = await admin.agent.post('/api/users').set('Origin', origin).send(input);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ status: 'ACTIVE', schoolRole: 'VICE_PRINCIPAL_ACADEMIC', mustChangePassword: true, profile: { isTeachingStaff: false } });
    const targetId = created.body.id;
    expect((await admin.agent.get('/api/users/' + targetId)).body.schoolRole).toBe('VICE_PRINCIPAL_ACADEMIC');
    const keys = (await prisma.capabilityGrant.findMany({ where: { userId: targetId, revokedAt: null } })).map(g => g.capabilityKey);
    expect(keys).toContain('BUSINESS_CONFIGURATION_MANAGE');
    expect(keys).toContain('ADDITIONAL_DUTY_CATALOG_MANAGE');
    expect(keys).not.toContain('TEACHER_BASE');
    expect(keys).not.toContain('USER_MANAGE');
    expect(keys).not.toContain('SYSTEM_ADMIN');
    const approval = await prisma.capabilityGrant.findFirstOrThrow({ where: {
      userId: targetId, capabilityKey: 'APPROVAL_VICE_PRINCIPAL', revokedAt: null,
    } });
    expect((await admin.agent.post('/api/capability-grants/' + approval.id + '/revoke').set('Origin', origin).send({})).status).toBe(403);
    expect((await prisma.capabilityGrant.findUniqueOrThrow({ where: { id: approval.id } })).revokedAt).toBeNull();
    expect((await admin.agent.post('/api/users').set('Origin', origin).send({ ...input, username: 'second-pht' })).status).toBe(409);
    expect(await prisma.user.count({ where: { username: 'second-pht' } })).toBe(0);
    const pht = request.agent(app.getHttpServer());
    const login = await pht.post('/api/auth/login').send({ username: input.username, password });
    expect(login.status).toBe(200);
    const replacement = 'Fixture-Change-' + crypto.randomUUID();
    expect((await pht.post('/api/auth/change-password').set('Origin', origin).send({ currentPassword: password, newPassword: replacement })).status).toBe(200);
    expect((await pht.get('/api/business-configuration/families')).status).toBe(200);
    expect((await pht.get('/api/users')).status).toBe(403);
    const year = await prisma.academicYear.create({ data: { code: 'ROLE-Y', name: 'Năm học fixture' } });
    await prisma.academicCalendarVersion.create({ data: {
      academicYearId: year.id, versionNumber: 1, startDate: new Date('2026-08-01Z'), endDate: new Date('2027-05-31Z'),
      officialWeekCount: 35, reserveWeekCount: 1, teachingWeekdays: ['MONDAY','TUESDAY','WEDNESDAY','THURSDAY','FRIDAY'],
      isActive: true, activatedAt: new Date('2026-08-01Z'),
    } });
    const configPath = '/api/business-configuration/workload-configuration';
    const config = { academicYearId: year.id, expectedVersionId: null, effectiveFrom: '2026-09-01',
      payload: { baseWeeklyNorm: 18, roleWeeklyNorms: { PRINCIPAL: 2, VICE_PRINCIPAL_ACADEMIC: 4 }, rules: [] }, commandId: crypto.randomUUID() };
    expect((await admin.agent.post(configPath).set('Origin', origin).send(config)).status).toBe(403);
    const saved = await pht.post(configPath).set('Origin', origin).send(config);
    expect(saved.status).toBe(200);
    expect(saved.body.outcome).toBe('PUBLISHED');
    const read = await pht.get(configPath).query({ academicYearId: year.id });
    expect(read.body.version).toMatchObject({ id: saved.body.versionId, validatorVersion: 'v2', payload: config.payload });
    expect((await pht.get('/api/business-configuration/resolve').query({ family: 'WORKLOAD_ADJUSTMENT', kind: 'ACADEMIC_YEAR',
      academicYearId: year.id, civilDate: '2026-09-07' })).body.payload).toEqual(config.payload);
    const teacher = await admin.agent.post('/api/users').set('Origin', origin).send({
      username: 'fixture-teacher-role', password, schoolRole: 'TEACHER', profile: { displayName: 'GV Fixture', isTeachingStaff: true },
    });
    expect(teacher.status).toBe(201);
    const legacyTemplate = '/api/users/' + teacher.body.id + '/responsibility-templates/apply';
    const legacyGrant = '/api/users/' + teacher.body.id + '/capability-grants';
    const independent = await admin.agent.post(legacyGrant).set('Origin', origin).send({
      capabilityKey: 'ADDITIONAL_DUTY_CATALOG_MANAGE', scopeType: 'SCHOOL_WIDE',
    });
    expect(independent.status).toBe(201);
    expect((await admin.agent.post('/api/capability-grants/' + independent.body.id + '/revoke').set('Origin', origin).send({})).status).toBe(200);
    for (const templateKey of ['PRINCIPAL', 'VICE_PRINCIPAL_ACADEMIC']) {
      const preview = await admin.agent.post('/api/users/' + teacher.body.id + '/responsibility-templates/preview').set('Origin', origin).send({ templateKey });
      expect(preview.status).toBe(200);
      expect(preview.body.eligibility.isEligible).toBe(false);
      expect((await admin.agent.post(legacyTemplate).set('Origin', origin).send({ templateKey })).status).toBe(403);
    }
    for (const capabilityKey of ['APPROVAL_PRINCIPAL', 'APPROVAL_VICE_PRINCIPAL']) {
      expect((await admin.agent.post(legacyGrant).set('Origin', origin).send({ capabilityKey, scopeType: 'SCHOOL_WIDE' })).status).toBe(403);
    }
    expect((await admin.agent.patch('/api/users/' + targetId).set('Origin', origin)
      .send({ profile: { isTeachingStaff: true } })).status).toBe(409);
    expect((await admin.agent.patch('/api/users/' + targetId).set('Origin', origin)
      .send({ profile: { positionTitle: 'Giáo viên' } })).status).toBe(409);
    const edited = await admin.agent.patch('/api/users/' + targetId).set('Origin', origin)
      .send({ profile: { displayName: 'PHT Fixture đã sửa tên' } });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({ schoolRole: 'VICE_PRINCIPAL_ACADEMIC', profile: { isTeachingStaff: false } });
    const group = await prisma.subjectGroup.create({ data: { code: 'ROLE-G', name: 'Tổ Fixture' } });
    const subject = await prisma.subject.create({ data: { code: 'ROLE-S', name: 'Môn Fixture' } });
    expect((await pht.post('/api/subject-group-memberships').set('Origin', origin)
      .send({ userId: teacher.body.id, subjectGroupId: group.id })).status).toBe(201);
    expect((await admin.agent.post(legacyTemplate).set('Origin', origin).send({
      templateKey: 'SUBJECT_LEADER', subjectGroupId: group.id, subjectIds: [subject.id],
    })).status).toBe(403);
    expect((await admin.agent.post(legacyGrant).set('Origin', origin).send({
      capabilityKey: 'SUBJECT_GROUP_LEAD', scopeType: 'SUBJECT_GROUP', scopeResourceId: group.id,
    })).status).toBe(403);
    const route = '/api/role-appointments/subject-leader-commands';
    const context = await pht.get('/api/role-appointments/subject-leader-context').query({ subjectGroupId: group.id });
    expect(context.status).toBe(200);
    expect(context.body).toMatchObject({ ready: true, holder: null });
    const command = { operation: 'APPOINT', targetUserId: teacher.body.id, subjectGroupId: group.id, subjectIds: [subject.id], requestKey: 'school-role-' + crypto.randomUUID() };
    expect((await admin.agent.post(route).set('Origin', origin).send(command)).status).toBe(403);
    expect((await pht.post(route).set('Origin', origin).send({ ...command, targetUserId: targetId.toUpperCase() })).status).toBe(403);
    const priorLeader = await prisma.capabilityGrant.create({ data: { userId: limited.user.id, capabilityKey: 'SUBJECT_GROUP_LEAD', scopeType: 'SUBJECT_GROUP', scopeResourceId: group.id } });
    expect((await pht.post(route).set('Origin', origin).send(command)).status).toBe(409);
    expect((await prisma.capabilityGrant.findUniqueOrThrow({ where: { id: priorLeader.id } })).revokedAt).toBeNull();
    await prisma.capabilityGrant.update({ where: { id: priorLeader.id }, data: { revokedAt: new Date() } });
    const appointed = await pht.post(route).set('Origin', origin).send({ ...command, subjectGroupId: group.id.toUpperCase(), subjectIds: [subject.id.toUpperCase()] });
    expect(appointed.status).toBe(200);
    expect(appointed.body).toMatchObject({ state: 'APPLIED', role: 'SUBJECT_LEADER', subjectGroupId: group.id, grantsCreated: 7 });
    expect((await pht.post(route).set('Origin', origin).send({ ...command, requestKey: 'duplicate-' + crypto.randomUUID() })).status).toBe(409);
    expect((await pht.get('/api/role-appointments/subject-leader-context').query({ subjectGroupId: group.id.toUpperCase() })).body.holder.userId).toBe(teacher.body.id);
    const leaderGrant = await prisma.capabilityGrant.findFirstOrThrow({ where: {
      userId: teacher.body.id, capabilityKey: 'SUBJECT_GROUP_LEAD', scopeResourceId: group.id, revokedAt: null,
    } });
    expect((await admin.agent.post('/api/capability-grants/' + leaderGrant.id + '/revoke').set('Origin', origin).send({})).status).toBe(403);
    expect((await prisma.capabilityGrant.findUniqueOrThrow({ where: { id: leaderGrant.id } })).revokedAt).toBeNull();
    expect((await admin.agent.patch('/api/users/' + teacher.body.id).set('Origin', origin)
      .send({ profile: { isTeachingStaff: false } })).status).toBe(409);
    expect((await prisma.staffProfile.findUniqueOrThrow({ where: { userId: teacher.body.id } })).isTeachingStaff).toBe(true);
    expect((await pht.get('/api/role-appointments/subject-leader-context').query({ subjectGroupId: group.id })).body.holder.userId).toBe(teacher.body.id);
    const dismissal = await pht.post(route).set('Origin', origin).send({ operation: 'DISMISS', targetUserId: teacher.body.id, subjectGroupId: group.id,
      expectedAppointmentId: appointed.body.appointmentId.toUpperCase(), requestKey: 'school-role-end-' + crypto.randomUUID() });
    expect(dismissal.status).toBe(200);
    expect(dismissal.body.grantsRevoked).toBe(7);
    expect(await prisma.capabilityGrant.count({ where: { userId: teacher.body.id, scopeType: 'PERSONAL', revokedAt: null } })).toBe(4);
    const reassigned = await admin.agent.post('/api/users/' + targetId + '/school-role').set('Origin', origin).send({ schoolRole: 'TEACHER', isTeachingStaff: true });
    expect(reassigned.status).toBe(200);
    expect(reassigned.body.schoolRole).toBe('TEACHER');
    expect((await pht.get('/api/business-configuration/families')).status).toBe(403);
  });

  it('creates normalized, public-safe users and rolls back duplicate profile creation', async () => {
    const manager = await actor({ capability: 'USER_MANAGE' });
    const created = await manager.agent.post('/api/users').set('Origin', origin).set('X-Request-Id', 'users-create-1').send(createPayload('one'));
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ username: 'user-one', status: 'PENDING', mustChangePassword: true, profile: { staffCode: 'ST-ONE', isTeachingStaff: false } });
    expect(created.body).not.toHaveProperty('passwordHash');
    expect(created.body).not.toHaveProperty('password');
    expect(created.body).not.toHaveProperty('failedLoginCount');
    expect(JSON.stringify(created.body)).not.toContain(password);
    const stored = await prisma.user.findUniqueOrThrow({ where: { username: 'user-one' } });
    expect(stored.passwordHash).toContain('$argon2id$');
    expect(stored.passwordHash).not.toContain(password);
    expect((await manager.agent.post('/api/users').set('Origin', origin).send(createPayload('one'))).status).toBe(409);
    const before = await prisma.user.count();
    const duplicateCode = await manager.agent.post('/api/users').set('Origin', origin).send({ ...createPayload('two'), profile: { displayName: 'Two', staffCode: 'st-one' } });
    expect(duplicateCode.status).toBe(409);
    expect(await prisma.user.count()).toBe(before);
    expect((await manager.agent.post('/api/users').set('Origin', origin).send(createPayload('no-profile', false))).status).toBe(201);
    expect((await manager.agent.post('/api/users').set('Origin', origin).send({ ...createPayload('null-boolean'), profile: { displayName: 'Valid', isTeachingStaff: null } })).status).toBe(400);
    const audit = await prisma.auditEvent.findFirstOrThrow({ where: { action: 'USER_CREATED', entityId: stored.id } });
    expect(audit).toMatchObject({ actorUserId: manager.user.id, entityType: 'User', entityId: stored.id, requestId: 'users-create-1', result: 'SUCCESS' });
  });

  it('rolls back User, StaffProfile and audit when the in-transaction audit fails', async () => {
    const service = new UsersService(prisma as never, passwords, { write: jest.fn().mockRejectedValue(new Error('audit unavailable')) } as never, {} as never);
    await expect(service.create(createPayload('audit-fail') as never, 'actor', {})).rejects.toThrow('audit unavailable');
    expect(await prisma.user.count({ where: { username: 'user-audit-fail' } })).toBe(0);
    expect(await prisma.staffProfile.count({ where: { staffCode: 'ST-AUDIT-FAIL' } })).toBe(0);
    expect(await prisma.auditEvent.count({ where: { action: 'USER_CREATED' } })).toBe(0);
  });

  it('lists and gets users with validation, stable ordering and safe profile data', async () => {
    const manager = await actor({ capability: 'USER_MANAGE' });
    await prisma.user.createMany({ data: ['zulu', 'alpha', 'bravo'].map((username) => ({ username, passwordHash: 'not-exposed', status: UserStatus.PENDING })) });
    const list = await manager.agent.get('/api/users?page=1&pageSize=2');
    expect(list.status).toBe(200); expect(list.body).toMatchObject({ page: 1, pageSize: 2, total: 4 });
    expect(list.body.items.map((item: { username: string }) => item.username)).toEqual(['alpha', 'bravo']);
    expect((await manager.agent.get('/api/users?page=0')).status).toBe(400);
    expect((await manager.agent.get('/api/users?pageSize=101')).status).toBe(400);
    expect((await manager.agent.get('/api/users?unknown=true')).status).toBe(400);
    const alpha = await prisma.user.findUniqueOrThrow({ where: { username: 'alpha' } });
    expect((await manager.agent.get(`/api/users/${alpha.id}`)).status).toBe(200);
    expect((await manager.agent.get('/api/users/00000000-0000-4000-8000-000000000000')).status).toBe(404);
    expect((await manager.agent.get('/api/users/not-a-uuid')).status).toBe(400);
  });

  it('patches the nested aggregate without recreating profiles and rejects invalid patches', async () => {
    const manager = await actor({ capability: 'USER_MANAGE' });
    const target = await prisma.user.create({ data: { username: 'patch-target', passwordHash: await passwords.hash(password), profile: { create: { displayName: 'Before', staffCode: 'BEFORE' } } } });
    const profile = await prisma.staffProfile.findUniqueOrThrow({ where: { userId: target.id } });
    const patch = await manager.agent.patch(`/api/users/${target.id}`).set('Origin', origin).set('X-Request-Id', 'users-update-1').send({ username: ' PATCHED ', profile: { displayName: 'After', staffCode: ' after ' } });
    expect(patch.status).toBe(200); expect(patch.body).toMatchObject({ username: 'patched', profile: { id: profile.id, displayName: 'After', staffCode: 'AFTER' } });
    const updateAudit = await prisma.auditEvent.findFirstOrThrow({ where: { action: 'USER_UPDATED', entityId: target.id } });
    expect(updateAudit).toMatchObject({ actorUserId: manager.user.id, entityType: 'User', entityId: target.id, requestId: 'users-update-1', result: 'SUCCESS', metadata: { changedFields: ['username', 'profile'], profileCreated: false } });
    expect((await manager.agent.patch(`/api/users/${target.id}`).set('Origin', origin).send({})).status).toBe(400);
    expect((await manager.agent.patch(`/api/users/${target.id}`).set('Origin', origin).send({ profile: null })).status).toBe(400);
    expect((await manager.agent.patch(`/api/users/${target.id}`).set('Origin', origin).send({ profile: { displayName: null } })).status).toBe(400);
    expect((await manager.agent.patch(`/api/users/${target.id}`).set('Origin', origin).send({ profile: { isTeachingStaff: null } })).status).toBe(400);
    expect((await manager.agent.patch(`/api/users/${target.id}`).set('Origin', origin).send({ status: 'ACTIVE' })).status).toBe(400);
    for (const field of ['password', 'passwordHash', 'mustChangePassword', 'failedLoginCount', 'lockedUntil', 'lastLoginAt', 'capabilityGrants']) {
      expect((await manager.agent.patch(`/api/users/${target.id}`).set('Origin', origin).send({ [field]: 'unsafe' })).status).toBe(400);
    }
    const bare = await prisma.user.create({ data: { username: 'bare', passwordHash: await passwords.hash(password) } });
    expect((await manager.agent.patch(`/api/users/${bare.id}`).set('Origin', origin).send({ profile: { displayName: 'Now present' } })).status).toBe(200);
    const missing = await prisma.user.create({ data: { username: 'missing', passwordHash: await passwords.hash(password) } });
    expect((await manager.agent.patch(`/api/users/${missing.id}`).set('Origin', origin).send({ profile: { phone: '1' } })).status).toBe(400);
    const duplicate = await prisma.user.create({ data: { username: 'duplicate', passwordHash: await passwords.hash(password), profile: { create: { displayName: 'Duplicate', staffCode: 'DUPLICATE' } } } });
    expect((await manager.agent.patch(`/api/users/${target.id}`).set('Origin', origin).send({ username: duplicate.username })).status).toBe(409);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).username).toBe('patched');
    expect((await manager.agent.patch(`/api/users/${target.id}`).set('Origin', origin).send({ username: 'should-rollback', profile: { staffCode: 'duplicate' } })).status).toBe(409);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).username).toBe('patched');
  });

  it('manages state, revokes sessions and preserves authorization data', async () => {
    const manager = await actor({ capability: 'USER_MANAGE' });
    const target = await prisma.user.create({ data: { username: 'state-target', passwordHash: await passwords.hash(password), status: UserStatus.PENDING, mustChangePassword: true, profile: { create: { displayName: 'State target', isTeachingStaff: false } } } });
    expect((await manager.agent.post(`/api/users/${target.id}/activate`).set('Origin', origin).set('X-Request-Id', 'users-activate-1')).status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).status).toBe(UserStatus.ACTIVE);
    expect((await manager.agent.post(`/api/users/${target.id}/activate`).set('Origin', origin)).status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).mustChangePassword).toBe(true);
    expect(await prisma.capabilityGrant.count({ where: { userId: target.id } })).toBe(0);
    await prisma.capabilityGrant.create({ data: { userId: target.id, capabilityKey: 'USER_MANAGE', scopeType: 'SCHOOL_WIDE', validFrom: new Date(Date.now() - 1_000) } });
    const targetAgent = request.agent(app.getHttpServer());
    expect((await targetAgent.post('/api/auth/login').send({ username: 'state-target', password })).status).toBe(200);
    await prisma.user.update({ where: { id: target.id }, data: { mustChangePassword: false } });
    expect((await manager.agent.post(`/api/users/${target.id}/disable`).set('Origin', origin).set('X-Request-Id', 'users-disable-1')).status).toBe(200);
    const disabled = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
    expect(disabled.status).toBe(UserStatus.DISABLED);
    expect(await prisma.authSession.count({ where: { userId: target.id } })).toBe(1);
    expect(await prisma.authSession.count({ where: { userId: target.id, revokedAt: { not: null } } })).toBe(1);
    expect(await prisma.staffProfile.count({ where: { userId: target.id } })).toBe(1);
    expect(await prisma.capabilityGrant.count({ where: { userId: target.id } })).toBe(1);
    expect((await targetAgent.get('/api/auth/me')).status).toBe(401);
    expect((await manager.agent.post(`/api/users/${target.id}/activate`).set('Origin', origin)).status).toBe(200);
    expect((await targetAgent.get('/api/auth/me')).status).toBe(401);
    const disabledAudit = await prisma.auditEvent.findFirstOrThrow({ where: { action: 'USER_DISABLED', entityId: target.id } });
    expect(disabledAudit).toMatchObject({ actorUserId: manager.user.id, entityType: 'User', entityId: target.id, requestId: 'users-disable-1', result: 'SUCCESS', metadata: { previousStatus: 'ACTIVE', newStatus: 'DISABLED', revokedSessionCount: 1 } });
    await prisma.user.update({ where: { id: target.id }, data: { lockedUntil: new Date(Date.now() + 60_000), failedLoginCount: 4 } });
    const passwordHashBeforeUnlock = (await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).passwordHash;
    expect((await manager.agent.post(`/api/users/${target.id}/unlock`).set('Origin', origin).set('X-Request-Id', 'users-unlock-1')).status).toBe(200);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).toMatchObject({ lockedUntil: null, failedLoginCount: 0 });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).passwordHash).toBe(passwordHashBeforeUnlock);
    expect(await prisma.capabilityGrant.count({ where: { userId: target.id } })).toBe(1);
    const actions = await prisma.auditEvent.findMany({ where: { entityId: target.id }, select: { action: true } });
    expect(actions.map((item) => item.action)).toEqual(expect.arrayContaining(['USER_ACTIVATED', 'USER_DISABLED', 'USER_UNLOCKED']));
    const activatedAudit = await prisma.auditEvent.findFirstOrThrow({
      where: { action: 'USER_ACTIVATED', entityId: target.id, requestId: 'users-activate-1' },
    });
    expect(activatedAudit).toMatchObject({ actorUserId: manager.user.id, entityType: 'User', entityId: target.id, requestId: 'users-activate-1', result: 'SUCCESS' });
    const unlockedAudit = await prisma.auditEvent.findFirstOrThrow({
      where: { action: 'USER_UNLOCKED', entityId: target.id, requestId: 'users-unlock-1' },
    });
    expect(unlockedAudit).toMatchObject({ actorUserId: manager.user.id, entityType: 'User', entityId: target.id, requestId: 'users-unlock-1', result: 'SUCCESS' });
    const sensitive = /password|token|cookie|secret|credential|apikey|database_url/i;
    expect(JSON.stringify((await prisma.auditEvent.findMany({ where: { action: { in: ['USER_CREATED', 'USER_UPDATED', 'USER_ACTIVATED', 'USER_DISABLED', 'USER_UNLOCKED'] } }, select: { metadata: true } })).map((event) => event.metadata))).not.toMatch(sensitive);
    expect((await manager.agent.post(`/api/users/${target.id}/unlock`).set('Origin', origin)).status).toBe(200);
    await prisma.user.update({ where: { id: target.id }, data: { status: UserStatus.PENDING } });
    expect((await manager.agent.post(`/api/users/${target.id}/unlock`).set('Origin', origin)).status).toBe(409);
    await prisma.user.update({ where: { id: target.id }, data: { status: UserStatus.DISABLED } });
    expect((await manager.agent.post(`/api/users/${target.id}/unlock`).set('Origin', origin)).status).toBe(409);
    await prisma.user.update({ where: { id: target.id }, data: { status: UserStatus.LOCKED } });
    expect((await manager.agent.post(`/api/users/${target.id}/activate`).set('Origin', origin)).status).toBe(409);
  });
  it('requires dual administrator capabilities, CSRF, and never resets a user silently', async () => {
    const target = await prisma.user.create({ data: {
      username: 'reset-target',
      passwordHash: await passwords.hash(password),
      status: UserStatus.ACTIVE,
      mustChangePassword: false,
      profile: { create: { displayName: 'Reset target' } },
    } });
    const endpoint = `/api/users/${target.id}/reset-password`;
    const payload = { newPassword: 'NewTemporaryPassword92' };

    expect((await request(app.getHttpServer()).post(endpoint).send(payload)).status).toBe(401);
    const manager = await actor({ capability: 'USER_MANAGE' });
    expect((await manager.agent.post(endpoint).set('Origin', origin).send(payload)).status).toBe(403);
    const technician = await actor({ capability: 'SYSTEM_ADMIN' });
    expect((await technician.agent.post(endpoint).set('Origin', origin).send(payload)).status).toBe(403);
    const authorized = await actor({ capabilities: ['USER_MANAGE', 'SYSTEM_ADMIN'] });
    expect((await authorized.agent.post(endpoint).send(payload)).status).toBe(403);
    expect((await authorized.agent.post(`/api/users/${authorized.user.id}/reset-password`).set('Origin', origin).send(payload)).status).toBe(409);
    expect((await authorized.agent.post(endpoint).set('Origin', origin).send({ newPassword: 'short' })).status).toBe(400);
    expect((await authorized.agent.post(endpoint).set('Origin', origin).send({ newPassword: 123 })).status).toBe(400);
    expect((await authorized.agent.post(endpoint).set('Origin', origin).send({ password: payload.newPassword })).status).toBe(400);
    expect((await authorized.agent.post(endpoint).set('Origin', origin).send({ newPassword: password })).status).toBe(400);
    expect((await authorized.agent.post('/api/users/00000000-0000-4000-8000-000000000000/reset-password').set('Origin', origin).send(payload)).status).toBe(404);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).mustChangePassword).toBe(false);
    expect(await prisma.auditEvent.count({ where: { action: 'USER_PASSWORD_RESET' } })).toBe(0);
  });

  it('resets an active account, revokes sessions, clears lock and requires first-login password change', async () => {
    const authorized = await actor({ capabilities: ['USER_MANAGE', 'SYSTEM_ADMIN'] });
    const target = await prisma.user.create({ data: {
      username: 'reset-active',
      passwordHash: await passwords.hash(password),
      status: UserStatus.ACTIVE,
      mustChangePassword: false,
      profile: { create: { displayName: 'Active reset target' } },
    } });
    const targetAgent = request.agent(app.getHttpServer());
    expect((await targetAgent.post('/api/auth/login').send({ username: target.username, password })).status).toBe(200);
    await prisma.user.update({ where: { id: target.id }, data: {
      lockedUntil: new Date(Date.now() + 600_000), failedLoginCount: 5,
    } });
    const newPassword = 'NewTemporaryPassword92';
    const response = await authorized.agent.post(`/api/users/${target.id}/reset-password`)
      .set('Origin', origin).set('X-Request-Id', 'user-reset-1')
      .send({ newPassword });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id: target.id, username: target.username, status: 'ACTIVE', mustChangePassword: true,
    });
    expect(JSON.stringify(response.body)).not.toContain(newPassword);
    expect(response.body).not.toHaveProperty('passwordHash');
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
    expect(stored.passwordHash).toContain('$argon2id$');
    expect(await passwords.verify(stored.passwordHash, newPassword)).toBe(true);
    expect(stored).toMatchObject({ failedLoginCount: 0, lockedUntil: null, mustChangePassword: true });
    expect(await prisma.authSession.count({ where: { userId: target.id, revokedAt: { not: null } } })).toBe(1);
    expect((await targetAgent.get('/api/auth/me')).status).toBe(401);
    expect((await request(app.getHttpServer()).post('/api/auth/login').send({ username: target.username, password })).status).toBe(401);
    const freshAgent = request.agent(app.getHttpServer());
    const firstLogin = await freshAgent.post('/api/auth/login').send({ username: target.username, password: newPassword });
    expect(firstLogin.status).toBe(200);
    expect(firstLogin.body.user.mustChangePassword).toBe(true);
    const finalPassword = 'PermanentUpdatedPassword92';
    expect((await freshAgent.post('/api/auth/change-password').set('Origin', origin)
      .send({ currentPassword: newPassword, newPassword: finalPassword })).status).toBe(200);
    const finalLogin = await request(app.getHttpServer()).post('/api/auth/login')
      .send({ username: target.username, password: finalPassword });
    expect(finalLogin.status).toBe(200);
    expect(finalLogin.body.user.mustChangePassword).toBe(false);
    const audit = await prisma.auditEvent.findFirstOrThrow({ where: { action: 'USER_PASSWORD_RESET', entityId: target.id } });
    expect(audit).toMatchObject({ actorUserId: authorized.user.id, result: 'SUCCESS',
      requestId: 'user-reset-1', metadata: { revokedSessionCount: 1 },
    });
    expect(JSON.stringify(audit.metadata)).not.toMatch(/password|secret|hash|token|credential/i);
    expect(JSON.stringify(audit.metadata)).not.toContain(newPassword);
  });

  it('rolls back password change and session revocation when audit fails', async () => {
    const authorized = await actor({ capabilities: ['USER_MANAGE', 'SYSTEM_ADMIN'] });
    const target = await prisma.user.create({ data: {
      username: 'reset-audit-failure',
      passwordHash: await passwords.hash(password),
      status: UserStatus.ACTIVE,
    } });
    const userAgent = request.agent(app.getHttpServer());
    expect((await userAgent.post('/api/auth/login').send({ username: target.username, password })).status).toBe(200);
    const original = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
    const service = new UsersService(prisma as never, passwords, { write: jest.fn().mockRejectedValue(new Error('audit unavailable')) } as never, {} as never);
    await expect(service.resetPassword(target.id, { newPassword: 'NewTemporaryPassword92' }, authorized.user.id, {}))
      .rejects.toThrow('audit unavailable');
    const after = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
    expect(after.passwordHash).toBe(original.passwordHash);
    expect(await prisma.authSession.count({ where: { userId: target.id, revokedAt: null } })).toBe(1);
    expect((await userAgent.get('/api/auth/me')).status).toBe(200);
    expect(await prisma.auditEvent.count({ where: { action: 'USER_PASSWORD_RESET' } })).toBe(0);
  });

});
