import { Router } from 'express';
import ExcelJS from 'exceljs';
import { ChangeStatus, ScheduleChangeType, SessionShift, UserRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { recordAudit } from '../lib/audit';
import { requireAuth } from '../middleware/auth';

export const changesRouter = Router();
changesRouter.use(requireAuth);

const CHANGE_TYPE_LABELS: Record<ScheduleChangeType, string> = {
  ABSENCE: 'Nghỉ dạy',
  SUBSTITUTION: 'Dạy thay',
  SUPERVISION: 'Quản lớp',
  MAKEUP: 'Dạy bù',
  SCHOOL_EXCEPTION: 'Nghỉ học / Lịch đặc biệt',
};

type CoordinationScope = 'SCHOOL' | 'GROUP' | 'PERSONAL';

function isSchoolWideCoordinator(role: UserRole): boolean {
  return role === UserRole.ADMIN || role === UserRole.PRINCIPAL || role === UserRole.DEPUTY_PRINCIPAL;
}

function getCoordinationScope(role: UserRole): CoordinationScope {
  if (isSchoolWideCoordinator(role)) return 'SCHOOL';
  if (role === UserRole.SUBJECT_HEAD) return 'GROUP';
  return 'PERSONAL';
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDaysUtc(d: Date, days: number): Date {
  const next = new Date(d.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function formatDateVi(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

interface ExceptionGroup {
  key: string;
  ids: string[];
  reason: string;
  status: ChangeStatus;
  fromDate: string;
  toDate: string;
  dayCount: number;
  scopeType: 'SCHOOL' | 'CLASSES';
  scopeLabel: string;
  classNames: string[];
  sessionLabel: string;
  slotCount: number;
  createdAt: string;
}

function buildExceptionGroups(
  rows: {
    id: string;
    status: ChangeStatus;
    date: Date;
    shift: SessionShift;
    periodNumber: number;
    classId: string | null;
    reason: string | null;
    createdAt: Date;
    class: { id: string; name: string; gradeLevel: number } | null;
  }[],
): ExceptionGroup[] {
  const map = new Map<
    string,
    {
      ids: string[];
      reason: string;
      status: ChangeStatus;
      dates: Set<string>;
      hasWholeSchool: boolean;
      classMap: Map<string, { name: string; gradeLevel: number }>;
      shifts: Set<SessionShift>;
      morningPeriods: Set<number>;
      afternoonPeriods: Set<number>;
      createdAt: string;
    }
  >();

  for (const r of rows) {
    // Gom nhóm theo (status, reason, phút tạo) để cả đợt nghỉ nhiều ngày / nhiều lớp hiện thành 1 thẻ gọn
    const createdBucket = r.createdAt.toISOString().slice(0, 16);
    const reasonText = r.reason?.trim() || 'Nghỉ học / Lịch đặc biệt';
    const key = `${r.status}::${reasonText}::${createdBucket}`;

    let g = map.get(key);
    if (!g) {
      g = {
        ids: [],
        reason: reasonText,
        status: r.status,
        dates: new Set<string>(),
        hasWholeSchool: false,
        classMap: new Map(),
        shifts: new Set<SessionShift>(),
        morningPeriods: new Set<number>(),
        afternoonPeriods: new Set<number>(),
        createdAt: r.createdAt.toISOString(),
      };
      map.set(key, g);
    }
    g.ids.push(r.id);
    g.dates.add(isoDate(r.date));
    if (!r.classId) {
      g.hasWholeSchool = true;
    } else if (r.class) {
      g.classMap.set(r.class.id, { name: r.class.name, gradeLevel: r.class.gradeLevel });
    }
    g.shifts.add(r.shift);
    if (r.shift === SessionShift.MORNING) g.morningPeriods.add(r.periodNumber);
    else g.afternoonPeriods.add(r.periodNumber);
  }

  const groups: ExceptionGroup[] = [];
  for (const [key, g] of map.entries()) {
    const sortedDates = Array.from(g.dates).sort();
    const fromDate = sortedDates[0] ?? '';
    const toDate = sortedDates[sortedDates.length - 1] ?? fromDate;

    const classEntries = Array.from(g.classMap.values()).sort(
      (a, b) => a.gradeLevel - b.gradeLevel || a.name.localeCompare(b.name, 'vi'),
    );
    const classNames = classEntries.map((c) => c.name);

    let scopeLabel = 'Toàn trường';
    if (!g.hasWholeSchool && classNames.length > 0) {
      scopeLabel =
        classNames.length <= 4
          ? `Lớp ${classNames.join(', ')}`
          : `${classNames.length} lớp (${classNames.slice(0, 3).join(', ')}...)`;
    }

    const hasFullMorning = [1, 2, 3, 4, 5].every((p) => g.morningPeriods.has(p));
    const hasFullAfternoon = [1, 2, 3, 4, 5].every((p) => g.afternoonPeriods.has(p));
    let sessionLabel = '';
    if (hasFullMorning && hasFullAfternoon) {
      sessionLabel = 'Cả ngày (Sáng + Chiều)';
    } else if (hasFullMorning && g.afternoonPeriods.size === 0) {
      sessionLabel = 'Buổi Sáng (Tiết 1–5)';
    } else if (hasFullAfternoon && g.morningPeriods.size === 0) {
      sessionLabel = 'Buổi Chiều (Tiết 1–5)';
    } else {
      const parts: string[] = [];
      if (g.morningPeriods.size > 0) {
        parts.push(`Sáng tiết ${Array.from(g.morningPeriods).sort((a, b) => a - b).join(',')}`);
      }
      if (g.afternoonPeriods.size > 0) {
        parts.push(`Chiều tiết ${Array.from(g.afternoonPeriods).sort((a, b) => a - b).join(',')}`);
      }
      sessionLabel = parts.join(' · ') || 'Khung tiết tùy chọn';
    }

    groups.push({
      key,
      ids: g.ids,
      reason: g.reason,
      status: g.status,
      fromDate,
      toDate,
      dayCount: sortedDates.length,
      scopeType: g.hasWholeSchool ? 'SCHOOL' : 'CLASSES',
      scopeLabel,
      classNames,
      sessionLabel,
      slotCount: g.ids.length,
      createdAt: g.createdAt,
    });
  }

  return groups.sort((a, b) => b.fromDate.localeCompare(a.fromDate) || b.createdAt.localeCompare(a.createdAt));
}

// Danh sách biến động lịch dạy + ngoại lệ nghỉ học + tùy chọn lớp/giáo viên theo đúng phạm vi vai trò
changesRouter.get('/years/:yearId', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const scope = getCoordinationScope(req.user!.role);
    const isManager = scope !== 'PERSONAL';
    const canManageExceptions = scope === 'SCHOOL';
    const userGroupId = req.user!.subjectGroupId;

    const changesWhere =
      scope === 'SCHOOL'
        ? {
            academicYearId: yearId,
            changeType: { not: ScheduleChangeType.SCHOOL_EXCEPTION },
          }
        : scope === 'GROUP'
          ? {
              academicYearId: yearId,
              changeType: { not: ScheduleChangeType.SCHOOL_EXCEPTION },
              OR: [
                ...(userGroupId
                  ? [
                      { originalTeacher: { subjectGroupId: userGroupId } },
                      { substituteTeacher: { subjectGroupId: userGroupId } },
                    ]
                  : []),
                { originalTeacherId: req.user!.id },
                { substituteTeacherId: req.user!.id },
                { createdById: req.user!.id },
              ],
            }
          : {
              academicYearId: yearId,
              changeType: { not: ScheduleChangeType.SCHOOL_EXCEPTION },
              OR: [
                { originalTeacherId: req.user!.id },
                { substituteTeacherId: req.user!.id },
                { createdById: req.user!.id },
              ],
            };

    const teachersPromise =
      scope === 'SCHOOL'
        ? prisma.user.findMany({
            where: { isActive: true, isTeaching: true },
            orderBy: { fullName: 'asc' },
            select: { id: true, fullName: true, subjectGroupId: true, subjectGroup: { select: { name: true } } },
          })
        : scope === 'GROUP' && userGroupId
          ? prisma.user.findMany({
              where: { isActive: true, isTeaching: true, subjectGroupId: userGroupId },
              orderBy: { fullName: 'asc' },
              select: { id: true, fullName: true, subjectGroupId: true, subjectGroup: { select: { name: true } } },
            })
          : Promise.resolve([]);

    const [changes, exceptionRows, classes, teachers, myAssignments] = await Promise.all([
      prisma.scheduleChange.findMany({
        where: changesWhere,
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        take: 150,
        include: {
          class: { select: { id: true, name: true, gradeLevel: true } },
          originalTeacher: {
            select: { id: true, fullName: true, subjectGroupId: true, subjectGroup: { select: { name: true } } },
          },
          substituteTeacher: {
            select: { id: true, fullName: true, subjectGroupId: true, subjectGroup: { select: { name: true } } },
          },
        },
      }),
      prisma.scheduleChange.findMany({
        where: {
          academicYearId: yearId,
          changeType: ScheduleChangeType.SCHOOL_EXCEPTION,
        },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        include: {
          class: { select: { id: true, name: true, gradeLevel: true } },
        },
      }),
      prisma.schoolClass.findMany({
        where: { academicYearId: yearId },
        orderBy: [{ gradeLevel: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true, gradeLevel: true },
      }),
      teachersPromise,
      prisma.teachingAssignment.findMany({
        where: { academicYearId: yearId, teacherId: req.user!.id },
        select: { classId: true },
        distinct: ['classId'],
      }),
    ]);

    const exceptionGroups = buildExceptionGroups(exceptionRows);
    const myClassIds = myAssignments.map((a) => a.classId);

    res.json({
      changes,
      exceptionGroups,
      classes,
      myClassIds,
      teachers,
      isManager,
      coordinationScope: scope,
      canManageExceptions,
      userSubjectGroupId: req.user!.subjectGroupId,
      userSubjectGroupName: req.user!.subjectGroupName,
    });
  } catch (err) {
    next(err);
  }
});

// Kiểm tra trống lịch (cả GV & Lớp) khi cá nhân giáo viên hoặc quản lý khai báo Dạy bù
changesRouter.get('/years/:yearId/check-makeup-slot', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const dateStr = String(req.query.date ?? '').trim();
    const shiftRaw = String(req.query.shift ?? 'MORNING').toUpperCase();
    const periodNumber = Number(req.query.periodNumber ?? 1);
    const classId = typeof req.query.classId === 'string' && req.query.classId ? req.query.classId : '';
    const scope = getCoordinationScope(req.user!.role);
    const reqTeacherId =
      scope !== 'PERSONAL' && typeof req.query.teacherId === 'string' && req.query.teacherId
        ? req.query.teacherId
        : req.user!.id;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !['MORNING', 'AFTERNOON'].includes(shiftRaw) || periodNumber < 1 || periodNumber > 8) {
      res.status(400).json({ error: 'Vui lòng chọn ngày, buổi và tiết hợp lệ để kiểm tra lịch trống.' });
      return;
    }

    const shift = shiftRaw as SessionShift;
    const d = new Date(dateStr);
    const dayOfWeek = d.getUTCDay() === 0 ? 8 : d.getUTCDay() + 1;
    const slotLabel =
      shift === 'AFTERNOON' && periodNumber >= 6
        ? `Tối (19:00-22:00) tiết ${periodNumber - 5}`
        : `${shift === 'MORNING' ? 'Sáng' : 'Chiều'} tiết ${periodNumber}`;

    const [effectiveVersion, slot] = await Promise.all([
      prisma.timetableVersion
        .findFirst({
          where: { academicYearId: yearId, effectiveDate: { lte: d } },
          orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }],
        })
        .then((v) => v ?? prisma.timetableVersion.findFirst({ where: { academicYearId: yearId, isActive: true } })),
      prisma.timeSlot.findUnique({ where: { dayOfWeek_shift_periodNumber: { dayOfWeek, shift, periodNumber } } }),
    ]);

    let teacherConflict: string | null = null;
    let classConflict: string | null = null;

    if (effectiveVersion && slot) {
      const [tEntry, cEntry] = await Promise.all([
        prisma.timetableEntry.findFirst({
          where: { timetableVersionId: effectiveVersion.id, timeSlotId: slot.id, teacherId: reqTeacherId },
          include: { class: { select: { name: true } }, teacher: { select: { fullName: true } } },
        }),
        classId
          ? prisma.timetableEntry.findFirst({
              where: { timetableVersionId: effectiveVersion.id, timeSlotId: slot.id, classId },
              include: { class: { select: { name: true } }, subject: { select: { name: true } } },
            })
          : Promise.resolve(null),
      ]);
      if (tEntry) {
        teacherConflict = `${tEntry.teacher.fullName} đang có tiết TKB lớp ${tEntry.class.name} vào Thứ ${dayOfWeek} ${slotLabel}.`;
      }
      if (cEntry) {
        classConflict = `Lớp ${cEntry.class.name} đang có tiết ${cEntry.subject.name} trên TKB vào Thứ ${dayOfWeek} ${slotLabel}.`;
      }
    }

    const otherChanges = await prisma.scheduleChange.findMany({
      where: {
        academicYearId: yearId,
        date: d,
        shift,
        periodNumber,
        status: ChangeStatus.CONFIRMED,
        changeType: { in: [ScheduleChangeType.SUBSTITUTION, ScheduleChangeType.SUPERVISION, ScheduleChangeType.MAKEUP] },
        OR: [
          { substituteTeacherId: reqTeacherId },
          { changeType: ScheduleChangeType.MAKEUP, originalTeacherId: reqTeacherId, substituteTeacherId: null },
          ...(classId ? [{ classId }] : []),
        ],
      },
      include: { class: { select: { name: true } } },
    });

    for (const ch of otherChanges) {
      const hitsTeacher =
        ch.substituteTeacherId === reqTeacherId ||
        (ch.changeType === ScheduleChangeType.MAKEUP && ch.originalTeacherId === reqTeacherId && !ch.substituteTeacherId);
      if (hitsTeacher && !teacherConflict) {
        teacherConflict = `Giáo viên đã có lịch ${CHANGE_TYPE_LABELS[ch.changeType].toLowerCase()} lớp ${ch.class?.name ?? ''} vào ${slotLabel}.`;
      }
      if (classId && ch.classId === classId && !classConflict) {
        classConflict = `Lớp ${ch.class?.name ?? ''} đã có lịch ${CHANGE_TYPE_LABELS[ch.changeType].toLowerCase()} vào ${slotLabel}.`;
      }
    }

    res.json({
      ok: !teacherConflict && !classConflict,
      slotLabel,
      teacherConflict,
      classConflict,
    });
  } catch (err) {
    next(err);
  }
});

