import type { Request } from 'express';
import { prisma } from './prisma';
import { recordAudit } from './audit';

export type DutyCalculationMode = 'FIXED_PERIODS' | 'PERCENT_OF_QUOTA';

export interface DutyModeConfig {
  mode: DutyCalculationMode;
  percentOfQuota?: number | null;
}

export type DutyModeMap = Record<string, DutyModeConfig>;

export const DUTY_QUOTA_MODES_AUDIT_ACTION = 'DUTY_QUOTA_MODES_UPDATED';

export async function getDutyModeMap(): Promise<DutyModeMap> {
  const log = await prisma.auditLog.findFirst({
    where: {
      action: DUTY_QUOTA_MODES_AUDIT_ACTION,
      entityType: 'DutyCatalog',
      entityId: 'GLOBAL',
    },
    orderBy: { createdAt: 'desc' },
    select: { metadata: true },
  });

  if (!log || !log.metadata || typeof log.metadata !== 'object') {
    return {};
  }

  const raw = log.metadata as Record<string, unknown>;
  const mapObj = (raw.modes && typeof raw.modes === 'object' ? raw.modes : raw) as Record<string, unknown>;
  const result: DutyModeMap = {};

  for (const [dutyId, value] of Object.entries(mapObj)) {
    if (!value || typeof value !== 'object') continue;
    const cfg = value as Record<string, unknown>;
    const mode: DutyCalculationMode =
      cfg.mode === 'PERCENT_OF_QUOTA' ? 'PERCENT_OF_QUOTA' : 'FIXED_PERIODS';
    const pctRaw = cfg.percentOfQuota !== undefined && cfg.percentOfQuota !== null ? Number(cfg.percentOfQuota) : null;
    const percentOfQuota =
      pctRaw !== null && Number.isFinite(pctRaw) && pctRaw >= 0 && pctRaw <= 100
        ? Number(pctRaw.toFixed(2))
        : null;
    result[dutyId] = { mode, percentOfQuota };
  }

  return result;
}

export async function saveDutyMode(
  dutyId: string,
  config: DutyModeConfig,
  actorId: string,
  req?: Request,
): Promise<DutyModeMap> {
  const current = await getDutyModeMap();
  const next: DutyModeMap = {
    ...current,
    [dutyId]: {
      mode: config.mode,
      percentOfQuota:
        config.mode === 'PERCENT_OF_QUOTA' && config.percentOfQuota !== undefined && config.percentOfQuota !== null
          ? Number(Math.max(0, Math.min(100, config.percentOfQuota)).toFixed(2))
          : null,
    },
  };

  await recordAudit({
    actorId,
    action: DUTY_QUOTA_MODES_AUDIT_ACTION,
    entityType: 'DutyCatalog',
    entityId: 'GLOBAL',
    summary:
      config.mode === 'PERCENT_OF_QUOTA'
        ? `Cập nhật chế độ tính kiêm nhiệm (${dutyId}): ${next[dutyId].percentOfQuota ?? 0}% định mức chuẩn`
        : `Cập nhật chế độ tính kiêm nhiệm (${dutyId}): số tiết cố định/tuần`,
    metadata: { modes: next },
    req,
  });

  return next;
}

export function resolveDutyPeriods(
  duty: { id: string; reducedPeriodsPerWeek: number },
  standardPeriods: number,
  modeMap: DutyModeMap,
): number {
  const cfg = modeMap[duty.id];
  if (cfg?.mode === 'PERCENT_OF_QUOTA' && typeof cfg.percentOfQuota === 'number' && cfg.percentOfQuota > 0) {
    return Number(((standardPeriods * cfg.percentOfQuota) / 100).toFixed(2));
  }
  return Number((duty.reducedPeriodsPerWeek ?? 0).toFixed(2));
}

export function getDutyModeInfo(
  dutyId: string,
  modeMap: DutyModeMap,
): { calculationMode: DutyCalculationMode; percentOfQuota: number | null } {
  const cfg = modeMap[dutyId];
  if (cfg?.mode === 'PERCENT_OF_QUOTA') {
    return {
      calculationMode: 'PERCENT_OF_QUOTA',
      percentOfQuota: typeof cfg.percentOfQuota === 'number' ? cfg.percentOfQuota : 0,
    };
  }
  return { calculationMode: 'FIXED_PERIODS', percentOfQuota: null };
}
