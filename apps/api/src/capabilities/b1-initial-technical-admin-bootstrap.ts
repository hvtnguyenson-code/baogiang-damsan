/**
 * P5-057 B1 — STAGED, OFFLINE-ONLY initial technical Admin bootstrap writer.
 *
 * NOT injectable, NOT registered in Nest, NOT exported via any CLI or route.
 * Requires independently pinned Ed25519 approving public key, valid detached
 * signature, rights fingerprint and a one-time SERIALIZABLE DB transaction.
 * Never assigns a capability grant, coordinate, projection or source to legacy.
 *
 * Executable production activation, approver key trust and release authorization
 * require independent school approval and are deliberately absent.
 */
import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto';
import { AuditResult, Prisma, PrismaClient, UserStatus } from '@prisma/client';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { PasswordService } from '../auth/password.service';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const sha256 = /^[0-9a-f]{64}$/;
const keyFormat = /^[A-Za-z0-9._:-]{8,128}$/;
const maxGrants = 10_000;
const initialCommandType = 'B1_INITIAL_TECHNICAL_ADMIN';

export interface B1InitialBootstrapInput {
  issuerUserId: string;    // real independent actor in DB, never inferred from Admin grants
  adminUserId: string;     // existing legacy Admin beneficiary
  requestKey: string;
  expectedRightsSha256: string;
  externalDecisionSha256: string; // document content hash, NOT a decision invented by this code
  approvedUntil: string;   // ISO date/time in the future
  signatureBase64: string; // independent Ed25519 approval of canonical payload
}
export interface B1InitialBootstrapTrust {
  approvedKeyPem: string;
  pinnedKeyDerSha256: string; // supplied by a *separate trusted operator config*, never the request
}
export interface B1InitialBootstrapReceipt {
  state: 'BOOTSTRAP_APPLIED';
  commandId: string;
  appointmentId: string;
  seatId: string;
  rightsFingerprintSha256: string;
  externalDecisionSha256: string;
  issuedAt: string;
  grantWrites: 0;
  coordinateWrites: 0;
  sourceWrites: 0;
}

function hash(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}
function fail(reason: string): never { throw new ConflictException(reason); }
function reject(reason: string): never { throw new ForbiddenException(reason); }

/** Public for test generation of a signed *synthetic* approval; no signer lives in the app. */
export function canonicalInitialBootstrapPayload(input: Omit<B1InitialBootstrapInput,'signatureBase64'>): string {
  return JSON.stringify([
    'B1_INITIAL_TECHNICAL_ADMIN_V1', input.issuerUserId, input.adminUserId,
    input.requestKey, input.expectedRightsSha256, input.externalDecisionSha256,
    input.approvedUntil,
  ]);
}

function authenticateApproval(input: B1InitialBootstrapInput, trust: B1InitialBootstrapTrust, now: Date): string {
  if (!uuid.test(input.issuerUserId || '') || !uuid.test(input.adminUserId || '') ||
      input.issuerUserId === input.adminUserId ||
      !keyFormat.test(input.requestKey || '') ||
      !sha256.test(input.expectedRightsSha256 || '') ||
      !sha256.test(input.externalDecisionSha256 || '') ||
      !sha256.test(trust.pinnedKeyDerSha256 || '') ||
      !/^[A-Za-z0-9+/]{86}==$/.test(input.signatureBase64 || '')) {
    reject('B1_INITIAL_BOOTSTRAP_INVALID_INPUT');
  }
  const deadline = new Date(input.approvedUntil);
  if (!Number.isFinite(deadline.getTime()) ||
      deadline.toISOString() !== input.approvedUntil ||
      deadline <= now || deadline.getTime() - now.getTime() > 86_400_000) {
    reject('B1_INITIAL_BOOTSTRAP_APPROVAL_EXPIRED_OR_UNBOUNDED');
  }
  let publicKey;
  try { publicKey = createPublicKey(trust.approvedKeyPem); }
  catch { reject('B1_INITIAL_BOOTSTRAP_TRUST_KEY_INVALID'); }
  if (publicKey.asymmetricKeyType !== 'ed25519') {
    reject('B1_INITIAL_BOOTSTRAP_TRUST_KEY_NOT_ED25519');
  }
  const pinned = hash(publicKey.export({ type: 'spki', format: 'der' }));
  if (pinned !== trust.pinnedKeyDerSha256) {
    reject('B1_INITIAL_BOOTSTRAP_TRUST_KEY_NOT_PINNED');
  }
  const payload = canonicalInitialBootstrapPayload(input);
  let valid = false;
  try {
    valid = verify(null, Buffer.from(payload), publicKey,
      Buffer.from(input.signatureBase64, 'base64'));
  } catch { valid = false; }
  if (!valid) reject('B1_INITIAL_BOOTSTRAP_SIGNATURE_INVALID');
  return hash(payload);
}

