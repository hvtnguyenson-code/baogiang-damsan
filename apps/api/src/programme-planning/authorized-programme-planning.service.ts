import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  GddpWorkbookConfirmResponse,
  GddpWorkbookInspectionResponse,
  GddpWorkbookPreviewResponse,
  HdtnWorkbookConfirmResponse,
  HdtnWorkbookInspectionResponse,
  HdtnWorkbookPreviewResponse,
  ProgrammeWorkspaceDetailResponse,
  ProgrammeWorkspaceOptionsResponse,
} from '@baogiang/contracts';
import { CapabilityAuthorizationService } from '../authorization/capability-authorization.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  AttestOccurrenceDto,
  ConfirmGddpWorkbookDto,
  ConfirmHdtnWorkbookDto,
  CreateDraftOccurrenceDto,
  CreateDraftPlanVersionDto,
  CreateProgrammeMasterDto,
  CreateReplacementOccurrenceDto,
  CreateSuccessorDraftPlanVersionDto,
  EditDraftOccurrenceDto,
  EditDraftPlanVersionDto,
  ListPlannedOccurrencesDto,
  ListProgrammeMastersDto,
  MaterializeOccurrenceDto,
  PlannedProgrammeOccurrenceRecord,
  ProgrammeMasterRecord,
  ProgrammeMaterializedActivityRecord,
  ProgrammeOccurrenceAttestationRecord,
  ProgrammeOccurrenceAttestationsListResponse,
  ProgrammePlanVersionRecord,
  PublishOccurrenceDto,
  PublishPlanVersionDto,
  ReplaceMaterializedSlotDto,
  ReplaceOccurrenceSlotsStaffingDto,
  ReverseAttestationDto,
} from './dto';
import {
  HdtnWorkbookImporterService,
  UploadedWorkbookFile,
} from './hdtn-workbook-importer.service';
import { GddpWorkbookImporterService } from './gddp-workbook-importer.service';
import { ProgrammePlanningWorkspaceService } from './programme-planning-workspace.service';
import {
  ProgrammeAuditContext,
  ProgrammePlanningAuthorizationService,
} from './programme-planning-authorization.service';
import { ProgrammePlanningService } from './programme-planning.service';

@Injectable()
export class AuthorizedProgrammePlanningService {
  constructor(
    private readonly service: ProgrammePlanningService,
    private readonly authService: ProgrammePlanningAuthorizationService,
    private readonly authorization: CapabilityAuthorizationService,
    private readonly prisma: PrismaService,
    private readonly hdtnImporter?: HdtnWorkbookImporterService,
    private readonly gddpImporter?: GddpWorkbookImporterService,
    private readonly workspaceService?: ProgrammePlanningWorkspaceService,
  ) {}

  // =========================================================================
  // PROGRAMME MASTER
  // =========================================================================

  async createMaster(
    dto: CreateProgrammeMasterDto,
    actorUserId: string,
    auditContext?: ProgrammeAuditContext,
  ): Promise<ProgrammeMasterRecord> {
    await this.authService.requireBghAuthority(actorUserId, auditContext);
    return this.service.createMaster(dto, actorUserId);
  }

  async getMaster(
    id: string,
    actorUserId: string,
    auditContext?: ProgrammeAuditContext,
  ): Promise<ProgrammeMasterRecord> {
    const master = await this.prisma.programmeMaster.findUnique({
      where: { id },
      select: { id: true, kind: true },
    });
    if (!master) {
      throw new NotFoundException('Không tìm thấy chương trình.');
    }
    await this.authService.requireProgrammeAuthority(actorUserId, master, auditContext);
    return this.service.getMaster(id);
  }