// Lấy danh sách các tiết TKB chính khóa của GV trong 1 ngày cụ thể để chọn nhanh 1 chạm khi khai Nghỉ dạy / Dạy thay / Quản lớp
changesRouter.get('/years/:yearId/teacher-day-slots', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const dateStr = String(req.query.date ?? '').trim();
    const scope = getCoordinationScope(req.user!.role);
    const targetTeacherId =
      scope !== 'PERSONAL' && typeof req.query.teacherId === 'string' && req.query.teacherId.trim()
        ? req.query.teacherId.trim()
        : req.user!.id;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      res.status(400).json({ error: 'Ngày không hợp lệ.' });
      return;
    }

    const d = new Date(dateStr);
    const dayOfWeek = d.getUTCDay() === 0 ? 8 : d.getUTCDay() + 1;
    if (dayOfWeek === 8) {
      res.json({ dayOfWeek, slots: [] });
      return;
    }

    const effectiveVersion =
      (await prisma.timetableVersion.findFirst({
        where: { academicYearId: yearId, effectiveDate: { lte: d } },
        orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }],
      })) ??
      (await prisma.timetableVersion.findFirst({
        where: { academicYearId: yearId, isActive: true },
      }));

    if (!effectiveVersion) {
      res.json({ dayOfWeek, slots: [] });
      return;
    }

    const entries = await prisma.timetableEntry.findMany({
      where: {
        timetableVersionId: effectiveVersion.id,
        teacherId: targetTeacherId,
        isSpecialMarker: false,
        timeSlot: { dayOfWeek },
      },
      include: {
        timeSlot: true,
        class: { select: { id: true, name: true } },
        subject: { select: { name: true } },
      },
    });

    const slots = entries
      .map((e) => ({
        shift: e.timeSlot.shift,
        periodNumber: e.timeSlot.periodNumber,
        classId: e.class.id,
        className: e.class.name,
        subjectName: e.subject.name,
      }))
      .sort((a, b) => {
        const sA = a.shift === SessionShift.MORNING ? 0 : 1;
        const sB = b.shift === SessionShift.MORNING ? 0 : 1;
        return sA - sB || a.periodNumber - b.periodNumber;
      });

    res.json({ dayOfWeek, slots });
  } catch (err) {
    next(err);
  }
});

