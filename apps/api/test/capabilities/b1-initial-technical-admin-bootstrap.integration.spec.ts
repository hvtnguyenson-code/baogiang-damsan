import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { PrismaClient, UserStatus } from '@prisma/client';
import {
  B1InitialTechnicalAdminBootstrap, B1InitialBootstrapInput,
  B1AuthenticatedTechnicalAdminBootstrap, B1AuthenticatedBootstrapTrust,
  canonicalInitialBootstrapPayload,
} from '../../src/capabilities/b1-initial-technical-admin-bootstrap';
import { resolveSafeTestDatabaseUrl } from '../helpers/test-database-safety';
import { PasswordService } from '../../src/auth/password.service';
import type { AppConfig } from '../../src/config/app.config';

const safeUrl = resolveSafeTestDatabaseUrl(process.env);
const integration = safeUrl ? describe : describe.skip;
const grantKeys = ['USER_MANAGE','CAPABILITY_GRANT',
  ...Array.from({ length: 7 }, (_, i) => `B1_BOOTSTRAP_LEGACY_${i}`)];

integration('B1 INITIAL technical Admin bootstrap: isolated, sign-verified, zero legacy grant mutations', () => {
  let schema: string;
  let owner: PrismaClient | null = null;
  let db: PrismaClient | null = null;
  let created = false;
  let archiveDirectory: string | null = null;
  const root = resolve(__dirname, '../../../..');
  const restoreRequested = process.env.B1_LOCAL_BACKUP_RESTORE_REHEARSAL === '1';

  function pgTool(tool: 'pg_dump' | 'pg_restore', args: string[]): void {
    if (!safeUrl || !restoreRequested || process.env.CI === 'true' ||
        process.env.BAOGIANG_ALLOW_DESTRUCTIVE_TEST_DB !== '1' ||
        !/^b1init_[0-9a-f]{32}$/.test(schema)) {
      throw new Error('B1_BACKUP_RESTORE_LOCAL_FIXTURE_REQUIRED');
    }
    const url = new URL(safeUrl);
    if (url.hostname !== '127.0.0.1' || url.pathname !== '/baogiang_test' ||
        !process.env.B1_TEST_PG_BIN) throw new Error('B1_BACKUP_RESTORE_WRONG_TARGET');
    const executable = resolve(process.env.B1_TEST_PG_BIN,
      process.platform === 'win32' ? tool + '.exe' : tool);
    const result = spawnSync(executable, [
      '--host=127.0.0.1', '--port=' + (url.port || '5432'),
      '--username=' + decodeURIComponent(url.username),
      '--dbname=baogiang_test', '--no-password', ...args,
    ], { cwd: root, timeout: 90_000, encoding: 'utf8',
      env: { ...process.env, PGPASSWORD: decodeURIComponent(url.password) },
      maxBuffer: 4 * 1024 * 1024 });
    if (result.status !== 0) throw new Error('B1_BACKUP_RESTORE_TOOL_FAILED_' + tool);
  }

  beforeEach(async () => {
    schema = `b1init_${randomUUID().replaceAll('-', '')}`;
    owner = null; db = null; created = false; archiveDirectory = null;
    // Shared certification already distinguishes trusted GitHub CI from explicit local opt-in.
    if (!safeUrl || process.env.NODE_ENV !== 'test') {
      throw new Error('B1_INITIAL_BOOTSTRAP_CERTIFIED_TEST_DATABASE_REQUIRED');
    }
    const url = new URL(safeUrl);
    if (!['localhost','127.0.0.1','::1'].includes(url.hostname) ||
        url.pathname !== '/baogiang_test') {
      throw new Error('B1_INITIAL_BOOTSTRAP_EXACT_TEST_DATABASE_REQUIRED');
    }
    owner = new PrismaClient({ datasources: { db: { url: safeUrl } } });
    await owner.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    created = true;
    url.searchParams.set('schema', schema);
    const isolated = url.toString();
    const migrated = spawnSync(process.execPath,
      [resolve(root,'node_modules/prisma/build/index.js'),'migrate','deploy',
        '--schema',resolve(root,'prisma/schema.prisma')],
      { cwd: root, env: { ...process.env, DATABASE_URL: isolated },
        encoding: 'utf8', timeout: 120_000, maxBuffer: 4 * 1024 * 1024 });
    if (migrated.status !== 0) throw new Error('B1_INITIAL_BOOTSTRAP_MIGRATION_FAILED');
    db = new PrismaClient({ datasources: { db: { url: isolated } } });
    await db.$connect();
  }, 150_000);

  afterEach(async () => {
    try {
      await db?.$disconnect();
      if (created && owner && /^b1init_[0-9a-f]{32}$/.test(schema)) {
        await owner.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      }
    } finally {
      await owner?.$disconnect();
      if (archiveDirectory) rmSync(archiveDirectory, { recursive: true, force: true });
    }
  }, 60_000);

  it('rejects forged/self approvals and stale grants, then creates one signed command & seat without changing 9 grants', async () => {
    if (!db) throw new Error('B1_INITIAL_BOOTSTRAP_TEST_DB_NOT_READY');
    const issuer = await db.user.create({ data: {
      username: `b1-issuer-${randomUUID()}`, passwordHash: 'synthetic-fixture',
      status: UserStatus.ACTIVE, mustChangePassword: false,
    } });
    const admin = await db.user.create({ data: {
      username: `b1-admin-${randomUUID()}`, passwordHash: 'synthetic-fixture',
      status: UserStatus.ACTIVE, mustChangePassword: false,
    } });
    for (const key of grantKeys) {
      await db.capabilityDefinition.create({ data: {
        key, description: 'Synthetic bootstrap', allowedScopeTypes: ['SCHOOL_WIDE'],
        isActive: true, isSystem: true,
      } });
      await db.capabilityGrant.create({ data: {
        userId: admin.id, capabilityKey: key, scopeType: 'SCHOOL_WIDE',
        validFrom: new Date(Date.now() - 60000), grantedByUserId: issuer.id,
      } });
    }
    const getGrants = () => db!.capabilityGrant.findMany({
      orderBy: { id: 'asc' },
      select: {
        id: true, userId: true, capabilityKey: true, scopeType: true,
        scopeResourceId: true, validFrom: true, validUntil: true,
        grantedByUserId: true, coordinateId: true, revokedAt: true,
      },
    });
    const before = await getGrants();
    expect(before).toHaveLength(9);
    expect(before.every((g) => g.revokedAt === null)).toBe(true);
    const rights = before.map(({ revokedAt: _revokedAt, coordinateId: _coordinateId, ...g }) => ({
      id:g.id,userId:g.userId,capabilityKey:g.capabilityKey,scopeType:g.scopeType,
      scopeResourceId:g.scopeResourceId,validFrom:g.validFrom.toISOString(),
      validUntil:g.validUntil?.toISOString() ?? null,
      grantedByUserId:g.grantedByUserId,
    })).sort((a,b)=>a.id.localeCompare(b.id));
    const rightsFingerprint = createHash('sha256')
      .update(JSON.stringify(rights)).digest('hex');

    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const trustedPublicKey = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const trust = {
      approvedKeyPem: trustedPublicKey,
      pinnedKeyDerSha256: createHash('sha256').update(publicKey.export({
        type: 'spki', format: 'der',
      })).digest('hex'),
    };
    const bootstrap = new B1InitialTechnicalAdminBootstrap(db, trust);
    const base = {
      issuerUserId: issuer.id, adminUserId: admin.id,
      requestKey: `b1-initial-${randomUUID()}`,
      expectedRightsSha256: rightsFingerprint,
      externalDecisionSha256: createHash('sha256').update('synthetic-human-decision-fixture')
        .digest('hex'),
      approvedUntil: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    };
    const approve = (values: typeof base): B1InitialBootstrapInput => ({
      ...values, signatureBase64: sign(null,
        Buffer.from(canonicalInitialBootstrapPayload(values)), privateKey).toString('base64'),
    });
    const signed = approve(base);
    await expect(bootstrap.execute({ ...signed, issuerUserId: admin.id }))
      .rejects.toThrow('B1_INITIAL_BOOTSTRAP_INVALID_INPUT');
    await expect(bootstrap.execute({ ...signed, signatureBase64: 'A'.repeat(86)+'==' }))
      .rejects.toThrow('B1_INITIAL_BOOTSTRAP_SIGNATURE_INVALID');
    await expect(new B1InitialTechnicalAdminBootstrap(db, {
      ...trust, pinnedKeyDerSha256:'f'.repeat(64),
    }).execute(signed)).rejects.toThrow('B1_INITIAL_BOOTSTRAP_TRUST_KEY_NOT_PINNED');
    await expect(bootstrap.execute(approve({ ...base,
      expectedRightsSha256: 'a'.repeat(64),
    }))).rejects.toThrow('B1_INITIAL_BOOTSTRAP_RIGHTS_SNAPSHOT_CHANGED');
    expect(await db.accessCommand.count()).toBe(0);
    expect(await db.roleAppointment.count()).toBe(0);
    expect(await db.authoritySeat.count()).toBe(0);
    expect(await getGrants()).toEqual(before);

    // PostgreSQL's GiST exclusion constraint rejects active duplicates even
    // before bootstrap; preserve this invariant in the real PG16/17 suite.
    await expect(db.capabilityGrant.create({ data: {
      userId: admin.id, capabilityKey: grantKeys[2], scopeType: 'SCHOOL_WIDE',
      validFrom: new Date(Date.now() - 60000), grantedByUserId: issuer.id,
    } })).rejects.toThrow('capability_grants_no_active_overlap');
    expect(await getGrants()).toEqual(before);
    const originalEpoch = await db.authorizationState.findUnique({ where: { id: 'B1_GLOBAL' } });
    const originalAuditCount = await db.auditEvent.count();
    let archivePath: string | undefined;
    let archiveHash: string | undefined;
    if (restoreRequested) {
      archiveDirectory = mkdtempSync(resolve(root, '.b1-restore-'));
      archivePath = resolve(archiveDirectory, 'fixture.dump');
      pgTool('pg_dump', ['--schema=' + schema, '--format=custom', '--file=' + archivePath]);
      archiveHash = createHash('sha256').update(readFileSync(archivePath)).digest('hex');
      expect(readFileSync(archivePath).length).toBeGreaterThan(0);
    }

    const receipt = await bootstrap.execute(signed);
    expect(receipt).toMatchObject({
      state: 'BOOTSTRAP_APPLIED', rightsFingerprintSha256: rightsFingerprint,
      grantWrites: 0, coordinateWrites: 0, sourceWrites: 0,
    });
    expect(await getGrants()).toEqual(before);
    expect(await db.authoritySeat.count({where:{key:'TECHNICAL_ACCOUNT_ADMIN'}})).toBe(1);
    expect(await db.roleAppointment.count({where:{
      userId:admin.id,templateKey:'TECHNICAL_ACCOUNT_ADMIN',
    }})).toBe(1);
    const command=await db.accessCommand.findUniqueOrThrow({where:{id:receipt.commandId}});
    expect(command.actorUserId).toBe(issuer.id);
    expect(command.targetUserId).toBe(admin.id);
    expect(command.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(await db.authorizationState.findUnique({where:{id:'B1_GLOBAL'}}))
      .toMatchObject({epoch:1n});
    expect(await bootstrap.execute(signed)).toEqual(receipt);
    expect(await db.accessCommand.count()).toBe(1);
    await expect(bootstrap.execute(approve({ ...base,
      externalDecisionSha256: 'c'.repeat(64),
    }))).rejects.toThrow('B1_INITIAL_BOOTSTRAP_IDEMPOTENCY_CONFLICT');
    await expect(bootstrap.execute(approve({ ...base,requestKey:`new-${randomUUID()}` })))
      .rejects.toThrow('B1_INITIAL_BOOTSTRAP_ALREADY_ESTABLISHED');
    expect(await getGrants()).toEqual(before);
    expect(await db.auditEvent.count()).toBe(originalAuditCount + 1);
    expect(await db.accessCoordinate.count()).toBe(0);
    expect(await db.grantSource.count()).toBe(0);

    if (restoreRequested) {
      if (!archivePath || !owner || !archiveHash || !safeUrl) throw new Error('B1_BACKUP_RESTORE_NOT_READY');
      expect(createHash('sha256').update(readFileSync(archivePath)).digest('hex')).toBe(archiveHash);
      await db.$disconnect();
      db = null;
      // Only the UUID schema created and dumped by this test can be dropped.
      if (!created || !/^b1init_[0-9a-f]{32}$/.test(schema)) {
        throw new Error('B1_BACKUP_RESTORE_REFUSE_DROP');
      }
      await owner.$executeRawUnsafe('DROP SCHEMA "' + schema + '" CASCADE');
      pgTool('pg_restore', ['--exit-on-error', '--single-transaction',
        '--no-owner', '--no-privileges', archivePath]);
      const restoredUrl = new URL(safeUrl);
      restoredUrl.searchParams.set('schema', schema);
      db = new PrismaClient({ datasources: { db: { url: restoredUrl.toString() } } });
      await db.$connect();
      expect(await getGrants()).toEqual(before);
      expect(await db.user.count()).toBe(2);
      expect(await db.accessCommand.count()).toBe(0);
      expect(await db.roleAppointment.count()).toBe(0);
      expect(await db.authoritySeat.count()).toBe(0);
      expect(await db.accessCoordinate.count()).toBe(0);
      expect(await db.grantSource.count()).toBe(0);
      expect(await db.auditEvent.count()).toBe(originalAuditCount);
      expect(await db.authorizationState.findUnique({ where: { id: 'B1_GLOBAL' } })).toEqual(originalEpoch);
      console.info('B1_LOCAL_BACKUP_RESTORE_VERIFIED: 9 identical legacy rows; original epoch, audit and zero B1 command/seat/source restored');
    }
  }, 300_000);

  it('staged account confirmation validates pinned independent identity, password, database and both fingerprints', async () => {
    if (!db) throw new Error('TEST_SCHEMA_NOT_READY');
    const passwords = new PasswordService({} as AppConfig);
    const password = 'Fixture-Independent-2026';
    const issuer = await db.user.create({ data: {
      username: 'fixture-principal', passwordHash: await passwords.hash(password),
      status: UserStatus.ACTIVE, mustChangePassword: false,
    } });
    const admin = await db.user.create({ data: {
      username: 'fixture-admin', passwordHash: await passwords.hash('Fixture-Admin-2026'),
      status: UserStatus.ACTIVE, mustChangePassword: false,
    } });
    for (const key of grantKeys) {
      await db.capabilityDefinition.create({ data: { key, description: 'Fixture', allowedScopeTypes: ['SCHOOL_WIDE'] } });
      await db.capabilityGrant.create({ data: {
        userId: admin.id, capabilityKey: key, scopeType: 'SCHOOL_WIDE',
        validFrom: new Date(Date.now() - 60_000), grantedByUserId: issuer.id,
      } });
    }
    const session = await db.authSession.create({ data: {
      userId: issuer.id, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 600_000),
    } });
    const otherSession = await db.authSession.create({ data: {
      userId: admin.id, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 600_000),
    } });
    const before = await db.capabilityGrant.findMany({ orderBy: { id: 'asc' } });
    const rights = before.map((g) => ({
      id: g.id, userId: g.userId, capabilityKey: g.capabilityKey,
      scopeType: g.scopeType, scopeResourceId: g.scopeResourceId,
      validFrom: g.validFrom.toISOString(), validUntil: g.validUntil?.toISOString() ?? null,
      grantedByUserId: g.grantedByUserId,
    })).sort((a,b) => a.id.localeCompare(b.id));
    const [databaseIdentity] = await db.$queryRaw<Array<B1AuthenticatedBootstrapTrust['databaseIdentity']>>`
      SELECT current_database()::text AS "database", current_schema()::text AS "schema",
        host(inet_server_addr()) AS "host", inet_server_port() AS "port"
    `;
    const trust: B1AuthenticatedBootstrapTrust = {
      approverUserId: issuer.id, adminUserId: admin.id,
      expectedRightsSha256: createHash('sha256').update(JSON.stringify(rights)).digest('hex'),
      expectedLinkageSha256: createHash('sha256').update(JSON.stringify(rights.map((g) => ({ ...g, coordinateId: null })))).digest('hex'),
      approvedUntil: new Date(Date.now() + 600_000).toISOString(), databaseIdentity,
    };
    const actor = { userId: issuer.id, sessionId: session.id };
    const input = { requestKey: 'session-fixture-' + randomUUID(), currentPassword: password, confirmed: true as const };
    const create = (overrides: Partial<B1AuthenticatedBootstrapTrust> = {}) =>
      new B1AuthenticatedTechnicalAdminBootstrap(db!, { ...trust, ...overrides }, passwords);
    const service = create();
    await expect(service.execute(input, { userId: admin.id, sessionId: otherSession.id })).rejects.toThrow('CONFIRMATION_INVALID');
    await expect(create({ approverUserId: admin.id }).execute(input, { userId: admin.id, sessionId: otherSession.id })).rejects.toThrow('CONFIRMATION_INVALID');
    await expect(service.execute(input, { ...actor, sessionId: otherSession.id })).rejects.toThrow('SESSION_OR_PASSWORD_INVALID');
    await expect(service.execute({ ...input, currentPassword: 'wrong-password' }, actor)).rejects.toThrow('SESSION_OR_PASSWORD_INVALID');
    await expect(create({ approvedUntil: new Date(Date.now() - 1000).toISOString() }).execute(input, actor)).rejects.toThrow('CONFIRMATION_INVALID');
    await expect(create({ databaseIdentity: { ...databaseIdentity, port: databaseIdentity.port + 1 } }).execute(input, actor)).rejects.toThrow(/DATABASE_MISMATCH|TEST_DATABASE_REQUIRED/);
    await expect(create({ expectedRightsSha256: 'a'.repeat(64) }).execute(input, actor)).rejects.toThrow('RIGHTS_SNAPSHOT_CHANGED');
    await expect(create({ expectedLinkageSha256: 'b'.repeat(64) }).execute(input, actor)).rejects.toThrow('LINKAGE_SNAPSHOT_CHANGED');
    await db.authSession.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
    await expect(service.execute(input, actor)).rejects.toThrow('SESSION_OR_PASSWORD_INVALID');
    await db.authSession.update({ where: { id: session.id }, data: { revokedAt: null } });
    await db.capabilityDefinition.update({ where: { key: 'USER_MANAGE' }, data: { isActive: false } });
    await expect(service.execute(input, actor)).rejects.toThrow('TECHNICAL_CATALOG_NOT_READY');
    await db.capabilityDefinition.update({ where: { key: 'USER_MANAGE' }, data: { isActive: true } });
    expect(await db.accessCommand.count()).toBe(0);
    expect(await db.authoritySeat.count()).toBe(0);
    expect(await db.capabilityGrant.findMany({ orderBy: { id: 'asc' } })).toEqual(before);
    // An ordinary writer may hold a user row before inserting a grant.
    // The bootstrap must fail fast rather than hold the grant table and wait.
    let locked!: () => void;
    let release!: () => void;
    const acquired = new Promise<void>((resolve) => { locked = resolve; });
    const proceed = new Promise<void>((resolve) => { release = resolve; });
    const ordinaryWriter = db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${admin.id}::uuid FOR UPDATE`;
      locked();
      await proceed;
      // Exercise the ordinary grant writer's lock order without changing rights.
      await tx.$executeRaw`LOCK TABLE capability_grants IN ROW EXCLUSIVE MODE NOWAIT`;
    }, { timeout: 15000 });
    try {
      await Promise.race([acquired, ordinaryWriter.then(() => { throw new Error('fixture barrier not reached'); })]);
      await expect(service.execute(input, actor)).rejects.toThrow('B1_AUTHENTICATED_BOOTSTRAP_BUSY');
      expect(await db.accessCommand.count()).toBe(0);
      expect(await db.authoritySeat.count()).toBe(0);
    } finally {
      release();
      await ordinaryWriter;
    }
    expect(await db.capabilityGrant.findMany({ orderBy: { id: 'asc' } })).toEqual(before);
    const receipt = await service.execute(input, actor);
    expect(receipt).toMatchObject({
      state: 'BOOTSTRAP_APPLIED', confirmationMethod: 'AUTHENTICATED_ACCOUNT',
      rightsFingerprintSha256: trust.expectedRightsSha256, grantLinkageFingerprintSha256: trust.expectedLinkageSha256,
      grantWrites: 0, coordinateWrites: 0, sourceWrites: 0,
    });
    expect(receipt).not.toHaveProperty('externalDecisionSha256');
    expect(await service.execute(input, actor)).toEqual(receipt);
    await expect(service.execute({ ...input, requestKey: 'new-' + randomUUID() }, actor)).rejects.toThrow('ALREADY_ESTABLISHED');
    expect(await db.capabilityGrant.findMany({ orderBy: { id: 'asc' } })).toEqual(before);
    expect(await db.accessCoordinate.count()).toBe(0);
    expect(await db.grantSource.count()).toBe(0);
    expect(await db.accessCommand.count()).toBe(1);
    expect(await db.roleAppointment.count({ where: { userId: admin.id, templateKey: 'TECHNICAL_ACCOUNT_ADMIN' } })).toBe(1);
    const audit = await db.auditEvent.findFirstOrThrow({ where: { entityId: receipt.commandId } });
    expect(audit.actorUserId).toBe(issuer.id);
    expect(JSON.stringify(audit.metadata)).not.toContain(password);
    expect(JSON.stringify(audit.metadata)).not.toContain(session.tokenHash);
  }, 60_000);
});