  async listMasters(
    query: ListProgrammeMastersDto,
    actorUserId: string,
  ): Promise<ProgrammeMasterRecord[]> {
    const user = await this.prisma.user.findUnique({
      where: { id: actorUserId },
      select: { status: true, mustChangePassword: true, lockedUntil: true },
    });
    const isUserValid =
      user &&
      user.status === 'ACTIVE' &&
      !user.mustChangePassword &&
      (!user.lockedUntil || user.lockedUntil <= new Date());

    let isBgh = false;
    if (isUserValid) {
      const principal = await this.authorization.evaluate({
        userId: actorUserId,
        capabilityKey: 'APPROVAL_PRINCIPAL',
        requestedScope: 'SCHOOL_WIDE',
      });
      if (principal.allowed) {
        isBgh = true;
      } else {
        const vicePrincipal = await this.authorization.evaluate({
          userId: actorUserId,
          capabilityKey: 'APPROVAL_VICE_PRINCIPAL',
          requestedScope: 'SCHOOL_WIDE',
        });
        if (vicePrincipal.allowed) {
          isBgh = true;
        }
      }
    }

    const allMasters = await this.service.listMasters(query);
    if (isBgh) {
      return allMasters;
    }

    if (!isUserValid) {
      return [];
    }

    // Filter to only masters where actor has coordinator authority
    const authorizedMasters: ProgrammeMasterRecord[] = [];
    for (const master of allMasters) {
      const decision = await this.authService.resolveProgrammeAuthority(actorUserId, master);
      if (decision.qualified) {
        authorizedMasters.push(master);
      }
    }
    return authorizedMasters;
  }

  // =========================================================================
  // PROGRAMME WORKSPACE READ PROJECTIONS (P4-074A)
  // =========================================================================

  coordinatorOptions(actorId: string, masterId: string) {
    return this.authService.coordinatorOptions(actorId, masterId);
  }

  changeCoordinator(actorId: string, masterId: string, userId: string, removeGrantId?: string) {
    return this.authService.changeCoordinator(actorId, masterId, userId, removeGrantId);
  }

  async getWorkspaceOptions(
    actorUserId: string,
    academicYearId?: string,
  ): Promise<ProgrammeWorkspaceOptionsResponse> {
    if (!this.workspaceService) {
      throw new Error('ProgrammePlanningWorkspaceService is not configured.');
    }
    return this.workspaceService.getWorkspaceOptions(actorUserId, academicYearId);
  }

  async getWorkspaceMasterDetail(
    masterId: string,
    actorUserId: string,
    auditContext?: ProgrammeAuditContext,
  ): Promise<ProgrammeWorkspaceDetailResponse> {
    if (!this.workspaceService) {
      throw new Error('ProgrammePlanningWorkspaceService is not configured.');
    }
    const master = await this.prisma.programmeMaster.findUnique({
      where: { id: masterId },
      select: { id: true, kind: true },
    });
    if (!master) {
      throw new NotFoundException('Không tìm thấy chương trình.');
    }
    await this.authService.requireProgrammeAuthority(actorUserId, master, auditContext);
    return this.workspaceService.getWorkspaceMasterDetail(masterId);
  }


  // =========================================================================
  // PROGRAMME PLAN VERSION
  // =========================================================================

  async createDraftPlanVersion(
    dto: CreateDraftPlanVersionDto,
    actorUserId: string,
    auditContext?: ProgrammeAuditContext,
  ): Promise<ProgrammePlanVersionRecord> {
    const master = await this.prisma.programmeMaster.findUnique({
      where: { id: dto.programmeMasterId },
      select: { id: true, kind: true },
    });
    if (!master) {
      throw new NotFoundException('Không tìm thấy chương trình.');
    }
    await this.authService.requireProgrammeAuthority(actorUserId, master, auditContext);
    return this.service.createDraftPlanVersion(dto, actorUserId);
  }

  async createSuccessorDraftPlanVersion(
    dto: CreateSuccessorDraftPlanVersionDto,
    actorUserId: string,
    auditContext?: ProgrammeAuditContext,
  ): Promise<ProgrammePlanVersionRecord> {
    const master = await this.prisma.programmeMaster.findUnique({
      where: { id: dto.programmeMasterId },
      select: { id: true, kind: true },
    });
    if (!master) {
      throw new NotFoundException('Không tìm thấy chương trình.');
    }
    await this.authService.requireProgrammeAuthority(actorUserId, master, auditContext);
    return this.service.createSuccessorDraftPlanVersion(dto, actorUserId);
  }

  async editDraftPlanVersion(
    id: string,
    dto: EditDraftPlanVersionDto,
    actorUserId: string,
    auditContext?: ProgrammeAuditContext,
  ): Promise<ProgrammePlanVersionRecord> {
    const plan = await this.prisma.programmePlanVersion.findUnique({
      where: { id },
      select: { programmeMasterId: true },
    });
    if (!plan) {
      throw new NotFoundException('Không tìm thấy phiên bản kế hoạch.');
    }
    const master = await this.prisma.programmeMaster.findUnique({
      where: { id: plan.programmeMasterId },
      select: { id: true, kind: true },
    });
    if (!master) {
      throw new NotFoundException('Không tìm thấy chương trình.');
    }
    await this.authService.requireProgrammeAuthority(actorUserId, master, auditContext);
    return this.service.editDraftPlanVersion(id, dto, actorUserId);
  }