// Tự động tìm giáo viên rảnh tiết (TTCM chỉ tìm trong tổ; PHT/BGH tìm toàn trường và đánh dấu Cùng tổ / Khác tổ)
changesRouter.get('/years/:yearId/free-teachers', async (req, res, next) => {
  try {
    const scope = getCoordinationScope(req.user!.role);
    if (scope === 'PERSONAL') {
      res.status(403).json({
        error: 'Chỉ Tổ trưởng chuyên môn hoặc Phó Hiệu trưởng mới được tra cứu giáo viên rảnh để phân công dạy thay.',
      });
      return;
    }

    const yearId = String(req.params.yearId);
    const dateStr = String(req.query.date ?? '').trim();
    const shift = String(req.query.shift ?? 'MORNING') as SessionShift;
    const periodNumber = Number(req.query.periodNumber || '1');
    const originalTeacherId = String(req.query.originalTeacherId ?? '').trim() || null;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      res.status(400).json({ error: 'Vui lòng chọn ngày hợp lệ.' });
      return;
    }

    if (scope === 'GROUP' && !req.user!.subjectGroupId) {
      res.json({ freeTeachers: [], coordinationScope: scope, noSameGroupFree: true });
      return;
    }

    const d = new Date(dateStr);
    const dayOfWeek = d.getUTCDay() === 0 ? 8 : d.getUTCDay() + 1;

    // Xác định tổ tham chiếu: với PHT ưu tiên tổ của giáo viên vắng (nếu đã chọn), còn TTCM là tổ của chính mình
    let referenceGroupId: string | null = req.user!.subjectGroupId;
    if (scope === 'SCHOOL' && originalTeacherId) {
      const origTeacher = await prisma.user.findUnique({
        where: { id: originalTeacherId },
        select: { subjectGroupId: true },
      });
      if (origTeacher?.subjectGroupId) {
        referenceGroupId = origTeacher.subjectGroupId;
      }
    }

    const [allTeachers, activeVersion, slot, existingChanges] = await Promise.all([
      prisma.user.findMany({
        where: {
          isActive: true,
          isTeaching: true,
          ...(scope === 'GROUP' ? { subjectGroupId: req.user!.subjectGroupId! } : {}),
        },
        orderBy: { fullName: 'asc' },
        select: { id: true, fullName: true, subjectGroupId: true, subjectGroup: { select: { name: true } } },
      }),
      prisma.timetableVersion.findFirst({
        where: { academicYearId: yearId, effectiveDate: { lte: d } },
        orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }],
      }),
      prisma.timeSlot.findUnique({
        where: { dayOfWeek_shift_periodNumber: { dayOfWeek, shift, periodNumber } },
      }),
      prisma.scheduleChange.findMany({
        where: {
          academicYearId: yearId,
          date: d,
          shift,
          periodNumber,
          status: ChangeStatus.CONFIRMED,
        },
      }),
    ]);

    const effectiveVersion =
      activeVersion ?? (await prisma.timetableVersion.findFirst({ where: { academicYearId: yearId, isActive: true } }));

    const busyIds = new Set<string>();
    if (effectiveVersion && slot) {
      const busyEntries = await prisma.timetableEntry.findMany({
        where: { timetableVersionId: effectiveVersion.id, timeSlotId: slot.id },
        select: { teacherId: true },
      });
      busyEntries.forEach((e) => busyIds.add(e.teacherId));
    }
    existingChanges.forEach((ch) => {
      if (ch.substituteTeacherId) busyIds.add(ch.substituteTeacherId);
    });

    const freeTeachers = allTeachers
      .filter((t) => t.id !== originalTeacherId)
      .map((t) => {
        const sameGroup = Boolean(referenceGroupId && t.subjectGroupId === referenceGroupId);
        const crossGroup = Boolean(referenceGroupId && t.subjectGroupId !== referenceGroupId);
        return {
          ...t,
          isBusy: busyIds.has(t.id),
          sameGroup,
          crossGroup,
        };
      });

    // Ưu tiên giáo viên rảnh + cùng tổ lên đầu, tiếp đến rảnh + khác tổ, cuối cùng đang bận
    freeTeachers.sort(
      (a, b) =>
        Number(a.isBusy) - Number(b.isBusy) ||
        Number(b.sameGroup) - Number(a.sameGroup) ||
        a.fullName.localeCompare(b.fullName, 'vi'),
    );

    const noSameGroupFree =
      scope === 'GROUP'
        ? !freeTeachers.some((t) => !t.isBusy)
        : Boolean(referenceGroupId) && !freeTeachers.some((t) => !t.isBusy && t.sameGroup);

    res.json({ freeTeachers, coordinationScope: scope, noSameGroupFree });
  } catch (err) {
    next(err);
  }
});