type GrantRow = {
  id: string; userId: string; capabilityKey: string; scopeType: string;
  scopeResourceId: string | null; validFrom: Date; validUntil: Date | null;
  grantedByUserId: string | null; coordinateId: string | null;
};
function rightsHash(grants: GrantRow[], includeLinkage = false): string {
  const normalized = grants.map((g) => ({
    id: g.id, userId: g.userId, capabilityKey: g.capabilityKey,
    scopeType: g.scopeType, scopeResourceId: g.scopeResourceId,
    validFrom: g.validFrom.toISOString(),
    validUntil: g.validUntil?.toISOString() ?? null,
    grantedByUserId: g.grantedByUserId,
    ...(includeLinkage ? { coordinateId: g.coordinateId } : {}),
  })).sort((a,b) => a.id.localeCompare(b.id));
  return hash(JSON.stringify(normalized));
}

type BootstrapCoreInput = Pick<B1InitialBootstrapInput, 'issuerUserId' | 'adminUserId' | 'requestKey' | 'expectedRightsSha256'>;
type SignedEvidence = { externalDecisionSha256: string; signerKeyFingerprintSha256: string };
type SessionEvidence = { confirmationSha256: string; grantLinkageFingerprintSha256: string; confirmationMethod: 'AUTHENTICATED_ACCOUNT' };
type BootstrapReceipt = B1InitialBootstrapReceipt | B1AuthenticatedBootstrapReceipt;

export interface B1AuthenticatedBootstrapReceipt extends Omit<B1InitialBootstrapReceipt, 'externalDecisionSha256'>, SessionEvidence {}