  async publishPlanVersion(
    id: string,
    dto: PublishPlanVersionDto,
    actorUserId: string,
    auditContext?: ProgrammeAuditContext,
  ): Promise<ProgrammePlanVersionRecord> {
    const plan = await this.prisma.programmePlanVersion.findUnique({
      where: { id },
      select: { programmeMasterId: true },
    });
    if (!plan) {
      throw new NotFoundException('Không tìm thấy phiên bản kế hoạch.');
    }
    const master = await this.prisma.programmeMaster.findUnique({
      where: { id: plan.programmeMasterId },
      select: { id: true, kind: true },
    });
    if (!master) {
      throw new NotFoundException('Không tìm thấy chương trình.');
    }
    await this.authService.requireProgrammeAuthority(actorUserId, master, auditContext);
    return this.service.publishPlanVersion(id, dto, actorUserId);
  }

  async getPlanVersion(
    id: string,
    actorUserId: string,
    auditContext?: ProgrammeAuditContext,
  ): Promise<ProgrammePlanVersionRecord> {
    const plan = await this.prisma.programmePlanVersion.findUnique({
      where: { id },
      select: { programmeMasterId: true },
    });
    if (!plan) {
      throw new NotFoundException('Không tìm thấy phiên bản kế hoạch.');
    }
    const master = await this.prisma.programmeMaster.findUnique({
      where: { id: plan.programmeMasterId },
      select: { id: true, kind: true },
    });
    if (!master) {
      throw new NotFoundException('Không tìm thấy chương trình.');
    }
    await this.authService.requireProgrammeAuthority(actorUserId, master, auditContext);
    return this.service.getPlanVersion(id);
  }

  async listPlanVersions(
    programmeMasterId: string,
    actorUserId: string,
    auditContext?: ProgrammeAuditContext,
  ): Promise<ProgrammePlanVersionRecord[]> {
    const master = await this.prisma.programmeMaster.findUnique({
      where: { id: programmeMasterId },
      select: { id: true, kind: true },
    });
    if (!master) {
      throw new NotFoundException('Không tìm thấy chương trình.');
    }
    await this.authService.requireProgrammeAuthority(actorUserId, master, auditContext);
    return this.service.listPlanVersions(programmeMasterId);
  }

  // =========================================================================
  // PLANNED PROGRAMME OCCURRENCES
  // =========================================================================

  async createDraftOccurrence(
    dto: CreateDraftOccurrenceDto,
    actorUserId: string,
    auditContext?: ProgrammeAuditContext,
  ): Promise<PlannedProgrammeOccurrenceRecord> {
    const master = await this.prisma.programmeMaster.findUnique({
      where: { id: dto.programmeMasterId },
      select: { id: true, kind: true },
    });
    if (!master) {
      throw new NotFoundException('Không tìm thấy chương trình.');
    }
    await this.authService.requireProgrammeAuthority(actorUserId, master, auditContext);
    return this.service.createDraftOccurrence(dto, actorUserId);
  }

  async editDraftOccurrence(
    id: string,
    dto: EditDraftOccurrenceDto,
    actorUserId: string,
    auditContext?: ProgrammeAuditContext,
  ): Promise<PlannedProgrammeOccurrenceRecord> {
    const occurrence = await this.prisma.plannedProgrammeOccurrence.findUnique({
      where: { id },
      select: { programmeMasterId: true },
    });
    if (!occurrence) {
      throw new NotFoundException('Không tìm thấy buổi hoạt động.');
    }
    const master = await this.prisma.programmeMaster.findUnique({
      where: { id: occurrence.programmeMasterId },
      select: { id: true, kind: true },
    });
    if (!master) {
      throw new NotFoundException('Không tìm thấy chương trình.');
    }
    await this.authService.requireProgrammeAuthority(actorUserId, master, auditContext);
    return this.service.editDraftOccurrence(id, dto, actorUserId);
  }