// Sổ công nợ tiết dạy bù (Treo nợ không khóa PPCT: ABSENCE/SUPERVISION phát sinh nợ, MAKEUP gạch nợ)
changesRouter.get('/years/:yearId/debts', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const scope = getCoordinationScope(req.user!.role);
    const userGroupId = req.user!.subjectGroupId;

    const debtWhere =
      scope === 'SCHOOL'
        ? {
            academicYearId: yearId,
            status: ChangeStatus.CONFIRMED,
            changeType: { in: [ScheduleChangeType.ABSENCE, ScheduleChangeType.SUPERVISION, ScheduleChangeType.MAKEUP] },
          }
        : scope === 'GROUP'
          ? {
              academicYearId: yearId,
              status: ChangeStatus.CONFIRMED,
              changeType: { in: [ScheduleChangeType.ABSENCE, ScheduleChangeType.SUPERVISION, ScheduleChangeType.MAKEUP] },
              OR: [
                ...(userGroupId ? [{ originalTeacher: { subjectGroupId: userGroupId } }] : []),
                { originalTeacherId: req.user!.id },
                { substituteTeacherId: req.user!.id },
              ],
            }
          : {
              academicYearId: yearId,
              status: ChangeStatus.CONFIRMED,
              changeType: { in: [ScheduleChangeType.ABSENCE, ScheduleChangeType.SUPERVISION, ScheduleChangeType.MAKEUP] },
              OR: [{ originalTeacherId: req.user!.id }, { substituteTeacherId: req.user!.id }],
            };

    const rows = await prisma.scheduleChange.findMany({
      where: debtWhere,
      include: {
        class: { select: { id: true, name: true } },
        originalTeacher: { select: { id: true, fullName: true } },
        substituteTeacher: { select: { id: true, fullName: true } },
      },
      orderBy: { date: 'desc' },
    });

    interface DebtBucket {
      teacherId: string;
      teacherName: string;
      classId: string;
      className: string;
      debtCount: number;
      makeupCount: number;
      remainingDebt: number;
      incidents: { date: string; shift: SessionShift; periodNumber: number; type: ScheduleChangeType; reason: string | null }[];
    }

    const map = new Map<string, DebtBucket>();

    for (const r of rows) {
      if (!r.classId || !r.class) continue;
      if (r.changeType === ScheduleChangeType.ABSENCE || r.changeType === ScheduleChangeType.SUPERVISION) {
        if (!r.originalTeacherId || !r.originalTeacher) continue;
        const key = `${r.originalTeacherId}::${r.classId}`;
        const cur = map.get(key) ?? {
          teacherId: r.originalTeacherId,
          teacherName: r.originalTeacher.fullName,
          classId: r.classId,
          className: r.class.name,
          debtCount: 0,
          makeupCount: 0,
          remainingDebt: 0,
          incidents: [],
        };
        cur.debtCount += 1;
        cur.incidents.push({
          date: r.date.toISOString().slice(0, 10),
          shift: r.shift,
          periodNumber: r.periodNumber,
          type: r.changeType,
          reason: r.reason,
        });
        map.set(key, cur);
      } else if (r.changeType === ScheduleChangeType.MAKEUP) {
        const ownerId = r.originalTeacherId ?? r.substituteTeacherId;
        const ownerName = r.originalTeacher?.fullName ?? r.substituteTeacher?.fullName;
        if (!ownerId || !ownerName) continue;
        const key = `${ownerId}::${r.classId}`;
        const cur = map.get(key) ?? {
          teacherId: ownerId,
          teacherName: ownerName,
          classId: r.classId,
          className: r.class.name,
          debtCount: 0,
          makeupCount: 0,
          remainingDebt: 0,
          incidents: [],
        };
        cur.makeupCount += 1;
        map.set(key, cur);
      }
    }

    const debts = Array.from(map.values())
      .map((item) => ({
        ...item,
        remainingDebt: Math.max(0, item.debtCount - item.makeupCount),
      }))
      .filter((item) => item.debtCount > 0)
      .sort((a, b) => b.remainingDebt - a.remainingDebt || a.teacherName.localeCompare(b.teacherName, 'vi'));

    const totalRemainingDebt = debts.reduce((s, d) => s + d.remainingDebt, 0);
    res.json({ debts, totalRemainingDebt });
  } catch (err) {
    next(err);
  }
});

// Khai báo lịch đặc biệt / nghỉ học hàng loạt (chỉ PHT / BGH / Admin)
const createExceptionSchema = z.object({
  scope: z.enum(['SCHOOL', 'GRADE', 'CLASSES']),
  gradeLevels: z.array(z.number().int().min(10).max(12)).optional(),
  classIds: z.array(z.string().min(1)).optional(),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày bắt đầu không hợp lệ.'),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày kết thúc không hợp lệ.'),
  sessionMode: z.enum(['FULL_DAY', 'MORNING', 'AFTERNOON', 'CUSTOM_PERIODS']),
  shift: z.nativeEnum(SessionShift).optional(),
  periods: z.array(z.number().int().min(1).max(5)).optional(),
  reason: z.string().trim().min(2, 'Vui lòng nhập lý do nghỉ / lịch đặc biệt.').max(250),
});