/** Private shared writer. No request-supplied verifier or evidence. */
async function applyBootstrap(
  prisma: PrismaClient, input: BootstrapCoreInput, digest: string,
  evidence: SignedEvidence | SessionEvidence,
  revalidate: (tx: Prisma.TransactionClient, at: Date) => Promise<void>,
): Promise<BootstrapReceipt> {
    const sessionMode = 'confirmationMethod' in evidence;
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL statement_timeout = '8000ms'`;
      // Freeze the inventory before the staged confirmation establishes its snapshot.
      if (sessionMode) {
        // One-time setup must never wait while holding locks required by an ordinary writer.
        await tx.$executeRaw`LOCK TABLE capability_definitions, capability_grants IN SHARE MODE NOWAIT`;
        const [lock] = await tx.$queryRaw<Array<{ locked: boolean }>>`SELECT pg_try_advisory_xact_lock(152075, 1) AS "locked"`;
        if (!lock?.locked) fail('B1_AUTHENTICATED_BOOTSTRAP_BUSY');
      } else {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(152075, 1)::text AS "locked"`;
      }
      let [clock] = await tx.$queryRaw<Array<{ at: Date }>>`SELECT transaction_timestamp() AS "at"`;
      if (!(clock?.at instanceof Date)) fail('B1_INITIAL_BOOTSTRAP_CLOCK_UNAVAILABLE');
      const ids = [input.issuerUserId, input.adminUserId].sort();
      await tx.$queryRaw`SELECT id FROM users
        WHERE id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
        ORDER BY id FOR UPDATE ${sessionMode ? Prisma.sql`NOWAIT` : Prisma.empty}`;
      const people = await tx.user.findMany({
        where: { id: { in: ids } },
        select: { id: true, status: true, mustChangePassword: true },
      });
      if (people.length !== 2 || people.some((p) =>
        p.status !== UserStatus.ACTIVE || p.mustChangePassword)) {
        reject('B1_INITIAL_BOOTSTRAP_USER_NOT_ELIGIBLE');
      }
      if (sessionMode) {
        [clock] = await tx.$queryRaw<Array<{ at: Date }>>`SELECT clock_timestamp() AS "at"`;
        if (!(clock?.at instanceof Date)) fail('B1_INITIAL_BOOTSTRAP_CLOCK_UNAVAILABLE');
      }
      await revalidate(tx, clock.at);
      const existing = await tx.accessCommand.findUnique({
        where: { actorUserId_commandType_requestKey: {
          actorUserId: input.issuerUserId,
          commandType: initialCommandType, requestKey: input.requestKey,
        } },
      });
      if (existing) {
        if (existing.fingerprint !== digest || existing.targetUserId !== input.adminUserId) {
          fail('B1_INITIAL_BOOTSTRAP_IDEMPOTENCY_CONFLICT');
        }
        const receipt = existing.result as unknown as BootstrapReceipt;
        if (receipt?.state !== 'BOOTSTRAP_APPLIED' || receipt.commandId !== existing.id ||
            sessionMode !== ('confirmationMethod' in receipt)) {
          fail('B1_INITIAL_BOOTSTRAP_RECEIPT_INVALID');
        }
        return receipt;
      }
      const [seatCount, appointmentCount, initialCommandCount] = await Promise.all([
        tx.authoritySeat.count({ where: { key: 'TECHNICAL_ACCOUNT_ADMIN' } }),
        tx.roleAppointment.count({ where: { templateKey: 'TECHNICAL_ACCOUNT_ADMIN' } }),
        tx.accessCommand.count({ where: { commandType: initialCommandType } }),
      ]);
      if (seatCount !== 0 || appointmentCount !== 0 || initialCommandCount !== 0) {
        fail('B1_INITIAL_BOOTSTRAP_ALREADY_ESTABLISHED');
      }
      const activeGrants = await tx.capabilityGrant.findMany({
        where: { revokedAt: null, validFrom: { lte: clock.at },
          OR: [{ validUntil: null }, { validUntil: { gt: clock.at } }] },
        select: {
          id: true, userId: true, capabilityKey: true, scopeType: true,
          scopeResourceId: true, validFrom: true, validUntil: true,
          grantedByUserId: true, coordinateId: true,
        },
        orderBy: { id: 'asc' }, take: maxGrants + 1,
      });
      if (activeGrants.length > maxGrants || rightsHash(activeGrants) !== input.expectedRightsSha256) {
        fail('B1_INITIAL_BOOTSTRAP_RIGHTS_SNAPSHOT_CHANGED');
      }
      if (sessionMode && rightsHash(activeGrants, true) !== evidence.grantLinkageFingerprintSha256) {
        fail('B1_INITIAL_BOOTSTRAP_LINKAGE_SNAPSHOT_CHANGED');
      }
      if (sessionMode) {
        const definitions = await tx.capabilityDefinition.findMany({ where: { key: { in: ['USER_MANAGE', 'CAPABILITY_GRANT'] } } });
        if (definitions.length !== 2 || definitions.some((d) => !d.isActive || !d.allowedScopeTypes.includes('SCHOOL_WIDE'))) {
          fail('B1_INITIAL_BOOTSTRAP_TECHNICAL_CATALOG_NOT_READY');
        }
      }
      const candidate = new Map<string, Set<string>>();
      for (const grant of activeGrants) {
        if (grant.scopeType === 'SCHOOL_WIDE' &&
            grant.scopeResourceId === null &&
            ['USER_MANAGE','CAPABILITY_GRANT'].includes(grant.capabilityKey)) {
          if (!candidate.has(grant.userId)) candidate.set(grant.userId,new Set());
          candidate.get(grant.userId)!.add(grant.capabilityKey);
        }
      }
      const eligibleCandidates = [...candidate].filter(([, keys]) =>
        keys.has('USER_MANAGE') && keys.has('CAPABILITY_GRANT'));
      if (eligibleCandidates.length !== 1 || eligibleCandidates[0][0] !== input.adminUserId) {
        fail('B1_INITIAL_BOOTSTRAP_UNIQUE_ADMIN_NOT_PROVEN');
      }
      const legacy = activeGrants.filter((g) => g.userId === input.adminUserId);
      if (legacy.length === 0 || legacy.some((g) => g.coordinateId !== null)) {
        fail('B1_INITIAL_BOOTSTRAP_LEGACY_RECONCILIATION_REQUIRED');
      }
      for (const key of ['USER_MANAGE','CAPABILITY_GRANT']) {
        if (legacy.filter((g) => g.capabilityKey === key &&
          g.scopeType === 'SCHOOL_WIDE' && g.scopeResourceId === null).length !== 1) {
          fail('B1_INITIAL_BOOTSTRAP_REQUIRED_GRANTS_NOT_UNIQUE');
        }
      }
      const commandId = randomUUID();
      const appointmentId = randomUUID();
      const seatId = randomUUID();
      const receipt: BootstrapReceipt = {
        state: 'BOOTSTRAP_APPLIED', commandId, appointmentId, seatId,
        rightsFingerprintSha256: input.expectedRightsSha256,
        ...(sessionMode ? evidence : { externalDecisionSha256: evidence.externalDecisionSha256 }),
        issuedAt: clock.at.toISOString(), grantWrites: 0, coordinateWrites: 0, sourceWrites: 0,
      };
      await tx.authoritySeat.create({ data: {
        id: seatId, key: 'TECHNICAL_ACCOUNT_ADMIN', policyVersion: 1n, enabled: true,
      } });
      const command = await tx.accessCommand.create({ data: {
        id: commandId, actorUserId: input.issuerUserId,
        targetUserId: input.adminUserId, commandType: initialCommandType,
        requestKey: input.requestKey, fingerprint: digest,
        effectiveAt: clock.at, result: receipt as unknown as Prisma.InputJsonValue,
      } });
      await tx.roleAppointment.create({ data: {
        id: appointmentId, userId: input.adminUserId, seatId, createdCommandId: command.id,
        templateKey: 'TECHNICAL_ACCOUNT_ADMIN',
        templateVersion: sessionMode ? 'WS1-B1-INITIAL-SESSION-v1' : 'WS1-B1-INITIAL-v1',
        templateSnapshot: {
          ...(sessionMode ? evidence : { decisionSha256: evidence.externalDecisionSha256, signerKeyFingerprintSha256: evidence.signerKeyFingerprintSha256 }),
          decisionPayloadFingerprintSha256: digest,
          rightsFingerprintSha256: input.expectedRightsSha256,
          preExistingLegacyGrantsUntouched: true,
        },
        validFrom: clock.at,
      } });
      await tx.authorizationState.upsert({
        where: { id: 'B1_GLOBAL' },
        create: { id: 'B1_GLOBAL', epoch: 1n, lastMutationAt: clock.at },
        update: { epoch: { increment: 1n }, lastMutationAt: clock.at },
      });
      await tx.auditEvent.create({ data: {
        actorUserId: input.issuerUserId,
        action: 'B1_INITIAL_TECHNICAL_ADMIN_BOOTSTRAP',
        entityType: 'AccessCommand', entityId: command.id, result: AuditResult.SUCCESS,
        metadata: { targetUserId: input.adminUserId,
          ...(sessionMode ? evidence : { decisionSha256: evidence.externalDecisionSha256, signerKeyFingerprintSha256: evidence.signerKeyFingerprintSha256 }),
          rightsFingerprintSha256: input.expectedRightsSha256,
          appointmentId, seatId, grantWrites: 0, sourceWrites: 0 },
      } });
      return receipt;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      maxWait: 4000, timeout: 20000 });
}

