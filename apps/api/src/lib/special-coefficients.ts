import { SpecialProgrammeType } from '@prisma/client';
import { z } from 'zod';
import { prisma } from './prisma';

export interface SpecialCoefficients {
  gddpClassCoef: number;
  gddpGroupCoef: number;
  hdtnClassCoef: number;
  hdtnGroupCoef: number;
}

export const DEFAULT_SPECIAL_COEFFICIENTS: SpecialCoefficients = {
  gddpClassCoef: 1.0,
  gddpGroupCoef: 1.5,
  hdtnClassCoef: 1.0,
  hdtnGroupCoef: 1.5,
};

export const SPECIAL_COEFFICIENTS_AUDIT_ACTION = 'SPECIAL_COEFFICIENTS_UPDATED';

export const specialCoefficientsSchema = z.object({
  gddpClassCoef: z.number().finite().min(0.1).max(5.0),
  gddpGroupCoef: z.number().finite().min(0.1).max(5.0),
  hdtnClassCoef: z.number().finite().min(0.1).max(5.0),
  hdtnGroupCoef: z.number().finite().min(0.1).max(5.0),
});

function sanitizeCoef(val: unknown, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0.1 || num > 5.0) return fallback;
  return Number(num.toFixed(2));
}

export async function getSpecialCoefficients(yearId: string): Promise<SpecialCoefficients> {
  const log = await prisma.auditLog.findFirst({
    where: {
      action: SPECIAL_COEFFICIENTS_AUDIT_ACTION,
      entityType: 'AcademicYear',
      entityId: yearId,
    },
    orderBy: { createdAt: 'desc' },
    select: { metadata: true },
  });

  if (!log || !log.metadata || typeof log.metadata !== 'object') {
    return { ...DEFAULT_SPECIAL_COEFFICIENTS };
  }

  const meta = log.metadata as Record<string, unknown>;
  return {
    gddpClassCoef: sanitizeCoef(meta.gddpClassCoef, DEFAULT_SPECIAL_COEFFICIENTS.gddpClassCoef),
    gddpGroupCoef: sanitizeCoef(meta.gddpGroupCoef, DEFAULT_SPECIAL_COEFFICIENTS.gddpGroupCoef),
    hdtnClassCoef: sanitizeCoef(meta.hdtnClassCoef, DEFAULT_SPECIAL_COEFFICIENTS.hdtnClassCoef),
    hdtnGroupCoef: sanitizeCoef(meta.hdtnGroupCoef, DEFAULT_SPECIAL_COEFFICIENTS.hdtnGroupCoef),
  };
}

export type ActivityScopeGroup = 'CLASS' | 'GROUP';

export interface ActivityMeta {
  scope: ActivityScopeGroup;
  rawPeriods: number;
}

const ACTIVITY_META_REGEX = /\s*\[META:scope=(CLASS|GROUP);raw=([0-9]+(?:\.[0-9]+)?)\]\s*/g;

export function resolveActivityCoefficient(
  coefs: SpecialCoefficients,
  programmeType: SpecialProgrammeType,
  isGroupScope: boolean,
): number {
  if (programmeType === SpecialProgrammeType.GDDP) {
    return isGroupScope ? coefs.gddpGroupCoef : coefs.gddpClassCoef;
  }
  return isGroupScope ? coefs.hdtnGroupCoef : coefs.hdtnClassCoef;
}

export function getCoefficientForActivity(
  coefs: SpecialCoefficients,
  programmeType: SpecialProgrammeType,
  scope: 'CLASS' | 'GRADE' | 'SCHOOL',
): number {
  return resolveActivityCoefficient(coefs, programmeType, scope !== 'CLASS');
}

export function computeConvertedPeriods(rawPeriods: number, coef: number): number {
  return Number((rawPeriods * coef).toFixed(2));
}

export function formatCoefLabel(coef: number): string {
  const clean = Number(coef.toFixed(2));
  return `×${Number.isInteger(clean) ? clean.toFixed(1) : clean}`;
}

export function parseActivityMeta(note: string | null | undefined): ActivityMeta | null {
  if (!note) return null;
  const regex = new RegExp(ACTIVITY_META_REGEX.source);
  const match = regex.exec(note);
  if (!match) return null;
  const scope: ActivityScopeGroup = match[1] === 'CLASS' ? 'CLASS' : 'GROUP';
  const rawPeriods = Number(match[2]);
  if (!Number.isFinite(rawPeriods) || rawPeriods < 0) return null;
  return { scope, rawPeriods };
}

export function stripActivityMeta(note: string | null | undefined): string | null {
  if (!note) return null;
  const cleaned = note.replace(ACTIVITY_META_REGEX, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.length > 0 ? cleaned : null;
}

export function encodeActivityMeta(
  note: string | null | undefined,
  meta: ActivityMeta,
): string {
  const cleaned = stripActivityMeta(note);
  const rawClean = Number(meta.rawPeriods.toFixed(4));
  const tag = `[META:scope=${meta.scope};raw=${rawClean}]`;
  return cleaned ? `${cleaned} ${tag}` : tag;
}
