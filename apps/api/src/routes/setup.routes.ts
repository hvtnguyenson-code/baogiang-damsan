import { Router } from 'express';
import { SessionShift, UserRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { recordAudit } from '../lib/audit';
import {
  SPECIAL_COEFFICIENTS_AUDIT_ACTION,
  computeConvertedPeriods,
  encodeActivityMeta,
  getSpecialCoefficients,
  parseActivityMeta,
  resolveActivityCoefficient,
  specialCoefficientsSchema,
} from '../lib/special-coefficients';
import { encodeWeekMeta, parseWeekMeta } from '../lib/week-meta';
import { getDutyModeInfo, getDutyModeMap, saveDutyMode } from '../lib/duty-calc';
import { requireAuth, requireRoles } from '../middleware/auth';

export const setupRouter = Router();

// Tất cả tài khoản đã đăng nhập đều được xem danh sách năm học để chọn ngữ cảnh
setupRouter.get('/years', requireAuth, async (_req, res, next) => {
  try {
    const years = await prisma.academicYear.findMany({
      orderBy: [{ isCurrent: 'desc' }, { startDate: 'desc' }],
      include: {
        _count: { select: { weeks: true, classes: true, timetableVersions: true } },
      },
    });
    res.json({ years });
  } catch (err) {
    next(err);
  }
});

function enrichWeeks<T extends { weekNumber: number; note: string | null }>(weeks: T[]) {
  return weeks.map((w) => {
    const meta = parseWeekMeta(w.note, w.weekNumber);
    return {
      ...w,
      displayCode: meta.displayCode,
      isNoQuota: meta.isNoQuota,
      cleanNote: meta.cleanNote,
    };
  });
}

// Tất cả tài khoản đã đăng nhập đều được xem danh sách tuần học của năm học (phục vụ Báo giảng, Bảng kê, Duyệt tổ)
setupRouter.get('/years/:yearId/weeks', requireAuth, async (req, res, next) => {
  try {
    const weeks = await prisma.academicWeek.findMany({
      where: { academicYearId: String(req.params.yearId) },
      orderBy: { weekNumber: 'asc' },
    });
    res.json({ weeks: enrichWeeks(weeks) });
  } catch (err) {
    next(err);
  }
});

// Hệ số quy đổi 2 mức GDĐP & HĐTN-HN (mọi tài khoản đã đăng nhập đều đọc được để hiển thị đúng ở trang Hoạt động đặc thù)
setupRouter.get('/years/:yearId/special-coefficients', requireAuth, async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const coefficients = await getSpecialCoefficients(yearId);
    res.json({ coefficients });
  } catch (err) {
    next(err);
  }
});

// Đồng bộ ngày hiệu lực Định mức & Kiêm nhiệm về đầu năm học (cho dữ liệu lỡ nhập giữa năm)
setupRouter.post(
  '/years/:yearId/sync-effective-from-year-start',
  requireAuth,
  requireRoles(UserRole.ADMIN, UserRole.PRINCIPAL, UserRole.DEPUTY_PRINCIPAL),
  async (req, res, next) => {
    try {
      const yearId = String(req.params.yearId);
      const year = await prisma.academicYear.findUnique({
        where: { id: yearId },
        select: { id: true, name: true, startDate: true },
      });
      if (!year) {
        res.status(404).json({ error: 'Không tìm thấy năm học.' });
        return;
      }

      const yearStart = year.startDate;
      const [openRules, openDuties] = await Promise.all([
        prisma.workloadRule.findMany({
          where: { academicYearId: yearId, effectiveTo: null },
          select: { id: true, role: true, effectiveFrom: true },
        }),
        prisma.dutyAssignment.findMany({
          where: { academicYearId: yearId, effectiveTo: null },
          select: { id: true, userId: true, dutyId: true, effectiveFrom: true },
        }),
      ]);

      const rulesByRole = new Map<string, typeof openRules>();
      for (const r of openRules) {
        const list = rulesByRole.get(r.role) ?? [];
        list.push(r);
        rulesByRole.set(r.role, list);
      }

      const ruleIdsToUpdate: string[] = [];
      let skippedRules = 0;
      for (const list of rulesByRole.values()) {
        if (list.length === 1 && list[0].effectiveFrom.getTime() > yearStart.getTime()) {
          ruleIdsToUpdate.push(list[0].id);
        } else if (list.length > 1) {
          skippedRules += list.length;
        }
      }

      const dutiesByUserDuty = new Map<string, typeof openDuties>();
      for (const d of openDuties) {
        const key = `${d.userId}:${d.dutyId}`;
        const list = dutiesByUserDuty.get(key) ?? [];
        list.push(d);
        dutiesByUserDuty.set(key, list);
      }

      const dutyIdsToUpdate: string[] = [];
      let skippedDuties = 0;
      for (const list of dutiesByUserDuty.values()) {
        if (list.length === 1 && list[0].effectiveFrom.getTime() > yearStart.getTime()) {
          dutyIdsToUpdate.push(list[0].id);
        } else if (list.length > 1) {
          skippedDuties += list.length;
        }
      }

      await prisma.$transaction([
        ...(ruleIdsToUpdate.length > 0
          ? [
              prisma.workloadRule.updateMany({
                where: { id: { in: ruleIdsToUpdate } },
                data: { effectiveFrom: yearStart },
              }),
            ]
          : []),
        ...(dutyIdsToUpdate.length > 0
          ? [
              prisma.dutyAssignment.updateMany({
                where: { id: { in: dutyIdsToUpdate } },
                data: { effectiveFrom: yearStart },
              }),
            ]
          : []),
      ]);

      const yearStartIso = yearStart.toISOString().slice(0, 10);
      await recordAudit({
        actorId: req.user!.id,
        action: 'SYNC_EFFECTIVE_FROM_YEAR_START',
        entityType: 'AcademicYear',
        entityId: yearId,
        summary: `Đưa ngày hiệu lực về đầu năm học ${year.name} (${yearStartIso}): ${ruleIdsToUpdate.length} định mức, ${dutyIdsToUpdate.length} kiêm nhiệm`,
        metadata: {
          yearStartIso,
          updatedWorkloadRules: ruleIdsToUpdate.length,
          updatedDutyAssignments: dutyIdsToUpdate.length,
          skippedRules,
          skippedDuties,
        },
        req,
      });

      res.json({
        ok: true,
        startDate: yearStartIso,
        updatedWorkloadRules: ruleIdsToUpdate.length,
        updatedDutyAssignments: dutyIdsToUpdate.length,
        skippedRules,
        skippedDuties,
      });
    } catch (err) {
      next(err);
    }
  },
);