  async replaceOccurrenceSlotsAndStaffing(
    id: string,
    dto: ReplaceOccurrenceSlotsStaffingDto,
    actorUserId: string,
    auditContext?: ProgrammeAuditContext,
  ): Promise<PlannedProgrammeOccurrenceRecord> {
    const occurrence = await this.prisma.plannedProgrammeOccurrence.findUnique({
      where: { id },
      select: { programmeMasterId: true },
    });
    if (!occurrence) {
      throw new NotFoundException('Không tìm thấy buổi hoạt động.');
    }
    const master = await this.prisma.programmeMaster.findUnique({
      where: { id: occurrence.programmeMasterId },
      select: { id: true, kind: true },
    });
    if (!master) {
      throw new NotFoundException('Không tìm thấy chương trình.');
    }
    await this.authService.requireProgrammeAuthority(actorUserId, master, auditContext);
    return this.service.replaceOccurrenceSlotsAndStaffing(id, dto, actorUserId);
  }

  async publishOccurrence(
    id: string,
    dto: PublishOccurrenceDto,
    actorUserId: string,
    auditContext?: ProgrammeAuditContext,
  ): Promise<PlannedProgrammeOccurrenceRecord> {
    const occurrence = await this.prisma.plannedProgrammeOccurrence.findUnique({
      where: { id },
      select: { programmeMasterId: true },
    });
    if (!occurrence) {
      throw new NotFoundException('Không tìm thấy buổi hoạt động.');
    }
    const master = await this.prisma.programmeMaster.findUnique({
      where: { id: occurrence.programmeMasterId },
      select: { id: true, kind: true },
    });
    if (!master) {
      throw new NotFoundException('Không tìm thấy chương trình.');
    }
    await this.authService.requireProgrammeAuthority(actorUserId, master, auditContext);
    return this.service.publishOccurrence(id, dto, actorUserId);
  }

  async createReplacementOccurrence(
    id: string,
    dto: CreateReplacementOccurrenceDto,
    actorUserId: string,
    auditContext?: ProgrammeAuditContext,
  ): Promise<PlannedProgrammeOccurrenceRecord> {
    const replaced = await this.prisma.plannedProgrammeOccurrence.findUnique({
      where: { id },
      select: { programmeMasterId: true },
    });
    if (!replaced) {
      throw new NotFoundException('Không tìm thấy buổi hoạt động cần thay thế.');
    }
    const master = await this.prisma.programmeMaster.findUnique({
      where: { id: replaced.programmeMasterId },
      select: { id: true, kind: true },
    });
    if (!master) {
      throw new NotFoundException('Không tìm thấy chương trình.');
    }
    await this.authService.requireProgrammeAuthority(actorUserId, master, auditContext);
    return this.service.createReplacementOccurrence(id, dto, actorUserId);
  }

  async getOccurrence(
    id: string,
    actorUserId: string,
    auditContext?: ProgrammeAuditContext,
  ): Promise<PlannedProgrammeOccurrenceRecord> {
    const occurrence = await this.prisma.plannedProgrammeOccurrence.findUnique({
      where: { id },
      select: { programmeMasterId: true },
    });
    if (!occurrence) {
      throw new NotFoundException('Không tìm thấy buổi hoạt động.');
    }
    const master = await this.prisma.programmeMaster.findUnique({
      where: { id: occurrence.programmeMasterId },
      select: { id: true, kind: true },
    });
    if (!master) {
      throw new NotFoundException('Không tìm thấy chương trình.');
    }
    await this.authService.requireProgrammeAuthority(actorUserId, master, auditContext);
    return this.service.getOccurrence(id);
  }

