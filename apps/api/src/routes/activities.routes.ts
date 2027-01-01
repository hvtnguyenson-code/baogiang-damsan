import { Router } from 'express';
import ExcelJS from 'exceljs';
import multer from 'multer';
import crypto from 'crypto';
import { ChangeStatus, SpecialProgrammeType, UserRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { recordAudit } from '../lib/audit';
import {
  computeConvertedPeriods,
  encodeActivityMeta,
  getCoefficientForActivity,
  getSpecialCoefficients,
  resolveActivityCoefficient,
  stripActivityMeta,
} from '../lib/special-coefficients';
import { requireAuth } from '../middleware/auth';

export const activitiesRouter = Router();
activitiesRouter.use(requireAuth);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

const PROGRAMME_PLAN_AUDIT_ACTION = 'PROGRAMME_PLAN_UPDATED';

export type PlanScope = 'CLASS' | 'GRADE' | 'SCHOOL';

export interface ProgrammePlanItem {
  id: string;
  programmeType: SpecialProgrammeType;
  gradeLevel: number | null;
  ppctText: string;
  rawPeriods: number;
  weekFrom: number;
  weekTo: number;
  scope: PlanScope;
  title: string;
  teacherNamesRaw: string;
  teacherIds: string[];
  useHomeroomTeachers: boolean;
  unmatchedNames: string[];
}

interface StoredProgrammePlans {
  gddp: ProgrammePlanItem[];
  hdtn: ProgrammePlanItem[];
}

function normalizeVi(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeProgrammeType(val: unknown): SpecialProgrammeType | null {
  const s = String(val ?? '').trim().toUpperCase();
  if (s === 'GDDP' || s === 'GDĐP') return SpecialProgrammeType.GDDP;
  if (s === 'HDTN' || s === 'HDTN_HN' || s === 'HDTN-HN' || s === 'HĐTN' || s === 'HĐTN-HN') {
    return SpecialProgrammeType.HDTN_HN;
  }
  return null;
}

function cellToString(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') {
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((rt) => rt.text).join('').trim();
    }
    if ('text' in val && val.text !== undefined) return String(val.text).trim();
    if ('result' in val && val.result !== undefined) return String(val.result).trim();
    if (val instanceof Date) return val.toISOString().slice(0, 10);
  }
  return String(val).trim();
}

function parseNumberRange(text: string): { from: number; to: number; count: number } | null {
  const cleaned = text.replace(/tuần|tiết|tuan|tiet/gi, '').trim();
  if (!cleaned) return null;
  const nums = cleaned.match(/\d+(?:[.,]\d+)?/g)?.map((n) => Number(n.replace(',', '.'))) ?? [];
  if (nums.length === 0) return null;
  if (nums.length === 1) {
    const n = nums[0];
    return { from: n, to: n, count: 1 };
  }
  const first = nums[0];
  const last = nums[nums.length - 1];
  if (cleaned.includes('-') || cleaned.includes('–') || cleaned.includes('—') || /đến|den|to/i.test(cleaned)) {
    const min = Math.min(first, last);
    const max = Math.max(first, last);
    return { from: min, to: max, count: Math.max(1, Math.round(max - min + 1)) };
  }
  const unique = Array.from(new Set(nums));
  return { from: Math.min(...unique), to: Math.max(...unique), count: unique.length };
}

function parseGradeLevel(text: string): number | null {
  const m = text.match(/1[012]/);
  return m ? Number(m[0]) : null;
}

function parseScope(text: string): PlanScope {
  const norm = normalizeVi(text);
  if (norm.includes('toan truong') || norm.includes('truong') || norm === 'school') return 'SCHOOL';
  if (norm.includes('lop') || norm === 'class' || norm.includes('gvcn')) return 'CLASS';
  return 'GRADE';
}

function splitTeacherNames(raw: string): string[] {
  return raw
    .split(/[,;+\n\r/]+/)
    .map((s) => s.replace(/^\s*[-•*]\s*/, '').trim())
    .filter((s) => s.length > 0);
}

async function getStoredPlans(yearId: string): Promise<StoredProgrammePlans> {
  const log = await prisma.auditLog.findFirst({
    where: {
      action: PROGRAMME_PLAN_AUDIT_ACTION,
      entityType: 'AcademicYear',
      entityId: yearId,
    },
    orderBy: { createdAt: 'desc' },
    select: { metadata: true },
  });
  if (!log || !log.metadata || typeof log.metadata !== 'object') {
    return { gddp: [], hdtn: [] };
  }
  const meta = log.metadata as Record<string, unknown>;
  return {
    gddp: Array.isArray(meta.gddp) ? (meta.gddp as ProgrammePlanItem[]) : [],
    hdtn: Array.isArray(meta.hdtn) ? (meta.hdtn as ProgrammePlanItem[]) : [],
  };
}

async function saveStoredPlans(
  yearId: string,
  plans: StoredProgrammePlans,
  actorId: string,
  summary: string,
  req: Parameters<typeof recordAudit>[0]['req'],
) {
  await recordAudit({
    actorId,
    action: PROGRAMME_PLAN_AUDIT_ACTION,
    entityType: 'AcademicYear',
    entityId: yearId,
    summary,
    metadata: plans as unknown as Record<string, unknown>,
    req,
  });
}

async function getActivityPermissions(yearId: string, userId: string, role: UserRole) {
  const isBghOrAdmin = ([UserRole.ADMIN, UserRole.PRINCIPAL, UserRole.DEPUTY_PRINCIPAL] as UserRole[]).includes(role);
  if (isBghOrAdmin) {
    return { canManageGddp: true, canManageHdtn: true, canManage: true };
  }

  const coordAssignments = await prisma.dutyAssignment.findMany({
    where: {
      academicYearId: yearId,
      userId,
      duty: { isCoordinatorRole: true },
    },
    include: { duty: { select: { code: true, name: true } } },
  });

  let canManageGddp = false;
  let canManageHdtn = false;
  for (const a of coordAssignments) {
    const code = a.duty.code.toUpperCase();
    const name = a.duty.name.toLowerCase();
    if (code.includes('GDDP') || name.includes('gdđp') || name.includes('địa phương')) {
      canManageGddp = true;
    } else if (code.includes('HDTN') || name.includes('hđtn') || name.includes('trải nghiệm')) {
      canManageHdtn = true;
    } else {
      canManageGddp = true;
      canManageHdtn = true;
    }
  }

  return {
    canManageGddp,
    canManageHdtn,
    canManage: canManageGddp || canManageHdtn,
  };
}

// ============================================================================
// TẢI MẪU EXCEL CHUẨN ĐAM SAN: GDĐP (5 CỘT) & HĐTN-HN (7 CỘT)
// ============================================================================