// Các thao tác thiết lập: dành cho PHT chuyên môn và Admin (hỗ trợ PHT)
setupRouter.use(requireAuth, requireRoles(UserRole.DEPUTY_PRINCIPAL, UserRole.ADMIN));

setupRouter.put('/years/:yearId/special-coefficients', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const parsed = specialCoefficientsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Hệ số quy đổi phải là số hợp lệ từ 0,1 đến 5,0.' });
      return;
    }

    const year = await prisma.academicYear.findUnique({ where: { id: yearId }, select: { id: true, name: true } });
    if (!year) {
      res.status(404).json({ error: 'Không tìm thấy năm học.' });
      return;
    }

    const oldCoefs = await getSpecialCoefficients(yearId);
    const coefficients = {
      gddpClassCoef: Number(parsed.data.gddpClassCoef.toFixed(2)),
      gddpGroupCoef: Number(parsed.data.gddpGroupCoef.toFixed(2)),
      hdtnClassCoef: Number(parsed.data.hdtnClassCoef.toFixed(2)),
      hdtnGroupCoef: Number(parsed.data.hdtnGroupCoef.toFixed(2)),
    };

    // Tự động tính lại số tiết quy đổi cho toàn bộ bản ghi SpecialActivity của năm học này
    const existingActivities = await prisma.specialActivity.findMany({
      where: { academicYearId: yearId },
      select: {
        id: true,
        programmeType: true,
        classId: true,
        periodsCount: true,
        note: true,
      },
    });

    const updates = existingActivities.map((act) => {
      const meta = parseActivityMeta(act.note);
      const scope: 'CLASS' | 'GROUP' = meta?.scope ?? (act.classId ? 'CLASS' : 'GROUP');
      const isGroupScope = scope === 'GROUP';
      const oldCoef = resolveActivityCoefficient(oldCoefs, act.programmeType, isGroupScope);
      const newCoef = resolveActivityCoefficient(coefficients, act.programmeType, isGroupScope);
      const rawPeriods =
        meta?.rawPeriods ??
        (oldCoef > 0 ? Number((act.periodsCount / oldCoef).toFixed(4)) : act.periodsCount);
      const newPeriodsCount = computeConvertedPeriods(rawPeriods, newCoef);
      const nextNote = encodeActivityMeta(act.note, { scope, rawPeriods });

      return prisma.specialActivity.update({
        where: { id: act.id },
        data: {
          periodsCount: newPeriodsCount,
          note: nextNote,
        },
      });
    });

    if (updates.length > 0) {
      await prisma.$transaction(updates);
    }
    const recalculatedCount = updates.length;

    await recordAudit({
      actorId: req.user!.id,
      action: SPECIAL_COEFFICIENTS_AUDIT_ACTION,
      entityType: 'AcademicYear',
      entityId: yearId,
      summary: `Cập nhật hệ số quy đổi năm ${year.name}: Theo lớp (GDĐP ×${coefficients.gddpClassCoef}, HĐTN ×${coefficients.hdtnClassCoef}) | Khối/Toàn trường (GDĐP ×${coefficients.gddpGroupCoef}, HĐTN ×${coefficients.hdtnGroupCoef}) — đã tự động tính lại ${recalculatedCount} bản ghi`,
      metadata: { ...coefficients, recalculatedCount },
      req,
    });

    res.json({ coefficients, recalculatedCount });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// 1. NĂM HỌC & TỰ SINH TUẦN HỌC
// ============================================================================

const createYearSchema = z.object({
  name: z.string().trim().min(4, 'Tên năm học không hợp lệ (VD: 2026-2027).').max(30),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày bắt đầu phải đúng định dạng YYYY-MM-DD.'),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày kết thúc phải đúng định dạng YYYY-MM-DD.'),
  isCurrent: z.boolean().optional(),
});

setupRouter.post('/years', async (req, res, next) => {
  try {
    const parsed = createYearSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu không hợp lệ.' });
      return;
    }

    const exists = await prisma.academicYear.findUnique({ where: { name: parsed.data.name } });
    if (exists) {
      res.status(409).json({ error: `Năm học "${parsed.data.name}" đã tồn tại.` });
      return;
    }

    const created = await prisma.$transaction(async (tx) => {
      if (parsed.data.isCurrent) {
        await tx.academicYear.updateMany({ data: { isCurrent: false } });
      }
      const year = await tx.academicYear.create({
        data: {
          name: parsed.data.name,
          startDate: new Date(parsed.data.startDate),
          endDate: new Date(parsed.data.endDate),
          isCurrent: parsed.data.isCurrent ?? false,
        },
      });
      // Khởi tạo định mức tiết mặc định cho năm mới
      await tx.workloadRule.createMany({
        data: [
          { academicYearId: year.id, role: UserRole.TEACHER, standardPeriods: 17, effectiveFrom: new Date(parsed.data.startDate) },
          { academicYearId: year.id, role: UserRole.SUBJECT_HEAD, standardPeriods: 17, effectiveFrom: new Date(parsed.data.startDate) },
          { academicYearId: year.id, role: UserRole.DEPUTY_PRINCIPAL, standardPeriods: 4, effectiveFrom: new Date(parsed.data.startDate) },
          { academicYearId: year.id, role: UserRole.PRINCIPAL, standardPeriods: 2, effectiveFrom: new Date(parsed.data.startDate) },
        ],
      });
      return year;
    });

    await recordAudit({
      actorId: req.user!.id,
      action: 'ACADEMIC_YEAR_CREATED',
      entityType: 'AcademicYear',
      entityId: created.id,
      summary: `Tạo năm học ${created.name}`,
      req,
    });

    res.status(201).json({ year: created });
  } catch (err) {
    next(err);
  }
});