export class B1InitialTechnicalAdminBootstrap {
  constructor(private readonly prisma: PrismaClient, private readonly trust: B1InitialBootstrapTrust) {}
  async execute(input: B1InitialBootstrapInput): Promise<B1InitialBootstrapReceipt> {
    const digest = authenticateApproval(input, this.trust, new Date());
    const evidence = { externalDecisionSha256: input.externalDecisionSha256, signerKeyFingerprintSha256: this.trust.pinnedKeyDerSha256 };
    const receipt = await applyBootstrap(this.prisma, input, digest, evidence, async (_tx, at) => { authenticateApproval(input, this.trust, at); });
    if (!('externalDecisionSha256' in receipt)) fail('B1_INITIAL_BOOTSTRAP_RECEIPT_INVALID');
    return receipt;
  }
}

/** Staged alternative for isolated development only. The operator pins both
 * accounts and the reviewed snapshot outside any browser request. This class
 * is intentionally NOT registered in Nest, a CLI, or any production caller.
 * A separate policy decision is needed before exposing a real endpoint. */
export interface B1AuthenticatedBootstrapTrust {
  approverUserId: string;
  adminUserId: string;
  expectedRightsSha256: string;
  expectedLinkageSha256: string;
  approvedUntil: string;
  databaseIdentity: { database: string; schema: string; host: string; port: number };
}