changesRouter.post('/years/:yearId/exceptions', async (req, res, next) => {
  try {
    if (!isSchoolWideCoordinator(req.user!.role)) {
      res.status(403).json({ error: 'Chỉ Ban Giám hiệu (PHT / Hiệu trưởng) hoặc Admin mới có quyền khai báo lịch nghỉ đặc biệt toàn trường / theo khối / theo lớp.' });
      return;
    }

    const parsed = createExceptionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Thông tin khai báo lịch đặc biệt không hợp lệ.' });
      return;
    }

    const yearId = String(req.params.yearId);
    const { scope, gradeLevels, classIds, fromDate, toDate, sessionMode, shift, periods, reason } = parsed.data;

    if (fromDate > toDate) {
      res.status(400).json({ error: 'Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu.' });
      return;
    }

    const startD = new Date(fromDate);
    const endD = new Date(toDate);
    const diffDays = Math.round((endD.getTime() - startD.getTime()) / 86_400_000) + 1;
    if (diffDays > 31) {
      res.status(400).json({ error: 'Mỗi đợt khai báo tối đa 31 ngày liên tục. Hãy chia thành các đợt nhỏ hơn nếu nghỉ dài hơn.' });
      return;
    }

    const dates: Date[] = [];
    for (let i = 0; i < diffDays; i += 1) {
      const d = addDaysUtc(startD, i);
      if (d.getUTCDay() !== 0) {
        dates.push(d);
      }
    }
    if (dates.length === 0) {
      res.status(400).json({ error: 'Khoảng ngày đã chọn chỉ rơi vào Chủ nhật (không có tiết TKB).' });
      return;
    }

    let targetClassIds: (string | null)[] = [null];
    let scopeSummary = 'Toàn trường';
    if (scope === 'GRADE') {
      const uniqueGrades = Array.from(new Set(gradeLevels ?? [])).sort((a, b) => a - b);
      if (uniqueGrades.length === 0) {
        res.status(400).json({ error: 'Vui lòng chọn ít nhất 1 khối lớp.' });
        return;
      }
      const gradeClasses = await prisma.schoolClass.findMany({
        where: { academicYearId: yearId, gradeLevel: { in: uniqueGrades } },
        select: { id: true },
      });
      if (gradeClasses.length === 0) {
        res.status(400).json({ error: 'Không tìm thấy lớp nào thuộc khối đã chọn.' });
        return;
      }
      targetClassIds = gradeClasses.map((c) => c.id);
      scopeSummary = `Khối ${uniqueGrades.join(', ')} (${targetClassIds.length} lớp)`;
    } else if (scope === 'CLASSES') {
      const uniqueIds = Array.from(new Set(classIds ?? []));
      if (uniqueIds.length === 0) {
        res.status(400).json({ error: 'Vui lòng chọn ít nhất 1 lớp.' });
        return;
      }
      targetClassIds = uniqueIds;
      scopeSummary = `${uniqueIds.length} lớp được chọn`;
    }

    const slotPairs: { shift: SessionShift; periodNumber: number }[] = [];
    if (sessionMode === 'FULL_DAY') {
      for (const p of [1, 2, 3, 4, 5]) slotPairs.push({ shift: SessionShift.MORNING, periodNumber: p });
      for (const p of [1, 2, 3, 4, 5]) slotPairs.push({ shift: SessionShift.AFTERNOON, periodNumber: p });
    } else if (sessionMode === 'MORNING') {
      for (const p of [1, 2, 3, 4, 5]) slotPairs.push({ shift: SessionShift.MORNING, periodNumber: p });
    } else if (sessionMode === 'AFTERNOON') {
      for (const p of [1, 2, 3, 4, 5]) slotPairs.push({ shift: SessionShift.AFTERNOON, periodNumber: p });
    } else {
      const chosenShift = shift ?? SessionShift.MORNING;
      const uniquePeriods = Array.from(new Set(periods ?? [])).sort((a, b) => a - b);
      if (uniquePeriods.length === 0) {
        res.status(400).json({ error: 'Vui lòng chọn ít nhất 1 tiết cụ thể.' });
        return;
      }
      for (const p of uniquePeriods) slotPairs.push({ shift: chosenShift, periodNumber: p });
    }

    const existing = await prisma.scheduleChange.findMany({
      where: {
        academicYearId: yearId,
        changeType: ScheduleChangeType.SCHOOL_EXCEPTION,
        status: ChangeStatus.CONFIRMED,
        date: { gte: startD, lte: endD },
      },
      select: { date: true, shift: true, periodNumber: true, classId: true },
    });
    const existingKeys = new Set(
      existing.map((e) => `${isoDate(e.date)}::${e.shift}::${e.periodNumber}::${e.classId ?? 'ALL'}`),
    );

    const rowsToCreate: {
      academicYearId: string;
      changeType: ScheduleChangeType;
      status: ChangeStatus;
      date: Date;
      shift: SessionShift;
      periodNumber: number;
      classId: string | null;
      originalTeacherId: null;
      substituteTeacherId: null;
      consumesPpct: boolean;
      reason: string;
      createdById: string;
    }[] = [];

    for (const d of dates) {
      const dIso = isoDate(d);
      for (const sp of slotPairs) {
        for (const cid of targetClassIds) {
          const dupKey = `${dIso}::${sp.shift}::${sp.periodNumber}::${cid ?? 'ALL'}`;
          if (existingKeys.has(dupKey)) continue;
          existingKeys.add(dupKey);
          rowsToCreate.push({
            academicYearId: yearId,
            changeType: ScheduleChangeType.SCHOOL_EXCEPTION,
            status: ChangeStatus.CONFIRMED,
            date: d,
            shift: sp.shift,
            periodNumber: sp.periodNumber,
            classId: cid,
            originalTeacherId: null,
            substituteTeacherId: null,
            consumesPpct: false,
            reason,
            createdById: req.user!.id,
          });
        }
      }
    }

    if (rowsToCreate.length === 0) {
      res.status(409).json({ error: 'Tất cả các khung giờ & phạm vi đã chọn đều đã có lịch nghỉ đang hiệu lực.' });
      return;
    }

    await prisma.scheduleChange.createMany({ data: rowsToCreate });

    const dateLabel =
      fromDate === toDate ? formatDateVi(fromDate) : `${formatDateVi(fromDate)} – ${formatDateVi(toDate)}`;
    await recordAudit({
      actorId: req.user!.id,
      action: 'SCHOOL_EXCEPTION_CREATED',
      entityType: 'ScheduleChange',
      summary: `Khai báo lịch nghỉ đặc biệt "${reason}" (${scopeSummary}, ${dateLabel}, ${dates.length} ngày học, ${rowsToCreate.length} khung tiết)`,
      req,
    });

    res.status(201).json({
      createdCount: rowsToCreate.length,
      dayCount: dates.length,
      scopeSummary,
    });
  } catch (err) {
    next(err);
  }
});

// Hủy hàng loạt cả 1 đợt lịch nghỉ đặc biệt (chỉ PHT / BGH / Admin)
const cancelBatchSchema = z.object({
  ids: z.array(z.string().min(1)).min(1),
});

changesRouter.post('/years/:yearId/exceptions/cancel-batch', async (req, res, next) => {
  try {
    if (!isSchoolWideCoordinator(req.user!.role)) {
      res.status(403).json({ error: 'Chỉ Ban Giám hiệu hoặc Admin mới có quyền hủy lịch nghỉ đặc biệt.' });
      return;
    }
    const parsed = cancelBatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Danh sách khung tiết cần hủy không hợp lệ.' });
      return;
    }

    const yearId = String(req.params.yearId);
    const result = await prisma.scheduleChange.updateMany({
      where: {
        id: { in: parsed.data.ids },
        academicYearId: yearId,
        changeType: ScheduleChangeType.SCHOOL_EXCEPTION,
        status: ChangeStatus.CONFIRMED,
      },
      data: { status: ChangeStatus.CANCELLED },
    });

    await recordAudit({
      actorId: req.user!.id,
      action: 'SCHOOL_EXCEPTION_CANCELLED',
      entityType: 'ScheduleChange',
      summary: `Hủy đợt lịch nghỉ đặc biệt (${result.count} khung tiết)`,
      req,
    });

    res.json({ cancelledCount: result.count });
  } catch (err) {
    next(err);
  }
});

const createChangeSchema = z.object({
  changeType: z.nativeEnum(ScheduleChangeType),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày phải đúng định dạng YYYY-MM-DD.'),
  shift: z.nativeEnum(SessionShift),
  periodNumber: z.number().int().min(1).max(8),
  classId: z.string().nullable().optional(),
  originalTeacherId: z.string().nullable().optional(),
  substituteTeacherId: z.string().nullable().optional(),
  reason: z.string().trim().max(300).optional(),
});