setupRouter.post('/years/:yearId/set-current', async (req, res, next) => {
  try {
    const year = await prisma.academicYear.findUnique({ where: { id: req.params.yearId } });
    if (!year) {
      res.status(404).json({ error: 'Không tìm thấy năm học.' });
      return;
    }

    await prisma.$transaction([
      prisma.academicYear.updateMany({ data: { isCurrent: false } }),
      prisma.academicYear.update({ where: { id: year.id }, data: { isCurrent: true } }),
    ]);

    await recordAudit({
      actorId: req.user!.id,
      action: 'ACADEMIC_YEAR_SET_CURRENT',
      entityType: 'AcademicYear',
      entityId: year.id,
      summary: `Đặt năm học ${year.name} làm năm học hiện hành`,
      req,
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});



const generateWeeksSchema = z.object({
  firstTeachingMonday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày bắt đầu tuần 1 phải đúng YYYY-MM-DD.'),
  semester1Weeks: z.number().int().min(10).max(25).default(18),
  semester2Weeks: z.number().int().min(10).max(25).default(17),
  holidayStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')),
  holidayEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')),
});

setupRouter.post('/years/:yearId/generate-weeks', async (req, res, next) => {
  try {
    const parsed = generateWeeksSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu sinh tuần không hợp lệ.' });
      return;
    }

    const year = await prisma.academicYear.findUnique({ where: { id: req.params.yearId } });
    if (!year) {
      res.status(404).json({ error: 'Không tìm thấy năm học.' });
      return;
    }

    const { firstTeachingMonday, semester1Weeks, semester2Weeks, holidayStart, holidayEnd } = parsed.data;
    const totalNeeded = semester1Weeks + semester2Weeks;
    const hStart = holidayStart ? new Date(holidayStart) : null;
    const hEnd = holidayEnd ? new Date(holidayEnd) : null;

    const generated: {
      academicYearId: string;
      semester: number;
      weekNumber: number;
      startDate: Date;
      endDate: Date;
      isHoliday: boolean;
      note: string | null;
    }[] = [];

    let cursor = new Date(firstTeachingMonday);
    let teachingCount = 0;
    let safety = 0;

    while (teachingCount < totalNeeded && safety < 60) {
      safety++;
      const weekStart = new Date(cursor);
      const weekEnd = new Date(cursor);
      weekEnd.setUTCDate(weekEnd.getUTCDate() + 5); // Thứ 2 -> Thứ 7

      // Kiểm tra tuần nghỉ toàn bộ (cả 6 ngày Thứ 2..7 đều nằm trong khoảng nghỉ)
      const isFullHoliday = Boolean(hStart && hEnd && weekStart >= hStart && weekEnd <= hEnd);

      if (!isFullHoliday) {
        teachingCount++;
        const semester = teachingCount <= semester1Weeks ? 1 : 2;
        const isPartialHoliday = Boolean(hStart && hEnd && weekStart <= hEnd && weekEnd >= hStart);
        generated.push({
          academicYearId: year.id,
          semester,
          weekNumber: teachingCount,
          startDate: weekStart,
          endDate: weekEnd,
          isHoliday: false,
          note: isPartialHoliday ? 'Có ngày nghỉ trong tuần' : null,
        });
      }

      cursor.setUTCDate(cursor.getUTCDate() + 7);
    }

    await prisma.$transaction(async (tx) => {
      await tx.academicWeek.deleteMany({ where: { academicYearId: year.id } });
      await tx.academicWeek.createMany({ data: generated });
    });

    await recordAudit({
      actorId: req.user!.id,
      action: 'ACADEMIC_WEEKS_GENERATED',
      entityType: 'AcademicYear',
      entityId: year.id,
      summary: `Sinh tự động ${generated.length} tuần học (HK1: ${semester1Weeks}, HK2: ${semester2Weeks}) cho năm học ${year.name}`,
      req,
    });

    const weeks = await prisma.academicWeek.findMany({
      where: { academicYearId: year.id },
      orderBy: { weekNumber: 'asc' },
    });
    res.json({ weeks: enrichWeeks(weeks) });
  } catch (err) {
    next(err);
  }
});

// Chèn tuần nghỉ dài (đẩy lùi startDate / endDate của các tuần sau mà không sinh lại 35 tuần)
const insertHolidayWeeksSchema = z.object({
  fromWeekId: z.string().min(1),
  holidayWeeks: z.number().int().min(1).max(4),
  reason: z.string().trim().max(200).optional(),
});

function addDaysToDate(d: Date, days: number): Date {
  const next = new Date(d.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

setupRouter.post('/years/:yearId/weeks/insert-holiday', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const parsed = insertHolidayWeeksSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Thông tin chèn tuần nghỉ không hợp lệ.' });
      return;
    }

    const { fromWeekId, holidayWeeks, reason } = parsed.data;
    const allWeeks = await prisma.academicWeek.findMany({
      where: { academicYearId: yearId },
      orderBy: { weekNumber: 'asc' },
    });
    const target = allWeeks.find((w) => w.id === fromWeekId);
    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy tuần học bắt đầu đẩy lùi.' });
      return;
    }

    const shiftDays = holidayWeeks * 7;
    const affected = allWeeks.filter((w) => w.weekNumber >= target.weekNumber);

    await prisma.$transaction(
      affected.map((w) =>
        prisma.academicWeek.update({
          where: { id: w.id },
          data: {
            startDate: addDaysToDate(w.startDate, shiftDays),
            endDate: addDaysToDate(w.endDate, shiftDays),
          },
        }),
      ),
    );

    const targetMeta = parseWeekMeta(target.note, target.weekNumber);
    await recordAudit({
      actorId: req.user!.id,
      action: 'ACADEMIC_WEEKS_SHIFTED',
      entityType: 'AcademicYear',
      entityId: yearId,
      summary: `Chèn ${holidayWeeks} tuần nghỉ từ Tuần ${targetMeta.displayCode} (đẩy lùi ${affected.length} tuần phía sau +${shiftDays} ngày)${reason ? ` — ${reason}` : ''}`,
      metadata: { fromWeekId, fromWeekNumber: target.weekNumber, holidayWeeks, reason: reason ?? null },
      req,
    });

    const updated = await prisma.academicWeek.findMany({
      where: { academicYearId: yearId },
      orderBy: { weekNumber: 'asc' },
    });
    res.json({ weeks: enrichWeeks(updated), shiftedCount: affected.length });
  } catch (err) {
    next(err);
  }
});