  async listOccurrences(
    query: ListPlannedOccurrencesDto,
    actorUserId: string,
    auditContext?: ProgrammeAuditContext,
  ): Promise<PlannedProgrammeOccurrenceRecord[]> {
    if (query.programmeMasterId) {
      const master = await this.prisma.programmeMaster.findUnique({
        where: { id: query.programmeMasterId },
        select: { id: true, kind: true },
      });
      if (!master) {
        throw new NotFoundException('Không tìm thấy chương trình.');
      }
      await this.authService.requireProgrammeAuthority(actorUserId, master, auditContext);
      return this.service.listOccurrences(query);
    }

    const user = await this.prisma.user.findUnique({
      where: { id: actorUserId },
      select: { status: true, mustChangePassword: true, lockedUntil: true },
    });
    const isUserValid =
      user &&
      user.status === 'ACTIVE' &&
      !user.mustChangePassword &&
      (!user.lockedUntil || user.lockedUntil <= new Date());

    let isBgh = false;
    if (isUserValid) {
      const principal = await this.authorization.evaluate({
        userId: actorUserId,
        capabilityKey: 'APPROVAL_PRINCIPAL',
        requestedScope: 'SCHOOL_WIDE',
      });
      if (principal.allowed) {
        isBgh = true;
      } else {
        const vicePrincipal = await this.authorization.evaluate({
          userId: actorUserId,
          capabilityKey: 'APPROVAL_VICE_PRINCIPAL',
          requestedScope: 'SCHOOL_WIDE',
        });
        if (vicePrincipal.allowed) {
          isBgh = true;
        }
      }
    }

    const occurrences = await this.service.listOccurrences(query);
    if (isBgh) {
      return occurrences;
    }

    if (!isUserValid) {
      return [];
    }

    // Filter occurrences by authorized masters
    const masterCache = new Map<string, boolean>();
    const authorizedOccurrences: PlannedProgrammeOccurrenceRecord[] = [];
    for (const occ of occurrences) {
      let allowed = masterCache.get(occ.programmeMasterId);
      if (allowed === undefined) {
        const master = await this.prisma.programmeMaster.findUnique({
          where: { id: occ.programmeMasterId },
          select: { id: true, kind: true },
        });
        if (master) {
          const decision = await this.authService.resolveProgrammeAuthority(actorUserId, master);
          allowed = decision.qualified;
        } else {
          allowed = false;
        }
        masterCache.set(occ.programmeMasterId, allowed);
      }
      if (allowed) {
        authorizedOccurrences.push(occ);
      }
    }
    return authorizedOccurrences;
  }

  // =========================================================================
  // PROGRAMME RUNTIME BRIDGE & ATTESTATION (P4-040)
  // =========================================================================

  async materializeOccurrence(
    id: string,
    dto: MaterializeOccurrenceDto,
    actorUserId: string,
    auditContext?: ProgrammeAuditContext,
  ): Promise<ProgrammeMaterializedActivityRecord[]> {
    const occurrence = await this.prisma.plannedProgrammeOccurrence.findUnique({
      where: { id },
      select: { programmeMasterId: true },
    });
    if (!occurrence) {
      throw new NotFoundException('Không tìm thấy occurrence.');
    }
    const master = await this.prisma.programmeMaster.findUnique({
      where: { id: occurrence.programmeMasterId },
      select: { id: true, kind: true },
    });
    if (!master) {
      throw new NotFoundException('Không tìm thấy chương trình.');
    }
    await this.authService.requireProgrammeAuthority(actorUserId, master, auditContext);
    return this.service.materializeOccurrence(id, dto, actorUserId);
  }

  async getOccurrenceMaterialization(
    id: string,
    actorUserId: string,
    auditContext?: ProgrammeAuditContext,
  ): Promise<ProgrammeMaterializedActivityRecord[]> {
    const occurrence = await this.prisma.plannedProgrammeOccurrence.findUnique({
      where: { id },
      select: { programmeMasterId: true },
    });
    if (!occurrence) {
      throw new NotFoundException('Không tìm thấy occurrence.');
    }
    const master = await this.prisma.programmeMaster.findUnique({
      where: { id: occurrence.programmeMasterId },
      select: { id: true, kind: true },
    });
    if (!master) {
      throw new NotFoundException('Không tìm thấy chương trình.');
    }
    await this.authService.requireProgrammeAuthority(actorUserId, master, auditContext);
    return this.service.getOccurrenceMaterialization(id);
  }

  async replaceMaterializedSlot(
    id: string,
    dto: ReplaceMaterializedSlotDto,
    actorUserId: string,
    auditContext?: ProgrammeAuditContext,
  ): Promise<ProgrammeMaterializedActivityRecord> {
    const mat = await this.prisma.programmeMaterializedActivity.findUnique({
      where: { id },
      select: { programmeMasterId: true },
    });
    if (!mat) {
      throw new NotFoundException('Không tìm thấy bản ghi ProgrammeMaterializedActivity.');
    }
    const master = await this.prisma.programmeMaster.findUnique({
      where: { id: mat.programmeMasterId },
      select: { id: true, kind: true },
    });
    if (!master) {
      throw new NotFoundException('Không tìm thấy chương trình.');
    }
    await this.authService.requireProgrammeAuthority(actorUserId, master, auditContext);
    return this.service.replaceMaterializedSlot(id, dto, actorUserId);
  }