changesRouter.post('/years/:yearId', async (req, res, next) => {
  try {
    const parsed = createChangeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Thông tin biến động không hợp lệ.' });
      return;
    }

    const yearId = String(req.params.yearId);
    const { changeType, date, shift, periodNumber, classId, reason } = parsed.data;
    const scope = getCoordinationScope(req.user!.role);

    if (changeType === ScheduleChangeType.SCHOOL_EXCEPTION && scope !== 'SCHOOL') {
      res.status(403).json({ error: 'Chỉ Ban giám hiệu hoặc Admin được khai báo ngoại lệ lịch toàn trường.' });
      return;
    }

    // Mục P293 đặc tả: Backend bắt buộc khóa phạm vi vai trò
    if (scope === 'PERSONAL') {
      if (changeType === ScheduleChangeType.SUBSTITUTION || changeType === ScheduleChangeType.SUPERVISION) {
        res.status(403).json({
          error: 'Phân công dạy thay / quản lớp do Tổ trưởng chuyên môn (trong tổ) hoặc Phó Hiệu trưởng (toàn trường) thực hiện.',
        });
        return;
      }
      if (parsed.data.originalTeacherId && parsed.data.originalTeacherId !== req.user!.id) {
        res.status(403).json({ error: 'Giáo viên chỉ được khai báo nghỉ dạy hoặc dạy bù cho chính mình.' });
        return;
      }
    }

    const originalTeacherId =
      changeType === ScheduleChangeType.SCHOOL_EXCEPTION
        ? null
        : scope === 'PERSONAL'
          ? req.user!.id
          : parsed.data.originalTeacherId || req.user!.id;
    const substituteTeacherId = parsed.data.substituteTeacherId || null;

    if ((changeType === ScheduleChangeType.SUBSTITUTION || changeType === ScheduleChangeType.SUPERVISION) && !substituteTeacherId) {
      res.status(400).json({ error: 'Vui lòng chọn giáo viên dạy thay / quản lớp.' });
      return;
    }

    if (originalTeacherId && substituteTeacherId && originalTeacherId === substituteTeacherId) {
      res.status(400).json({ error: 'Giáo viên dạy thay / quản lớp không thể trùng với giáo viên có tiết gốc.' });
      return;
    }

    // Kiểm tra phạm vi Tổ trưởng (nội bộ tổ) vs PHT/BGH (toàn trường, cho phép điều phối chéo tổ)
    let isCrossGroupAssignment = false;
    if (originalTeacherId || substituteTeacherId) {
      const idsToLookup = Array.from(new Set([originalTeacherId, substituteTeacherId].filter((x): x is string => Boolean(x))));
      const involvedTeachers = await prisma.user.findMany({
        where: { id: { in: idsToLookup } },
        select: { id: true, fullName: true, subjectGroupId: true, subjectGroup: { select: { name: true } } },
      });
      const teacherMap = new Map(involvedTeachers.map((t) => [t.id, t]));
      const origTeacher = originalTeacherId ? teacherMap.get(originalTeacherId) : undefined;
      const subTeacher = substituteTeacherId ? teacherMap.get(substituteTeacherId) : undefined;

      if (scope === 'GROUP') {
        const myGroupId = req.user!.subjectGroupId;
        if (!myGroupId) {
          res.status(403).json({ error: 'Tài khoản Tổ trưởng chưa được gán vào Tổ chuyên môn nào.' });
          return;
        }
        if (origTeacher && origTeacher.subjectGroupId !== myGroupId && origTeacher.id !== req.user!.id) {
          res.status(403).json({
            error: `Tổ trưởng chuyên môn chỉ được điều phối biến động cho giáo viên trong tổ ${req.user!.subjectGroupName ?? 'của mình'}.`,
          });
          return;
        }
        if (subTeacher && subTeacher.subjectGroupId !== myGroupId) {
          res.status(403).json({
            error: `Tổ trưởng chuyên môn chỉ được phân công giáo viên cùng tổ dạy thay/quản lớp. Khi không có GV cùng tổ rảnh, vui lòng báo Phó Hiệu trưởng chuyên môn điều phối GV khác tổ.`,
          });
          return;
        }
      }

      if (origTeacher?.subjectGroupId && subTeacher?.subjectGroupId && origTeacher.subjectGroupId !== subTeacher.subjectGroupId) {
        isCrossGroupAssignment = true;
      }
    }

    const d = new Date(date);
    const dayOfWeek = d.getUTCDay() === 0 ? 8 : d.getUTCDay() + 1;
    let resolvedClassId = classId || null;

    // Đối soát chặt với TKB gốc & chống khai trùng cho Nghỉ dạy / Dạy thay / Quản lớp
    if (
      originalTeacherId &&
      (changeType === ScheduleChangeType.ABSENCE ||
        changeType === ScheduleChangeType.SUBSTITUTION ||
        changeType === ScheduleChangeType.SUPERVISION)
    ) {
      const slotLabelVi = `${shift === 'MORNING' ? 'Sáng' : 'Chiều'} tiết ${periodNumber}`;
      const dayLabelVi = dayOfWeek === 8 ? 'Chủ nhật' : `Thứ ${dayOfWeek}`;

      if (dayOfWeek === 8) {
        res.status(400).json({
          error: `Ngày ${formatDateVi(date)} là Chủ nhật (không có tiết TKB chính khóa) nên không thể khai báo ${CHANGE_TYPE_LABELS[changeType].toLowerCase()}.`,
        });
        return;
      }

      const [effectiveVersion, teacherDayEntries, existingSlotConflict] = await Promise.all([
        prisma.timetableVersion
          .findFirst({
            where: { academicYearId: yearId, effectiveDate: { lte: d } },
            orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }],
          })
          .then((v) => v ?? prisma.timetableVersion.findFirst({ where: { academicYearId: yearId, isActive: true } })),
        prisma.timetableEntry.findMany({
          where: {
            teacherId: originalTeacherId,
            isSpecialMarker: false,
            timeSlot: { dayOfWeek },
            timetableVersion: { academicYearId: yearId },
          },
          include: {
            timeSlot: true,
            class: { select: { id: true, name: true } },
            subject: { select: { name: true } },
          },
        }),
        prisma.scheduleChange.findFirst({
          where: {
            academicYearId: yearId,
            date: d,
            shift,
            periodNumber,
            status: ChangeStatus.CONFIRMED,
            OR: [
              {
                changeType: {
                  in: [ScheduleChangeType.ABSENCE, ScheduleChangeType.SUBSTITUTION, ScheduleChangeType.SUPERVISION],
                },
                originalTeacherId,
              },
              {
                changeType: ScheduleChangeType.SCHOOL_EXCEPTION,
                ...(resolvedClassId ? { OR: [{ classId: null }, { classId: resolvedClassId }] } : {}),
              },
            ],
          },
          include: { class: { select: { name: true } } },
        }),
      ]);

      if (existingSlotConflict) {
        res.status(409).json({
          error: `Tiết ${slotLabelVi} ngày ${formatDateVi(date)} đã có bản ghi "${CHANGE_TYPE_LABELS[existingSlotConflict.changeType]}"${existingSlotConflict.class ? ` (lớp ${existingSlotConflict.class.name})` : ''}. Vui lòng hủy bản ghi cũ nếu muốn khai báo lại.`,
        });
        return;
      }

      if (effectiveVersion) {
        const versionEntries = teacherDayEntries.filter((e) => e.timetableVersionId === effectiveVersion.id);
        const matchedEntry = versionEntries.find(
          (e) =>
            e.timeSlot.shift === shift &&
            e.timeSlot.periodNumber === periodNumber &&
            (!resolvedClassId || e.classId === resolvedClassId),
        );

        if (!matchedEntry) {
          const availableText =
            versionEntries.length > 0
              ? ` Các tiết TKB của GV trong ngày ${dayLabelVi} (${formatDateVi(date)}): ${versionEntries
                  .sort(
                    (a, b) =>
                      (a.timeSlot.shift === SessionShift.MORNING ? 0 : 1) -
                        (b.timeSlot.shift === SessionShift.MORNING ? 0 : 1) ||
                      a.timeSlot.periodNumber - b.timeSlot.periodNumber,
                  )
                  .map((e) => `${e.timeSlot.shift === 'MORNING' ? 'Sáng' : 'Chiều'} T${e.timeSlot.periodNumber} (${e.class.name})`)
                  .join(', ')}.`
              : ` Giáo viên không có tiết TKB chính khóa nào vào ${dayLabelVi} (${formatDateVi(date)}).`;
          res.status(400).json({
            error: `Không khớp TKB gốc: giáo viên không có tiết dạy${resolvedClassId ? ' lớp đã chọn' : ''} vào ${dayLabelVi} (${formatDateVi(date)}) ${slotLabelVi}.${availableText}`,
          });
          return;
        }
        if (!resolvedClassId) {
          resolvedClassId = matchedEntry.classId;
        }
      }
    }

    // Kiểm tra trùng lịch cho giáo viên dạy thay / quản lớp / dạy bù
    const targetTeacherToCheck =
      changeType === ScheduleChangeType.MAKEUP ? (substituteTeacherId ?? originalTeacherId) : substituteTeacherId;

    if (targetTeacherToCheck) {
      const [effectiveVersion, slot] = await Promise.all([
        prisma.timetableVersion
          .findFirst({
            where: { academicYearId: yearId, effectiveDate: { lte: d } },
            orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }],
          })
          .then((v) => v ?? prisma.timetableVersion.findFirst({ where: { academicYearId: yearId, isActive: true } })),
        prisma.timeSlot.findUnique({ where: { dayOfWeek_shift_periodNumber: { dayOfWeek, shift, periodNumber } } }),
      ]);

      const slotLabel =
        shift === 'AFTERNOON' && periodNumber >= 6
          ? `Tối (19:00-22:00) tiết ${periodNumber - 5}`
          : `${shift === 'MORNING' ? 'Sáng' : 'Chiều'} tiết ${periodNumber}`;

      if (effectiveVersion && slot) {
        const conflictEntry = await prisma.timetableEntry.findFirst({
          where: { timetableVersionId: effectiveVersion.id, timeSlotId: slot.id, teacherId: targetTeacherToCheck },
          include: { class: { select: { name: true } }, teacher: { select: { fullName: true } } },
        });
        if (conflictEntry) {
          res.status(409).json({
            error: `Xung đột lịch GV: ${conflictEntry.teacher.fullName} đang có tiết dạy lớp ${conflictEntry.class.name} vào Thứ ${dayOfWeek} ${slotLabel}.`,
          });
          return;
        }

        // Kiểm tra trùng lịch lớp khi đăng ký dạy bù
        if (changeType === ScheduleChangeType.MAKEUP && classId) {
          const classConflict = await prisma.timetableEntry.findFirst({
            where: { timetableVersionId: effectiveVersion.id, timeSlotId: slot.id, classId },
            include: { class: { select: { name: true } }, subject: { select: { name: true } } },
          });
          if (classConflict) {
            res.status(409).json({
              error: `Xung đột lịch lớp: Lớp ${classConflict.class.name} đang có tiết ${classConflict.subject.name} trên TKB vào Thứ ${dayOfWeek} ${slotLabel}.`,
            });
            return;
          }
        }
      }

      // Kiểm tra trùng lịch với các buổi dạy thay / quản lớp / dạy bù khác đã xác nhận cùng ngày & tiết
      const otherChangeConflict = await prisma.scheduleChange.findFirst({
        where: {
          academicYearId: yearId,
          date: d,
          shift,
          periodNumber,
          status: ChangeStatus.CONFIRMED,
          changeType: {
            in: [ScheduleChangeType.SUBSTITUTION, ScheduleChangeType.SUPERVISION, ScheduleChangeType.MAKEUP],
          },
          OR: [
            { substituteTeacherId: targetTeacherToCheck },
            { changeType: ScheduleChangeType.MAKEUP, originalTeacherId: targetTeacherToCheck, substituteTeacherId: null },
            ...(changeType === ScheduleChangeType.MAKEUP && classId ? [{ classId }] : []),
          ],
        },
        include: { class: { select: { name: true } } },
      });
      if (otherChangeConflict) {
        res.status(409).json({
          error: `Xung đột lịch: Đã có lịch ${CHANGE_TYPE_LABELS[otherChangeConflict.changeType].toLowerCase()} lớp ${otherChangeConflict.class?.name ?? ''} vào ngày ${formatDateVi(date)} (${slotLabel}).`,
        });
        return;
      }
    }

    const consumesPpct =
      changeType === ScheduleChangeType.SUBSTITUTION || changeType === ScheduleChangeType.MAKEUP;

    const created = await prisma.scheduleChange.create({
      data: {
        academicYearId: yearId,
        changeType,
        status: ChangeStatus.CONFIRMED,
        date: d,
        shift,
        periodNumber,
        classId: resolvedClassId,
        originalTeacherId,
        substituteTeacherId,
        consumesPpct,
        reason: reason || null,
        createdById: req.user!.id,
      },
      include: {
        class: { select: { name: true } },
        originalTeacher: { select: { fullName: true, subjectGroupId: true, subjectGroup: { select: { name: true } } } },
        substituteTeacher: { select: { fullName: true, subjectGroupId: true, subjectGroup: { select: { name: true } } } },
      },
    });

    // Tự gửi thông báo cho giáo viên được phân công dạy thay / quản lớp
    if (substituteTeacherId && substituteTeacherId !== req.user!.id) {
      const crossNote = isCrossGroupAssignment ? ' (PHT điều phối khác tổ)' : '';
      await prisma.notification.create({
        data: {
          userId: substituteTeacherId,
          title: `Phân công ${CHANGE_TYPE_LABELS[changeType]}${crossNote}`,
          message: `Bạn được phân công ${CHANGE_TYPE_LABELS[changeType].toLowerCase()} lớp ${created.class?.name ?? ''} ngày ${formatDateVi(date)} (${shift === 'MORNING' ? 'Sáng' : 'Chiều'} tiết ${periodNumber})${crossNote}.`,
          link: '/lich-day',
        },
      });
    }

    await recordAudit({
      actorId: req.user!.id,
      action: 'SCHEDULE_CHANGE_CREATED',
      entityType: 'ScheduleChange',
      entityId: created.id,
      summary: `Khai báo ${CHANGE_TYPE_LABELS[changeType]}${isCrossGroupAssignment ? ' [Điều phối khác tổ]' : ''} ngày ${formatDateVi(date)} (${shift === 'MORNING' ? 'Sáng' : 'Chiều'} tiết ${periodNumber})`,
      req,
    });

    res.status(201).json({ change: created, isCrossGroupAssignment });
  } catch (err) {
    next(err);
  }
});