// Dịch chuyển ngày các tuần học (+/- N tuần, phục vụ kéo lùi lại nếu thao tác nhầm)
const shiftDatesSchema = z.object({
  fromWeekId: z.string().min(1),
  deltaWeeks: z.number().int().min(-4).max(4).refine((v) => v !== 0, 'Số tuần dịch chuyển phải khác 0.'),
});

setupRouter.post('/years/:yearId/weeks/shift-dates', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const parsed = shiftDatesSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Thông tin dịch chuyển không hợp lệ.' });
      return;
    }

    const { fromWeekId, deltaWeeks } = parsed.data;
    const allWeeks = await prisma.academicWeek.findMany({
      where: { academicYearId: yearId },
      orderBy: { weekNumber: 'asc' },
    });
    const target = allWeeks.find((w) => w.id === fromWeekId);
    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy tuần học bắt đầu dịch chuyển.' });
      return;
    }

    const shiftDays = deltaWeeks * 7;
    const affected = allWeeks.filter((w) => w.weekNumber >= target.weekNumber);

    await prisma.$transaction(
      affected.map((w) =>
        prisma.academicWeek.update({
          where: { id: w.id },
          data: {
            startDate: addDaysToDate(w.startDate, shiftDays),
            endDate: addDaysToDate(w.endDate, shiftDays),
          },
        }),
      ),
    );

    await recordAudit({
      actorId: req.user!.id,
      action: 'ACADEMIC_WEEKS_SHIFTED',
      entityType: 'AcademicYear',
      entityId: yearId,
      summary: `Dịch chuyển ${deltaWeeks > 0 ? `+${deltaWeeks}` : deltaWeeks} tuần từ Tuần ${parseWeekMeta(target.note, target.weekNumber).displayCode} (${affected.length} tuần)`,
      metadata: { fromWeekId, deltaWeeks },
      req,
    });

    const updated = await prisma.academicWeek.findMany({
      where: { academicYearId: yearId },
      orderBy: { weekNumber: 'asc' },
    });
    res.json({ weeks: enrichWeeks(updated), shiftedCount: affected.length });
  } catch (err) {
    next(err);
  }
});

// Chèn tuần đặc biệt dạng cặp A / B (VD 20 -> 20A và chèn 20B định mức 0)
const insertSpecialPairSchema = z.object({
  sourceWeekId: z.string().min(1),
  insertBeforeWeekId: z.string().nullable().optional(),
  note: z.string().trim().max(200).optional(),
});

setupRouter.post('/years/:yearId/weeks/insert-special-pair', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const parsed = insertSpecialPairSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Thông tin chèn tuần đặc biệt không hợp lệ.' });
      return;
    }

    const { sourceWeekId, insertBeforeWeekId, note } = parsed.data;
    const allWeeks = await prisma.academicWeek.findMany({
      where: { academicYearId: yearId },
      orderBy: { weekNumber: 'asc' },
    });
    const sourceWeek = allWeeks.find((w) => w.id === sourceWeekId);
    if (!sourceWeek) {
      res.status(404).json({ error: 'Không tìm thấy tuần hụt gốc.' });
      return;
    }

    const sourceMeta = parseWeekMeta(sourceWeek.note, sourceWeek.weekNumber);
    const baseCode = sourceMeta.displayCode.replace(/[A-Za-z]+$/, '').trim() || String(sourceWeek.weekNumber);
    const codeA = `${baseCode}A`;
    const codeB = `${baseCode}B`;

    // Kiểm tra trùng mã B đã tồn tại
    if (allWeeks.some((w) => parseWeekMeta(w.note, w.weekNumber).displayCode.toUpperCase() === codeB.toUpperCase())) {
      res.status(409).json({ error: `Tuần đặc biệt ${codeB} đã tồn tại trong năm học này.` });
      return;
    }

    const insertBeforeWeek = insertBeforeWeekId ? allWeeks.find((w) => w.id === insertBeforeWeekId) : null;
    if (insertBeforeWeekId && !insertBeforeWeek) {
      res.status(404).json({ error: 'Không tìm thấy vị trí tuần muốn chèn trước.' });
      return;
    }

    const lastWeek = allWeeks[allWeeks.length - 1];
    const insertIndex = insertBeforeWeek
      ? allWeeks.findIndex((w) => w.id === insertBeforeWeek.id)
      : allWeeks.length;
    const insertWeekNumber = insertBeforeWeek ? insertBeforeWeek.weekNumber : lastWeek.weekNumber + 1;
    const bStartDate = insertBeforeWeek ? insertBeforeWeek.startDate : addDaysToDate(lastWeek.startDate, 7);
    const bEndDate = insertBeforeWeek ? insertBeforeWeek.endDate : addDaysToDate(lastWeek.endDate, 7);
    const bSemester = insertBeforeWeek ? insertBeforeWeek.semester : lastWeek.semester;

    const toShift = allWeeks.slice(insertIndex);

    await prisma.$transaction(async (tx) => {
      // 1. Gắn mã A cho tuần gốc (vẫn giữ nguyên định mức)
      await tx.academicWeek.update({
        where: { id: sourceWeek.id },
        data: {
          note: encodeWeekMeta(sourceMeta.cleanNote, { displayCode: codeA, isNoQuota: false }),
        },
      });

      // 2. Tạm đẩy weekNumber lên +1000 để tránh đụng unique constraint (academicYearId, weekNumber)
      for (const w of toShift) {
        await tx.academicWeek.update({
          where: { id: w.id },
          data: { weekNumber: w.weekNumber + 1000 },
        });
      }

      // 3. Gán lại weekNumber + 1, đẩy ngày +7, giữ nguyên displayCode cũ trong metadata
      for (const w of toShift) {
        const wMeta = parseWeekMeta(w.note, w.weekNumber);
        await tx.academicWeek.update({
          where: { id: w.id },
          data: {
            weekNumber: w.weekNumber + 1,
            startDate: addDaysToDate(w.startDate, 7),
            endDate: addDaysToDate(w.endDate, 7),
            note: encodeWeekMeta(wMeta.cleanNote, {
              displayCode: wMeta.displayCode,
              isNoQuota: wMeta.isNoQuota,
            }),
          },
        });
      }

      // 4. Tạo tuần đặc biệt B (định mức 0) tại vị trí trống
      await tx.academicWeek.create({
        data: {
          academicYearId: yearId,
          semester: bSemester,
          weekNumber: insertWeekNumber,
          startDate: bStartDate,
          endDate: bEndDate,
          isHoliday: false,
          note: encodeWeekMeta(note || 'Tuần học đặc biệt ghép bổ sung', {
            displayCode: codeB,
            isNoQuota: true,
          }),
        },
      });
    });

    await recordAudit({
      actorId: req.user!.id,
      action: 'ACADEMIC_WEEK_SPECIAL_PAIR_INSERTED',
      entityType: 'AcademicYear',
      entityId: yearId,
      summary: `Đánh dấu Tuần ${codeA} và chèn Tuần bổ sung ${codeB} (định mức 0)${insertBeforeWeek ? ` trước Tuần ${parseWeekMeta(insertBeforeWeek.note, insertBeforeWeek.weekNumber).displayCode}` : ' vào cuối năm học'}`,
      metadata: { sourceWeekId, codeA, codeB, insertWeekNumber },
      req,
    });

    const updated = await prisma.academicWeek.findMany({
      where: { academicYearId: yearId },
      orderBy: { weekNumber: 'asc' },
    });
    res.status(201).json({ weeks: enrichWeeks(updated), codeA, codeB });
  } catch (err) {
    next(err);
  }
});

