import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AuditResult, BusinessPolicyVersion, Prisma } from '@prisma/client';
import {
  BusinessConfigurationResource,
  BusinessPolicyAcademicYearOptionListResponse,
  BusinessPolicyAllowedAction,
  BusinessPolicyResolution,
  BusinessPolicyVersionRecord,
  CivilDateString,
  WorkloadAdjustmentAdditionalDutyOptionListResponse,
} from '@baogiang/contracts';

import { createHash } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { RequestMeta } from '../auth/auth.types';
import { formatCivilDate, hcmCivilDate, isCivilDate } from '../common/validation/civil-date';
import { PrismaService } from '../prisma/prisma.service';

import {
  BUSINESS_POLICY_REGISTRY,
  BusinessPolicyFamilyDefinition,
  currentValidator,
  familyFor,
  validateResource,
  validatorForVersion,
} from './business-policy-registry';
import {
  CreateBusinessPolicyDraftDto,
  EditBusinessPolicyDraftDto,
  LifecycleBusinessPolicyDto,
  ListBusinessPolicyAcademicYearOptionsDto,
  ListWorkloadAdjustmentAdditionalDutyOptionsDto,
  SupersedeScheduledAuthorityDto,
} from './dto';

const conflict = () => new ConflictException('BUSINESS_POLICY_CONFLICT');
type Db = Prisma.TransactionClient | PrismaService;