  async attestOccurrence(
    id: string,
    dto: AttestOccurrenceDto,
    actorUserId: string,
    auditContext?: ProgrammeAuditContext,
  ): Promise<ProgrammeOccurrenceAttestationRecord> {
    const occurrence = await this.prisma.plannedProgrammeOccurrence.findUnique({
      where: { id },
      select: { id: true, programmeMasterId: true },
    });
    if (!occurrence) {
      throw new NotFoundException('Không tìm thấy occurrence.');
    }
    const master = await this.prisma.programmeMaster.findUnique({
      where: { id: occurrence.programmeMasterId },
      select: { id: true, kind: true },
    });
    if (!master) {
      throw new NotFoundException('Không tìm thấy chương trình.');
    }
    let decision = await this.authService.isQualifyingProgrammeAttestor(actorUserId, master);
    if (!decision.qualified) {
      decision = await this.authService.requireProgrammeAuthority(actorUserId, master, auditContext);
    }
    return this.service.attestOccurrence(id, dto, actorUserId, decision);
  }

  async reverseAttestation(
    attestationId: string,
    dto: ReverseAttestationDto,
    actorUserId: string,
    auditContext?: ProgrammeAuditContext,
  ): Promise<ProgrammeOccurrenceAttestationRecord> {
    const attestation = await this.prisma.programmeOccurrenceAttestation.findUnique({
      where: { id: attestationId },
      select: { programmeMasterId: true },
    });
    if (!attestation) {
      throw new NotFoundException('Không tìm thấy bản ghi attestation.');
    }
    const master = await this.prisma.programmeMaster.findUnique({
      where: { id: attestation.programmeMasterId },
      select: { id: true, kind: true },
    });
    if (!master) {
      throw new NotFoundException('Không tìm thấy chương trình.');
    }
    await this.authService.requireProgrammeAuthority(actorUserId, master, auditContext);
    return this.service.reverseAttestation(attestationId, dto, actorUserId);
  }

  async listOccurrenceAttestations(
    id: string,
    actorUserId: string,
    auditContext?: ProgrammeAuditContext,
  ): Promise<ProgrammeOccurrenceAttestationsListResponse> {
    const occurrence = await this.prisma.plannedProgrammeOccurrence.findUnique({
      where: { id },
      select: { programmeMasterId: true },
    });
    if (!occurrence) {
      throw new NotFoundException('Không tìm thấy occurrence.');
    }
    const master = await this.prisma.programmeMaster.findUnique({
      where: { id: occurrence.programmeMasterId },
      select: { id: true, kind: true },
    });
    if (!master) {
      throw new NotFoundException('Không tìm thấy chương trình.');
    }
    await this.authService.requireProgrammeAuthority(actorUserId, master, auditContext);
    return this.service.listOccurrenceAttestations(id);
  }

  // =========================================================================
  // HĐTN-HN WORKBOOK INGESTION
  // =========================================================================

  async inspectHdtnWorkbook(
    file: UploadedWorkbookFile | undefined,
  ): Promise<HdtnWorkbookInspectionResponse> {
    if (!this.hdtnImporter) {
      throw new BadRequestException('HdtnWorkbookImporterService is not configured.');
    }
    return this.hdtnImporter.inspect(file);
  }

  async previewHdtnWorkbook(
    file: UploadedWorkbookFile | undefined,
    academicYearId: string,
    actorUserId: string,
    auditContext?: ProgrammeAuditContext,
  ): Promise<HdtnWorkbookPreviewResponse> {
    if (!this.hdtnImporter) {
      throw new BadRequestException('HdtnWorkbookImporterService is not configured.');
    }
    const master = await this.prisma.programmeMaster.findFirst({
      where: { academicYearId, kind: 'HDTN_HN' },
      select: { id: true, kind: true },
    });
    if (master) {
      await this.authService.requireProgrammeAuthority(actorUserId, master, auditContext);
    } else {
      await this.authService.requireBghAuthority(actorUserId, auditContext);
    }
    return this.hdtnImporter.preview(file, academicYearId);
  }