changesRouter.post('/:id/cancel', async (req, res, next) => {
  try {
    const existing = await prisma.scheduleChange.findUnique({
      where: { id: String(req.params.id) },
      include: {
        originalTeacher: { select: { subjectGroupId: true } },
        substituteTeacher: { select: { subjectGroupId: true } },
      },
    });
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy bản ghi biến động.' });
      return;
    }

    const scope = getCoordinationScope(req.user!.role);
    if (scope === 'PERSONAL') {
      const isOwn = existing.createdById === req.user!.id || existing.originalTeacherId === req.user!.id;
      if (!isOwn) {
        res.status(403).json({ error: 'Bạn chỉ được hủy bản ghi biến động của chính mình.' });
        return;
      }
    } else if (scope === 'GROUP') {
      const myGroupId = req.user!.subjectGroupId;
      const inGroup =
        existing.createdById === req.user!.id ||
        existing.originalTeacherId === req.user!.id ||
        (myGroupId && existing.originalTeacher?.subjectGroupId === myGroupId) ||
        (myGroupId && existing.substituteTeacher?.subjectGroupId === myGroupId);
      if (!inGroup) {
        res.status(403).json({ error: 'Tổ trưởng chỉ được hủy bản ghi biến động thuộc nội bộ tổ của mình.' });
        return;
      }
    }

    await prisma.scheduleChange.update({
      where: { id: existing.id },
      data: { status: ChangeStatus.CANCELLED },
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Xuất Excel Sổ theo dõi Biến động (Nghỉ/Thay/Bù/Quản lớp) & Công nợ dạy bù (2 sheet)
changesRouter.get('/years/:yearId/export-excel', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const scope = getCoordinationScope(req.user!.role);

    const whereScope =
      scope === 'SCHOOL'
        ? {}
        : scope === 'GROUP' && req.user!.subjectGroupId
          ? {
              OR: [
                { originalTeacher: { subjectGroupId: req.user!.subjectGroupId } },
                { substituteTeacher: { subjectGroupId: req.user!.subjectGroupId } },
              ],
            }
          : {
              OR: [{ originalTeacherId: req.user!.id }, { substituteTeacherId: req.user!.id }],
            };

    const rows = await prisma.scheduleChange.findMany({
      where: {
        academicYearId: yearId,
        changeType: { not: ScheduleChangeType.SCHOOL_EXCEPTION },
        ...whereScope,
      },
      include: {
        class: { select: { name: true } },
        originalTeacher: { select: { fullName: true, subjectGroup: { select: { name: true } } } },
        substituteTeacher: { select: { fullName: true } },
      },
      orderBy: [{ date: 'desc' }, { shift: 'asc' }, { periodNumber: 'asc' }],
    });

    const statusVi: Record<ChangeStatus, string> = {
      CONFIRMED: 'Đã xác nhận',
      PENDING: 'Chờ xác nhận',
      CANCELLED: 'Đã hủy',
    };

    const wb = new ExcelJS.Workbook();
    const baseFont = { name: 'Times New Roman', size: 11 };

    // Sheet 1: Sổ biến động chi tiết
    const ws1 = wb.addWorksheet('So_Bien_Dong', {
      pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    });
    ws1.mergeCells('A1:I1');
    ws1.getCell('A1').value = 'SỔ THEO DÕI BIẾN ĐỘNG TIẾT DẠY (NGHỈ DẠY / DẠY THAY / DẠY BÙ / QUẢN LỚP)';
    ws1.getCell('A1').font = { ...baseFont, size: 13, bold: true };
    ws1.getCell('A1').alignment = { horizontal: 'center' };

    const h1 = ws1.getRow(3);
    h1.values = ['STT', 'Ngày', 'Buổi / Tiết', 'Loại biến động', 'Lớp', 'GV có tiết gốc', 'GV dạy thay / quản lớp', 'Lý do', 'Trạng thái'];
    h1.font = { ...baseFont, bold: true, color: { argb: 'FFFFFFFF' } };
    h1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    h1.alignment = { horizontal: 'center', vertical: 'middle' };

    const debtMap = new Map<string, { teacherName: string; groupName: string; className: string; absences: number; makeups: number }>();

    rows.forEach((ch, idx) => {
      const r = ws1.addRow([
        idx + 1,
        formatDateVi(isoDate(ch.date)),
        `${ch.shift === SessionShift.MORNING ? 'Sáng' : 'Chiều'} · T${ch.periodNumber}`,
        CHANGE_TYPE_LABELS[ch.changeType],
        ch.class?.name ?? '',
        ch.originalTeacher?.fullName ?? '',
        ch.substituteTeacher?.fullName ?? '',
        ch.reason ?? '',
        statusVi[ch.status],
      ]);
      r.font = baseFont;
      r.eachCell((cell) => {
        cell.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
      });

      if (ch.status === ChangeStatus.CONFIRMED && ch.originalTeacher && ch.class) {
        if (ch.changeType === ScheduleChangeType.ABSENCE || ch.changeType === ScheduleChangeType.MAKEUP) {
          const dk = `${ch.originalTeacherId}-${ch.classId}`;
          const cur = debtMap.get(dk) ?? {
            teacherName: ch.originalTeacher.fullName,
            groupName: ch.originalTeacher.subjectGroup?.name ?? '',
            className: ch.class.name,
            absences: 0,
            makeups: 0,
          };
          if (ch.changeType === ScheduleChangeType.ABSENCE) cur.absences++;
          else cur.makeups++;
          debtMap.set(dk, cur);
        }
      }
    });

    [6, 13, 14, 16, 9, 24, 24, 28, 15].forEach((w, i) => {
      ws1.getColumn(i + 1).width = w;
    });

    // Sheet 2: Công nợ dạy bù
    const ws2 = wb.addWorksheet('Cong_No_Day_Bu');
    ws2.mergeCells('A1:G1');
    ws2.getCell('A1').value = 'TỔNG HỢP CÔNG NỢ DẠY BÙ THEO GIÁO VIÊN VÀ LỚP';
    ws2.getCell('A1').font = { ...baseFont, size: 13, bold: true };
    ws2.getCell('A1').alignment = { horizontal: 'center' };

    const h2 = ws2.getRow(3);
    h2.values = ['STT', 'Giáo viên', 'Tổ chuyên môn', 'Lớp', 'Số tiết nghỉ', 'Đã dạy bù', 'Còn nợ'];
    h2.font = { ...baseFont, bold: true, color: { argb: 'FFFFFFFF' } };
    h2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } };
    h2.alignment = { horizontal: 'center', vertical: 'middle' };

    let dIdx = 1;
    Array.from(debtMap.values())
      .sort((a, b) => (b.absences - b.makeups) - (a.absences - a.makeups) || a.teacherName.localeCompare(b.teacherName, 'vi'))
      .forEach((d) => {
        const r = ws2.addRow([dIdx++, d.teacherName, d.groupName, d.className, d.absences, d.makeups, d.absences - d.makeups]);
        r.font = baseFont;
        r.eachCell((cell) => {
          cell.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
        });
      });
    [6, 24, 22, 10, 13, 13, 12].forEach((w, i) => {
      ws2.getColumn(i + 1).width = w;
    });

    const buffer = await wb.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="So_Bien_Dong_Va_Cong_No_Day_Bu.xlsx"');
    res.send(Buffer.from(buffer));
  } catch (err) {
    next(err);
  }
});