export class B1AuthenticatedTechnicalAdminBootstrap {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly trust: Readonly<B1AuthenticatedBootstrapTrust>,
    private readonly passwords: Pick<PasswordService, 'verify'>,
  ) {}

  async execute(
    input: { requestKey: string; currentPassword: string; confirmed: true },
    // Future HTTP integration must take this from SessionAuthGuard, never body.
    actor: { userId: string; sessionId: string },
  ): Promise<B1AuthenticatedBootstrapReceipt> {
    if (process.env.NODE_ENV !== 'test') reject('B1_AUTHENTICATED_BOOTSTRAP_STAGED_ONLY');
    const trust = this.trust;
    const deadline = new Date(trust.approvedUntil);
    const validDeadline = (now: Date) => Number.isFinite(deadline.getTime()) &&
      deadline.toISOString() === trust.approvedUntil && deadline > now &&
      deadline.getTime() - now.getTime() <= 86_400_000;
    const validContext = uuid.test(trust.approverUserId) && uuid.test(trust.adminUserId) &&
      trust.approverUserId !== trust.adminUserId && actor.userId === trust.approverUserId &&
      uuid.test(actor.sessionId) && sha256.test(trust.expectedRightsSha256) &&
      sha256.test(trust.expectedLinkageSha256) && keyFormat.test(input.requestKey) &&
      input.confirmed === true && typeof input.currentPassword === 'string' &&
      input.currentPassword.length > 0 && input.currentPassword.length <= 1024;
    if (!validContext || !validDeadline(new Date())) reject('B1_AUTHENTICATED_BOOTSTRAP_CONFIRMATION_INVALID');
    const identity = trust.databaseIdentity;
    // GitHub service containers are reached via a loopback published port,
    // but PostgreSQL reports its private container IP in inet_server_addr().
    // Keep the test-only restriction and bind to the exact measured identity.
    const trustedCi = process.env.CI === 'true' && process.env.GITHUB_ACTIONS === 'true' &&
      process.env.GITHUB_REPOSITORY === 'hvtnguyenson-code/baogiang-damsan';
    let ciContainer = false;
    if (trustedCi && identity.database === 'baogiang_test' && identity.port === 5432 &&
        /^b1init_[0-9a-f]{32}$/.test(identity.schema)) {
      try {
        const url = new URL(process.env.TEST_DATABASE_URL ?? '');
        const parts = identity.host.split('.').map(Number);
        const privateIpv4 = /^\d{1,3}(\.\d{1,3}){3}$/.test(identity.host) &&
          parts.every((part) => part >= 0 && part <= 255) &&
          (parts[0] === 10 || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
            (parts[0] === 192 && parts[1] === 168));
        ciContainer = ['postgres:', 'postgresql:'].includes(url.protocol) &&
          ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
          url.pathname === '/baogiang_test' && (url.port || '5432') === '5432' && privateIpv4;
      } catch { /* invalid test URL stays denied */ }
    }
    if (!/^baogiang(?:_[a-z0-9]+)*_test$/i.test(identity.database) ||
        (!['127.0.0.1', '::1'].includes(identity.host) && !ciContainer) ||
        !identity.schema || !Number.isInteger(identity.port) || identity.port < 1 || identity.port > 65535) {
      reject('B1_AUTHENTICATED_BOOTSTRAP_TEST_DATABASE_REQUIRED');
    }
    const digest = hash(JSON.stringify([
      'B1_INITIAL_TECHNICAL_ADMIN_SESSION_V1', actor.userId, trust.adminUserId, input.requestKey,
      trust.expectedRightsSha256, trust.expectedLinkageSha256, trust.approvedUntil,
      identity.database, identity.schema, identity.host, identity.port,
    ]));
    const evidence: SessionEvidence = {
      confirmationMethod: 'AUTHENTICATED_ACCOUNT', confirmationSha256: digest,
      grantLinkageFingerprintSha256: trust.expectedLinkageSha256,
    };
    const receipt = await applyBootstrap(this.prisma, {
      issuerUserId: actor.userId, adminUserId: trust.adminUserId,
      requestKey: input.requestKey, expectedRightsSha256: trust.expectedRightsSha256,
    }, digest, evidence, async (tx) => {
      const [actual] = await tx.$queryRaw<Array<typeof identity>>`
        SELECT current_database()::text AS "database", current_schema()::text AS "schema",
          host(inet_server_addr()) AS "host", inet_server_port() AS "port"
      `;
      if (!actual || actual.database !== identity.database || actual.schema !== identity.schema ||
          actual.host !== identity.host || actual.port !== identity.port) {
        reject('B1_AUTHENTICATED_BOOTSTRAP_DATABASE_MISMATCH');
      }
      await tx.$queryRaw`SELECT id FROM auth_sessions WHERE id = ${actor.sessionId}::uuid FOR SHARE NOWAIT`;
      const session = await tx.authSession.findUnique({ where: { id: actor.sessionId },
        select: { userId: true, revokedAt: true, expiresAt: true, user: {
          select: { passwordHash: true, status: true, lockedUntil: true, mustChangePassword: true },
        } } });
      const now = new Date();
      if (!validDeadline(now) || !session || session.userId !== actor.userId ||
          session.revokedAt || session.expiresAt <= now || session.user.status !== UserStatus.ACTIVE ||
          session.user.mustChangePassword || (session.user.lockedUntil && session.user.lockedUntil > now) ||
          !(await this.passwords.verify(session.user.passwordHash, input.currentPassword))) {
        reject('B1_AUTHENTICATED_BOOTSTRAP_SESSION_OR_PASSWORD_INVALID');
      }
      // Authentication is independent, not an inference from a title or a grant.
      // Recheck deadline after password verification under the same locks.
      if (!validDeadline(new Date()) || session.expiresAt <= new Date()) {
        reject('B1_AUTHENTICATED_BOOTSTRAP_CONFIRMATION_EXPIRED');
      }
    }).catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError &&
          (error.code === 'P2034' || (error.code === 'P2010' && ['55P03', '40001', '40P01'].includes(String(error.meta?.code))))) {
        fail('B1_AUTHENTICATED_BOOTSTRAP_BUSY');
      }
      if (error instanceof Prisma.PrismaClientUnknownRequestError && /\b(?:55P03|40001|40P01)\b/u.test(error.message)) {
        fail('B1_AUTHENTICATED_BOOTSTRAP_BUSY');
      }
      throw error;
    });
    if (!('confirmationMethod' in receipt)) fail('B1_INITIAL_BOOTSTRAP_RECEIPT_INVALID');
    return receipt;
  }
}