  async confirmHdtnWorkbook(
    file: UploadedWorkbookFile | undefined,
    dto: ConfirmHdtnWorkbookDto,
    actorUserId: string,
    auditContext?: ProgrammeAuditContext,
  ): Promise<HdtnWorkbookConfirmResponse> {
    if (!this.hdtnImporter) {
      throw new BadRequestException('HdtnWorkbookImporterService is not configured.');
    }
    const master = await this.prisma.programmeMaster.findFirst({
      where: { academicYearId: dto.academicYearId, kind: 'HDTN_HN' },
      select: { id: true, kind: true },
    });
    if (master) {
      await this.authService.requireProgrammeAuthority(actorUserId, master, auditContext);
    } else {
      await this.authService.requireBghAuthority(actorUserId, auditContext);
    }
    return this.hdtnImporter.confirm(
      file,
      dto.academicYearId,
      dto.expectedPreviewFingerprint,
      dto.commandId,
      actorUserId,
      {
        expectedProgrammeMasterId: master ? master.id : null,
        canBootstrapMaster: !master,
      },
    );
  }

  // =========================================================================
  // GDĐP WORKBOOK INGESTION
  // =========================================================================

  async inspectGddpWorkbook(
    file: UploadedWorkbookFile | undefined,
  ): Promise<GddpWorkbookInspectionResponse> {
    if (!this.gddpImporter) {
      throw new BadRequestException('GddpWorkbookImporterService is not configured.');
    }
    return this.gddpImporter.inspect(file);
  }

  async previewGddpWorkbook(
    file: UploadedWorkbookFile | undefined,
    academicYearId: string,
    gradeLevel: number | undefined,
    actorUserId: string,
    auditContext?: ProgrammeAuditContext,
  ): Promise<GddpWorkbookPreviewResponse> {
    if (!this.gddpImporter) {
      throw new BadRequestException('GddpWorkbookImporterService is not configured.');
    }
    if (gradeLevel) {
      const master = await this.prisma.programmeMaster.findFirst({
        where: { academicYearId, kind: 'GDDP', gradeLevel },
        select: { id: true, kind: true },
      });
      if (master) {
        await this.authService.requireProgrammeAuthority(actorUserId, master, auditContext);
      } else {
        await this.authService.requireBghAuthority(actorUserId, auditContext);
      }
      return this.gddpImporter.preview(file, academicYearId, gradeLevel);
    }

    const previewResult = await this.gddpImporter.preview(file, academicYearId);
    const resolvedGrade = previewResult.gradeLevel;
    if (resolvedGrade) {
      const master = await this.prisma.programmeMaster.findFirst({
        where: { academicYearId, kind: 'GDDP', gradeLevel: resolvedGrade },
        select: { id: true, kind: true },
      });
      if (master) {
        await this.authService.requireProgrammeAuthority(actorUserId, master, auditContext);
      } else {
        await this.authService.requireBghAuthority(actorUserId, auditContext);
      }
    } else {
      await this.authService.requireBghAuthority(actorUserId, auditContext);
    }
    return previewResult;
  }

  async confirmGddpWorkbook(
    file: UploadedWorkbookFile | undefined,
    dto: ConfirmGddpWorkbookDto,
    actorUserId: string,
    auditContext?: ProgrammeAuditContext,
  ): Promise<GddpWorkbookConfirmResponse> {
    if (!this.gddpImporter) {
      throw new BadRequestException('GddpWorkbookImporterService is not configured.');
    }
    const master = await this.prisma.programmeMaster.findFirst({
      where: { academicYearId: dto.academicYearId, kind: 'GDDP', gradeLevel: dto.gradeLevel },
      select: { id: true, kind: true },
    });
    if (master) {
      await this.authService.requireProgrammeAuthority(actorUserId, master, auditContext);
    } else {
      await this.authService.requireBghAuthority(actorUserId, auditContext);
    }
    return this.gddpImporter.confirm(
      file,
      dto.academicYearId,
      dto.gradeLevel,
      dto.expectedPreviewFingerprint,
      dto.commandId,
      actorUserId,
      {
        expectedProgrammeMasterId: master ? master.id : null,
        canBootstrapMaster: !master,
      },
    );
  }
}