@Injectable()
export class BusinessConfigurationService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, @Inject(BUSINESS_POLICY_REGISTRY) private readonly families: readonly BusinessPolicyFamilyDefinition[]) {}
  familiesList() { return this.families.map(({ validators: _validators, ...family }) => family); }

  async academicYearOptions(
    query: ListBusinessPolicyAcademicYearOptionsDto,
  ): Promise<BusinessPolicyAcademicYearOptionListResponse> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const [items, total] = await this.prisma.$transaction([
      this.prisma.academicYear.findMany({
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: { id: true, code: true, name: true },
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.academicYear.count(),
    ]);
    return {
      items,
      page,
      pageSize,
      total,
    };
  }

  async workloadAdjustmentAdditionalDutyOptions(
    query?: ListWorkloadAdjustmentAdditionalDutyOptionsDto,
  ): Promise<WorkloadAdjustmentAdditionalDutyOptionListResponse> {
    const page = query?.page ?? 1;
    const pageSize = Math.min(100, Math.max(1, query?.pageSize ?? 20));
    const q = query?.q?.trim();

    const where: Prisma.AdditionalDutyDefinitionWhereInput = q
      ? {
          OR: [
            { code: { contains: q, mode: 'insensitive' } },
            { name: { contains: q, mode: 'insensitive' } },
          ],
        }
      : {};

    const [items, total] = await this.prisma.$transaction([
      this.prisma.additionalDutyDefinition.findMany({
        where,
        select: {
          id: true,
          code: true,
          name: true,
          isActive: true,
        },
        orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.additionalDutyDefinition.count({ where }),
    ]);

    return {
      items,
      page,
      pageSize,
      total,
    };
  }

  async list(page = 1, pageSize = 25) {
    const actionEvaluationCivilDate = this.businessCivilDate() as CivilDateString;
    const [items, total] = await this.prisma.$transaction([
      this.prisma.businessPolicyStream.findMany({ include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } }, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.businessPolicyStream.count(),
    ]);
    return {
      items: items.map((stream) => ({
        id: stream.id,
        familyKey: stream.familyKey,
        resourceKind: stream.resourceKind,
        academicYearId: stream.academicYearId,
        createdAt: stream.createdAt.toISOString(),
        updatedAt: stream.updatedAt.toISOString(),
        versions: stream.versions.map((version) => this.versionRecord(stream.familyKey, version, actionEvaluationCivilDate)),
      })),
      page,
      pageSize,
      total,
    };
  }

  async get(streamId: string) {
    const actionEvaluationCivilDate = this.businessCivilDate() as CivilDateString;
    const stream = await this.prisma.businessPolicyStream.findUnique({ where: { id: streamId }, include: { versions: { orderBy: { versionNumber: 'asc' } } } });
    if (!stream) throw new NotFoundException('Không tìm thấy policy stream.');
    return {
      id: stream.id,
      familyKey: stream.familyKey,
      resourceKind: stream.resourceKind,
      academicYearId: stream.academicYearId,
      createdAt: stream.createdAt.toISOString(),
      updatedAt: stream.updatedAt.toISOString(),
      versions: stream.versions.map((version) => this.versionRecord(stream.familyKey, version, actionEvaluationCivilDate)),
    };
  }

  /** A school operator saves a complete configuration in one step. Published
   * versions remain immutable except for closing their effective interval. */
  async saveWorkloadConfiguration(dto: import('./dto').SaveWorkloadConfigurationDto, actor: string, meta: RequestMeta) {
    return this.mutate(actor, dto.commandId, { action: 'SAVE_WORKLOAD_CONFIGURATION', ...dto }, async tx => {
      const family = this.family('WORKLOAD_ADJUSTMENT');
      if (!family.publicationEnabled) throw new BadRequestException('POLICY_FAMILY_PUBLICATION_DISABLED');
      const resource = { kind: 'ACADEMIC_YEAR' as const, academicYearId: dto.academicYearId };
      validateResource(family, resource);
      const validator = currentValidator(family);
      const payload = validator.validate(dto.payload);
      const { from } = this.dates(dto.effectiveFrom);
      const calendar = await this.requireActiveCalendar(tx, dto.academicYearId);
      if (from < this.format(calendar.startDate) || from > this.format(calendar.endDate)) {
        throw new BadRequestException('Ngày áp dụng phải nằm trong năm học.');
      }
      const dutyIds = [...new Set((payload.rules as { source: { kind: string; dutyDefinitionId?: string } }[])
        .filter(r => r.source.kind === 'ADDITIONAL_DUTY').map(r => r.source.dutyDefinitionId!))];
      if (dutyIds.length && await tx.additionalDutyDefinition.count({ where: { id: { in: dutyIds } } }) !== dutyIds.length) {
        throw new BadRequestException('DUTY_DEFINITION_NOT_FOUND');
      }
      let stream = await tx.businessPolicyStream.findFirst({ where: { familyKey: family.key, resourceKind: resource.kind, academicYearId: dto.academicYearId } });
      if (!stream) stream = await tx.businessPolicyStream.create({ data: { familyKey: family.key, resourceKind: resource.kind, academicYearId: dto.academicYearId } });
      const latest = await tx.businessPolicyVersion.findFirst({ where: { streamId: stream.id, status: 'PUBLISHED' },
        orderBy: [{ effectiveFrom: 'desc' }, { versionNumber: 'desc' }] });
      if ((latest?.id ?? null) !== dto.expectedVersionId) throw conflict();
      if (latest) {
        if (from <= this.businessDate() || from <= this.format(latest.effectiveFrom)) {
          throw new BadRequestException('Cấu hình mới phải áp dụng từ ngày sau ngày hiện tại và sau ngày bắt đầu cấu hình cũ.');
        }
        if (latest.effectiveUntil === null) {
          const changed = await tx.businessPolicyVersion.updateMany({ where: { id: latest.id, status: 'PUBLISHED', effectiveUntil: null },
            data: { effectiveUntil: this.date(this.previousDate(from)) } });
          if (changed.count !== 1) throw conflict();
        } else if (from <= this.format(latest.effectiveUntil)) throw conflict();
      }
      const nextNumber = (await tx.businessPolicyVersion.aggregate({ where: { streamId: stream.id }, _max: { versionNumber: true } }))._max.versionNumber ?? 0;
      const version = await tx.businessPolicyVersion.create({ data: {
        streamId: stream.id, versionNumber: nextNumber + 1, status: 'PUBLISHED',
        validatorVersion: validator.version, payload: payload as Prisma.InputJsonValue,
        effectiveFrom: this.date(from), createdByUserId: actor, publishedByUserId: actor, publishedAt: new Date(),
        ...(latest && latest.effectiveUntil === null ? { replacesVersionId: latest.id } : {}),
      } });
      await this.successAudit(tx, actor, meta, 'WORKLOAD_CONFIGURATION_SAVED', version.id, {
        academicYearId: dto.academicYearId, effectiveFrom: from, previousVersionId: latest?.id ?? null,
        validatorVersion: validator.version, commandId: dto.commandId,
      });
      return { outcome: 'PUBLISHED', streamId: stream.id, versionId: version.id };
    });
  }

  async getWorkloadConfiguration(academicYearId: string) {
    const stream = await this.prisma.businessPolicyStream.findFirst({ where: { familyKey: 'WORKLOAD_ADJUSTMENT', resourceKind: 'ACADEMIC_YEAR', academicYearId } });
    const latest = stream ? await this.prisma.businessPolicyVersion.findFirst({ where: { streamId: stream.id, status: 'PUBLISHED' },
      orderBy: [{ effectiveFrom: 'desc' }, { versionNumber: 'desc' }] }) : null;
    const businessDate = this.businessDate();
    if (!isCivilDate(businessDate)) throw new BadRequestException('INVALID_EFFECTIVE_DATE');
    return { businessDate, version: latest ? this.versionRecord('WORKLOAD_ADJUSTMENT', latest, businessDate) : null };
  }

  async createDraft(dto: CreateBusinessPolicyDraftDto, actor: string, meta: RequestMeta) {
    return this.mutate(actor, dto.commandId, dto, async (tx) => {
      const family = this.family(dto.family);
      if (family.key === 'OPERATIONAL_START' && dto.effectiveUntil !== undefined) {
        throw new BadRequestException('OPERATIONAL_START_EFFECTIVE_UNTIL_FORBIDDEN');
      }
      const resource = this.resource(dto.resource);
      validateResource(family, resource);
      const validator = currentValidator(family);
      const payload = validator.validate(dto.payload);
      const dates = this.dates(dto.effectiveFrom, dto.effectiveUntil);
      if (resource.kind === 'ACADEMIC_YEAR' && !await tx.academicYear.findUnique({ where: { id: resource.academicYearId }, select: { id: true } })) throw new BadRequestException('INVALID_POLICY_RESOURCE');
      let stream = await tx.businessPolicyStream.findFirst({ where: { familyKey: family.key, resourceKind: resource.kind, academicYearId: resource.kind === 'ACADEMIC_YEAR' ? resource.academicYearId : null } });
      if (!stream) stream = await tx.businessPolicyStream.create({ data: { familyKey: family.key, resourceKind: resource.kind, academicYearId: resource.kind === 'ACADEMIC_YEAR' ? resource.academicYearId : null } });
      const last = await tx.businessPolicyVersion.aggregate({ where: { streamId: stream.id }, _max: { versionNumber: true } });
      const version = await tx.businessPolicyVersion.create({
        data: {
          streamId: stream.id,
          versionNumber: (last._max.versionNumber ?? 0) + 1,
          payload: payload as Prisma.InputJsonValue,
          validatorVersion: validator.version,
          effectiveFrom: this.date(dates.from),
          effectiveUntil: dates.until ? this.date(dates.until) : null,
          createdByUserId: actor,
        },
      });
      await this.successAudit(tx, actor, meta, 'BUSINESS_POLICY_DRAFT_CREATED', version.id, {
        family: family.key,
        resource,
        versionId: version.id,
        effectiveFrom: dates.from,
        effectiveUntil: dates.until,
        validatorVersion: validator.version,
        commandId: dto.commandId,
        payloadFingerprint: this.fingerprint(payload),
      });
      return { outcome: 'CREATED', streamId: stream.id, versionId: version.id };
    });
  }

  async editDraft(id: string, dto: EditBusinessPolicyDraftDto, actor: string, meta: RequestMeta) {
    return this.mutate(actor, dto.commandId, dto, async (tx) => {
      const current = await tx.businessPolicyVersion.findUnique({ where: { id }, include: { stream: true } });
      if (!current) throw new NotFoundException('Không tìm thấy policy version.');
      if (current.status !== 'DRAFT' || current.draftRevision !== dto.expectedRevision) throw conflict();
      const family = this.family(current.stream.familyKey);
      const validator = validatorForVersion(family, current.validatorVersion);
      if (!validator) throw new BadRequestException('POLICY_CORRUPT');
      const payload = validator.validate(dto.payload);
      const updated = await tx.businessPolicyVersion.updateMany({
        where: { id, status: 'DRAFT', draftRevision: dto.expectedRevision },
        data: { payload: payload as Prisma.InputJsonValue, draftRevision: { increment: 1 } },
      });
      if (updated.count !== 1) throw conflict();
      const resultingRevision = current.draftRevision + 1;
      await this.successAudit(tx, actor, meta, 'BUSINESS_POLICY_DRAFT_EDITED', id, {
        family: family.key,
        resource: this.streamResource(current.stream),
        versionId: id,
        effectiveFrom: this.format(current.effectiveFrom),
        effectiveUntil: current.effectiveUntil ? this.format(current.effectiveUntil) : null,
        validatorVersion: current.validatorVersion,
        commandId: dto.commandId,
        payloadFingerprint: this.fingerprint(payload),
        draftRevision: resultingRevision,
      });
      return { outcome: 'UPDATED', versionId: id };
    });
  }

  async publish(id: string, dto: LifecycleBusinessPolicyDto, actor: string, meta: RequestMeta) {
    return this.mutate(actor, dto.commandId, dto, async (tx) => {
      const row = await tx.businessPolicyVersion.findUnique({ where: { id }, include: { stream: true } });
      if (!row) throw new NotFoundException('Không tìm thấy policy version.');
      const family = this.family(row.stream.familyKey);
      if (!family.publicationEnabled) throw new BadRequestException('POLICY_FAMILY_PUBLICATION_DISABLED');
      const resource = this.streamResource(row.stream);
      validateResource(family, resource);
      const validator = validatorForVersion(family, row.validatorVersion);
      if (!validator) throw new BadRequestException('POLICY_CORRUPT');
      const validatedPayload = validator.validate(row.payload);
      if (row.status !== 'DRAFT') throw conflict();
      if (family.key === 'OPERATIONAL_START') {
        if (row.effectiveUntil !== null) {
          throw new BadRequestException('OPERATIONAL_START_EFFECTIVE_UNTIL_FORBIDDEN');
        }
        if (resource.kind !== 'ACADEMIC_YEAR') throw new BadRequestException('INVALID_POLICY_RESOURCE');
        const calendar = await this.requireActiveCalendar(tx, resource.academicYearId);
        const payload = validatedPayload as { operationalStartDate: string };
        const calStart = formatCivilDate(calendar.startDate);
        const calEnd = formatCivilDate(calendar.endDate);
        if (payload.operationalStartDate < calStart || payload.operationalStartDate > calEnd) {
          throw new BadRequestException('OPERATIONAL_START_DATE_OUTSIDE_CALENDAR');
        }
        const effectiveFrom = this.format(row.effectiveFrom);
        if (effectiveFrom > payload.operationalStartDate) {
          throw new BadRequestException('OPERATIONAL_START_INITIAL_PUBLICATION_INVALID');
        }
        const priorAuthorityCount = await tx.businessPolicyVersion.count({
          where: {
            streamId: row.streamId,
            id: { not: row.id },
            status: { in: ['PUBLISHED', 'REVERSED', 'SUPERSEDED_BEFORE_EFFECTIVE'] },
          },
        });
        if (priorAuthorityCount > 0) {
          throw new BadRequestException('OPERATIONAL_START_DIRECT_PUBLISH_AFTER_AUTHORITY_FORBIDDEN');
        }
      }
      const updated = await tx.businessPolicyVersion.updateMany({

        where: { id, status: 'DRAFT' },
        data: { status: 'PUBLISHED', publishedByUserId: actor, publishedAt: new Date() },
      });
      if (updated.count !== 1) throw conflict();
      await this.successAudit(tx, actor, meta, 'BUSINESS_POLICY_PUBLISHED', id, {
        family: family.key,
        resource,
        versionId: id,
        effectiveFrom: this.format(row.effectiveFrom),
        effectiveUntil: row.effectiveUntil ? this.format(row.effectiveUntil) : null,
        validatorVersion: row.validatorVersion,
        commandId: dto.commandId,
      });
      return { outcome: 'PUBLISHED', versionId: id };
    });
  }

  async replace(id: string, dto: LifecycleBusinessPolicyDto, actor: string, meta: RequestMeta) {
    return this.mutate(actor, dto.commandId, dto, async (tx) => {
      const source = await tx.businessPolicyVersion.findUnique({ where: { id }, include: { stream: true } });
      if (!source || source.status !== 'PUBLISHED' || source.effectiveUntil !== null) throw conflict();
      const family = this.family(source.stream.familyKey);
      if (!family.publicationEnabled || !dto.effectiveFrom || !dto.payload) throw new BadRequestException('INVALID_POLICY_REPLACEMENT');
      const businessDate = this.businessDate();
      const from = this.dates(dto.effectiveFrom).from;
      const sourceFrom = this.format(source.effectiveFrom);
      if (from <= businessDate || from <= sourceFrom) throw new BadRequestException('INVALID_POLICY_REPLACEMENT');
      const validator = currentValidator(family);
      const payload = validator.validate(dto.payload);

      if (family.key === 'OPERATIONAL_START') {
        if (businessDate < sourceFrom) {
          throw new BadRequestException('INVALID_POLICY_REPLACEMENT');
        }
        const sourceValidator = validatorForVersion(family, source.validatorVersion);
        if (!sourceValidator) throw new BadRequestException('POLICY_CORRUPT');
        let currentPayload: unknown;
        try {
          currentPayload = sourceValidator.validate(source.payload);
        } catch {
          throw new BadRequestException('POLICY_CORRUPT');
        }
        const currentOperationalStartDate = (currentPayload as { operationalStartDate?: unknown })?.operationalStartDate;
        if (typeof currentOperationalStartDate !== 'string' || !isCivilDate(currentOperationalStartDate)) {
          throw new BadRequestException('POLICY_CORRUPT');
        }
        if (businessDate >= currentOperationalStartDate) {
          throw new BadRequestException('OPERATIONAL_START_REPLACE_AFTER_BOUNDARY_FORBIDDEN');
        }
        const newOperationalStartDate = (payload as { operationalStartDate: string }).operationalStartDate;
        if (newOperationalStartDate <= businessDate) {
          throw new BadRequestException('INVALID_POLICY_REPLACEMENT');
        }
        if (from > currentOperationalStartDate || from > newOperationalStartDate) {
          throw new BadRequestException('OPERATIONAL_START_REPLACEMENT_EFFECTIVITY_AFTER_BOUNDARY_FORBIDDEN');
        }
        const resource = this.streamResource(source.stream);
        if (resource.kind !== 'ACADEMIC_YEAR') {
          throw new BadRequestException('INVALID_POLICY_RESOURCE');
        }
        const calendar = await this.requireActiveCalendar(tx, resource.academicYearId);
        const calStart = formatCivilDate(calendar.startDate);
        const calEnd = formatCivilDate(calendar.endDate);
        if (newOperationalStartDate < calStart || newOperationalStartDate > calEnd) {
          throw new BadRequestException('OPERATIONAL_START_DATE_OUTSIDE_CALENDAR');
        }
      }

      const nextNumber = (await tx.businessPolicyVersion.aggregate({ where: { streamId: source.streamId }, _max: { versionNumber: true } }))._max.versionNumber! + 1;
      const previousUntil = this.previousDate(from);
      const close = await tx.businessPolicyVersion.updateMany({ where: { id, status: 'PUBLISHED', effectiveUntil: null }, data: { effectiveUntil: this.date(previousUntil) } });
      if (close.count !== 1) throw conflict();
      const replacement = await tx.businessPolicyVersion.create({
        data: {
          streamId: source.streamId,
          versionNumber: nextNumber,
          status: 'PUBLISHED',
          payload: payload as Prisma.InputJsonValue,
          validatorVersion: validator.version,
          effectiveFrom: this.date(from),
          effectiveUntil: null,
          createdByUserId: actor,
          publishedByUserId: actor,
          publishedAt: new Date(),
          replacesVersionId: source.id,
        },
      });
      await this.successAudit(tx, actor, meta, 'BUSINESS_POLICY_REPLACED', source.id, {
        family: family.key,
        resource: this.streamResource(source.stream),
        sourceVersionId: source.id,
        replacementVersionId: replacement.id,
        sourceEffectiveFrom: this.format(source.effectiveFrom),
        sourceEffectiveUntilBefore: null,
        sourceEffectiveUntilAfter: previousUntil,
        replacementEffectiveFrom: from,
        replacementEffectiveUntil: null,
        validatorVersion: validator.version,
        replacesVersionId: source.id,
        commandId: dto.commandId,
        payloadFingerprint: this.fingerprint(payload),
      });
      return { outcome: 'REPLACED', versionId: replacement.id };
    });
  }

  async supersedeScheduledAuthority(id: string, dto: SupersedeScheduledAuthorityDto, actor: string, meta: RequestMeta) {
    const normalizedReason = dto.reason?.trim() || null;
    const semanticRequest = {
      operation: 'SUPERSEDE_SCHEDULED_AUTHORITY',
      commandId: dto.commandId,
      sourceVersionId: id,
      payload: dto.payload,
      reason: normalizedReason,
    };
    return this.mutate(actor, dto.commandId, semanticRequest, async (tx) => {
      const source = await tx.businessPolicyVersion.findUnique({ where: { id }, include: { stream: true } });
      if (!source) throw new NotFoundException('Không tìm thấy policy version.');
      if (source.stream.familyKey !== 'OPERATIONAL_START' || source.stream.resourceKind !== 'ACADEMIC_YEAR' || !source.stream.academicYearId) {
        throw new BadRequestException('INVALID_POLICY_RESOURCE');
      }
      if (source.status !== 'PUBLISHED' || source.effectiveUntil !== null) throw conflict();

      const businessDate = this.businessCivilDate();
      const sourceEffectiveFrom = this.format(source.effectiveFrom);
      if (businessDate >= sourceEffectiveFrom) {
        throw new BadRequestException('OPERATIONAL_START_SCHEDULED_SUPERSESSION_TOO_LATE');
      }

      const family = this.family(source.stream.familyKey);
      const sourceValidator = validatorForVersion(family, source.validatorVersion);
      if (!sourceValidator) throw new ConflictException('POLICY_CORRUPT');
      let currentPayload: { operationalStartDate: string };
      try {
        currentPayload = sourceValidator.validate(source.payload) as { operationalStartDate: string };
      } catch {
        throw new ConflictException('POLICY_CORRUPT');
      }
      if (!isCivilDate(currentPayload.operationalStartDate)) throw new ConflictException('POLICY_CORRUPT');

      const validator = currentValidator(family);
      const payload = validator.validate(dto.payload) as { operationalStartDate: string };
      if (payload.operationalStartDate <= businessDate || payload.operationalStartDate < sourceEffectiveFrom) {
        throw new BadRequestException('OPERATIONAL_START_SCHEDULED_SUCCESSOR_DATE_INVALID');
      }

      const calendar = await this.requireActiveCalendar(tx, source.stream.academicYearId);
      const calendarStart = formatCivilDate(calendar.startDate);
      const calendarEnd = formatCivilDate(calendar.endDate);
      if (
        currentPayload.operationalStartDate < calendarStart
        || currentPayload.operationalStartDate > calendarEnd
        || payload.operationalStartDate < calendarStart
        || payload.operationalStartDate > calendarEnd
      ) {
        throw new BadRequestException('OPERATIONAL_START_DATE_OUTSIDE_CALENDAR');
      }

      const [openAuthorityCount, childCount] = await Promise.all([
        tx.businessPolicyVersion.count({
          where: { streamId: source.streamId, status: 'PUBLISHED', effectiveUntil: null },
        }),
        tx.businessPolicyVersion.count({
          where: {
            OR: [
              { replacesVersionId: source.id },
              { correctsVersionId: source.id },
              { supersedesScheduledVersionId: source.id },
            ],
          },
        }),
      ]);
      if (openAuthorityCount !== 1 || childCount !== 0) throw conflict();

      const now = new Date();
      const terminalized = await tx.businessPolicyVersion.updateMany({
        where: { id: source.id, status: 'PUBLISHED', effectiveUntil: null },
        data: {
          status: 'SUPERSEDED_BEFORE_EFFECTIVE',
          supersededBeforeEffectiveByUserId: actor,
          supersededBeforeEffectiveAt: now,
          supersededBeforeEffectiveReason: normalizedReason,
        },
      });
      if (terminalized.count !== 1) throw conflict();

      const nextNumber = (await tx.businessPolicyVersion.aggregate({
        where: { streamId: source.streamId },
        _max: { versionNumber: true },
      }))._max.versionNumber! + 1;
      const successor = await tx.businessPolicyVersion.create({
        data: {
          streamId: source.streamId,
          versionNumber: nextNumber,
          status: 'PUBLISHED',
          payload: payload as Prisma.InputJsonValue,
          validatorVersion: validator.version,
          effectiveFrom: source.effectiveFrom,
          effectiveUntil: null,
          createdByUserId: actor,
          publishedByUserId: actor,
          publishedAt: now,
          supersedesScheduledVersionId: source.id,
        },
      });

      await this.successAudit(tx, actor, meta, 'BUSINESS_POLICY_SCHEDULED_AUTHORITY_SUPERSEDED', source.id, {
        command: 'SUPERSEDE_SCHEDULED_AUTHORITY',
        commandId: dto.commandId,
        family: family.key,
        resource: this.streamResource(source.stream),
        sourceVersionId: source.id,
        successorVersionId: successor.id,
        sourceValidatorVersion: source.validatorVersion,
        successorValidatorVersion: validator.version,
        sourcePayloadFingerprint: this.fingerprint(currentPayload),
        successorPayloadFingerprint: this.fingerprint(payload),
        effectiveFrom: sourceEffectiveFrom,
        oldOperationalStartDate: currentPayload.operationalStartDate,
        newOperationalStartDate: payload.operationalStartDate,
        businessCivilDate: businessDate,
        supersedesScheduledVersionId: source.id,
        reason: normalizedReason,
      });
      return { outcome: 'SCHEDULED_AUTHORITY_SUPERSEDED' as const, versionId: successor.id };
    });
  }

  async retire(id: string, dto: LifecycleBusinessPolicyDto, actor: string, meta: RequestMeta) {
    return this.mutate(actor, dto.commandId, dto, async (tx) => {
      const row = await tx.businessPolicyVersion.findUnique({ where: { id }, include: { stream: true } });
      if (!row || row.status !== 'PUBLISHED' || row.effectiveUntil !== null || !dto.effectiveUntil) throw conflict();
      const family = this.family(row.stream.familyKey);
      if (family.key === 'OPERATIONAL_START') {
        throw new BadRequestException('OPERATIONAL_START_RETIRE_FORBIDDEN');
      }
      const until = this.dates(this.format(row.effectiveFrom), dto.effectiveUntil).until!;
      if (until < this.businessDate()) throw conflict();
      const updated = await tx.businessPolicyVersion.updateMany({ where: { id, status: 'PUBLISHED', effectiveUntil: null }, data: { effectiveUntil: this.date(until) } });
      if (updated.count !== 1) throw conflict();
      await this.successAudit(tx, actor, meta, 'BUSINESS_POLICY_RETIRED', id, {
        family: family.key,
        resource: this.streamResource(row.stream),
        versionId: id,
        effectiveFrom: this.format(row.effectiveFrom),
        effectiveUntilBefore: null,
        effectiveUntilAfter: until,
        reason: dto.reason?.trim() || null,
        commandId: dto.commandId,
      });
      return { outcome: 'RETIRED', versionId: id };
    });
  }

  async correct(id: string, dto: LifecycleBusinessPolicyDto, actor: string, meta: RequestMeta) {
    return this.mutate(actor, dto.commandId, dto, async (tx) => {
      if (!dto.reason?.trim() || !dto.payload) throw new BadRequestException('CORRECTION_REASON_REQUIRED');
      const source = await tx.businessPolicyVersion.findUnique({ where: { id }, include: { stream: true } });
      if (!source || source.status !== 'PUBLISHED') throw conflict();
      const family = this.family(source.stream.familyKey);
      if (!family.publicationEnabled) throw new BadRequestException('POLICY_FAMILY_PUBLICATION_DISABLED');
      const validator = currentValidator(family);
      const payload = validator.validate(dto.payload);

      const sourceFrom = this.format(source.effectiveFrom);
      const sourceUntil = source.effectiveUntil ? this.format(source.effectiveUntil) : null;

      if (family.key === 'OPERATIONAL_START') {
        if (dto.effectiveFrom !== undefined && dto.effectiveFrom !== sourceFrom) {
          throw new BadRequestException('OPERATIONAL_START_CORRECTION_EFFECTIVITY_CHANGE_FORBIDDEN');
        }
        if (dto.effectiveUntil !== undefined && (dto.effectiveUntil ?? null) !== sourceUntil) {
          throw new BadRequestException('OPERATIONAL_START_CORRECTION_EFFECTIVITY_CHANGE_FORBIDDEN');
        }
        const resource = this.streamResource(source.stream);
        if (resource.kind !== 'ACADEMIC_YEAR') {
          throw new BadRequestException('INVALID_POLICY_RESOURCE');
        }
        const calendar = await this.requireActiveCalendar(tx, resource.academicYearId);
        const calStart = formatCivilDate(calendar.startDate);
        const calEnd = formatCivilDate(calendar.endDate);
        const correctedOSD = (payload as { operationalStartDate: string }).operationalStartDate;
        if (correctedOSD < calStart || correctedOSD > calEnd) {
          throw new BadRequestException('OPERATIONAL_START_DATE_OUTSIDE_CALENDAR');
        }
      }

      const dates = dto.effectiveFrom
        ? this.dates(dto.effectiveFrom, dto.effectiveUntil)
        : { from: sourceFrom, until: sourceUntil };
      const nextNumber = (await tx.businessPolicyVersion.aggregate({ where: { streamId: source.streamId }, _max: { versionNumber: true } }))._max.versionNumber! + 1;
      const changed = await tx.businessPolicyVersion.updateMany({
        where: { id, status: 'PUBLISHED' },
        data: { status: 'REVERSED', reversedByUserId: actor, reversedAt: new Date(), correctionReason: dto.reason.trim() },
      });
      if (changed.count !== 1) throw conflict();
      const corrected = await tx.businessPolicyVersion.create({
        data: {
          streamId: source.streamId,
          versionNumber: nextNumber,
          status: 'PUBLISHED',
          payload: payload as Prisma.InputJsonValue,
          validatorVersion: validator.version,
          effectiveFrom: this.date(dates.from),
          effectiveUntil: dates.until ? this.date(dates.until) : null,
          createdByUserId: actor,
          publishedByUserId: actor,
          publishedAt: new Date(),
          correctsVersionId: source.id,
        },
      });
      await this.successAudit(tx, actor, meta, 'BUSINESS_POLICY_CORRECTED', id, {
        family: family.key,
        resource: this.streamResource(source.stream),
        sourceVersionId: source.id,
        sourceEffectiveFrom: sourceFrom,
        sourceEffectiveUntil: sourceUntil,
        correctedVersionId: corrected.id,
        correctedEffectiveFrom: dates.from,
        correctedEffectiveUntil: dates.until,
        validatorVersion: validator.version,
        correctsVersionId: source.id,
        reason: dto.reason.trim(),
        commandId: dto.commandId,
        payloadFingerprint: this.fingerprint(payload),
      });
      return { outcome: 'CORRECTED', versionId: corrected.id };
    });
  }

  async resolveEffectiveBusinessPolicy(familyKey: string, resource: BusinessConfigurationResource, civilDate: string, db: Db = this.prisma): Promise<BusinessPolicyResolution> {
    if (!isCivilDate(civilDate)) return { outcome: 'INVALID_EFFECTIVE_DATE', family: familyKey, resource, requestedCivilDate: civilDate as never };
    const family = familyFor(this.families, familyKey);
    if (!family) return { outcome: 'UNKNOWN_POLICY_FAMILY', family: familyKey, resource, requestedCivilDate: civilDate as never };
    try { validateResource(family, resource); } catch { return { outcome: 'INVALID_POLICY_RESOURCE', family: familyKey, resource, requestedCivilDate: civilDate as never }; }
    const stream = await db.businessPolicyStream.findFirst({ where: { familyKey, resourceKind: resource.kind, academicYearId: resource.kind === 'ACADEMIC_YEAR' ? resource.academicYearId : null } });
    if (!stream) return { outcome: 'POLICY_NOT_CONFIGURED', family: familyKey, resource, requestedCivilDate: civilDate as never };
    const rows = await db.businessPolicyVersion.findMany({ where: { streamId: stream.id, status: 'PUBLISHED', effectiveFrom: { lte: this.date(civilDate) }, OR: [{ effectiveUntil: null }, { effectiveUntil: { gte: this.date(civilDate) } }] } });
    if (rows.length === 0) return { outcome: 'POLICY_NOT_CONFIGURED', family: familyKey, resource, requestedCivilDate: civilDate as never };
    if (rows.length !== 1) return { outcome: 'POLICY_AMBIGUOUS', family: familyKey, resource, requestedCivilDate: civilDate as never };
    const row = rows[0];
    try {
      const validator = validatorForVersion(family, row.validatorVersion);
      if (!validator) throw new Error('UNKNOWN_VALIDATOR_VERSION');
      const payload = validator.validate(row.payload);
      if (row.replacesVersionId) {
        const ancestor = await db.businessPolicyVersion.findUnique({ where: { id: row.replacesVersionId } });
        if (!ancestor || ancestor.streamId !== row.streamId || ancestor.effectiveUntil === null || ancestor.effectiveUntil >= row.effectiveFrom) {
          throw new Error('CORRUPT_REPLACEMENT_LINEAGE');
        }
      }
      if (row.correctsVersionId) {
        const ancestor = await db.businessPolicyVersion.findUnique({ where: { id: row.correctsVersionId } });
        if (!ancestor || ancestor.streamId !== row.streamId || ancestor.status !== 'REVERSED') {
          throw new Error('CORRUPT_CORRECTION_LINEAGE');
        }
      }
      if (row.supersedesScheduledVersionId) {
        const ancestor = await db.businessPolicyVersion.findUnique({ where: { id: row.supersedesScheduledVersionId } });
        if (
          !ancestor
          || row.replacesVersionId
          || row.correctsVersionId
          || ancestor.streamId !== row.streamId
          || ancestor.status !== 'SUPERSEDED_BEFORE_EFFECTIVE'
          || ancestor.effectiveUntil !== null
          || row.effectiveUntil !== null
          || this.format(ancestor.effectiveFrom) !== this.format(row.effectiveFrom)
        ) {
          throw new Error('CORRUPT_SCHEDULED_SUPERSESSION_LINEAGE');
        }
      }
      return { outcome: 'RESOLVED', family: familyKey, resource, requestedCivilDate: civilDate as never, policyVersionId: row.id, validatorVersion: row.validatorVersion, payload, effectiveFrom: this.format(row.effectiveFrom) as never, effectiveUntil: row.effectiveUntil ? this.format(row.effectiveUntil) as never : null };
    } catch {
      return { outcome: 'POLICY_CORRUPT', family: familyKey, resource, requestedCivilDate: civilDate as never };
    }
  }

  async resolveOperationalStartPolicy(
    academicYearId: string,
    civilDate: string,
    db: Db = this.prisma,
  ): Promise<{
    academicYearId: string;
    operationalStartDate: CivilDateString;
    policyVersionId: string;
    validatorVersion: string;
    effectiveFrom: CivilDateString;
    effectiveUntil: CivilDateString | null;
  }> {
    const result = await this.resolveEffectiveBusinessPolicy(
      'OPERATIONAL_START',
      {
        kind: 'ACADEMIC_YEAR',
        academicYearId,
      },
      civilDate,
      db,
    );

    switch (result.outcome) {
      case 'RESOLVED': {
        const payload = result.payload as { operationalStartDate?: unknown } | null | undefined;
        if (
          !payload
          || typeof payload !== 'object'
          || typeof payload.operationalStartDate !== 'string'
          || !isCivilDate(payload.operationalStartDate)
          || typeof result.validatorVersion !== 'string'
          || !result.validatorVersion
          || typeof result.policyVersionId !== 'string'
          || !result.policyVersionId
          || typeof result.effectiveFrom !== 'string'
          || !isCivilDate(result.effectiveFrom)
          || (result.effectiveUntil !== null && (typeof result.effectiveUntil !== 'string' || !isCivilDate(result.effectiveUntil)))
        ) {
          throw new ConflictException('POLICY_CORRUPT');
        }
        return {
          academicYearId,
          operationalStartDate: payload.operationalStartDate as CivilDateString,
          policyVersionId: result.policyVersionId,
          validatorVersion: result.validatorVersion,
          effectiveFrom: result.effectiveFrom as CivilDateString,
          effectiveUntil: result.effectiveUntil as CivilDateString | null,
        };
      }
      case 'POLICY_NOT_CONFIGURED':
        throw new ConflictException('POLICY_NOT_CONFIGURED');
      case 'POLICY_AMBIGUOUS':
        throw new ConflictException('POLICY_AMBIGUOUS');
      case 'POLICY_CORRUPT':
        throw new ConflictException('POLICY_CORRUPT');
      case 'UNKNOWN_POLICY_FAMILY':
        throw new ConflictException('POLICY_CORRUPT');
      case 'INVALID_POLICY_RESOURCE':
        throw new BadRequestException('INVALID_POLICY_RESOURCE');
      case 'INVALID_EFFECTIVE_DATE':
        throw new BadRequestException('INVALID_EFFECTIVE_DATE');
      default:
        throw new ConflictException('POLICY_CORRUPT');
    }
  }

  private versionRecord(
    familyKey: string,
    version: BusinessPolicyVersion,
    actionEvaluationCivilDate: CivilDateString,
  ): BusinessPolicyVersionRecord {
    return {
      id: version.id,
      streamId: version.streamId,
      versionNumber: version.versionNumber,
      status: version.status,
      payload: version.payload as Record<string, unknown>,
      validatorVersion: version.validatorVersion,
      effectiveFrom: this.format(version.effectiveFrom),
      effectiveUntil: version.effectiveUntil ? this.format(version.effectiveUntil) : null,
      draftRevision: version.draftRevision,
      createdByUserId: version.createdByUserId,
      publishedByUserId: version.publishedByUserId,
      publishedAt: version.publishedAt?.toISOString() ?? null,
      reversedByUserId: version.reversedByUserId,
      reversedAt: version.reversedAt?.toISOString() ?? null,
      correctionReason: version.correctionReason,
      replacesVersionId: version.replacesVersionId,
      correctsVersionId: version.correctsVersionId,
      supersedesScheduledVersionId: version.supersedesScheduledVersionId,
      supersededBeforeEffectiveByUserId: version.supersededBeforeEffectiveByUserId,
      supersededBeforeEffectiveAt: version.supersededBeforeEffectiveAt?.toISOString() ?? null,
      supersededBeforeEffectiveReason: version.supersededBeforeEffectiveReason,
      allowedActions: this.allowedActions(familyKey, version, actionEvaluationCivilDate),
      actionEvaluationCivilDate,
      createdAt: version.createdAt.toISOString(),
      updatedAt: version.updatedAt.toISOString(),
    };
  }

  private allowedActions(
    familyKey: string,
    version: BusinessPolicyVersion,
    evaluationDate: CivilDateString,
  ): BusinessPolicyAllowedAction[] {
    const family = familyFor(this.families, familyKey);
    if (!family?.publicationEnabled) return [];
    if (version.status === 'SUPERSEDED_BEFORE_EFFECTIVE' || version.status === 'REVERSED') return [];
    if (version.status === 'DRAFT') return ['EDIT_DRAFT', 'PUBLISH'];
    if (version.status !== 'PUBLISHED') return [];
    if (familyKey !== 'OPERATIONAL_START') {
      return version.effectiveUntil === null ? ['REPLACE', 'RETIRE', 'CORRECT'] : ['CORRECT'];
    }
    if (version.effectiveUntil === null && evaluationDate < this.format(version.effectiveFrom)) {
      return ['SUPERSEDE_SCHEDULED_AUTHORITY'];
    }
    try {
      const validator = validatorForVersion(family, version.validatorVersion);
      const payload = validator?.validate(version.payload) as { operationalStartDate?: unknown } | undefined;
      if (
        version.effectiveUntil === null
        && typeof payload?.operationalStartDate === 'string'
        && isCivilDate(payload.operationalStartDate)
        && evaluationDate < payload.operationalStartDate
      ) {
        return ['REPLACE', 'CORRECT'];
      }
    } catch {
      return [];
    }
    return ['CORRECT'];
  }

  private family(key: string) { const family = familyFor(this.families, key); if (!family) throw new BadRequestException('UNKNOWN_POLICY_FAMILY'); return family; }
  private resource(resource: { kind: 'SCHOOL_WIDE' | 'ACADEMIC_YEAR'; academicYearId?: string }): BusinessConfigurationResource { if (resource.kind === 'SCHOOL_WIDE') { if (resource.academicYearId !== undefined) throw new BadRequestException('INVALID_POLICY_RESOURCE'); return { kind: 'SCHOOL_WIDE' }; } return { kind: 'ACADEMIC_YEAR', academicYearId: resource.academicYearId! }; }
  private streamResource(stream: { resourceKind: 'SCHOOL_WIDE' | 'ACADEMIC_YEAR'; academicYearId: string | null }): BusinessConfigurationResource { return stream.resourceKind === 'SCHOOL_WIDE' ? { kind: 'SCHOOL_WIDE' } : { kind: 'ACADEMIC_YEAR', academicYearId: stream.academicYearId! }; }
  private dates(from: string, until?: string) { if (!isCivilDate(from) || (until !== undefined && !isCivilDate(until)) || (until && until < from)) throw new BadRequestException('INVALID_EFFECTIVE_DATE'); return { from, until: until ?? null }; }
  private date(value: string) { return new Date(`${value}T00:00:00.000Z`); }
  private format(value: Date) { return value.toISOString().slice(0, 10); }
  businessCivilDate(): string { return hcmCivilDate(new Date()); }
  private businessDate() { return this.businessCivilDate(); }
  private async requireActiveCalendar(tx: Prisma.TransactionClient, academicYearId: string) {
    const calendars = await tx.academicCalendarVersion.findMany({
      where: { academicYearId, isActive: true },
      select: { id: true, startDate: true, endDate: true, versionNumber: true },
    });
    if (calendars.length !== 1) {
      throw new BadRequestException('ACADEMIC_CALENDAR_VERSION_INVALID');
    }
    return calendars[0]!;
  }

  private previousDate(value: string) { const date = this.date(value); date.setUTCDate(date.getUTCDate() - 1); return this.format(date); }
  private fingerprint(value: unknown) { return createHash('sha256').update(this.canonicalJson(value)).digest('hex'); }
  private canonicalJson(value: unknown): string { if (Array.isArray(value)) return `[${value.map((item) => this.canonicalJson(item)).join(',')}]`; if (value && typeof value === 'object') return `{${Object.keys(value as Record<string, unknown>).sort().map((key) => `${JSON.stringify(key)}:${this.canonicalJson((value as Record<string, unknown>)[key])}`).join(',')}}`; return JSON.stringify(value); }
  private async mutate<T>(actor: string, commandId: string, input: unknown, operation: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    const fingerprint = this.fingerprint(input);
    try {
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          return await this.prisma.$transaction(
            async (tx) => {
              const receipt = await tx.businessPolicyCommand.findUnique({
                where: { actorUserId_commandId: { actorUserId: actor, commandId } },
              });
              if (receipt) {
                if (receipt.fingerprint !== fingerprint) throw conflict();
                return receipt.result as T;
              }
              const result = await operation(tx);
              await tx.businessPolicyCommand.create({
                data: { actorUserId: actor, commandId, fingerprint, result: result as Prisma.InputJsonValue },
              });
              return result;
            },
            { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
          );
        } catch (error) {
          if (!this.isRetryableRace(error) || attempt === 3) throw error;
        }
      }
    } catch (error) {
      if (error instanceof ConflictException || error instanceof BadRequestException || error instanceof NotFoundException) throw error;
      if (this.isRetryableRace(error)) throw conflict();
      if (this.isPolicyConstraintConflict(error)) throw conflict();
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2003', 'P2004', 'P2034'].includes(error.code)) throw conflict();
      if (error instanceof Prisma.PrismaClientUnknownRequestError && /\b(?:40P01|40001)\b/u.test(error.message)) throw conflict();
      throw error;
    }
    throw conflict();
  }

  private isRetryableRace(error: unknown): boolean {
    if (error instanceof Prisma.PrismaClientKnownRequestError) return error.code === 'P2034';
    if (error instanceof Prisma.PrismaClientUnknownRequestError) return /\b(?:40P01|40001)\b/u.test(error.message);
    const code = (error as { code?: unknown })?.code;
    if (typeof code === 'string' && (code === '40001' || code === '40P01' || code === 'P2034')) return true;
    const message = (error as { message?: unknown })?.message;
    if (typeof message === 'string' && /\b(?:40P01|40001)\b/u.test(message)) return true;
    return false;
  }

  private isPolicyConstraintConflict(error: unknown): boolean {
    const message = (error as { message?: unknown })?.message;
    return typeof message === 'string'
      && /\b23P01\b/u.test(message)
      && /business_policy_versions_no_published_overlap/u.test(message);
  }

  private async successAudit(tx: Prisma.TransactionClient, actor: string, meta: RequestMeta, action: string, id: string, metadata: Record<string, unknown>) { await this.audit.write({ actorUserId: actor, action, entityType: 'BusinessPolicyVersion', entityId: id, requestId: meta.requestId, result: AuditResult.SUCCESS, metadata }, tx); }
}