// Gỡ bỏ tuần đặc biệt bổ sung B (isNoQuota === true), dồn lại weekNumber và kéo lùi ngày -7
setupRouter.delete('/years/:yearId/weeks/:weekId/remove-special', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const weekId = String(req.params.weekId);

    const allWeeks = await prisma.academicWeek.findMany({
      where: { academicYearId: yearId },
      orderBy: { weekNumber: 'asc' },
    });
    const target = allWeeks.find((w) => w.id === weekId);
    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy tuần học.' });
      return;
    }

    const tMeta = parseWeekMeta(target.note, target.weekNumber);
    if (!tMeta.isNoQuota) {
      res.status(400).json({ error: 'Chỉ được phép gỡ bỏ tuần đặc biệt bổ sung (có định mức 0).' });
      return;
    }

    const baseCode = tMeta.displayCode.replace(/B$/i, '');
    const codeA = `${baseCode}A`;
    const pairedA = allWeeks.find(
      (w) => parseWeekMeta(w.note, w.weekNumber).displayCode.toUpperCase() === codeA.toUpperCase(),
    );
    const afterTarget = allWeeks.filter((w) => w.weekNumber > target.weekNumber);

    await prisma.$transaction(async (tx) => {
      await tx.academicWeek.delete({ where: { id: target.id } });

      // Tạm đẩy weekNumber lên +1000 để tránh unique constraint collision
      for (const w of afterTarget) {
        await tx.academicWeek.update({
          where: { id: w.id },
          data: { weekNumber: w.weekNumber + 1000 },
        });
      }

      for (const w of afterTarget) {
        await tx.academicWeek.update({
          where: { id: w.id },
          data: {
            weekNumber: w.weekNumber - 1,
            startDate: addDaysToDate(w.startDate, -7),
            endDate: addDaysToDate(w.endDate, -7),
          },
        });
      }

      // Khôi phục 20A về 20 (giữ cleanNote)
      if (pairedA) {
        const aMeta = parseWeekMeta(pairedA.note, pairedA.weekNumber);
        await tx.academicWeek.update({
          where: { id: pairedA.id },
          data: { note: aMeta.cleanNote },
        });
      }
    });

    await recordAudit({
      actorId: req.user!.id,
      action: 'ACADEMIC_WEEK_SPECIAL_REMOVED',
      entityType: 'AcademicYear',
      entityId: yearId,
      summary: `Gỡ bỏ tuần bổ sung ${tMeta.displayCode} và khôi phục lịch tuần học phía sau`,
      metadata: { removedWeekId: weekId, removedCode: tMeta.displayCode },
      req,
    });

    const updated = await prisma.academicWeek.findMany({
      where: { academicYearId: yearId },
      orderBy: { weekNumber: 'asc' },
    });
    res.json({ weeks: enrichWeeks(updated) });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// 2. LỚP HỌC (TẠO HÀNG LOẠT TỰ SUY RA KHỐI)
// ============================================================================

setupRouter.get('/years/:yearId/classes', async (req, res, next) => {
  try {
    const classes = await prisma.schoolClass.findMany({
      where: { academicYearId: req.params.yearId },
      orderBy: [{ gradeLevel: 'asc' }, { name: 'asc' }],
    });
    res.json({ classes });
  } catch (err) {
    next(err);
  }
});

const batchClassesSchema = z.object({
  namesText: z.string().trim().min(2, 'Nhập ít nhất một tên lớp (VD: 10A1, 10A2, 11A1).'),
});

setupRouter.post('/years/:yearId/classes/batch', async (req, res, next) => {
  try {
    const parsed = batchClassesSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu lớp không hợp lệ.' });
      return;
    }

    const year = await prisma.academicYear.findUnique({ where: { id: req.params.yearId } });
    if (!year) {
      res.status(404).json({ error: 'Không tìm thấy năm học.' });
      return;
    }

    const rawNames = parsed.data.namesText
      .split(/[\n,;]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);

    const uniqueNames = Array.from(new Set(rawNames));
    if (uniqueNames.length === 0) {
      res.status(400).json({ error: 'Không có tên lớp hợp lệ.' });
      return;
    }

    const items = uniqueNames.map((name) => {
      const match = name.match(/^(10|11|12)/);
      const gradeLevel = match ? Number(match[1]) : 10;
      return { academicYearId: year.id, name, gradeLevel };
    });

    const result = await prisma.schoolClass.createMany({
      data: items,
      skipDuplicates: true,
    });

    await recordAudit({
      actorId: req.user!.id,
      action: 'CLASSES_BATCH_CREATED',
      entityType: 'AcademicYear',
      entityId: year.id,
      summary: `Tạo hàng loạt ${result.count} lớp học mới cho năm học ${year.name} (${uniqueNames.join(', ')})`,
      req,
    });

    const classes = await prisma.schoolClass.findMany({
      where: { academicYearId: year.id },
      orderBy: [{ gradeLevel: 'asc' }, { name: 'asc' }],
    });
    res.status(201).json({ createdCount: result.count, classes });
  } catch (err) {
    next(err);
  }
});