activitiesRouter.get('/templates/gddp', async (_req, res, next) => {
  try {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('KE_HOACH_GDDP');
    const header = ws.addRow(['Khối', 'Tiết PPCT', 'Tuần dạy', 'Nội dung', 'Giáo viên dạy']);
    header.font = { name: 'Times New Roman', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    header.alignment = { horizontal: 'center', vertical: 'middle' };

    const samples = [
      [10, '1-2', '1-2', 'Chủ đề 1: Khái quát về lịch sử, địa lí địa phương', 'Nguyễn Văn A, Trần Thị B'],
      [11, '1-2', '3-4', 'Chủ đề 1: Văn hóa truyền thống các dân tộc', 'Lê Văn C'],
      [12, '1', '5', 'Chủ đề 1: Định hướng nghề nghiệp gắn với địa phương', 'Phạm Thị D'],
    ];
    for (const row of samples) {
      const r = ws.addRow(row);
      r.font = { name: 'Times New Roman', size: 11 };
    }
    [10, 14, 14, 48, 30].forEach((w, i) => {
      ws.getColumn(i + 1).width = w;
    });
    ws.eachRow((row) => {
      row.eachCell((cell) => {
        cell.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
      });
    });

    const buffer = await wb.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Mau_PPCT_GDDP_5cot.xlsx"');
    res.send(Buffer.from(buffer));
  } catch (err) {
    next(err);
  }
});

activitiesRouter.get('/templates/hdtn', async (_req, res, next) => {
  try {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('KE_HOACH_HDTN');
    const header = ws.addRow(['Tuần từ', 'Tuần đến', 'Số tiết', 'Quy mô tổ chức', 'Khối', 'Chủ đề', 'Người thực hiện']);
    header.font = { name: 'Times New Roman', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } };
    header.alignment = { horizontal: 'center', vertical: 'middle' };

    const samples = [
      [1, 1, 1, 'Theo lớp', 10, 'Chủ đề 1: Phát huy truyền thống nhà trường', 'GVCN'],
      [2, 2, 2, 'Theo khối', 11, 'Chủ đề 2: Khám phá bản thân và rèn luyện kỹ năng', 'Nguyễn Văn A, Trần Thị B'],
      [3, 3, 2, 'Toàn trường', '', 'Sinh hoạt dưới cờ: Chào năm học mới', 'Nguyễn Văn A, Lê Văn C'],
    ];
    for (const row of samples) {
      const r = ws.addRow(row);
      r.font = { name: 'Times New Roman', size: 11 };
    }
    [10, 10, 10, 18, 10, 46, 30].forEach((w, i) => {
      ws.getColumn(i + 1).width = w;
    });
    ws.eachRow((row) => {
      row.eachCell((cell) => {
        cell.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
      });
    });

    const buffer = await wb.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Mau_PPCT_HDTN_7cot.xlsx"');
    res.send(Buffer.from(buffer));
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// KẾ HOẠCH NĂM HỌC PPCT GDĐP / HĐTN-HN & XÁC NHẬN HÀNG TUẦN 1 CÚ BẤM
// ============================================================================

const addDaysIso = (iso: string, days: number): string => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};

const fmtShortDayMonth = (iso: string): string => {
  const [, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}`;
};

function computePlanItemDefaultDate(
  week: { startDate: Date; endDate: Date } | undefined,
  programmeType: SpecialProgrammeType,
): { defaultDate: string | null; weekDateRange: string | null } {
  if (!week) return { defaultDate: null, weekDateRange: null };
  const startIso = week.startDate.toISOString().slice(0, 10);
  const endIso = week.endDate.toISOString().slice(0, 10);
  const offset = programmeType === SpecialProgrammeType.GDDP ? 2 : 5;
  const candidate = addDaysIso(startIso, offset);
  const defaultDate = candidate <= endIso ? candidate : endIso;
  const weekDateRange = `${fmtShortDayMonth(startIso)} – ${fmtShortDayMonth(endIso)}`;
  return { defaultDate, weekDateRange };
}

activitiesRouter.get('/years/:yearId/programme-plan', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const filterType = req.query.programmeType ? normalizeProgrammeType(req.query.programmeType) : null;

    const [perms, plans, coefficients, confirmedActivities, rawClasses, teachers, weeks] = await Promise.all([
      getActivityPermissions(yearId, req.user!.id, req.user!.role),
      getStoredPlans(yearId),
      getSpecialCoefficients(yearId),
      prisma.specialActivity.findMany({
        where: {
          academicYearId: yearId,
          status: ChangeStatus.CONFIRMED,
          note: { contains: '[PLAN:' },
        },
        select: { id: true, date: true, periodsCount: true, note: true, teacherId: true, programmeType: true },
        orderBy: { date: 'desc' },
      }),
      prisma.schoolClass.findMany({
        where: { academicYearId: yearId },
        orderBy: [{ gradeLevel: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true, gradeLevel: true, homeroomTeacherId: true },
      }),
      prisma.user.findMany({
        where: { isActive: true, isTeaching: true },
        orderBy: { fullName: 'asc' },
        select: { id: true, fullName: true },
      }),
      prisma.academicWeek.findMany({
        where: { academicYearId: yearId },
        select: { weekNumber: true, startDate: true, endDate: true },
        orderBy: { weekNumber: 'asc' },
      }),
    ]);

    const weekByNumber = new Map(weeks.map((w) => [w.weekNumber, w]));

    const confirmedMap = new Map<string, { count: number; date: string; totalPeriods: number }>();
    const planTagRegex = /\[PLAN:([^\]]+)\]/;
    for (const act of confirmedActivities) {
      const m = (act.note ?? '').match(planTagRegex);
      if (!m) continue;
      const planId = m[1];
      const existing = confirmedMap.get(planId);
      const isoDate = act.date.toISOString().slice(0, 10);
      if (!existing) {
        confirmedMap.set(planId, { count: 1, date: isoDate, totalPeriods: act.periodsCount });
      } else {
        existing.count += 1;
        existing.totalPeriods = Number((existing.totalPeriods + act.periodsCount).toFixed(2));
        if (isoDate > existing.date) existing.date = isoDate;
      }
    }

    const teacherNameById = new Map(teachers.map((t) => [t.id, t.fullName]));
    const homeroomsByGrade = new Map<number, string[]>();
    for (const cls of rawClasses) {
      if (!cls.homeroomTeacherId) continue;
      const list = homeroomsByGrade.get(cls.gradeLevel) ?? [];
      if (!list.includes(cls.homeroomTeacherId)) list.push(cls.homeroomTeacherId);
      homeroomsByGrade.set(cls.gradeLevel, list);
    }

    const enrich = (items: ProgrammePlanItem[]) =>
      items.map((item) => {
        const c = confirmedMap.get(item.id);
        const coef = getCoefficientForActivity(coefficients, item.programmeType, item.scope);
        const periodsPerTeacher = Number((item.rawPeriods * coef).toFixed(2));
        const { defaultDate, weekDateRange } = computePlanItemDefaultDate(
          weekByNumber.get(item.weekFrom),
          item.programmeType,
        );
        return {
          ...item,
          coefficient: coef,
          periodsPerTeacher,
          defaultDate,
          weekDateRange,
          isConfirmed: Boolean(c),
          confirmedDate: c?.date ?? null,
          confirmedCount: c?.count ?? 0,
          confirmedTotalPeriods: c?.totalPeriods ?? 0,
        };
      });

    const gddpItems = enrich(plans.gddp);
    const hdtnItems = enrich(plans.hdtn);
    const selectedItems =
      filterType === SpecialProgrammeType.GDDP
        ? gddpItems
        : filterType === SpecialProgrammeType.HDTN_HN
          ? hdtnItems
          : [...gddpItems, ...hdtnItems];

    // Tổng hợp số tiết dự kiến phân công theo từng GV
    const summaryMap = new Map<
      string,
      { teacherId: string; fullName: string; gddpPlanned: number; hdtnPlanned: number; totalPlanned: number; itemCount: number }
    >();
    for (const item of [...gddpItems, ...hdtnItems]) {
      const targetTeacherIds =
        item.scope === 'CLASS' || item.useHomeroomTeachers
          ? item.gradeLevel
            ? (homeroomsByGrade.get(item.gradeLevel) ?? [])
            : Array.from(new Set(rawClasses.map((c) => c.homeroomTeacherId).filter((id): id is string => Boolean(id))))
          : item.teacherIds;
      for (const tid of targetTeacherIds) {
        const name = teacherNameById.get(tid);
        if (!name) continue;
        const cur = summaryMap.get(tid) ?? {
          teacherId: tid,
          fullName: name,
          gddpPlanned: 0,
          hdtnPlanned: 0,
          totalPlanned: 0,
          itemCount: 0,
        };
        if (item.programmeType === SpecialProgrammeType.GDDP) {
          cur.gddpPlanned = Number((cur.gddpPlanned + item.periodsPerTeacher).toFixed(2));
        } else {
          cur.hdtnPlanned = Number((cur.hdtnPlanned + item.periodsPerTeacher).toFixed(2));
        }
        cur.totalPlanned = Number((cur.gddpPlanned + cur.hdtnPlanned).toFixed(2));
        cur.itemCount += 1;
        summaryMap.set(tid, cur);
      }
    }

    const teacherSummary = Array.from(summaryMap.values()).sort((a, b) =>
      b.totalPlanned - a.totalPlanned || a.fullName.localeCompare(b.fullName, 'vi'),
    );

    res.json({
      items: selectedItems,
      plans: { GDDP: gddpItems, HDTN_HN: hdtnItems },
      teacherSummary,
      coefficients,
      canManage: perms.canManage,
      canManageGddp: perms.canManageGddp,
      canManageHdtn: perms.canManageHdtn,
    });
  } catch (err) {
    next(err);
  }
});

const planItemSchema = z.object({
  id: z.string().min(1),
  programmeType: z.nativeEnum(SpecialProgrammeType),
  gradeLevel: z.number().int().min(10).max(12).nullable(),
  ppctText: z.string().max(50).default(''),
  rawPeriods: z.number().finite().min(0.5).max(30),
  weekFrom: z.number().int().min(1).max(40),
  weekTo: z.number().int().min(1).max(40),
  scope: z.enum(['CLASS', 'GRADE', 'SCHOOL']),
  title: z.string().trim().min(1).max(300),
  teacherNamesRaw: z.string().max(500).default(''),
  teacherIds: z.array(z.string()).default([]),
  useHomeroomTeachers: z.boolean().default(false),
  unmatchedNames: z.array(z.string()).default([]),
});

const savePlanSchema = z.object({
  programmeType: z.string(),
  items: z.array(planItemSchema),
});

activitiesRouter.put('/years/:yearId/programme-plan', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const parsed = savePlanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu kế hoạch không hợp lệ.' });
      return;
    }

    const progType = normalizeProgrammeType(parsed.data.programmeType);
    if (!progType) {
      res.status(400).json({ error: 'Loại chương trình phải là GDDP hoặc HDTN_HN.' });
      return;
    }

    const perms = await getActivityPermissions(yearId, req.user!.id, req.user!.role);
    const allowed = progType === SpecialProgrammeType.GDDP ? perms.canManageGddp : perms.canManageHdtn;
    if (!allowed) {
      res.status(403).json({
        error: `Chỉ Đầu mối Điều phối ${progType === SpecialProgrammeType.GDDP ? 'GDĐP' : 'HĐTN-HN'} hoặc Ban Giám hiệu mới có quyền sửa kế hoạch này.`,
      });
      return;
    }

    const current = await getStoredPlans(yearId);
    const nextPlans: StoredProgrammePlans = {
      gddp: progType === SpecialProgrammeType.GDDP ? parsed.data.items.map((it) => ({ ...it, programmeType: SpecialProgrammeType.GDDP })) : current.gddp,
      hdtn: progType === SpecialProgrammeType.HDTN_HN ? parsed.data.items.map((it) => ({ ...it, programmeType: SpecialProgrammeType.HDTN_HN })) : current.hdtn,
    };

    await saveStoredPlans(
      yearId,
      nextPlans,
      req.user!.id,
      `Cập nhật kế hoạch PPCT ${progType === SpecialProgrammeType.GDDP ? 'GDĐP' : 'HĐTN-HN'} (${parsed.data.items.length} dòng)`,
      req,
    );

    res.json({ ok: true, count: parsed.data.items.length });
  } catch (err) {
    next(err);
  }
});

activitiesRouter.post('/years/:yearId/programme-plan/import', upload.single('file'), async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const progType = normalizeProgrammeType(req.body?.programmeType);
    if (!progType) {
      res.status(400).json({ error: 'Vui lòng chọn chương trình (GDDP hoặc HDTN_HN).' });
      return;
    }

    const perms = await getActivityPermissions(yearId, req.user!.id, req.user!.role);
    const allowed = progType === SpecialProgrammeType.GDDP ? perms.canManageGddp : perms.canManageHdtn;
    if (!allowed) {
      res.status(403).json({
        error: `Chỉ Đầu mối Điều phối ${progType === SpecialProgrammeType.GDDP ? 'GDĐP' : 'HĐTN-HN'} hoặc Ban Giám hiệu mới có quyền nhập kế hoạch này.`,
      });
      return;
    }

    if (!req.file) {
      res.status(400).json({ error: 'Vui lòng chọn file Excel (.xlsx) cần nhập.' });
      return;
    }

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(req.file.buffer as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    if (!ws) {
      res.status(400).json({ error: 'File Excel không có sheet dữ liệu.' });
      return;
    }

    const users = await prisma.user.findMany({
      where: { isActive: true, isTeaching: true },
      select: { id: true, fullName: true, username: true },
    });

    const userByNormName = new Map<string, string>();
    const userByNormUsername = new Map<string, string>();
    for (const u of users) {
      userByNormName.set(normalizeVi(u.fullName), u.id);
      userByNormUsername.set(normalizeVi(u.username), u.id);
    }

    const matchTeachers = (rawNames: string): { teacherIds: string[]; unmatched: string[]; isGvcn: boolean } => {
      const tokens = splitTeacherNames(rawNames);
      const teacherIds: string[] = [];
      const unmatched: string[] = [];
      let isGvcn = false;

      for (const tok of tokens) {
        const norm = normalizeVi(tok);
        if (!norm) continue;
        if (norm === 'gvcn' || norm.includes('giao vien chu nhiem') || norm.startsWith('gvcn ')) {
          isGvcn = true;
          continue;
        }
        const byName = userByNormName.get(norm);
        const byUser = userByNormUsername.get(norm);
        const matchedId = byName ?? byUser;
        if (matchedId) {
          if (!teacherIds.includes(matchedId)) teacherIds.push(matchedId);
        } else {
          // Thử khớp một phần nếu tên Excel có ghi thêm tiền tố Thầy/Cô
          const stripped = norm.replace(/^(thay|co|gv)\s+/, '').trim();
          const fallbackId = userByNormName.get(stripped);
          if (fallbackId) {
            if (!teacherIds.includes(fallbackId)) teacherIds.push(fallbackId);
          } else {
            unmatched.push(tok);
          }
        }
      }

      return { teacherIds, unmatched, isGvcn };
    };

    const items: ProgrammePlanItem[] = [];
    const warnings: string[] = [];
    const allUnmatched = new Set<string>();

    ws.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return; // bỏ qua dòng tiêu đề

      if (progType === SpecialProgrammeType.GDDP) {
        // 5 cột: Khối | Tiết PPCT | Tuần dạy | Nội dung | Giáo viên dạy
        const gradeRaw = cellToString(row.getCell(1).value);
        const ppctRaw = cellToString(row.getCell(2).value);
        const weekRaw = cellToString(row.getCell(3).value);
        const title = cellToString(row.getCell(4).value);
        const teacherRaw = cellToString(row.getCell(5).value);

        if (!gradeRaw && !ppctRaw && !title) return;
        if (!title) {
          warnings.push(`Dòng ${rowNumber}: thiếu nội dung, đã bỏ qua.`);
          return;
        }

        const gradeLevel = parseGradeLevel(gradeRaw);
        const ppctParsed = parseNumberRange(ppctRaw);
        const weekParsed = parseNumberRange(weekRaw);
        const rawPeriods = ppctParsed?.count ?? 1;
        const weekFrom = weekParsed ? Math.max(1, Math.min(40, Math.round(weekParsed.from))) : 1;
        const weekTo = weekParsed ? Math.max(weekFrom, Math.min(40, Math.round(weekParsed.to))) : weekFrom;

        const { teacherIds, unmatched, isGvcn } = matchTeachers(teacherRaw);
        unmatched.forEach((n) => allUnmatched.add(n));
        if (unmatched.length > 0) {
          warnings.push(`Dòng ${rowNumber} ("${title.slice(0, 40)}"): chưa khớp GV [${unmatched.join(', ')}].`);
        }

        items.push({
          id: `gddp-${crypto.randomBytes(4).toString('hex')}`,
          programmeType: SpecialProgrammeType.GDDP,
          gradeLevel,
          ppctText: ppctRaw || String(rawPeriods),
          rawPeriods,
          weekFrom,
          weekTo,
          scope: isGvcn ? 'CLASS' : gradeLevel ? 'GRADE' : 'SCHOOL',
          title,
          teacherNamesRaw: teacherRaw,
          teacherIds,
          useHomeroomTeachers: isGvcn,
          unmatchedNames: unmatched,
        });
      } else {
        // 7 cột: Tuần từ | Tuần đến | Số tiết | Quy mô tổ chức | Khối | Chủ đề | Người thực hiện
        const weekFromRaw = cellToString(row.getCell(1).value);
        const weekToRaw = cellToString(row.getCell(2).value);
        const periodsRaw = cellToString(row.getCell(3).value);
        const scopeRaw = cellToString(row.getCell(4).value);
        const gradeRaw = cellToString(row.getCell(5).value);
        const title = cellToString(row.getCell(6).value);
        const teacherRaw = cellToString(row.getCell(7).value);

        if (!weekFromRaw && !title && !scopeRaw) return;
        if (!title) {
          warnings.push(`Dòng ${rowNumber}: thiếu chủ đề, đã bỏ qua.`);
          return;
        }

        const wfNum = Number(weekFromRaw.replace(/[^\d]/g, '')) || 1;
        const wtNum = Number(weekToRaw.replace(/[^\d]/g, '')) || wfNum;
        const weekFrom = Math.max(1, Math.min(40, wfNum));
        const weekTo = Math.max(weekFrom, Math.min(40, wtNum));
        const rawPeriodsVal = Number(periodsRaw.replace(',', '.'));
        const rawPeriods = Number.isFinite(rawPeriodsVal) && rawPeriodsVal > 0 ? rawPeriodsVal : 1;
        const scope = parseScope(scopeRaw);
        const gradeLevel = scope === 'SCHOOL' ? null : parseGradeLevel(gradeRaw);

        const { teacherIds, unmatched, isGvcn } = matchTeachers(teacherRaw);
        const useHomeroomTeachers = scope === 'CLASS' || isGvcn;
        if (!useHomeroomTeachers) {
          unmatched.forEach((n) => allUnmatched.add(n));
          if (unmatched.length > 0) {
            warnings.push(`Dòng ${rowNumber} ("${title.slice(0, 40)}"): chưa khớp GV [${unmatched.join(', ')}].`);
          }
        }

        items.push({
          id: `hdtn-${crypto.randomBytes(4).toString('hex')}`,
          programmeType: SpecialProgrammeType.HDTN_HN,
          gradeLevel,
          ppctText: `${rawPeriods} tiết`,
          rawPeriods,
          weekFrom,
          weekTo,
          scope,
          title,
          teacherNamesRaw: teacherRaw,
          teacherIds: useHomeroomTeachers ? [] : teacherIds,
          useHomeroomTeachers,
          unmatchedNames: useHomeroomTeachers ? [] : unmatched,
        });
      }
    });

    if (items.length === 0) {
      res.status(400).json({ error: 'Không đọc được dòng kế hoạch hợp lệ nào trong file Excel.' });
      return;
    }

    const current = await getStoredPlans(yearId);
    const nextPlans: StoredProgrammePlans = {
      gddp: progType === SpecialProgrammeType.GDDP ? items : current.gddp,
      hdtn: progType === SpecialProgrammeType.HDTN_HN ? items : current.hdtn,
    };

    await saveStoredPlans(
      yearId,
      nextPlans,
      req.user!.id,
      `Nhập kế hoạch PPCT ${progType === SpecialProgrammeType.GDDP ? 'GDĐP' : 'HĐTN-HN'} từ file Excel (${items.length} dòng, ${allUnmatched.size} tên GV chưa khớp)`,
      req,
    );

    res.json({
      items,
      importedCount: items.length,
      warnings,
      unmatchedTeachers: Array.from(allUnmatched),
    });
  } catch (err) {
    next(err);
  }
});

const confirmPlanItemSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày xác nhận phải đúng định dạng YYYY-MM-DD.').optional(),
  rawPeriods: z.number().finite().min(0.5).max(30).optional(),
  teacherIds: z.array(z.string().min(1)).optional(),
  classIds: z.array(z.string().min(1)).optional(),
  note: z.string().max(300).optional(),
  force: z.boolean().optional(),
});

activitiesRouter.post('/years/:yearId/programme-plan/:itemId/confirm', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const itemId = String(req.params.itemId);
    const parsed = confirmPlanItemSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu xác nhận không hợp lệ.' });
      return;
    }

    const plans = await getStoredPlans(yearId);
    const item = [...plans.gddp, ...plans.hdtn].find((it) => it.id === itemId);
    if (!item) {
      res.status(404).json({ error: 'Không tìm thấy dòng kế hoạch này.' });
      return;
    }

    const perms = await getActivityPermissions(yearId, req.user!.id, req.user!.role);
    const allowed = item.programmeType === SpecialProgrammeType.GDDP ? perms.canManageGddp : perms.canManageHdtn;
    if (!allowed) {
      res.status(403).json({
        error: `Chỉ Đầu mối Điều phối ${item.programmeType === SpecialProgrammeType.GDDP ? 'GDĐP' : 'HĐTN-HN'} hoặc Ban Giám hiệu mới có quyền xác nhận dòng kế hoạch này.`,
      });
      return;
    }

    const planTag = `[PLAN:${item.id}]`;
    const existingConfirmed = await prisma.specialActivity.count({
      where: {
        academicYearId: yearId,
        status: ChangeStatus.CONFIRMED,
        note: { contains: planTag },
      },
    });
    if (existingConfirmed > 0 && !parsed.data.force) {
      res.status(409).json({
        error: `Dòng kế hoạch này đã được xác nhận (${existingConfirmed} bản ghi). Nếu muốn xác nhận bổ sung, hãy chọn xác nhận lại.`,
        alreadyConfirmed: true,
      });
      return;
    }

    const coefficients = await getSpecialCoefficients(yearId);
    const isClassConfirm = item.scope === 'CLASS' || item.useHomeroomTeachers;
    const coef = resolveActivityCoefficient(coefficients, item.programmeType, !isClassConfirm);
    const rawP = parsed.data.rawPeriods ?? item.rawPeriods;
    const convertedPerTeacher = computeConvertedPeriods(rawP, coef);

    const ppctTag = item.gradeLevel
      ? `[PPCT K${item.gradeLevel} · Tiết ${item.ppctText || rawP}]`
      : `[PPCT · ${item.ppctText || `${rawP} tiết`}]`;
    const extraNote = parsed.data.note?.trim() ?? '';
    const baseFinalNote = [planTag, ppctTag, extraNote].filter(Boolean).join(' ');
    const finalNote = encodeActivityMeta(baseFinalNote, {
      scope: isClassConfirm ? 'CLASS' : 'GROUP',
      rawPeriods: rawP,
    });
    const now = new Date();
    let effectiveDateIso = parsed.data.date;
    if (!effectiveDateIso) {
      const plannedWeek = await prisma.academicWeek.findFirst({
        where: { academicYearId: yearId, weekNumber: item.weekFrom },
        select: { startDate: true, endDate: true },
      });
      const { defaultDate } = computePlanItemDefaultDate(plannedWeek ?? undefined, item.programmeType);
      if (!defaultDate) {
        res.status(400).json({ error: `Không tìm thấy Tuần ${item.weekFrom} của năm học để tự gắn ngày. Vui lòng chọn ngày cụ thể.` });
        return;
      }
      effectiveDateIso = defaultDate;
    }
    const activityDate = new Date(effectiveDateIso);

    // Nhánh THEO LỚP / GVCN
    if (isClassConfirm) {
      const targetClasses = await prisma.schoolClass.findMany({
        where: {
          academicYearId: yearId,
          ...(parsed.data.classIds && parsed.data.classIds.length > 0
            ? { id: { in: parsed.data.classIds } }
            : item.gradeLevel
              ? { gradeLevel: item.gradeLevel }
              : {}),
        },
        orderBy: [{ gradeLevel: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true, homeroomTeacherId: true },
      });

      const validClasses = targetClasses.filter((c) => c.homeroomTeacherId);
      if (validClasses.length === 0) {
        res.status(400).json({
          error: 'Không tìm thấy lớp có Giáo viên chủ nhiệm phù hợp. Vui lòng gán GVCN ở mục Phân công trước.',
        });
        return;
      }

      const createdList = await prisma.$transaction(async (tx) => {
        if (parsed.data.force) {
          await tx.specialActivity.deleteMany({
            where: {
              academicYearId: yearId,
              note: { contains: planTag },
            },
          });
        }
        const results = [];
        for (const cls of validClasses) {
          results.push(
            await tx.specialActivity.create({
              data: {
                academicYearId: yearId,
                programmeType: item.programmeType,
                title: item.title,
                date: activityDate,
                classId: cls.id,
                teacherId: cls.homeroomTeacherId!,
                periodsCount: convertedPerTeacher,
                status: ChangeStatus.CONFIRMED,
                confirmedAt: now,
                note: finalNote,
              },
              include: {
                class: { select: { name: true } },
                teacher: { select: { fullName: true } },
              },
            }),
          );
        }
        return results;
      });

      await recordAudit({
        actorId: req.user!.id,
        action: 'PROGRAMME_PLAN_CONFIRMED',
        entityType: 'SpecialActivity',
        entityId: createdList[0]?.id,
        summary: `Xác nhận kế hoạch ${item.programmeType === SpecialProgrammeType.GDDP ? 'GDĐP' : 'HĐTN-HN'} "${item.title}" (${createdList.length} lớp, ${rawP} × ${coef} = ${convertedPerTeacher} tiết/GVCN, ngày ${effectiveDateIso})`,
        metadata: { planItemId: item.id, count: createdList.length, coef, rawPeriods: rawP, convertedPerTeacher, date: effectiveDateIso, replaced: Boolean(parsed.data.force) },
        req,
      });

      res.status(201).json({
        count: createdList.length,
        periodsPerTeacher: convertedPerTeacher,
        coefficient: coef,
        date: effectiveDateIso,
        replaced: Boolean(parsed.data.force),
        activities: createdList.map((a) => ({ ...a, note: stripActivityMeta(a.note) })),
      });
      return;
    }

    // Nhánh THEO KHỐI / TOÀN TRƯỜNG
    const targetTeacherIds = Array.from(
      new Set(
        parsed.data.teacherIds && parsed.data.teacherIds.length > 0
          ? parsed.data.teacherIds
          : item.teacherIds,
      ),
    );
    if (targetTeacherIds.length === 0) {
      res.status(400).json({ error: 'Vui lòng chọn ít nhất 1 giáo viên tham gia trước khi xác nhận.' });
      return;
    }

    const createdList = await prisma.$transaction(async (tx) => {
      if (parsed.data.force) {
        await tx.specialActivity.deleteMany({
          where: {
            academicYearId: yearId,
            note: { contains: planTag },
          },
        });
      }
      const results = [];
      for (const tid of targetTeacherIds) {
        results.push(
          await tx.specialActivity.create({
            data: {
              academicYearId: yearId,
              programmeType: item.programmeType,
              title: item.title,
              date: activityDate,
              classId: null,
              teacherId: tid,
              periodsCount: convertedPerTeacher,
              status: ChangeStatus.CONFIRMED,
              confirmedAt: now,
              note: finalNote,
            },
            include: {
              class: { select: { name: true } },
              teacher: { select: { fullName: true } },
            },
          }),
        );
      }
      return results;
    });

    await recordAudit({
      actorId: req.user!.id,
      action: 'PROGRAMME_PLAN_CONFIRMED',
      entityType: 'SpecialActivity',
      entityId: createdList[0]?.id,
      summary: `Xác nhận kế hoạch ${item.programmeType === SpecialProgrammeType.GDDP ? 'GDĐP' : 'HĐTN-HN'} "${item.title}" (${createdList.length} GV, ${rawP} × ${coef} = ${convertedPerTeacher} tiết/GV, ngày ${effectiveDateIso})`,
      metadata: { planItemId: item.id, count: createdList.length, coef, rawPeriods: rawP, convertedPerTeacher, date: effectiveDateIso, replaced: Boolean(parsed.data.force) },
      req,
    });

    res.status(201).json({
      count: createdList.length,
      periodsPerTeacher: convertedPerTeacher,
      coefficient: coef,
      date: effectiveDateIso,
      replaced: Boolean(parsed.data.force),
      activities: createdList.map((a) => ({ ...a, note: stripActivityMeta(a.note) })),
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// DANH SÁCH & QUẢN LÝ BUỔI HOẠT ĐỘNG ĐẶC THÙ (GDĐP & HĐTN-HN)
// ============================================================================

activitiesRouter.get('/years/:yearId', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const [perms, coefficients] = await Promise.all([
      getActivityPermissions(yearId, req.user!.id, req.user!.role),
      getSpecialCoefficients(yearId),
    ]);

    const allowedProgrammes: SpecialProgrammeType[] = [];
    if (perms.canManageGddp) allowedProgrammes.push(SpecialProgrammeType.GDDP);
    if (perms.canManageHdtn) allowedProgrammes.push(SpecialProgrammeType.HDTN_HN);

    const [activities, rawClasses, teachers, specialSubjects] = await Promise.all([
      prisma.specialActivity.findMany({
        where: {
          academicYearId: yearId,
          ...(perms.canManage
            ? {
                OR: [
                  { programmeType: { in: allowedProgrammes } },
                  { teacherId: req.user!.id },
                ],
              }
            : { teacherId: req.user!.id }),
        },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        include: {
          class: { select: { id: true, name: true, gradeLevel: true } },
          teacher: { select: { id: true, fullName: true } },
        },
      }),
      prisma.schoolClass.findMany({
        where: { academicYearId: yearId },
        orderBy: [{ gradeLevel: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true, gradeLevel: true, homeroomTeacherId: true },
      }),
      prisma.user.findMany({
        where: { isActive: true, isTeaching: true },
        orderBy: { fullName: 'asc' },
        select: { id: true, fullName: true },
      }),
      prisma.subject.findMany({
        where: { isActive: true },
        select: { id: true, code: true, name: true, shortName: true },
      }),
    ]);

    const teacherNameById = new Map(teachers.map((t) => [t.id, t.fullName]));
    const classes = rawClasses.map((c) => ({
      id: c.id,
      name: c.name,
      gradeLevel: c.gradeLevel,
      homeroomTeacherId: c.homeroomTeacherId,
      homeroomTeacherName: c.homeroomTeacherId ? (teacherNameById.get(c.homeroomTeacherId) ?? null) : null,
    }));

    const gddpSubjIds: string[] = [];
    const hdtnSubjIds: string[] = [];
    for (const s of specialSubjects) {
      const c = s.code.toUpperCase();
      const sh = (s.shortName ?? '').toUpperCase();
      const n = s.name.toLowerCase();
      if (c === 'GDDP' || sh === 'GDĐP' || n.includes('địa phương')) {
        gddpSubjIds.push(s.id);
      } else if (c === 'HDTN_HN' || sh === 'TN-HN' || n.includes('hđtn') || n.includes('trải nghiệm')) {
        hdtnSubjIds.push(s.id);
      }
    }

    const [gddpLessons, hdtnLessons] = await Promise.all([
      gddpSubjIds.length > 0
        ? prisma.ppctLesson.findMany({
            where: { academicYearId: yearId, subjectId: { in: gddpSubjIds } },
            orderBy: [{ gradeLevel: 'asc' }, { lessonNumber: 'asc' }],
            select: { id: true, gradeLevel: true, lessonNumber: true, title: true, note: true },
          })
        : Promise.resolve([]),
      hdtnSubjIds.length > 0
        ? prisma.ppctLesson.findMany({
            where: { academicYearId: yearId, subjectId: { in: hdtnSubjIds } },
            orderBy: [{ gradeLevel: 'asc' }, { lessonNumber: 'asc' }],
            select: { id: true, gradeLevel: true, lessonNumber: true, title: true, note: true },
          })
        : Promise.resolve([]),
    ]);

    res.json({
      activities: activities.map((a) => ({ ...a, note: stripActivityMeta(a.note) })),
      classes,
      teachers: perms.canManage ? teachers : [],
      ppctTopics: {
        GDDP: gddpLessons,
        HDTN_HN: hdtnLessons,
      },
      coefficients,
      canManage: perms.canManage,
      canManageGddp: perms.canManageGddp,
      canManageHdtn: perms.canManageHdtn,
    });
  } catch (err) {
    next(err);
  }
});

const createActivitySchema = z.object({
  programmeType: z.nativeEnum(SpecialProgrammeType),
  scope: z.enum(['CLASS', 'GRADE', 'SCHOOL']).optional(),
  title: z.string().trim().min(2, 'Vui lòng nhập tên chủ đề / hoạt động.').max(200),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày không hợp lệ.'),
  classId: z.string().nullable().optional(),
  classIds: z.array(z.string().min(1)).optional(),
  ppctLessonId: z.string().nullable().optional(),
  teacherId: z.string().min(1).optional(),
  teacherIds: z.array(z.string().min(1)).optional(),
  rawPeriods: z.number().min(0.5).max(20).optional(),
  periodsCount: z.number().min(0.5).max(30).optional(),
  note: z.string().max(300).optional(),
});

activitiesRouter.post('/years/:yearId', async (req, res, next) => {
  try {
    const parsed = createActivitySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu hoạt động không hợp lệ.' });
      return;
    }

    const yearId = String(req.params.yearId);
    const data = parsed.data;
    const effectiveScope: 'CLASS' | 'GRADE' | 'SCHOOL' =
      data.scope ?? (data.classIds?.length || data.classId ? 'CLASS' : 'GRADE');

    const [perms, coefficients] = await Promise.all([
      getActivityPermissions(yearId, req.user!.id, req.user!.role),
      getSpecialCoefficients(yearId),
    ]);
    const allowedForProg =
      data.programmeType === SpecialProgrammeType.GDDP ? perms.canManageGddp : perms.canManageHdtn;
    const activeCoef = getCoefficientForActivity(coefficients, data.programmeType, effectiveScope);

    let finalTitle = data.title;
    let finalNote = data.note?.trim() || '';
    if (data.ppctLessonId) {
      const lesson = await prisma.ppctLesson.findFirst({
        where: { id: data.ppctLessonId, academicYearId: yearId },
        select: { gradeLevel: true, lessonNumber: true, title: true },
      });
      if (lesson) {
        const ppctTag = `[PPCT K${lesson.gradeLevel} · Tiết ${lesson.lessonNumber}]`;
        if (!finalNote.includes(ppctTag)) {
          finalNote = finalNote ? `${ppctTag} ${finalNote}` : ppctTag;
        }
        if (!finalTitle) {
          finalTitle = `Tiết ${lesson.lessonNumber} (Khối ${lesson.gradeLevel}): ${lesson.title}`;
        }
      }
    }

    // NHÁNH 1: THEO LỚP -> Tự động gán GVCN của từng lớp, hệ số theo cấu hình năm học
    if (effectiveScope === 'CLASS') {
      const targetClassIds = Array.from(
        new Set(
          data.classIds && data.classIds.length > 0 ? data.classIds : data.classId ? [data.classId] : [],
        ),
      );
      if (targetClassIds.length === 0) {
        res.status(400).json({ error: 'Vui lòng chọn ít nhất 1 lớp khi tổ chức hoạt động theo lớp.' });
        return;
      }

      const selectedClasses = await prisma.schoolClass.findMany({
        where: { academicYearId: yearId, id: { in: targetClassIds } },
        orderBy: [{ gradeLevel: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true, homeroomTeacherId: true },
      });

      const missingHomeroom = selectedClasses.filter((c) => !c.homeroomTeacherId);
      if (missingHomeroom.length > 0) {
        res.status(400).json({
          error: `Các lớp sau chưa có Giáo viên chủ nhiệm: ${missingHomeroom.map((c) => c.name).join(', ')}. Theo đặc tả, hoạt động theo lớp luôn do GVCN thực hiện — vui lòng gán GVCN ở mục Phân công trước.`,
        });
        return;
      }

      const assignsOther = selectedClasses.some((c) => c.homeroomTeacherId !== req.user!.id);
      if (!allowedForProg && assignsOther) {
        res.status(403).json({
          error: `Chỉ Đầu mối Điều phối ${data.programmeType === 'GDDP' ? 'GDĐP' : 'HĐTN-HN'} hoặc Ban Giám hiệu mới có quyền giao hoạt động cho GVCN các lớp khác.`,
        });
        return;
      }

      const rawP = data.rawPeriods ?? data.periodsCount ?? 1;
      const convertedPerClass = computeConvertedPeriods(rawP, activeCoef);
      const encodedNote = encodeActivityMeta(finalNote, { scope: 'CLASS', rawPeriods: rawP });

      const createdList = await prisma.$transaction(
        selectedClasses.map((cls) =>
          prisma.specialActivity.create({
            data: {
              academicYearId: yearId,
              programmeType: data.programmeType,
              title: finalTitle,
              date: new Date(data.date),
              classId: cls.id,
              teacherId: cls.homeroomTeacherId!,
              periodsCount: convertedPerClass,
              status: ChangeStatus.PENDING,
              note: encodedNote,
            },
            include: {
              class: { select: { name: true } },
              teacher: { select: { fullName: true } },
            },
          }),
        ),
      );

      const classNames = createdList.map((c) => `${c.class?.name ?? ''} (${c.teacher.fullName})`).join(', ');
      await recordAudit({
        actorId: req.user!.id,
        action: 'SPECIAL_ACTIVITY_CREATED',
        entityType: 'SpecialActivity',
        entityId: createdList[0]?.id,
        summary: `Giao hoạt động ${data.programmeType} theo lớp: "${finalTitle}" cho ${createdList.length} lớp (${classNames}) — ${rawP} tiết × ${activeCoef} = ${convertedPerClass} tiết/GVCN`,
        req,
      });

      const cleanCreated = createdList.map((a) => ({ ...a, note: stripActivityMeta(a.note) }));
      res.status(201).json({
        activity: cleanCreated[0],
        activities: cleanCreated,
        count: cleanCreated.length,
        periodsPerTeacher: convertedPerClass,
        coefficient: activeCoef,
      });
      return;
    }

    // NHÁNH 2: THEO KHỐI / TOÀN TRƯỜNG -> Nhiều GV tham gia, mỗi GV = Số tiết thực dạy × hệ số cấu hình
    const uniqueTeacherIds = Array.from(
      new Set(
        data.teacherIds && data.teacherIds.length > 0
          ? data.teacherIds
          : data.teacherId
            ? [data.teacherId]
            : [],
      ),
    );
    if (uniqueTeacherIds.length === 0) {
      res.status(400).json({ error: 'Vui lòng chọn ít nhất 1 giáo viên tham gia thực hiện.' });
      return;
    }

    const assignsOtherTeacher = uniqueTeacherIds.some((tid) => tid !== req.user!.id);
    if (!allowedForProg && assignsOtherTeacher) {
      res.status(403).json({
        error: `Chỉ Đầu mối Điều phối ${data.programmeType === 'GDDP' ? 'GDĐP' : 'HĐTN-HN'} hoặc Ban Giám hiệu mới có quyền giao nhiệm vụ cho giáo viên khác.`,
      });
      return;
    }

    const rawP = data.rawPeriods ?? (data.periodsCount ? Number((data.periodsCount / activeCoef).toFixed(4)) : 1);
    const convertedPerTeacher = computeConvertedPeriods(rawP, activeCoef);
    const encodedNote = encodeActivityMeta(finalNote, { scope: 'GROUP', rawPeriods: rawP });

    const createdList = await prisma.$transaction(
      uniqueTeacherIds.map((tid) =>
        prisma.specialActivity.create({
          data: {
            academicYearId: yearId,
            programmeType: data.programmeType,
            title: finalTitle,
            date: new Date(data.date),
            classId: null,
            teacherId: tid,
            periodsCount: convertedPerTeacher,
            status: ChangeStatus.PENDING,
            note: encodedNote,
          },
          include: {
            class: { select: { name: true } },
            teacher: { select: { fullName: true } },
          },
        }),
      ),
    );

    const teacherNames = createdList.map((c) => c.teacher.fullName).join(', ');
    await recordAudit({
      actorId: req.user!.id,
      action: 'SPECIAL_ACTIVITY_CREATED',
      entityType: 'SpecialActivity',
      entityId: createdList[0]?.id,
      summary: `Giao hoạt động ${data.programmeType} (${effectiveScope === 'SCHOOL' ? 'Toàn trường' : 'Theo khối'}): "${finalTitle}" cho ${createdList.length} GV (${teacherNames}) — ${rawP} tiết × ${activeCoef} = ${convertedPerTeacher} tiết/GV`,
      req,
    });

    const cleanCreated = createdList.map((a) => ({ ...a, note: stripActivityMeta(a.note) }));
    res.status(201).json({
      activity: cleanCreated[0],
      activities: cleanCreated,
      count: cleanCreated.length,
      periodsPerTeacher: convertedPerTeacher,
      coefficient: activeCoef,
    });
  } catch (err) {
    next(err);
  }
});

// Xác nhận hàng loạt nhiều hoạt động GDĐP / HĐTN-HN chờ duyệt
const batchConfirmSchema = z.object({
  ids: z.array(z.string().min(1)).min(1),
});

activitiesRouter.post('/batch-confirm', async (req, res, next) => {
  try {
    const parsed = batchConfirmSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Danh sách hoạt động cần xác nhận không hợp lệ.' });
      return;
    }

    const items = await prisma.specialActivity.findMany({
      where: { id: { in: parsed.data.ids }, status: ChangeStatus.PENDING },
    });
    if (items.length === 0) {
      res.json({ confirmedCount: 0 });
      return;
    }

    const permCache = new Map<string, { canManageGddp: boolean; canManageHdtn: boolean }>();
    const allowedIds: string[] = [];
    for (const item of items) {
      let perms = permCache.get(item.academicYearId);
      if (!perms) {
        perms = await getActivityPermissions(item.academicYearId, req.user!.id, req.user!.role);
        permCache.set(item.academicYearId, perms);
      }
      const allowed = item.programmeType === SpecialProgrammeType.GDDP ? perms.canManageGddp : perms.canManageHdtn;
      if (allowed) allowedIds.push(item.id);
    }

    if (allowedIds.length === 0) {
      res.status(403).json({ error: 'Bạn không có quyền xác nhận các hoạt động đã chọn.' });
      return;
    }

    const now = new Date();
    const result = await prisma.specialActivity.updateMany({
      where: { id: { in: allowedIds } },
      data: { status: ChangeStatus.CONFIRMED, confirmedAt: now },
    });

    await recordAudit({
      actorId: req.user!.id,
      action: 'SPECIAL_ACTIVITY_BATCH_CONFIRMED',
      entityType: 'SpecialActivity',
      summary: `Xác nhận hàng loạt ${result.count} lượt hoạt động GDĐP / HĐTN-HN`,
      req,
    });

    res.json({ confirmedCount: result.count });
  } catch (err) {
    next(err);
  }
});

// Xác nhận đã thực hiện hoạt động GDĐP / HĐTN-HN
activitiesRouter.post('/:id/confirm', async (req, res, next) => {
  try {
    const existing = await prisma.specialActivity.findUnique({ where: { id: String(req.params.id) } });
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy hoạt động.' });
      return;
    }
    const perms = await getActivityPermissions(existing.academicYearId, req.user!.id, req.user!.role);
    const allowed =
      existing.programmeType === SpecialProgrammeType.GDDP ? perms.canManageGddp : perms.canManageHdtn;
    if (!allowed) {
      res.status(403).json({
        error: `Chỉ Đầu mối Điều phối ${existing.programmeType === 'GDDP' ? 'GDĐP' : 'HĐTN-HN'} hoặc Ban Giám hiệu mới có quyền xác nhận hoạt động này.`,
      });
      return;
    }

    const updated = await prisma.specialActivity.update({
      where: { id: existing.id },
      data: { status: ChangeStatus.CONFIRMED, confirmedAt: new Date() },
    });

    await recordAudit({
      actorId: req.user!.id,
      action: 'SPECIAL_ACTIVITY_CONFIRMED',
      entityType: 'SpecialActivity',
      entityId: updated.id,
      summary: `Xác nhận hoạt động ${existing.programmeType}: "${existing.title}" (${existing.periodsCount} tiết)`,
      req,
    });

    res.json({ activity: updated });
  } catch (err) {
    next(err);
  }
});

activitiesRouter.delete('/:id', async (req, res, next) => {
  try {
    const existing = await prisma.specialActivity.findUnique({ where: { id: String(req.params.id) } });
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy hoạt động.' });
      return;
    }
    const perms = await getActivityPermissions(existing.academicYearId, req.user!.id, req.user!.role);
    const allowed =
      existing.programmeType === SpecialProgrammeType.GDDP ? perms.canManageGddp : perms.canManageHdtn;
    if (!allowed && existing.teacherId !== req.user!.id) {
      res.status(403).json({ error: 'Bạn không có quyền xóa hoạt động này.' });
      return;
    }
    await prisma.specialActivity.delete({ where: { id: existing.id } });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Xuất Excel Tổng hợp & Chi tiết GDĐP / HĐTN-HN (2 sheet)
activitiesRouter.get('/years/:yearId/export-excel', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const perms = await getActivityPermissions(yearId, req.user!.id, req.user!.role);
    const allowedProgrammes: SpecialProgrammeType[] = [];
    if (perms.canManageGddp) allowedProgrammes.push(SpecialProgrammeType.GDDP);
    if (perms.canManageHdtn) allowedProgrammes.push(SpecialProgrammeType.HDTN_HN);

    const rows = await prisma.specialActivity.findMany({
      where: {
        academicYearId: yearId,
        ...(perms.canManage
          ? { OR: [{ programmeType: { in: allowedProgrammes } }, { teacherId: req.user!.id }] }
          : { teacherId: req.user!.id }),
      },
      include: {
        class: { select: { name: true } },
        teacher: { select: { fullName: true, subjectGroup: { select: { name: true } } } },
      },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    });

    const wb = new ExcelJS.Workbook();
    const baseFont = { name: 'Times New Roman', size: 11 };

    const ws1 = wb.addWorksheet('Tong_Hop_GV');
    ws1.mergeCells('A1:F1');
    ws1.getCell('A1').value = 'TỔNG HỢP TIẾT GIÁO DỤC ĐỊA PHƯƠNG & HĐTN-HN ĐÃ XÁC NHẬN';
    ws1.getCell('A1').font = { ...baseFont, size: 13, bold: true };
    ws1.getCell('A1').alignment = { horizontal: 'center' };

    const h1 = ws1.getRow(3);
    h1.values = ['STT', 'Giáo viên', 'Tổ chuyên môn', 'Tiết GDĐP', 'Tiết HĐTN-HN', 'Tổng tiết'];
    h1.font = { ...baseFont, bold: true, color: { argb: 'FFFFFFFF' } };
    h1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } };
    h1.alignment = { horizontal: 'center', vertical: 'middle' };

    const agg = new Map<string, { fullName: string; groupName: string; gddp: number; hdtn: number }>();
    for (const a of rows) {
      if (a.status !== ChangeStatus.CONFIRMED) continue;
      const cur = agg.get(a.teacherId) ?? {
        fullName: a.teacher.fullName,
        groupName: a.teacher.subjectGroup?.name ?? '',
        gddp: 0,
        hdtn: 0,
      };
      if (a.programmeType === SpecialProgrammeType.GDDP) cur.gddp += a.periodsCount;
      else cur.hdtn += a.periodsCount;
      agg.set(a.teacherId, cur);
    }

    let i1 = 1;
    Array.from(agg.values())
      .sort((a, b) => a.fullName.localeCompare(b.fullName, 'vi'))
      .forEach((v) => {
        const r = ws1.addRow([i1++, v.fullName, v.groupName, v.gddp, v.hdtn, v.gddp + v.hdtn]);
        r.font = baseFont;
        r.eachCell((cell) => {
          cell.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
        });
      });
    [6, 24, 22, 13, 15, 13].forEach((w, i) => {
      ws1.getColumn(i + 1).width = w;
    });

    const ws2 = wb.addWorksheet('Chi_Tiet_Buoi_Day');
    ws2.mergeCells('A1:H1');
    ws2.getCell('A1').value = 'CHI TIẾT CÁC BUỔI DẠY GDĐP & HĐTN-HN';
    ws2.getCell('A1').font = { ...baseFont, size: 13, bold: true };
    ws2.getCell('A1').alignment = { horizontal: 'center' };

    const h2 = ws2.getRow(3);
    h2.values = ['STT', 'Ngày', 'Chương trình', 'Lớp', 'Giáo viên', 'Số tiết', 'Chủ đề / Nội dung', 'Trạng thái'];
    h2.font = { ...baseFont, bold: true, color: { argb: 'FFFFFFFF' } };
    h2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    h2.alignment = { horizontal: 'center', vertical: 'middle' };

    const statusVi: Record<ChangeStatus, string> = {
      CONFIRMED: 'Đã xác nhận',
      PENDING: 'Chờ xác nhận',
      CANCELLED: 'Đã hủy',
    };

    rows.forEach((a, idx) => {
      const d = a.date.toISOString().slice(0, 10).split('-');
      const r = ws2.addRow([
        idx + 1,
        `${d[2]}/${d[1]}/${d[0]}`,
        a.programmeType === SpecialProgrammeType.GDDP ? 'GDĐP' : 'HĐTN-HN',
        a.class?.name ?? 'Khối / Toàn trường',
        a.teacher.fullName,
        a.periodsCount,
        a.title,
        statusVi[a.status],
      ]);
      r.font = baseFont;
      r.eachCell((cell) => {
        cell.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
      });
    });
    [6, 13, 14, 9, 24, 10, 36, 15].forEach((w, i) => {
      ws2.getColumn(i + 1).width = w;
    });

    const buffer = await wb.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="TongHop_GDDP_HDTN.xlsx"');
    res.send(Buffer.from(buffer));
  } catch (err) {
    next(err);
  }
});