setupRouter.delete('/classes/:classId', async (req, res, next) => {
  try {
    const cls = await prisma.schoolClass.findUnique({ where: { id: req.params.classId } });
    if (!cls) {
      res.status(404).json({ error: 'Không tìm thấy lớp học.' });
      return;
    }
    await prisma.schoolClass.delete({ where: { id: cls.id } });
    await recordAudit({
      actorId: req.user!.id,
      action: 'CLASS_DELETED',
      entityType: 'SchoolClass',
      entityId: cls.id,
      summary: `Xóa lớp ${cls.name}`,
      req,
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// 3. TỔ CHUYÊN MÔN & MÔN HỌC
// ============================================================================

setupRouter.get('/catalogs', async (_req, res, next) => {
  try {
    const [subjectGroups, subjects, rawDuties, timeSlots, dutyModeMap] = await Promise.all([
      prisma.subjectGroup.findMany({
        orderBy: { name: 'asc' },
        include: {
          headTeacher: { select: { id: true, fullName: true, username: true } },
          _count: { select: { members: true, subjects: true } },
        },
      }),
      prisma.subject.findMany({
        orderBy: { name: 'asc' },
        include: { subjectGroup: { select: { id: true, name: true } } },
      }),
      prisma.dutyCatalog.findMany({ where: { isActive: true, isCoordinatorRole: false }, orderBy: { name: 'asc' } }),
      prisma.timeSlot.findMany({ orderBy: [{ dayOfWeek: 'asc' }, { shift: 'asc' }, { periodNumber: 'asc' }] }),
      getDutyModeMap(),
    ]);
    const duties = rawDuties.map((d) => ({
      ...d,
      ...getDutyModeInfo(d.id, dutyModeMap),
    }));
    res.json({ subjectGroups, subjects, duties, timeSlots });
  } catch (err) {
    next(err);
  }
});

function toSlugCode(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'D')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .toUpperCase()
    .slice(0, 32);
}

setupRouter.post('/subject-groups', async (req, res, next) => {
  try {
    const name = String(req.body?.name ?? '').trim();
    if (name.length < 2) {
      res.status(400).json({ error: 'Tên tổ chuyên môn cần ít nhất 2 ký tự.' });
      return;
    }
    const code = toSlugCode(name) || `TO_${Date.now()}`;
    const created = await prisma.subjectGroup.create({
      data: { name, code },
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'SUBJECT_GROUP_CREATED',
      entityType: 'SubjectGroup',
      entityId: created.id,
      summary: `Thêm tổ chuyên môn "${created.name}"`,
      req,
    });
    res.status(201).json({ subjectGroup: created });
  } catch (err) {
    next(err);
  }
});

setupRouter.post('/subjects', async (req, res, next) => {
  try {
    const name = String(req.body?.name ?? '').trim();
    const shortName = String(req.body?.shortName ?? '').trim() || null;
    const subjectGroupId = req.body?.subjectGroupId ? String(req.body.subjectGroupId) : null;
    if (name.length < 2) {
      res.status(400).json({ error: 'Tên môn học cần ít nhất 2 ký tự.' });
      return;
    }
    const code = toSlugCode(name) || `MON_${Date.now()}`;
    const created = await prisma.subject.create({
      data: { name, code, shortName, subjectGroupId },
      include: { subjectGroup: { select: { id: true, name: true } } },
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'SUBJECT_CREATED',
      entityType: 'Subject',
      entityId: created.id,
      summary: `Thêm môn học "${created.name}"`,
      req,
    });
    res.status(201).json({ subject: created });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// 4. KHUNG TIẾT HỌC (CẬP NHẬT HÀNG LOẠT CHO NHIỀU NGÀY TRONG 1 LẦN LƯU)
// ============================================================================

const batchTimeSlotSchema = z.object({
  days: z.array(z.number().int().min(2).max(7)).min(1, 'Chọn ít nhất 1 ngày trong tuần.'),
  shift: z.nativeEnum(SessionShift),
  periodNumber: z.number().int().min(1).max(6),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, 'Giờ bắt đầu dạng HH:mm (VD: 07:00).'),
  endTime: z.string().regex(/^\d{2}:\d{2}$/, 'Giờ kết thúc dạng HH:mm (VD: 07:45).'),
});

setupRouter.post('/time-slots/batch', async (req, res, next) => {
  try {
    const parsed = batchTimeSlotSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Khung tiết không hợp lệ.' });
      return;
    }
    const { days, shift, periodNumber, startTime, endTime } = parsed.data;
    await prisma.$transaction(
      days.map((dayOfWeek) =>
        prisma.timeSlot.upsert({
          where: { dayOfWeek_shift_periodNumber: { dayOfWeek, shift, periodNumber } },
          update: { startTime, endTime, isActive: true },
          create: { dayOfWeek, shift, periodNumber, startTime, endTime },
        }),
      ),
    );
    await recordAudit({
      actorId: req.user!.id,
      action: 'TIMESLOTS_UPDATED',
      entityType: 'TimeSlot',
      summary: `Cập nhật khung tiết ${shift === 'MORNING' ? 'Sáng' : 'Chiều'} tiết ${periodNumber} (${startTime}-${endTime}) cho ${days.length} ngày`,
      req,
    });
    const timeSlots = await prisma.timeSlot.findMany({
      orderBy: [{ dayOfWeek: 'asc' }, { shift: 'asc' }, { periodNumber: 'asc' }],
    });
    res.json({ timeSlots });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// 5. DANH MỤC KIÊM NHIỆM & ĐỊNH MỨC TIẾT DẠY (LƯU TRỰC TIẾP, KHÔNG DRAFT/PUBLISH)
// ============================================================================

const createDutySchema = z.object({
  name: z.string().trim().min(2, 'Tên kiêm nhiệm cần ít nhất 2 ký tự.'),
  reducedPeriodsPerWeek: z.number().min(0).max(20).optional().default(0),
  calculationMode: z.enum(['FIXED_PERIODS', 'PERCENT_OF_QUOTA']).optional().default('FIXED_PERIODS'),
  percentOfQuota: z.number().finite().min(0).max(100).nullable().optional(),
  isCoordinatorRole: z.boolean().optional(),
});

const updateDutySchema = z.object({
  name: z.string().trim().min(2, 'Tên kiêm nhiệm cần ít nhất 2 ký tự.').optional(),
  reducedPeriodsPerWeek: z.number().min(0).max(20).optional(),
  calculationMode: z.enum(['FIXED_PERIODS', 'PERCENT_OF_QUOTA']).optional(),
  percentOfQuota: z.number().finite().min(0).max(100).nullable().optional(),
});

setupRouter.post('/duties', async (req, res, next) => {
  try {
    const parsed = createDutySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu kiêm nhiệm không hợp lệ.' });
      return;
    }
    const isPercent = parsed.data.calculationMode === 'PERCENT_OF_QUOTA';
    const pct = isPercent ? Number((parsed.data.percentOfQuota ?? 0).toFixed(2)) : null;
    const code = toSlugCode(parsed.data.name) || `KN_${Date.now()}`;
    const created = await prisma.dutyCatalog.create({
      data: {
        code,
        name: parsed.data.name,
        reducedPeriodsPerWeek: isPercent ? 0 : parsed.data.reducedPeriodsPerWeek,
        isCoordinatorRole: parsed.data.isCoordinatorRole ?? false,
      },
    });
    await saveDutyMode(
      created.id,
      { mode: parsed.data.calculationMode, percentOfQuota: pct },
      req.user!.id,
      req,
    );
    await recordAudit({
      actorId: req.user!.id,
      action: 'DUTY_CATALOG_CREATED',
      entityType: 'DutyCatalog',
      entityId: created.id,
      summary: isPercent
        ? `Thêm danh mục kiêm nhiệm "${created.name}" (${pct}% định mức chuẩn)`
        : `Thêm danh mục kiêm nhiệm "${created.name}" (giảm ${created.reducedPeriodsPerWeek} tiết/tuần)`,
      req,
    });
    res.status(201).json({
      duty: { ...created, calculationMode: parsed.data.calculationMode, percentOfQuota: pct },
    });
  } catch (err) {
    next(err);
  }
});

const handleUpdateDuty = async (req: any, res: any, next: any) => {
  try {
    const dutyId = String(req.params.dutyId);
    const parsed = updateDutySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu cập nhật kiêm nhiệm không hợp lệ.' });
      return;
    }
    const existing = await prisma.dutyCatalog.findUnique({ where: { id: dutyId } });
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy danh mục kiêm nhiệm.' });
      return;
    }
    const currentModes = await getDutyModeMap();
    const curInfo = getDutyModeInfo(dutyId, currentModes);
    const nextMode = parsed.data.calculationMode ?? curInfo.calculationMode;
    const isPercent = nextMode === 'PERCENT_OF_QUOTA';
    const nextPct = isPercent
      ? Number((parsed.data.percentOfQuota ?? curInfo.percentOfQuota ?? 0).toFixed(2))
      : null;

    const updated = await prisma.dutyCatalog.update({
      where: { id: dutyId },
      data: {
        ...(parsed.data.name ? { name: parsed.data.name } : {}),
        reducedPeriodsPerWeek: isPercent
          ? 0
          : parsed.data.reducedPeriodsPerWeek ?? existing.reducedPeriodsPerWeek,
      },
    });
    await saveDutyMode(dutyId, { mode: nextMode, percentOfQuota: nextPct }, req.user!.id, req);
    res.json({
      duty: { ...updated, calculationMode: nextMode, percentOfQuota: nextPct },
    });
  } catch (err) {
    next(err);
  }
};

setupRouter.put('/duties/:dutyId', handleUpdateDuty);
setupRouter.patch('/duties/:dutyId', handleUpdateDuty);

setupRouter.get('/years/:yearId/workload-rules', async (req, res, next) => {
  try {
    const rules = await prisma.workloadRule.findMany({
      where: { academicYearId: req.params.yearId },
      orderBy: [{ role: 'asc' }, { effectiveFrom: 'desc' }],
    });
    res.json({ rules });
  } catch (err) {
    next(err);
  }
});

const saveWorkloadRuleSchema = z.object({
  role: z.nativeEnum(UserRole),
  standardPeriods: z.number().min(0).max(40),
  gddpCoefficient: z.number().min(0).max(5).default(1),
  hdtnCoefficient: z.number().min(0).max(5).default(1),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày hiệu lực phải đúng YYYY-MM-DD.'),
  note: z.string().max(200).optional(),
});

setupRouter.post('/years/:yearId/workload-rules', async (req, res, next) => {
  try {
    const parsed = saveWorkloadRuleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu định mức không hợp lệ.' });
      return;
    }
    const created = await prisma.workloadRule.create({
      data: {
        academicYearId: req.params.yearId,
        role: parsed.data.role,
        standardPeriods: parsed.data.standardPeriods,
        gddpCoefficient: parsed.data.gddpCoefficient,
        hdtnCoefficient: parsed.data.hdtnCoefficient,
        effectiveFrom: new Date(parsed.data.effectiveFrom),
        note: parsed.data.note?.trim() || null,
      },
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'WORKLOAD_RULE_SAVED',
      entityType: 'WorkloadRule',
      entityId: created.id,
      summary: `Lưu định mức ${created.role}: ${created.standardPeriods} tiết/tuần (hiệu lực từ ${parsed.data.effectiveFrom})`,
      req,
    });
    res.status(201).json({ rule: created });
  } catch (err) {
    next(err);
  }
});


// Xóa năm học (không cho xóa năm học đang đặt làm hiện hành)
setupRouter.delete('/years/:yearId', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const existing = await prisma.academicYear.findUnique({ where: { id: yearId } });
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy năm học.' });
      return;
    }
    if (existing.isCurrent) {
      res.status(400).json({ error: 'Không thể xóa năm học đang đặt làm hiện hành. Hãy chuyển năm học khác làm hiện hành trước.' });
      return;
    }

    await prisma.academicYear.delete({ where: { id: yearId } });
    await recordAudit({
      actorId: req.user!.id,
      action: 'DELETE_ACADEMIC_YEAR',
      entityType: 'AcademicYear',
      entityId: yearId,
      summary: `Xóa năm học ${existing.name}`,
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Xóa Tổ chuyên môn (gỡ liên kết GV và Môn trước khi xóa để không lỗi dữ liệu)
setupRouter.delete('/subject-groups/:groupId', async (req, res, next) => {
  try {
    const groupId = String(req.params.groupId);
    const existing = await prisma.subjectGroup.findUnique({ where: { id: groupId } });
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy tổ chuyên môn.' });
      return;
    }

    await prisma.$transaction([
      prisma.user.updateMany({ where: { subjectGroupId: groupId }, data: { subjectGroupId: null } }),
      prisma.subject.updateMany({ where: { subjectGroupId: groupId }, data: { subjectGroupId: null } }),
      prisma.subjectGroup.delete({ where: { id: groupId } }),
    ]);

    await recordAudit({
      actorId: req.user!.id,
      action: 'DELETE_SUBJECT_GROUP',
      entityType: 'SubjectGroup',
      entityId: groupId,
      summary: `Xóa tổ chuyên môn ${existing.name}`,
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});


// Cập nhật tổ chuyên môn (hoặc tên ngắn) cho môn học đã có
const updateSubjectSchema = z.object({
  subjectGroupId: z.string().nullable().optional(),
  name: z.string().trim().min(1).max(80).optional(),
  shortName: z.string().trim().max(20).nullable().optional(),
});

setupRouter.patch('/subjects/:subjectId', async (req, res, next) => {
  try {
    const subjectId = String(req.params.subjectId);
    const parsed = updateSubjectSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Thông tin cập nhật môn học không hợp lệ.' });
      return;
    }

    const existing = await prisma.subject.findUnique({ where: { id: subjectId } });
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy môn học.' });
      return;
    }

    const updated = await prisma.subject.update({
      where: { id: subjectId },
      data: {
        ...(parsed.data.subjectGroupId !== undefined
          ? { subjectGroupId: parsed.data.subjectGroupId || null }
          : {}),
        ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
        ...(parsed.data.shortName !== undefined ? { shortName: parsed.data.shortName || null } : {}),
      },
      include: { subjectGroup: { select: { id: true, name: true } } },
    });

    await recordAudit({
      actorId: req.user!.id,
      action: 'UPDATE_SUBJECT',
      entityType: 'Subject',
      entityId: subjectId,
      summary: `Gán môn "${updated.name}" vào tổ ${updated.subjectGroup?.name ?? '(Chưa gán tổ)'}`,
      req,
    });

    res.json({ subject: updated });
  } catch (err) {
    next(err);
  }
});

// Xóa Môn học (kiểm tra an toàn 2 bước; hỗ trợ ?force=true để gỡ kèm phân công/TKB/PPCT của môn cũ)
setupRouter.delete('/subjects/:subjectId', async (req, res, next) => {
  try {
    const subjectId = String(req.params.subjectId);
    const force = req.query.force === 'true';
    const existing = await prisma.subject.findUnique({
      where: { id: subjectId },
      include: {
        _count: {
          select: {
            teachingAssignments: true,
            timetableEntries: true,
            ppctLessons: true,
          },
        },
      },
    });
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy môn học.' });
      return;
    }
    const parts: string[] = [];
    if (existing._count.teachingAssignments > 0) parts.push(`${existing._count.teachingAssignments} phân công`);
    if (existing._count.timetableEntries > 0) parts.push(`${existing._count.timetableEntries} tiết TKB`);
    if (existing._count.ppctLessons > 0) parts.push(`${existing._count.ppctLessons} bài PPCT`);

    if (parts.length > 0 && !force) {
      res.status(409).json({
        error: `Môn "${existing.name}" đang gắn với ${parts.join(', ')}.`,
        requiresForce: true,
      });
      return;
    }

    await prisma.subject.delete({ where: { id: subjectId } });
    await recordAudit({
      actorId: req.user!.id,
      action: force ? 'FORCE_DELETE_SUBJECT' : 'DELETE_SUBJECT',
      entityType: 'Subject',
      entityId: subjectId,
      summary: `Xóa môn học ${existing.name}${parts.length > 0 ? ` [xóa kèm: ${parts.join(', ')}]` : ''}`,
      req,
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Xóa quy tắc định mức đã lưu
setupRouter.delete('/workload-rules/:ruleId', async (req, res, next) => {
  try {
    const ruleId = String(req.params.ruleId);
    const existing = await prisma.workloadRule.findUnique({ where: { id: ruleId } });
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy quy tắc định mức.' });
      return;
    }

    await prisma.workloadRule.delete({ where: { id: ruleId } });
    await recordAudit({
      actorId: req.user!.id,
      action: 'DELETE_WORKLOAD_RULE',
      entityType: 'WorkloadRule',
      entityId: ruleId,
      summary: `Xóa định mức ${existing.role} (${existing.standardPeriods} tiết/tuần)`,
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Xóa danh mục kiêm nhiệm
setupRouter.delete('/duties/:dutyId', async (req, res, next) => {
  try {
    const dutyId = String(req.params.dutyId);
    const existing = await prisma.dutyCatalog.findUnique({ where: { id: dutyId } });
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy danh mục kiêm nhiệm.' });
      return;
    }

    await prisma.dutyCatalog.delete({ where: { id: dutyId } });
    await recordAudit({
      actorId: req.user!.id,
      action: 'DELETE_DUTY_CATALOG',
      entityType: 'DutyCatalog',
      entityId: dutyId,
      summary: `Xóa danh mục kiêm nhiệm "${existing.name}"`,
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
