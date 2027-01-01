import { Router } from 'express';
import { ChangeStatus, ScheduleChangeType, SpecialProgrammeType, StatementStatus, UserRole } from '@prisma/client';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Packer,
  PageOrientation,
  Paragraph,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from 'docx';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { recordAudit } from '../lib/audit';
import { requireAuth, requireRoles } from '../middleware/auth';
import { buildYearTeachingLedger } from '../lib/teaching-engine';
import { parseWeekMeta } from '../lib/week-meta';
import { getDutyModeMap, resolveDutyPeriods } from '../lib/duty-calc';
import { registerVietnameseFonts } from '../lib/pdf-fonts';
import { formatVnSignatureDate } from '../lib/vn-time';

export const statementsRouter = Router();
statementsRouter.use(requireAuth);

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDays(base: Date, days: number): Date {
  const d = new Date(base);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

function normalizeViText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function formatPeriodsVi(n: number): string {
  return Number(n.toFixed(2)).toString().replace('.', ',');
}

function abbreviateSubjectName(name: string): string {
  const n = normalizeViText(name);
  if (n.includes('ngu van') || n === 'van') return 'Văn';
  if (n.includes('toan')) return 'Toán';
  if (n.includes('tieng anh') || n === 'anh') return 'Anh';
  if (n.includes('vat li') || n.includes('vat ly') || n === 'li' || n === 'ly') return 'Lí';
  if (n.includes('hoa hoc') || n === 'hoa') return 'Hóa';
  if (n.includes('sinh hoc') || n === 'sinh') return 'Sinh';
  if (n.includes('lich su') || n === 'su') return 'Sử';
  if (n.includes('dia li') || n.includes('dia ly') || n === 'dia') return 'Địa';
  if (n.includes('gdkt') || n.includes('kinh te') || n.includes('phap luat')) return 'GDKTPL';
  if (n.includes('tin hoc') || n === 'tin') return 'Tin';
  if (n.includes('cong nghe')) return 'CN';
  if (n.includes('gdtc') || n.includes('the chat')) return 'GDTC';
  if (n.includes('gdqp') || n.includes('quoc phong')) return 'GDQP';
  if (n.includes('gddp') || n.includes('dia phuong')) return 'GDĐP';
  if (n.includes('hdtn') || n.includes('trai nghiem')) return 'HĐTNHN';
  return name.trim();
}

function abbreviateDutyName(dutyName: string, scopeNote?: string | null): string {
  const raw = dutyName.trim();
  const n = normalizeViText(raw);
  if (n.includes('to truong chuyen mon') || n === 'ttcm') return 'TTCM';
  if (n.includes('to pho chuyen mon') || n === 'tpcm') return 'TPCM';
  if (n.includes('giao vien chu nhiem') || n.includes('chu nhiem') || n === 'gvcn') {
    const scope = (scopeNote ?? '').trim();
    const classMatch = scope.match(/\b(1[0-2][A-Za-z]\d{0,2})\b/i) ?? raw.match(/\b(1[0-2][A-Za-z]\d{0,2})\b/i);
    return classMatch ? `GVCN ${classMatch[1].toUpperCase()}` : 'GVCN';
  }
  if (n.includes('pho bi thu doan')) return 'PBT Đoàn';
  if (n.includes('bi thu doan')) return 'BT Đoàn';
  if (n.includes('pho chu tich cong doan')) return 'PCT CĐ';
  if (n.includes('chu tich cong doan')) return 'CT CĐ';
  if (n.includes('thu ky hoi dong')) return 'TK HĐ';
  if (n.includes('thanh tra nhan dan') || n === 'ttnd') return 'TTND';
  if (n.startsWith('phu trach phong')) {
    return raw.replace(/^Phụ\s+trách\s+phòng/i, 'PT phòng').trim();
  }
  return raw;
}

interface WeeklyStatementRow {
  weekNumber: number | null;
  weekLabel: string;
  startDate: string;
  endDate: string;
  isHoliday: boolean;
  classesTaught: string; // Cột 1: Dạy lớp
  standardPeriods: number; // Cột 2: Tiết tiêu chuẩn/tuần (tham chiếu)
  assignedPeriods: number; // Cột 3: Số tiết phân công dạy/tuần (gồm TKB + GDĐP + HĐTN-HN)
  assignedDetails: string[]; // Cột 3: CHỈ có dữ liệu khi tuần có GDĐP > 0 hoặc HĐTN-HN > 0
  notTaughtPeriods: number; // Cột 4: Số tiết không dạy
  notTaughtDetails: string[]; // Cột 4: Chi tiết (Lớp - Lí do)
  makeupPeriods: number; // Cột 5: Số tiết dạy bù
  makeupDetails: string[]; // Cột 5: Chi tiết (Lớp - Thứ)
  substitutionPeriods: number; // Cột 6: Số tiết dạy thay
  substitutionDetails: string[]; // Cột 6: Chi tiết (Lớp - Thứ - GV)
  dutyPeriods: number; // Cột 7: Kiêm nhiệm quy đổi/tuần (KHÔNG gồm GDĐP/HĐTN-HN)
  dutyDetails: string[]; // Cột 7: Chi tiết kiêm nhiệm đã viết tắt (bỏ các mục 0 tiết)
  specialActivityPeriods: number; // GDĐP / HĐTN-HN quy đổi đã cộng vào Cột 3
  gddpPeriods: number;
  hdtnPeriods: number;
  totalPeriods: number; // Cột 8 = 3 - 4 + 5 + 6 + 7
}

interface ComputedStatement {
  teacher: {
    id: string;
    fullName: string;
    username: string;
    role: UserRole;
    subjectGroupName: string | null;
  };
  fromDate: string;
  toDate: string;
  weeksCount: number;
  daysWithoutTimetable: number;
  timetableSummary: {
    versionName: string;
    effectiveDate: string;
    weeklyPeriods: number;
  } | null;
  standardPeriodsPerWeek: number;
  hasWorkloadRule: boolean;
  gddpCoefficient: number;
  hdtnCoefficient: number;
  dutyReductions: {
    dutyName: string;
    scopeNote: string | null;
    reducedPeriodsPerWeek: number;
  }[];
  totalReducedPerWeek: number;
  effectiveQuotaPerWeek: number;
  quotaPeriods: number;
  breakdown: {
    mainPeriods: number;
    absenceDeducted: number;
    substitutionPeriods: number;
    makeupPeriods: number;
    dutyPeriodsTotal: number;
    gddpPeriods: number;
    hdtnPeriods: number;
  };
  weeklyRows: WeeklyStatementRow[];
  ppctCappedNotes: string[];
  unmatchedChanges: {
    id: string;
    changeType: ScheduleChangeType;
    date: string;
    shift: string;
    periodNumber: number;
    className: string | null;
    reason: string | null;
  }[];
  taughtPeriods: number;
  balancePeriods: number;
}

function vnDayLabel(date: Date): string {
  const d = date.getUTCDay();
  if (d === 0) return 'CN';
  return `T${d + 1}`;
}

function shortDateVN(iso: string): string {
  const [, m, d] = iso.split('-');
  return `${d}/${m}`;
}

function formatSlotShort(shift: string, periodNumber: number): string {
  if (shift === 'AFTERNOON' && periodNumber >= 6) {
    return `Tối T${periodNumber - 5}`;
  }
  return `${shift === 'MORNING' ? 'Sáng' : 'Chiều'} T${periodNumber}`;
}

async function loadSharedStatementContext(
  yearId: string,
  fromDateStr: string,
  toDateStr: string,
  teacherIds: string[],
) {
  const fromDate = new Date(fromDateStr);
  const toDate = new Date(toDateStr);
  const expandedFromDate = addDays(fromDate, -7);
  const expandedToDate = addDays(toDate, 7);

  const [weeks, teachers, allWorkloadRules, allDutyAssignments, rawTimetableVersions, changes, allActivities, ledger, dutyModeMap] =
    await Promise.all([
      prisma.academicWeek.findMany({
        where: {
          academicYearId: yearId,
          startDate: { lte: toDate },
          endDate: { gte: fromDate },
        },
        orderBy: { weekNumber: 'asc' },
      }),
      teacherIds.length > 0
        ? prisma.user.findMany({
            where: { id: { in: teacherIds } },
            include: {
              subjectGroup: { select: { name: true } },
              headedGroups: { select: { id: true, name: true }, take: 1 },
            },
          })
        : Promise.resolve([]),
      prisma.workloadRule.findMany({
        where: { academicYearId: yearId },
        orderBy: { effectiveFrom: 'desc' },
      }),
      teacherIds.length > 0
        ? prisma.dutyAssignment.findMany({
            where: {
              academicYearId: yearId,
              userId: { in: teacherIds },
            },
            include: { duty: true },
          })
        : Promise.resolve([]),
      prisma.timetableVersion.findMany({
        where: { academicYearId: yearId },
        orderBy: [{ effectiveDate: 'asc' }, { createdAt: 'asc' }],
        include: {
          entries: {
            where: {
              isSpecialMarker: false,
              ...(teacherIds.length > 0 ? { teacherId: { in: teacherIds } } : {}),
            },
            include: {
              timeSlot: true,
              class: { select: { id: true, name: true } },
              subject: { select: { name: true } },
            },
          },
        },
      }),
      prisma.scheduleChange.findMany({
        where: {
          academicYearId: yearId,
          status: ChangeStatus.CONFIRMED,
          date: { gte: expandedFromDate, lte: expandedToDate },
        },
        include: {
          class: { select: { name: true } },
          originalTeacher: { select: { fullName: true } },
        },
      }),
      teacherIds.length > 0
        ? prisma.specialActivity.findMany({
            where: {
              academicYearId: yearId,
              teacherId: { in: teacherIds },
              status: ChangeStatus.CONFIRMED,
              date: { gte: expandedFromDate, lte: expandedToDate },
            },
          })
        : Promise.resolve([]),
      buildYearTeachingLedger(yearId),
      getDutyModeMap(),
    ]);

  const teacherById = new Map(teachers.map((t) => [t.id, t]));

  const dutyByTeacherId = new Map<string, typeof allDutyAssignments>();
  for (const da of allDutyAssignments) {
    const list = dutyByTeacherId.get(da.userId) ?? [];
    list.push(da);
    dutyByTeacherId.set(da.userId, list);
  }

  const activitiesByTeacherId = new Map<string, typeof allActivities>();
  for (const act of allActivities) {
    const list = activitiesByTeacherId.get(act.teacherId) ?? [];
    list.push(act);
    activitiesByTeacherId.set(act.teacherId, list);
  }

  const entriesByVersionTeacher = new Map<string, Map<string, (typeof rawTimetableVersions)[0]['entries']>>();
  for (const ver of rawTimetableVersions) {
    const byTeacher = new Map<string, typeof ver.entries>();
    for (const e of ver.entries) {
      const list = byTeacher.get(e.teacherId) ?? [];
      list.push(e);
      byTeacher.set(e.teacherId, list);
    }
    entriesByVersionTeacher.set(ver.id, byTeacher);
  }

  return {
    weeks,
    teacherById,
    allWorkloadRules,
    dutyByTeacherId,
    rawTimetableVersions,
    entriesByVersionTeacher,
    changes,
    activitiesByTeacherId,
    ledger,
    dutyModeMap,
  };
}

type SharedStatementContext = Awaited<ReturnType<typeof loadSharedStatementContext>>;

async function computeTeacherStatement(
  yearId: string,
  teacherId: string,
  fromDateStr: string,
  toDateStr: string,
  preloaded?: SharedStatementContext,
): Promise<ComputedStatement | null> {
  const fromDate = new Date(fromDateStr);
  const toDate = new Date(toDateStr);
  const expandedFromDate = addDays(fromDate, -7);
  const expandedToDate = addDays(toDate, 7);

  const teacher = preloaded
    ? (preloaded.teacherById.get(teacherId) ?? null)
    : await prisma.user.findUnique({
        where: { id: teacherId },
        include: {
          subjectGroup: { select: { name: true } },
          headedGroups: { select: { id: true, name: true }, take: 1 },
        },
      });
  if (!teacher) return null;
  const headedGroup = teacher.headedGroups[0] ?? null;
  const effectiveRole: UserRole =
    teacher.role === UserRole.TEACHER && headedGroup ? UserRole.SUBJECT_HEAD : teacher.role;
  const effectiveGroupName = teacher.subjectGroup?.name ?? headedGroup?.name ?? null;

  const allowedRoles: UserRole[] =
    effectiveRole === UserRole.SUBJECT_HEAD ? [UserRole.SUBJECT_HEAD, UserRole.TEACHER] : [effectiveRole];

  const [weeks, workloadRules, dutyAssignments, timetableVersions, changes, activities, ledger, dutyModeMap] = preloaded
    ? [
        preloaded.weeks,
        preloaded.allWorkloadRules.filter(
          (r) =>
            allowedRoles.includes(r.role) &&
            r.effectiveFrom <= toDate &&
            (!r.effectiveTo || r.effectiveTo >= fromDate),
        ),
        (preloaded.dutyByTeacherId.get(teacher.id) ?? []).filter(
          (da) => da.effectiveFrom <= toDate && (!da.effectiveTo || da.effectiveTo >= fromDate),
        ),
        preloaded.rawTimetableVersions.map((ver) => ({
          ...ver,
          entries: preloaded.entriesByVersionTeacher.get(ver.id)?.get(teacher.id) ?? [],
        })),
        preloaded.changes,
        preloaded.activitiesByTeacherId.get(teacher.id) ?? [],
        preloaded.ledger,
        preloaded.dutyModeMap,
      ]
    : await Promise.all([
        prisma.academicWeek.findMany({
          where: {
            academicYearId: yearId,
            startDate: { lte: toDate },
            endDate: { gte: fromDate },
          },
          orderBy: { weekNumber: 'asc' },
        }),
        prisma.workloadRule.findMany({
          where: {
            academicYearId: yearId,
            role: { in: allowedRoles },
            effectiveFrom: { lte: toDate },
            OR: [{ effectiveTo: null }, { effectiveTo: { gte: fromDate } }],
          },
          orderBy: { effectiveFrom: 'desc' },
        }),
        prisma.dutyAssignment.findMany({
          where: {
            academicYearId: yearId,
            userId: teacher.id,
            effectiveFrom: { lte: toDate },
            OR: [{ effectiveTo: null }, { effectiveTo: { gte: fromDate } }],
          },
          include: { duty: true },
        }),
        prisma.timetableVersion.findMany({
          where: { academicYearId: yearId },
          orderBy: [{ effectiveDate: 'asc' }, { createdAt: 'asc' }],
          include: {
            entries: {
              where: {
                teacherId: teacher.id,
                isSpecialMarker: false,
              },
              include: {
                timeSlot: true,
                class: { select: { id: true, name: true } },
              subject: { select: { name: true } },
              },
            },
          },
        }),
        prisma.scheduleChange.findMany({
          where: {
            academicYearId: yearId,
            status: ChangeStatus.CONFIRMED,
            date: { gte: expandedFromDate, lte: expandedToDate },
          },
          include: {
            class: { select: { name: true } },
            originalTeacher: { select: { fullName: true } },
          },
        }),
        prisma.specialActivity.findMany({
          where: {
            academicYearId: yearId,
            teacherId: teacher.id,
            status: ChangeStatus.CONFIRMED,
            date: { gte: expandedFromDate, lte: expandedToDate },
          },
        }),
        buildYearTeachingLedger(yearId),
        getDutyModeMap(),
      ]);

  // 1. Tải toàn bộ WorkloadRule của vai trò giáo viên trong năm học để phân giải ĐÚNG từng tuần
  const allYearRulesForRole = preloaded
    ? preloaded.allWorkloadRules.filter((r) => allowedRoles.includes(r.role))
    : await prisma.workloadRule.findMany({
        where: {
          academicYearId: yearId,
          role: { in: allowedRoles },
        },
        orderBy: { effectiveFrom: 'desc' },
      });

  const resolveWorkloadRuleForWeek = (weekStartIso: string, weekEndIso: string) => {
    const matching = allYearRulesForRole
      .filter(
        (r) =>
          isoDate(r.effectiveFrom) <= weekEndIso &&
          (!r.effectiveTo || isoDate(r.effectiveTo) >= weekStartIso),
      )
      .sort((a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime());
    const exactRoleMatch = matching.find((r) => r.role === effectiveRole);
    if (exactRoleMatch) return exactRoleMatch;
    if (matching.length > 0) return matching[0];

    // Fallback về bản ghi sớm nhất của vai trò (chỉ khi tuần nằm trước ngày hiệu lực đầu tiên)
    const earliest = [...allYearRulesForRole].sort(
      (a, b) => a.effectiveFrom.getTime() - b.effectiveFrom.getTime(),
    );
    return earliest.find((r) => r.role === effectiveRole) ?? earliest[0] ?? null;
  };

  let activeRule = resolveWorkloadRuleForWeek(fromDateStr, toDateStr) ?? workloadRules[0] ?? null;
  const standardPeriodsPerWeek = activeRule ? activeRule.standardPeriods : 0;
  const gddpCoefficient = activeRule ? activeRule.gddpCoefficient : 1;
  const hdtnCoefficient = activeRule ? activeRule.hdtnCoefficient : 1;

  // Chống trùng cùng 1 loại kiêm nhiệm (bỏ hẳn kiêm nhiệm <= 0 tiết như Đầu mối Điều phối)
  const seenDutyIds = new Set<string>();
  const dutyReductions: { dutyName: string; scopeNote: string | null; reducedPeriodsPerWeek: number }[] = [];
  for (const da of dutyAssignments) {
    if (seenDutyIds.has(da.dutyId)) continue;
    const resolved = resolveDutyPeriods(da.duty, standardPeriodsPerWeek, dutyModeMap);
    if (resolved <= 0) continue;
    seenDutyIds.add(da.dutyId);
    dutyReductions.push({
      dutyName: da.duty.name,
      scopeNote: da.scopeNote,
      reducedPeriodsPerWeek: resolved,
    });
  }
  const totalReducedPerWeek = Number(dutyReductions.reduce((sum, d) => sum + d.reducedPeriodsPerWeek, 0).toFixed(2));
  const effectiveQuotaPerWeek = Math.max(0, Number((standardPeriodsPerWeek - totalReducedPerWeek).toFixed(2)));

  // 2. Xây dựng danh sách từng tuần trong khoảng [fromDate, toDate] (khớp mẫu Bảng kê Đam San: mỗi dòng = 1 tuần)
  interface WeekBucket {
    weekNumber: number | null;
    weekLabel: string;
    displayCode: string;
    isNoQuota: boolean;
    startDate: string;
    endDate: string;
    isHoliday: boolean;
  }

  const buckets: WeekBucket[] = [];
  if (weeks.length > 0) {
    // Quy tắc gom tuần trọn vẹn chuẩn nhà trường: KHÔNG BAO GIỜ chặt đôi 1 tuần học qua ranh giới tháng.
    // Tuần vắt qua 2 tháng thuộc về tháng chứa đa số ngày học (ngày Thứ 5 = startDate + 3 ngày nằm trong khoảng chọn).
    const majorityMatched = weeks.filter((w) => {
      const thuIso = isoDate(addDays(w.startDate, 3));
      return thuIso >= fromDateStr && thuIso <= toDateStr;
    });
    const selectedWeeks = majorityMatched.length > 0 ? majorityMatched : weeks;
    for (const w of selectedWeeks) {
      const wMeta = parseWeekMeta(w.note, w.weekNumber);
      const codeDisplay = wMeta.displayCode.length === 1 && /^\d$/.test(wMeta.displayCode)
        ? `0${wMeta.displayCode}`
        : wMeta.displayCode;
      buckets.push({
        weekNumber: w.weekNumber,
        weekLabel: `Tuần ${codeDisplay}`,
        displayCode: wMeta.displayCode,
        isNoQuota: wMeta.isNoQuota,
        startDate: isoDate(w.startDate),
        endDate: isoDate(w.endDate),
        isHoliday: w.isHoliday,
      });
    }
  } else {
    // Tự chia theo từng tuần Thứ 2 -> Thứ 7 trong khoảng [fromDate, toDate]
    let cursor = new Date(fromDate);
    let idx = 1;
    while (cursor <= toDate) {
      const wStartDate = new Date(cursor);
      const jsDay = wStartDate.getUTCDay();
      // Kết thúc tuần vào Thứ 7 (jsDay=6) hoặc Chủ nhật (jsDay=0)
      const daysUntilSun = jsDay === 0 ? 0 : 7 - jsDay;
      const rawEnd = addDays(wStartDate, daysUntilSun);
      const wEndDate = rawEnd > toDate ? new Date(toDate) : rawEnd;

      // Bỏ qua bucket chỉ có đúng 1 ngày Chủ nhật
      const hasNonSunday = !(wStartDate.getTime() === wEndDate.getTime() && wStartDate.getUTCDay() === 0);
      if (hasNonSunday) {
        // Hiển thị đến Thứ 7 nếu wEndDate là Chủ nhật
        const displayEnd =
          wEndDate.getUTCDay() === 0 && wEndDate > wStartDate ? addDays(wEndDate, -1) : wEndDate;
        buckets.push({
          weekNumber: null,
          weekLabel: `Tuần ${idx}`,
          displayCode: String(idx),
          isNoQuota: false,
          startDate: isoDate(wStartDate),
          endDate: isoDate(displayEnd),
          isHoliday: false,
        });
        idx += 1;
      }
      cursor = addDays(wEndDate, 1);
    }
  }

  // 3. Tính từng dòng tuần theo đúng công thức mẫu Đam San: Cột 8 = 3 - 4 + 5 + 6 + 7 (+ GDĐP/HĐTN)
  const weeklyRows: WeeklyStatementRow[] = [];
  let totalMainPeriods = 0;
  let totalAbsenceDeducted = 0;
  let totalSubstitution = 0;
  let totalMakeup = 0;
  let totalDutyPeriods = 0;
  let totalGddp = 0;
  let totalHdtn = 0;
  let daysWithoutTimetable = 0;
  let latestVersionApplied: typeof timetableVersions[0] | null =
    timetableVersions.length > 0 ? timetableVersions[timetableVersions.length - 1] : null;

  const allMatchedNotTaughtIds = new Set<string>(ledger.matchedNotTaughtChangeIds);
  const ppctCappedSummary = new Map<string, { className: string; subjectName: string; maxPpct: number; count: number }>();

  for (const b of buckets) {
    const bStart = new Date(b.startDate);
    const bEnd = new Date(b.endDate);

    // Xác định quy tắc & kiêm nhiệm hiệu lực ĐÚNG cho tuần này
    const weekRule = resolveWorkloadRuleForWeek(b.startDate, b.endDate);
    const weekStandard = b.isHoliday || b.isNoQuota ? 0 : weekRule ? weekRule.standardPeriods : 0;

    const weekDutyIds = new Set<string>();
    const weekDutyDetails: string[] = [];
    let weekDutyPeriods = 0;
    if (!b.isHoliday && !b.isNoQuota) {
      for (const da of dutyAssignments) {
        if (isoDate(da.effectiveFrom) > b.endDate) continue;
        if (da.effectiveTo && isoDate(da.effectiveTo) < b.startDate) continue;
        if (weekDutyIds.has(da.dutyId)) continue;
        const resolved = resolveDutyPeriods(da.duty, weekStandard, dutyModeMap);
        if (resolved <= 0) continue;
        weekDutyIds.add(da.dutyId);
        weekDutyPeriods += resolved;
        weekDutyDetails.push(
          `${abbreviateDutyName(da.duty.name, da.scopeNote)}: ${formatPeriodsVi(resolved)}t`,
        );
      }
    }
    weekDutyPeriods = Number(weekDutyPeriods.toFixed(2));

    // Duyệt các ngày trong tuần để gom lớp (Cột 1), tiết phân công (Cột 3), không dạy (Cột 4)
    const classNamesSet = new Set<string>();
    const tkbBySubject = new Map<string, number>();
    let tkbAssignedPeriods = 0;
    let notTaughtPeriods = 0;
    const notTaughtDetails: string[] = [];
    const formatNotTaughtReason = (ch: typeof changes[0], dateStr: string) =>
      ch.reason?.trim() ||
      (ch.changeType === ScheduleChangeType.SCHOOL_EXCEPTION
        ? `Nghỉ ${shortDateVN(dateStr)}`
        : ch.changeType === ScheduleChangeType.SUBSTITUTION
          ? 'Nhờ dạy thay'
          : ch.changeType === ScheduleChangeType.SUPERVISION
            ? 'Nhờ quản lớp'
            : 'Nghỉ dạy');

    let makeupPeriods = 0;
    let makeupDetails: string[] = [];
    let substitutionPeriods = 0;
    let substitutionDetails: string[] = [];
    let usedUnifiedLedger = false;

    if (!b.isHoliday && b.weekNumber !== null && ledger.eventsByWeek.has(b.weekNumber)) {
      usedUnifiedLedger = true;
      const weekEvents = ledger.eventsByWeek.get(b.weekNumber) ?? [];

      for (const ev of weekEvents) {
        if (ev.isSpecialMarker) continue;

        // 1. Tiết phân công gốc trên TKB của giáo viên này
        if (ev.source === 'TKB' && ev.originalTeacherId === teacher.id) {
          classNamesSet.add(ev.className);
          if (ev.ppctCapped) {
            const prof = ledger.ppctProfiles.get(`${ev.classId}-${ev.subjectId}`);
            const capKey = `${ev.classId}-${ev.subjectId}`;
            const curCap = ppctCappedSummary.get(capKey) ?? {
              className: ev.className,
              subjectName: ev.subjectName,
              maxPpct: prof?.maxPpctPeriods ?? 0,
              count: 0,
            };
            curCap.count += 1;
            ppctCappedSummary.set(capKey, curCap);
            continue;
          }

          tkbAssignedPeriods += 1;
          tkbBySubject.set(ev.subjectName, (tkbBySubject.get(ev.subjectName) ?? 0) + 1);
          if (
            ev.changeType === ScheduleChangeType.ABSENCE ||
            ev.changeType === ScheduleChangeType.SUBSTITUTION ||
            ev.changeType === ScheduleChangeType.SUPERVISION ||
            ev.changeType === ScheduleChangeType.SCHOOL_EXCEPTION
          ) {
            if (ev.changeId) allMatchedNotTaughtIds.add(ev.changeId);
            notTaughtPeriods += 1;
            const reasonLabel =
              ev.changeReason?.trim() ||
              (ev.changeType === ScheduleChangeType.SCHOOL_EXCEPTION
                ? `Nghỉ ${shortDateVN(ev.date)}`
                : ev.changeType === ScheduleChangeType.SUBSTITUTION
                  ? 'Nhờ dạy thay'
                  : ev.changeType === ScheduleChangeType.SUPERVISION
                    ? 'Nhờ quản lớp'
                    : 'Nghỉ dạy');
            const slotTxt = formatSlotShort(ev.shift, ev.periodNumber);
            const evDateObj = new Date(`${ev.date}T00:00:00Z`);
            notTaughtDetails.push(
              `${ev.className} · ${vnDayLabel(evDateObj)} ${shortDateVN(ev.date)} (${slotTxt}) — ${reasonLabel}`,
            );
          }
        }

        // 2. Cột 5: Dạy bù trong tuần (từ cùng nguồn sự thật, dừng nếu đã hết trần PPCT)
        if (ev.source === 'MAKEUP' && ev.effectiveTeacherId === teacher.id) {
          if (ev.ppctCapped) {
            const prof = ledger.ppctProfiles.get(`${ev.classId}-${ev.subjectId}`);
            const capKey = `${ev.classId}-${ev.subjectId}`;
            const curCap = ppctCappedSummary.get(capKey) ?? {
              className: ev.className,
              subjectName: ev.subjectName,
              maxPpct: prof?.maxPpctPeriods ?? 0,
              count: 0,
            };
            curCap.count += 1;
            ppctCappedSummary.set(capKey, curCap);
          } else if (ev.countsAsTaught) {
            makeupPeriods += 1;
            const slotTxt = formatSlotShort(ev.shift, ev.periodNumber);
            const reasonTxt = ev.changeReason?.trim() ? ` — ${ev.changeReason.trim()}` : '';
            const evDateObj = new Date(`${ev.date}T00:00:00Z`);
            makeupDetails.push(
              `${ev.className} · ${vnDayLabel(evDateObj)} ${shortDateVN(ev.date)} (${slotTxt})${reasonTxt}`,
            );
          }
        }

        // 3. Cột 6: Dạy thay cho GV khác trong tuần (từ cùng nguồn sự thật, dừng nếu đã hết trần PPCT)
        if (
          ev.source === 'TKB' &&
          ev.changeType === ScheduleChangeType.SUBSTITUTION &&
          ev.effectiveTeacherId === teacher.id &&
          ev.countsAsTaught
        ) {
          substitutionPeriods += 1;
          const slotTxt = formatSlotShort(ev.shift, ev.periodNumber);
          const evDateObj = new Date(`${ev.date}T00:00:00Z`);
          substitutionDetails.push(
            `${ev.className} · ${vnDayLabel(evDateObj)} ${shortDateVN(ev.date)} (${slotTxt}) — thay ${ev.originalTeacherName}`,
          );
        }
      }
    } else if (!b.isHoliday) {
      for (let cursor = new Date(bStart); cursor <= bEnd; cursor = addDays(cursor, 1)) {
        const dateStr = isoDate(cursor);
        const jsDay = cursor.getUTCDay();
        const dayOfWeek = jsDay === 0 ? 8 : jsDay + 1;
        if (dayOfWeek === 8) continue; // Chủ nhật

        let versionForDay: typeof timetableVersions[0] | null = null;
        for (const ver of timetableVersions) {
          if (
            isoDate(ver.effectiveDate) <= dateStr ||
            (b.weekNumber !== null && ver.effectiveWeek <= b.weekNumber)
          ) {
            versionForDay = ver;
          }
        }
        if (!versionForDay) {
          daysWithoutTimetable += 1;
          continue;
        }
        latestVersionApplied = versionForDay;

        for (const entry of versionForDay.entries) {
          if (entry.timeSlot.dayOfWeek !== dayOfWeek) continue;
          tkbAssignedPeriods += 1;
          const subjLabel = entry.subject?.name ?? 'Khác';
          tkbBySubject.set(subjLabel, (tkbBySubject.get(subjLabel) ?? 0) + 1);
          classNamesSet.add(entry.class.name);

          const change = changes.find(
            (ch) =>
              isoDate(ch.date) === dateStr &&
              ch.shift === entry.timeSlot.shift &&
              ch.periodNumber === entry.timeSlot.periodNumber &&
              ((ch.changeType === ScheduleChangeType.SCHOOL_EXCEPTION && (!ch.classId || ch.classId === entry.classId)) ||
                ((ch.changeType === ScheduleChangeType.ABSENCE ||
                  ch.changeType === ScheduleChangeType.SUBSTITUTION ||
                  ch.changeType === ScheduleChangeType.SUPERVISION) &&
                  ch.originalTeacherId === teacher.id &&
                  (!ch.classId || ch.classId === entry.classId))),
          );

          if (change) {
            allMatchedNotTaughtIds.add(change.id);
            notTaughtPeriods += 1;
            const reasonLabel = formatNotTaughtReason(change, dateStr);
            const slotTxt = formatSlotShort(entry.timeSlot.shift, entry.timeSlot.periodNumber);
            notTaughtDetails.push(
              `${entry.class.name} · ${vnDayLabel(cursor)} ${shortDateVN(dateStr)} (${slotTxt}) — ${reasonLabel}`,
            );
          }
        }
      }


    }


    if (!usedUnifiedLedger) {
      // Cột 5: Dạy bù trong tuần (fallback khi chưa cấu hình tuần học)
      const weekMakeups = changes.filter(
        (ch) =>
          ch.changeType === ScheduleChangeType.MAKEUP &&
          isoDate(ch.date) >= b.startDate &&
          isoDate(ch.date) <= b.endDate &&
          (ch.substituteTeacherId === teacher.id || (!ch.substituteTeacherId && ch.originalTeacherId === teacher.id)),
      );
      makeupPeriods = weekMakeups.length;
      makeupDetails = weekMakeups.map((ch) => {
        const slotTxt = formatSlotShort(ch.shift, ch.periodNumber);
        const reasonTxt = ch.reason?.trim() ? ` — ${ch.reason.trim()}` : '';
        return `${ch.class?.name ?? 'Lớp'} · ${vnDayLabel(ch.date)} ${shortDateVN(isoDate(ch.date))} (${slotTxt})${reasonTxt}`;
      });

      // Cột 6: Dạy thay trong tuần
      const weekSubs = changes.filter(
        (ch) =>
          ch.changeType === ScheduleChangeType.SUBSTITUTION &&
          isoDate(ch.date) >= b.startDate &&
          isoDate(ch.date) <= b.endDate &&
          ch.substituteTeacherId === teacher.id,
      );
      substitutionPeriods = weekSubs.length;
      substitutionDetails = weekSubs.map((ch) => {
        const slotTxt = formatSlotShort(ch.shift, ch.periodNumber);
        const origTxt = ch.originalTeacher ? ` — thay ${ch.originalTeacher.fullName}` : '';
        return `${ch.class?.name ?? 'Lớp'} · ${vnDayLabel(ch.date)} ${shortDateVN(isoDate(ch.date))} (${slotTxt})${origTxt}`;
      });
    }

    // GDĐP & HĐTN-HN đã xác nhận trong tuần -> chuyển vào Cột 3
    const weekActs = activities.filter(
      (a) => isoDate(a.date) >= b.startDate && isoDate(a.date) <= b.endDate,
    );
    const wGddp = Number(
      weekActs
        .filter((a) => a.programmeType === SpecialProgrammeType.GDDP)
        .reduce((s, a) => s + a.periodsCount, 0)
        .toFixed(2),
    );
    const wHdtn = Number(
      weekActs
        .filter((a) => a.programmeType === SpecialProgrammeType.HDTN_HN)
        .reduce((s, a) => s + a.periodsCount, 0)
        .toFixed(2),
    );
    const specialActivityPeriods = Number((wGddp + wHdtn).toFixed(2));
    const column3Total = Number((tkbAssignedPeriods + wGddp + wHdtn).toFixed(2));

    // Quy tắc hiển thị tối giản Cột 3: CHỈ chẻ dòng chi tiết khi tuần có GDĐP > 0 hoặc HĐTN-HN > 0
    const assignedDetails: string[] = [];
    if (wGddp > 0 || wHdtn > 0) {
      for (const [subjName, count] of tkbBySubject.entries()) {
        if (count > 0) {
          assignedDetails.push(`${abbreviateSubjectName(subjName)}: ${formatPeriodsVi(count)}t`);
        }
      }
      if (wGddp > 0) assignedDetails.push(`GDĐP: ${formatPeriodsVi(wGddp)}t`);
      if (wHdtn > 0) assignedDetails.push(`HĐTNHN: ${formatPeriodsVi(wHdtn)}t`);
    }

    // Cột 8 = 3 - 4 + 5 + 6 + 7 (GDĐP/HĐTN đã nằm trong Cột 3, không cộng trùng ở Cột 7)
    const rowTotal = Number(
      (
        column3Total -
        notTaughtPeriods +
        makeupPeriods +
        substitutionPeriods +
        weekDutyPeriods
      ).toFixed(2),
    );

    totalMainPeriods += tkbAssignedPeriods - notTaughtPeriods;
    totalAbsenceDeducted += notTaughtPeriods;
    totalMakeup += makeupPeriods;
    totalSubstitution += substitutionPeriods;
    totalDutyPeriods = Number((totalDutyPeriods + weekDutyPeriods).toFixed(2));
    totalGddp = Number((totalGddp + wGddp).toFixed(2));
    totalHdtn = Number((totalHdtn + wHdtn).toFixed(2));

    weeklyRows.push({
      weekNumber: b.weekNumber,
      weekLabel: b.weekLabel,
      startDate: b.startDate,
      endDate: b.endDate,
      isHoliday: b.isHoliday,
      classesTaught: Array.from(classNamesSet)
        .sort((a, bName) => a.localeCompare(bName, 'vi'))
        .join(', '),
      standardPeriods: weekStandard,
      assignedPeriods: column3Total,
      assignedDetails,
      notTaughtPeriods,
      notTaughtDetails,
      makeupPeriods,
      makeupDetails,
      substitutionPeriods,
      substitutionDetails,
      dutyPeriods: weekDutyPeriods,
      dutyDetails: weekDutyDetails,
      specialActivityPeriods,
      gddpPeriods: wGddp,
      hdtnPeriods: wHdtn,
      totalPeriods: rowTotal,
    });
  }

  const ppctCappedNotes = Array.from(ppctCappedSummary.values()).map(
    (c) =>
      `Lớp ${c.className} (${c.subjectName}): đã đạt trần tối đa ${c.maxPpct}/${c.maxPpct} tiết PPCT cả năm — hệ thống tự dừng, không tính thêm ${c.count} tiết phát sinh vượt trần.`,
  );

  const unmatchedChanges = changes
    .filter((ch) => {
      if (allMatchedNotTaughtIds.has(ch.id)) return false;
      if (ch.originalTeacherId !== teacher.id) return false;
      if (
        ch.changeType !== ScheduleChangeType.ABSENCE &&
        ch.changeType !== ScheduleChangeType.SUBSTITUTION &&
        ch.changeType !== ScheduleChangeType.SUPERVISION
      ) {
        return false;
      }
      const chDate = isoDate(ch.date);
      const rangeStart = buckets.length > 0 ? buckets[0].startDate : fromDateStr;
      const rangeEnd = buckets.length > 0 ? buckets[buckets.length - 1].endDate : toDateStr;
      return chDate >= rangeStart && chDate <= rangeEnd;
    })
    .map((ch) => ({
      id: ch.id,
      changeType: ch.changeType,
      date: isoDate(ch.date),
      shift: ch.shift,
      periodNumber: ch.periodNumber,
      className: ch.class?.name ?? null,
      reason: ch.reason ?? null,
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.periodNumber - b.periodNumber);

  const weeksCount = weeklyRows.filter((r) => !r.isHoliday).length;
  // Tổng số tiết thực hiện (Tổng cột 8 của các tuần — khớp 100% mẫu Bảng kê Đam San)
  const taughtPeriods = Number(weeklyRows.reduce((s, r) => s + r.totalPeriods, 0).toFixed(2));
  // Tổng tiết tiêu chuẩn của kỳ (Tổng cột 2 của các tuần — phục vụ PHT tổng hợp thừa/thiếu cuối học kỳ/cuối năm)
  const quotaPeriods = Number(weeklyRows.reduce((s, r) => s + r.standardPeriods, 0).toFixed(2));
  const balancePeriods = Number((taughtPeriods - quotaPeriods).toFixed(2));

  return {
    teacher: {
      id: teacher.id,
      fullName: teacher.fullName,
      username: teacher.username,
      role: effectiveRole,
      subjectGroupName: effectiveGroupName,
    },
    fromDate: fromDateStr,
    toDate: toDateStr,
    weeksCount,
    daysWithoutTimetable,
    timetableSummary: latestVersionApplied
      ? {
          versionName: latestVersionApplied.name,
          effectiveDate: isoDate(latestVersionApplied.effectiveDate),
          weeklyPeriods: latestVersionApplied.entries.length,
        }
      : null,
    standardPeriodsPerWeek,
    hasWorkloadRule: Boolean(activeRule),
    gddpCoefficient,
    hdtnCoefficient,
    dutyReductions,
    totalReducedPerWeek,
    effectiveQuotaPerWeek,
    quotaPeriods,
    breakdown: {
      mainPeriods: totalMainPeriods,
      absenceDeducted: totalAbsenceDeducted,
      substitutionPeriods: totalSubstitution,
      makeupPeriods: totalMakeup,
      dutyPeriodsTotal: totalDutyPeriods,
      gddpPeriods: totalGddp,
      hdtnPeriods: totalHdtn,
    },
    weeklyRows,
    ppctCappedNotes,
    unmatchedChanges,
    taughtPeriods,
    balancePeriods,
  };
}

// Xem trước bảng kê cá nhân (tính trực tiếp theo cấu hình hiện hành)
statementsRouter.get('/years/:yearId/preview', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const fromDate = String(req.query.fromDate ?? '').trim();
    const toDate = String(req.query.toDate ?? '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
      res.status(400).json({ error: 'Vui lòng chọn ngày bắt đầu và ngày kết thúc hợp lệ.' });
      return;
    }

    const isManager = ([UserRole.ADMIN, UserRole.PRINCIPAL, UserRole.DEPUTY_PRINCIPAL, UserRole.SUBJECT_HEAD] as UserRole[]).includes(
      req.user!.role,
    );
    const targetTeacherId =
      isManager && typeof req.query.teacherId === 'string' && req.query.teacherId ? req.query.teacherId : req.user!.id;

    const computed = await computeTeacherStatement(yearId, targetTeacherId, fromDate, toDate);
    if (!computed) {
      res.status(404).json({ error: 'Không tìm thấy giáo viên.' });
      return;
    }
    res.json({ preview: computed });
  } catch (err) {
    next(err);
  }
});

// Danh sách bảng kê đã chốt của cá nhân
statementsRouter.get('/years/:yearId/mine', async (req, res, next) => {
  try {
    const statements = await prisma.reportingStatement.findMany({
      where: { academicYearId: String(req.params.yearId), teacherId: req.user!.id },
      orderBy: { createdAt: 'desc' },
      include: { approver: { select: { id: true, fullName: true } } },
    });
    res.json({ statements });
  } catch (err) {
    next(err);
  }
});

// Chốt & gửi duyệt bảng kê (lưu Snapshot cứng + tự gửi thông báo đúng tuyến duyệt)
const submitStatementSchema = z.object({
  periodLabel: z.string().trim().min(2, 'Vui lòng nhập tên kỳ báo cáo (VD: Tháng 12/2026).').max(80),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

statementsRouter.post('/years/:yearId/submit', async (req, res, next) => {
  try {
    const parsed = submitStatementSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Thông tin bảng kê không hợp lệ.' });
      return;
    }

    const yearId = String(req.params.yearId);
    const computed = await computeTeacherStatement(yearId, req.user!.id, parsed.data.fromDate, parsed.data.toDate);
    if (!computed) {
      res.status(404).json({ error: 'Không tính được bảng kê cho tài khoản hiện tại.' });
      return;
    }

    const created = await prisma.reportingStatement.create({
      data: {
        academicYearId: yearId,
        teacherId: req.user!.id,
        periodLabel: parsed.data.periodLabel,
        fromDate: new Date(parsed.data.fromDate),
        toDate: new Date(parsed.data.toDate),
        status: StatementStatus.SUBMITTED,
        taughtPeriods: computed.taughtPeriods,
        quotaPeriods: computed.quotaPeriods,
        balancePeriods: computed.balancePeriods,
        snapshotData: computed as unknown as object,
        submittedAt: new Date(),
      },
    });

    // Đúng tuyến duyệt Mục 3.4 (Bảng 11): GV / Hiệu trưởng / Phó Hiệu trưởng -> Tổ trưởng chuyên môn tổ mình; Tổ trưởng -> BGH
    let targetApproverId: string | null = null;
    if (req.user!.role !== UserRole.SUBJECT_HEAD && req.user!.subjectGroupId) {
      const grp = await prisma.subjectGroup.findUnique({ where: { id: req.user!.subjectGroupId } });
      if (grp?.headTeacherId && grp.headTeacherId !== req.user!.id) {
        targetApproverId = grp.headTeacherId;
      }
    }
    if (!targetApproverId) {
      const pht = await prisma.user.findFirst({
        where: { role: UserRole.DEPUTY_PRINCIPAL, isActive: true, id: { not: req.user!.id } },
      });
      targetApproverId = pht?.id ?? null;
    }
    if (!targetApproverId) {
      const ht = await prisma.user.findFirst({
        where: { role: UserRole.PRINCIPAL, isActive: true, id: { not: req.user!.id } },
      });
      targetApproverId = ht?.id ?? null;
    }

    if (targetApproverId && targetApproverId !== req.user!.id) {
      await prisma.notification.create({
        data: {
          userId: targetApproverId,
          title: `Bảng kê mới chờ duyệt: ${req.user!.fullName}`,
          message: `${req.user!.fullName} vừa gửi bảng kê kỳ "${parsed.data.periodLabel}" (${computed.taughtPeriods} / ${computed.quotaPeriods} tiết).`,
          link: '/duyet-thong-ke',
        },
      });
    }

    await recordAudit({
      actorId: req.user!.id,
      action: 'STATEMENT_SUBMITTED',
      entityType: 'ReportingStatement',
      entityId: created.id,
      summary: `Gửi duyệt bảng kê "${created.periodLabel}" (${created.taughtPeriods} tiết / định mức ${created.quotaPeriods} tiết)`,
      req,
    });

    res.status(201).json({ statement: created });
  } catch (err) {
    next(err);
  }
});

// Hàng đợi phê duyệt (TTCM thấy tổ mình, PHT/HT/Admin thấy toàn trường)
statementsRouter.get(
  '/years/:yearId/queue',
  requireRoles(UserRole.SUBJECT_HEAD, UserRole.DEPUTY_PRINCIPAL, UserRole.PRINCIPAL, UserRole.ADMIN),
  async (req, res, next) => {
    try {
      const yearId = String(req.params.yearId);
      const isSchoolWide = ([UserRole.DEPUTY_PRINCIPAL, UserRole.PRINCIPAL, UserRole.ADMIN] as UserRole[]).includes(
        req.user!.role,
      );

      const statements = await prisma.reportingStatement.findMany({
        where: {
          academicYearId: yearId,
          ...(!isSchoolWide && req.user!.subjectGroupId
            ? { teacher: { subjectGroupId: req.user!.subjectGroupId } }
            : {}),
        },
        include: {
          teacher: {
            select: {
              id: true,
              fullName: true,
              username: true,
              role: true,
              subjectGroup: { select: { name: true } },
            },
          },
          approver: { select: { id: true, fullName: true } },
        },
        orderBy: [{ status: 'asc' }, { submittedAt: 'desc' }],
      });

      res.json({ statements });
    } catch (err) {
      next(err);
    }
  },
);

// Phê duyệt hoặc Trả lại bảng kê (chỉ TTCM / PHT / Hiệu trưởng — Admin chỉ xem hỗ trợ, không duyệt thay)
const reviewSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  reviewNote: z.string().trim().max(400).optional(),
});

statementsRouter.post(
  '/:id/review',
  requireRoles(UserRole.SUBJECT_HEAD, UserRole.DEPUTY_PRINCIPAL, UserRole.PRINCIPAL),
  async (req, res, next) => {
    try {
      const parsed = reviewSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Quyết định duyệt không hợp lệ.' });
        return;
      }

      const existing = await prisma.reportingStatement.findUnique({
        where: { id: String(req.params.id) },
        include: {
          teacher: {
            select: {
              id: true,
              fullName: true,
              role: true,
              subjectGroupId: true,
              subjectGroup: { select: { headTeacherId: true } },
              headedGroups: { select: { id: true }, take: 1 },
            },
          },
        },
      });
      if (!existing) {
        res.status(404).json({ error: 'Không tìm thấy bảng kê.' });
        return;
      }
      // Tuyệt đối không ai được tự duyệt bảng kê của chính mình (kể cả Hiệu trưởng, PHT — Mục 3.4)
      if (existing.teacherId === req.user!.id) {
        res.status(403).json({ error: 'Không được phép tự phê duyệt bảng kê của chính mình (kể cả BGH).' });
        return;
      }
      // Bảng kê của Tổ trưởng chuyên môn phải do BGH (PHT hoặc Hiệu trưởng) duyệt
      const targetTeacherRole =
        existing.teacher.role === UserRole.TEACHER && existing.teacher.headedGroups.length > 0
          ? UserRole.SUBJECT_HEAD
          : existing.teacher.role;
      if (targetTeacherRole === UserRole.SUBJECT_HEAD && req.user!.role === UserRole.SUBJECT_HEAD) {
        res.status(403).json({ error: 'Bảng kê của Tổ trưởng chuyên môn phải do Ban giám hiệu (PHT / Hiệu trưởng) phê duyệt.' });
        return;
      }
      // Tổ trưởng chuyên môn chỉ duyệt bảng kê của thành viên trong tổ mình (gồm cả GV, PHT, Hiệu trưởng thuộc tổ)
      if (
        req.user!.role === UserRole.SUBJECT_HEAD &&
        existing.teacher.subjectGroupId !== req.user!.subjectGroupId
      ) {
        res.status(403).json({ error: 'Tổ trưởng chuyên môn chỉ được duyệt bảng kê của thành viên thuộc tổ mình.' });
        return;
      }

      const trimmedNote = (parsed.data.reviewNote ?? '').trim();
      if (parsed.data.decision === 'REJECTED' && !trimmedNote) {
        res.status(400).json({ error: 'Vui lòng nhập lý do trả lại bảng kê để giáo viên biết và chỉnh sửa.' });
        return;
      }

      const nextStatus = parsed.data.decision === 'APPROVED' ? StatementStatus.APPROVED : StatementStatus.REJECTED;
      const updated = await prisma.reportingStatement.update({
        where: { id: existing.id },
        data: {
          status: nextStatus,
          approverId: req.user!.id,
          reviewNote: trimmedNote || null,
          approvedAt: nextStatus === StatementStatus.APPROVED ? new Date() : null,
        },
      });

      await prisma.notification.create({
        data: {
          userId: existing.teacherId,
          title:
            nextStatus === StatementStatus.APPROVED
              ? 'Bảng kê đã được phê duyệt'
              : 'Bảng kê bị trả lại chỉnh sửa',
          message:
            nextStatus === StatementStatus.APPROVED
              ? `Bảng kê kỳ "${existing.periodLabel}" đã được ${req.user!.fullName} phê duyệt${trimmedNote ? `: ${trimmedNote}` : '.'}`
              : `Bảng kê kỳ "${existing.periodLabel}" đã bị ${req.user!.fullName} trả lại chỉnh sửa. Lý do: ${trimmedNote}`,
          link: '/bang-ke',
        },
      });

      await recordAudit({
        actorId: req.user!.id,
        action: nextStatus === StatementStatus.APPROVED ? 'STATEMENT_APPROVED' : 'STATEMENT_REJECTED',
        entityType: 'ReportingStatement',
        entityId: existing.id,
        summary: `${nextStatus === StatementStatus.APPROVED ? 'Phê duyệt' : 'Trả lại'} bảng kê "${existing.periodLabel}" của ${existing.teacher.fullName}${trimmedNote ? ` — Lý do: ${trimmedNote}` : ''}`,
        req,
      });

      res.json({ statement: updated });
    } catch (err) {
      next(err);
    }
  },
);

// Thống kê tổng hợp toàn trường / theo tổ
statementsRouter.get(
  '/years/:yearId/statistics',
  requireRoles(UserRole.SUBJECT_HEAD, UserRole.DEPUTY_PRINCIPAL, UserRole.PRINCIPAL, UserRole.ADMIN),
  async (req, res, next) => {
    try {
      const yearId = String(req.params.yearId);
      const fromDate = String(req.query.fromDate ?? '').trim();
      const toDate = String(req.query.toDate ?? '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
        res.status(400).json({ error: 'Vui lòng chọn khoảng thời gian thống kê.' });
        return;
      }

      const isSchoolWide = ([UserRole.DEPUTY_PRINCIPAL, UserRole.PRINCIPAL, UserRole.ADMIN] as UserRole[]).includes(
        req.user!.role,
      );

      const teachers = await prisma.user.findMany({
        where: {
          isActive: true,
          isTeaching: true,
          ...(!isSchoolWide && req.user!.subjectGroupId ? { subjectGroupId: req.user!.subjectGroupId } : {}),
        },
        orderBy: { fullName: 'asc' },
        select: { id: true },
      });

      const preloaded = await loadSharedStatementContext(
        yearId,
        fromDate,
        toDate,
        teachers.map((t) => t.id),
      );
      const rows: ComputedStatement[] = [];
      for (const t of teachers) {
        const calc = await computeTeacherStatement(yearId, t.id, fromDate, toDate, preloaded);
        if (calc) rows.push(calc);
      }

      const enrichedRows = rows.map((r) => {
        const teachingPeriods = Number(
          (r.breakdown.mainPeriods + r.breakdown.makeupPeriods + r.breakdown.substitutionPeriods).toFixed(2),
        );
        const dutyPeriods = Number(r.breakdown.dutyPeriodsTotal.toFixed(2));
        const gddpPeriods = Number(r.breakdown.gddpPeriods.toFixed(2));
        const hdtnPeriods = Number(r.breakdown.hdtnPeriods.toFixed(2));
        const totalPeriods = Number((teachingPeriods + dutyPeriods + gddpPeriods + hdtnPeriods).toFixed(2));
        const quotaPeriods = Number(r.quotaPeriods.toFixed(2));
        const balancePeriods = Number((totalPeriods - quotaPeriods).toFixed(2));
        return {
          ...r,
          teachingPeriods,
          dutyPeriods,
          gddpPeriods,
          hdtnPeriods,
          totalPeriods,
          quotaPeriods,
          balancePeriods,
        };
      });

      const sampleRow = enrichedRows[0] ?? null;
      const totals = {
        teacherCount: enrichedRows.length,
        weeksCount: sampleRow?.weeksCount ?? 0,
        daysWithoutTimetable: sampleRow?.daysWithoutTimetable ?? 0,
        timetableEffectiveDate: sampleRow?.timetableSummary?.effectiveDate ?? null,
        timetableVersionName: sampleRow?.timetableSummary?.versionName ?? null,
        totalMain: Number(enrichedRows.reduce((s, r) => s + r.breakdown.mainPeriods, 0).toFixed(2)),
        totalMakeup: Number(enrichedRows.reduce((s, r) => s + r.breakdown.makeupPeriods, 0).toFixed(2)),
        totalSubstitution: Number(enrichedRows.reduce((s, r) => s + r.breakdown.substitutionPeriods, 0).toFixed(2)),
        totalTeaching: Number(enrichedRows.reduce((s, r) => s + r.teachingPeriods, 0).toFixed(2)),
        totalGddp: Number(enrichedRows.reduce((s, r) => s + r.gddpPeriods, 0).toFixed(2)),
        totalHdtn: Number(enrichedRows.reduce((s, r) => s + r.hdtnPeriods, 0).toFixed(2)),
        totalSpecial: Number(enrichedRows.reduce((s, r) => s + r.gddpPeriods + r.hdtnPeriods, 0).toFixed(2)),
        totalDuty: Number(enrichedRows.reduce((s, r) => s + r.dutyPeriods, 0).toFixed(2)),
        totalTaught: Number(enrichedRows.reduce((s, r) => s + r.totalPeriods, 0).toFixed(2)),
        totalQuota: Number(enrichedRows.reduce((s, r) => s + r.quotaPeriods, 0).toFixed(2)),
        totalExcess: Number(enrichedRows.filter((r) => r.balancePeriods > 0).reduce((s, r) => s + r.balancePeriods, 0).toFixed(2)),
        totalDeficit: Number(enrichedRows.filter((r) => r.balancePeriods < 0).reduce((s, r) => s + Math.abs(r.balancePeriods), 0).toFixed(2)),
      };

      res.json({ fromDate, toDate, totals, rows: enrichedRows });
    } catch (err) {
      next(err);
    }
  },
);

// Xuất Excel thống kê tổng hợp (tôn trọng phạm vi Tổ của TTCM hoặc lọc theo groupName)
statementsRouter.get(
  '/years/:yearId/statistics/export',
  requireRoles(UserRole.SUBJECT_HEAD, UserRole.DEPUTY_PRINCIPAL, UserRole.PRINCIPAL, UserRole.ADMIN),
  async (req, res, next) => {
    try {
      const yearId = String(req.params.yearId);
      const fromDate = String(req.query.fromDate ?? '').trim();
      const toDate = String(req.query.toDate ?? '').trim();
      const groupNameFilter = typeof req.query.groupName === 'string' ? req.query.groupName.trim() : '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
        res.status(400).json({ error: 'Khoảng ngày xuất thống kê không hợp lệ.' });
        return;
      }

      const isSchoolWide = ([UserRole.DEPUTY_PRINCIPAL, UserRole.PRINCIPAL, UserRole.ADMIN] as UserRole[]).includes(
        req.user!.role,
      );

      const teachers = await prisma.user.findMany({
        where: {
          isActive: true,
          isTeaching: true,
          ...(!isSchoolWide && req.user!.subjectGroupId ? { subjectGroupId: req.user!.subjectGroupId } : {}),
        },
        orderBy: [{ subjectGroup: { name: 'asc' } }, { fullName: 'asc' }],
        select: { id: true },
      });

      const fmtD = (iso: string) => {
        const [y, m, d] = iso.split('-');
        return `${d}/${m}/${y}`;
      };

      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('ThongKe_TietDay', {
        pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
      });
      const baseFont = { name: 'Times New Roman', size: 11 };

      ws.mergeCells('A1:F1');
      ws.getCell('A1').value = 'SỞ GIÁO DỤC VÀ ĐÀO TẠO ĐẮK LẮK — TRƯỜNG PTDTNT THPT ĐAM SAN';
      ws.getCell('A1').font = { ...baseFont, bold: true };

      ws.mergeCells('A2:M2');
      ws.getCell('A2').value = `BẢNG TỔNG HỢP SỐ TIẾT DẠY & THỪA THIẾU (${fmtD(fromDate)} – ${fmtD(toDate)})${groupNameFilter ? ` · ${groupNameFilter}` : ''}`;
      ws.getCell('A2').font = { ...baseFont, size: 13, bold: true };
      ws.getCell('A2').alignment = { horizontal: 'center' };

      const headerRow = ws.getRow(4);
      headerRow.values = [
        'STT',
        'Họ và tên',
        'Tổ chuyên môn',
        'ĐM chuẩn/tuần',
        'Số tuần',
        'ĐM chuẩn kỳ',
        'Đứng lớp (TKB - Nghỉ)',
        'Dạy bù (+)',
        'Dạy thay (+)',
        'GDĐP + HĐTN (+)',
        'Kiêm nhiệm (+)',
        'Tổng thực hiện',
        'Thừa (+) / Thiếu (-)',
      ];
      headerRow.font = { ...baseFont, bold: true, color: { argb: 'FFFFFFFF' } };
      headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
      headerRow.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      headerRow.height = 28;

      let idx = 1;
      let sumQuota = 0;
      let sumMain = 0;
      let sumMakeup = 0;
      let sumSub = 0;
      let sumSpec = 0;
      let sumDuty = 0;
      let sumTaught = 0;
      let sumBal = 0;

      const preloaded = await loadSharedStatementContext(
        yearId,
        fromDate,
        toDate,
        teachers.map((t) => t.id),
      );
      for (const t of teachers) {
        const calc = await computeTeacherStatement(yearId, t.id, fromDate, toDate, preloaded);
        if (!calc) continue;
        if (groupNameFilter && (calc.teacher.subjectGroupName ?? '') !== groupNameFilter) continue;

        const specVal = Number((calc.breakdown.gddpPeriods + calc.breakdown.hdtnPeriods).toFixed(2));
        const r = ws.addRow([
          idx++,
          calc.teacher.fullName,
          calc.teacher.subjectGroupName ?? '',
          calc.standardPeriodsPerWeek,
          calc.weeksCount,
          calc.quotaPeriods,
          calc.breakdown.mainPeriods,
          calc.breakdown.makeupPeriods,
          calc.breakdown.substitutionPeriods,
          specVal,
          calc.breakdown.dutyPeriodsTotal,
          calc.taughtPeriods,
          calc.balancePeriods,
        ]);
        r.font = baseFont;
        r.eachCell((cell, col) => {
          cell.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
          cell.alignment = { horizontal: col === 2 || col === 3 ? 'left' : 'center', vertical: 'middle' };
        });

        sumQuota += calc.quotaPeriods;
        sumMain += calc.breakdown.mainPeriods;
        sumMakeup += calc.breakdown.makeupPeriods;
        sumSub += calc.breakdown.substitutionPeriods;
        sumSpec += specVal;
        sumDuty += calc.breakdown.dutyPeriodsTotal;
        sumTaught += calc.taughtPeriods;
        sumBal += calc.balancePeriods;
      }

      const totRow = ws.addRow([
        '',
        'TỔNG CỘNG',
        `${idx - 1} GV`,
        '',
        '',
        Number(sumQuota.toFixed(2)),
        Number(sumMain.toFixed(2)),
        Number(sumMakeup.toFixed(2)),
        Number(sumSub.toFixed(2)),
        Number(sumSpec.toFixed(2)),
        Number(sumDuty.toFixed(2)),
        Number(sumTaught.toFixed(2)),
        Number(sumBal.toFixed(2)),
      ]);
      totRow.font = { ...baseFont, bold: true };
      totRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
      totRow.eachCell((cell, col) => {
        cell.border = { top: { style: 'medium' }, bottom: { style: 'medium' }, left: { style: 'thin' }, right: { style: 'thin' } };
        cell.alignment = { horizontal: col === 2 || col === 3 ? 'left' : 'center', vertical: 'middle' };
      });

      const widths = [6, 24, 22, 13, 9, 13, 16, 11, 11, 14, 13, 14, 16];
      widths.forEach((w, i) => {
        ws.getColumn(i + 1).width = w;
      });
      ws.views = [{ state: 'frozen', xSplit: 2, ySplit: 4 }];

      const buffer = await wb.xlsx.writeBuffer();
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="ThongKe_TietDay_${fromDate}_${toDate}.xlsx"`);
      res.send(Buffer.from(buffer));
    } catch (err) {
      next(err);
    }
  },
);

// Xuất Excel Bảng kê cá nhân đúng mẫu 8 cột Trường Đam San
statementsRouter.get('/years/:yearId/my-export-excel', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const fromDate = String(req.query.fromDate ?? '').trim();
    const toDate = String(req.query.toDate ?? '').trim();
    const periodLabel = String(req.query.periodLabel ?? '').trim();
    const requestedTeacherId = typeof req.query.teacherId === 'string' && req.query.teacherId ? req.query.teacherId : undefined;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
      res.status(400).json({ error: 'Khoảng ngày xuất bảng kê không hợp lệ.' });
      return;
    }

    const canExportOther = ([UserRole.SUBJECT_HEAD, UserRole.DEPUTY_PRINCIPAL, UserRole.PRINCIPAL, UserRole.ADMIN] as UserRole[]).includes(
      req.user!.role,
    );
    const targetTeacherId = canExportOther && requestedTeacherId ? requestedTeacherId : req.user!.id;

    const [calc, year, teacherFull] = await Promise.all([
      computeTeacherStatement(yearId, targetTeacherId, fromDate, toDate),
      prisma.academicYear.findUnique({ where: { id: yearId }, select: { name: true } }),
      prisma.user.findUnique({
        where: { id: targetTeacherId },
        select: { subjectGroup: { select: { headTeacher: { select: { fullName: true } } } } },
      }),
    ]);

    if (!calc) {
      res.status(404).json({ error: 'Không tìm thấy dữ liệu bảng kê.' });
      return;
    }

    const roleLabel: Record<UserRole, string> = {
      ADMIN: 'Quản trị hệ thống',
      PRINCIPAL: 'Hiệu trưởng',
      DEPUTY_PRINCIPAL: 'Phó Hiệu trưởng',
      SUBJECT_HEAD: 'Tổ trưởng chuyên môn',
      TEACHER: 'Giáo viên',
      STAFF: 'Nhân viên',
    };

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('BangKe_SoTietDay', {
      pageSetup: {
        paperSize: 9,
        orientation: 'landscape',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 1,
        margins: { left: 0.4, right: 0.4, top: 0.35, bottom: 0.35, header: 0.15, footer: 0.15 },
      },
    });
    const baseFont = { name: 'Times New Roman', size: 12 };

    ws.columns = [
      { width: 15 }, // Tuần
      { width: 22 }, // Dạy lớp (1)
      { width: 11 }, // Tiết chuẩn/tuần (2)
      { width: 12 }, // Số tiết phân công (3)
      { width: 25 }, // Không dạy (4)
      { width: 25 }, // Dạy bù (5)
      { width: 25 }, // Dạy thay (6)
      { width: 18 }, // Kiêm nhiệm (7)
      { width: 13 }, // Tổng số tiết/tuần (8)
    ];

    ws.mergeCells('A1:D1');
    ws.getCell('A1').value = 'SỞ GIÁO DỤC VÀ ĐÀO TẠO ĐẮK LẮK';
    ws.getCell('A1').font = baseFont;
    ws.getCell('A1').alignment = { horizontal: 'center' };

    ws.mergeCells('E1:I1');
    ws.getCell('E1').value = 'CỘNG HOÀ XÃ HỘI CHỦ NGHĨA VIỆT NAM';
    ws.getCell('E1').font = { ...baseFont, bold: true };
    ws.getCell('E1').alignment = { horizontal: 'center' };

    ws.mergeCells('A2:D2');
    ws.getCell('A2').value = 'TRƯỜNG PTDTNT THPT ĐAM SAN';
    ws.getCell('A2').font = { ...baseFont, bold: true };
    ws.getCell('A2').alignment = { horizontal: 'center' };

    ws.mergeCells('E2:I2');
    ws.getCell('E2').value = 'Độc lập - Tự do - Hạnh phúc';
    ws.getCell('E2').font = { ...baseFont, bold: true };
    ws.getCell('E2').alignment = { horizontal: 'center' };

    // Đường kẻ ngang tách rời chữ theo chuẩn NĐ 30/2020
    ws.getRow(3).height = 5;
    ws.getCell('B3').border = { bottom: { style: 'thin', color: { argb: 'FF000000' } } };
    ws.getCell('F3').border = { bottom: { style: 'thin', color: { argb: 'FF000000' } } };
    ws.getCell('G3').border = { bottom: { style: 'thin', color: { argb: 'FF000000' } } };

    ws.mergeCells('A4:I4');
    ws.getCell('A4').value = 'BẢNG KÊ SỐ TIẾT DẠY';
    ws.getCell('A4').font = { ...baseFont, size: 13, bold: true };
    ws.getCell('A4').alignment = { horizontal: 'center' };

    ws.mergeCells('A5:I5');
    ws.getCell('A5').value = `${periodLabel || `${fromDate} – ${toDate}`} · Năm học ${year?.name ?? ''}`;
    ws.getCell('A5').font = { ...baseFont, italic: true };
    ws.getCell('A5').alignment = { horizontal: 'center' };

    ws.mergeCells('A6:I6');
    ws.getCell('A6').value = `Họ và tên: ${calc.teacher.fullName}     |     Chức vụ: ${roleLabel[calc.teacher.role]}     |     Tổ chuyên môn: ${calc.teacher.subjectGroupName ?? ''}`;
    ws.getCell('A6').font = { ...baseFont, bold: true };

    const h1 = ws.getRow(8);
    h1.values = [
      'Tuần',
      'Dạy lớp',
      'Tiết tiêu chuẩn/tuần',
      'Số tiết phân công/tuần',
      'Không dạy (Lớp – Lí do)',
      'Dạy bù (Lớp – Thứ)',
      'Dạy thay (Lớp – Thứ – GV)',
      'Kiêm nhiệm',
      'Tổng số tiết/tuần',
    ];
    h1.font = { ...baseFont, bold: true };
    h1.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    h1.height = 30;

    const h2 = ws.getRow(9);
    h2.values = ['', '1', '2', '3', '4', '5', '6', '7', '8=3-4+5+6+7'];
    h2.font = { ...baseFont, italic: true, size: 12 };
    h2.alignment = { horizontal: 'center', vertical: 'middle' };

    [h1, h2].forEach((r) => {
      r.eachCell((cell) => {
        cell.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      });
    });

    const fmtDM = (iso: string) => {
      const [, m, d] = iso.slice(0, 10).split('-');
      return `${d}/${m}`;
    };

    for (const wr of calc.weeklyRows) {
      const col3Text =
        wr.assignedDetails.length > 0
          ? `${formatPeriodsVi(wr.assignedPeriods)}\n${wr.assignedDetails.join('\n')}`
          : formatPeriodsVi(wr.assignedPeriods);
      const notTaughtText = wr.notTaughtPeriods > 0 ? `${wr.notTaughtPeriods} tiết\n${wr.notTaughtDetails.join('\n')}` : '';
      const makeupText = wr.makeupPeriods > 0 ? `${wr.makeupPeriods} tiết\n${wr.makeupDetails.join('\n')}` : '';
      const subText = wr.substitutionPeriods > 0 ? `${wr.substitutionPeriods} tiết\n${wr.substitutionDetails.join('\n')}` : '';
      const dutyText = wr.dutyPeriods > 0 ? `${formatPeriodsVi(wr.dutyPeriods)}\n${wr.dutyDetails.join('\n')}` : '';

      const rowValues = [
        `${wr.weekLabel}\n(${fmtDM(wr.startDate)} – ${fmtDM(wr.endDate)})`,
        wr.classesTaught,
        wr.standardPeriods,
        col3Text,
        notTaughtText,
        makeupText,
        subText,
        dutyText,
        wr.totalPeriods,
      ];
      const row = ws.addRow(rowValues);
      row.font = baseFont;
      const colWidths = [15, 22, 11, 12, 25, 25, 25, 18, 13];
      let maxLines = 2;
      rowValues.forEach((val, idx) => {
        const s = String(val ?? '');
        const cw = Math.max(8, colWidths[idx] - 2);
        const lines = s.split('\n').reduce((sum, part) => sum + Math.max(1, Math.ceil(part.length / cw)), 0);
        if (lines > maxLines) maxLines = lines;
      });
      row.height = Math.max(26, maxLines * 15.5 + 6);
      row.eachCell((cell, col) => {
        cell.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
        cell.alignment = {
          horizontal: col === 2 || col === 5 || col === 6 || col === 7 ? 'left' : 'center',
          vertical: 'middle',
          wrapText: true,
        };
      });
    }

    const totalRow = ws.addRow(['TỔNG SỐ TIẾT', '', '', '', '', '', '', '', calc.taughtPeriods]);
    ws.mergeCells(`A${totalRow.number}:H${totalRow.number}`);
    totalRow.font = { ...baseFont, bold: true };
    totalRow.eachCell((cell) => {
      cell.border = { top: { style: 'medium' }, bottom: { style: 'medium' }, left: { style: 'thin' }, right: { style: 'thin' } };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    });

    const sigRow = totalRow.number + 2;
    ws.mergeCells(`A${sigRow}:C${sigRow}`);
    ws.getCell(`A${sigRow}`).value = 'GIÁO VIÊN KÊ KHAI';
    ws.getCell(`A${sigRow}`).font = { ...baseFont, bold: true };
    ws.getCell(`A${sigRow}`).alignment = { horizontal: 'center' };

    ws.mergeCells(`D${sigRow}:F${sigRow}`);
    ws.getCell(`D${sigRow}`).value = 'TỔ TRƯỞNG CHUYÊN MÔN';
    ws.getCell(`D${sigRow}`).font = { ...baseFont, bold: true };
    ws.getCell(`D${sigRow}`).alignment = { horizontal: 'center' };

    ws.mergeCells(`G${sigRow}:I${sigRow}`);
    ws.getCell(`G${sigRow}`).value = 'PHÓ HIỆU TRƯỞNG DUYỆT';
    ws.getCell(`G${sigRow}`).font = { ...baseFont, bold: true };
    ws.getCell(`G${sigRow}`).alignment = { horizontal: 'center' };

    const nameRow = sigRow + 4;
    ws.mergeCells(`A${nameRow}:C${nameRow}`);
    ws.getCell(`A${nameRow}`).value = calc.teacher.fullName;
    ws.getCell(`A${nameRow}`).font = { ...baseFont, bold: true };
    ws.getCell(`A${nameRow}`).alignment = { horizontal: 'center' };

    ws.mergeCells(`D${nameRow}:F${nameRow}`);
    ws.getCell(`D${nameRow}`).value = teacherFull?.subjectGroup?.headTeacher?.fullName ?? '';
    ws.getCell(`D${nameRow}`).font = { ...baseFont, bold: true };
    ws.getCell(`D${nameRow}`).alignment = { horizontal: 'center' };

    const buffer = await wb.xlsx.writeBuffer();
    const safeUser = calc.teacher.username.replace(/[^0-9A-Za-z_-]/g, '_');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="BangKe_${safeUser}_${fromDate}_${toDate}.xlsx"`);
    res.send(Buffer.from(buffer));
  } catch (err) {
    next(err);
  }
});

// Xuất Word (.docx) Bảng kê cá nhân chuẩn mẫu 8 cột Trường Đam San (1 trang A4 ngang)
statementsRouter.get('/years/:yearId/my-export-word', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const fromDate = String(req.query.fromDate ?? '').trim();
    const toDate = String(req.query.toDate ?? '').trim();
    const periodLabel = String(req.query.periodLabel ?? '').trim();
    const personalNote = String(req.query.personalNote ?? '').trim();
    const requestedTeacherId =
      typeof req.query.teacherId === 'string' && req.query.teacherId ? req.query.teacherId : undefined;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
      res.status(400).json({ error: 'Khoảng ngày xuất bảng kê không hợp lệ.' });
      return;
    }

    const canExportOther = (
      [UserRole.SUBJECT_HEAD, UserRole.DEPUTY_PRINCIPAL, UserRole.PRINCIPAL, UserRole.ADMIN] as UserRole[]
    ).includes(req.user!.role);
    const targetTeacherId = canExportOther && requestedTeacherId ? requestedTeacherId : req.user!.id;

    const [calc, year, teacherFull] = await Promise.all([
      computeTeacherStatement(yearId, targetTeacherId, fromDate, toDate),
      prisma.academicYear.findUnique({ where: { id: yearId }, select: { name: true } }),
      prisma.user.findUnique({
        where: { id: targetTeacherId },
        select: { subjectGroup: { select: { headTeacher: { select: { fullName: true } } } } },
      }),
    ]);

    if (!calc) {
      res.status(404).json({ error: 'Không tìm thấy dữ liệu bảng kê.' });
      return;
    }

    const roleLabel: Record<UserRole, string> = {
      ADMIN: 'Quản trị hệ thống',
      PRINCIPAL: 'Hiệu trưởng',
      DEPUTY_PRINCIPAL: 'Phó Hiệu trưởng',
      SUBJECT_HEAD: 'Tổ trưởng chuyên môn',
      TEACHER: 'Giáo viên',
      STAFF: 'Nhân viên',
    };

    const FONT = 'Times New Roman';
    const noBorder = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
    const noBorders = { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder };
    const thin = { style: BorderStyle.SINGLE, size: 4, color: '000000' };
    const med = { style: BorderStyle.SINGLE, size: 8, color: '000000' };
    const cellBorders = { top: thin, bottom: thin, left: thin, right: thin };

    // Tính mật độ nội dung để tự động ép gọn đúng 1 trang A4 ngang (kể cả tháng 5 tuần)
    const totalEstimatedLines = calc.weeklyRows.reduce((sum, wr) => {
      const n1 = Math.max(2, Math.ceil((wr.classesTaught || '').length / 18));
      const n3 = 1 + wr.assignedDetails.length;
      const n4 = wr.notTaughtPeriods > 0 ? 1 + wr.notTaughtDetails.length : 1;
      const n5 = wr.makeupPeriods > 0 ? 1 + wr.makeupDetails.length : 1;
      const n6 = wr.substitutionPeriods > 0 ? 1 + wr.substitutionDetails.length : 1;
      const n7 = wr.dutyPeriods > 0 ? 1 + wr.dutyDetails.length : 1;
      return sum + Math.max(n1, n3, n4, n5, n6, n7);
    }, 0);
    const isVeryDense = calc.weeklyRows.length > 5 || totalEstimatedLines > 28;
    const isCompact = calc.weeklyRows.length >= 5 || totalEstimatedLines > 20;
    const bodySz = isVeryDense ? 22 : 24; // 12pt chuẩn (chỉ lùi 11pt nếu > 5 tuần hoặc cực dày)
    const titleSz = isVeryDense ? 24 : 26; // 13pt chuẩn
    const marginTB = isCompact ? 480 : 540; // ~0.33-0.38 inch
    const marginLR = isCompact ? 600 : 650; // ~0.42-0.45 inch
    const cellPadY = isCompact ? 26 : 40;
    const lineSp = isCompact ? 220 : 240;
    const sigGap = isCompact ? 380 : 500;

    const makeText = (
      text: string,
      opts?: { bold?: boolean; italic?: boolean; underline?: boolean; size?: number },
    ) =>
      new TextRun({
        text,
        font: FONT,
        size: opts?.size ?? bodySz,
        bold: opts?.bold ?? false,
        italics: opts?.italic ?? false,
        underline: opts?.underline ? {} : undefined,
      });

    const makeLines = (
      lines: string[],
      align: (typeof AlignmentType)[keyof typeof AlignmentType],
      size = bodySz,
      bold = false,
    ) =>
      (lines.length > 0 ? lines : ['']).map(
        (line) =>
          new Paragraph({
            alignment: align,
            spacing: { before: 0, after: isCompact ? 8 : 16, line: lineSp },
            children: [makeText(line, { size, bold })],
          }),
      );

    // Chiều rộng khả dụng A4 ngang: 16838 - marginLR*2
    const usableDxa = 16838 - marginLR * 2;
    const colWidths = [1650, 2100, 1050, 1150, 2400, 2250, 2250, 1550, Math.max(1150, usableDxa - 14400)];
    const fmtDM = (iso: string) => {
      const [, m, d] = iso.slice(0, 10).split('-');
      return `${d}/${m}`;
    };

    const headerLabels = [
      'Tuần',
      'Dạy lớp',
      'Tiết tiêu chuẩn/tuần',
      'Số tiết phân công/tuần',
      'Không dạy (Lớp – Lí do)',
      'Dạy bù (Lớp – Thứ)',
      'Dạy thay (Lớp – Thứ – GV)',
      'Kiêm nhiệm',
      'Tổng số tiết/tuần',
    ];
    const colNums = ['', '1', '2', '3', '4', '5', '6', '7', '8=3-4+5+6+7'];

    const tableRows: TableRow[] = [
      new TableRow({
        tableHeader: true,
        cantSplit: true,
        children: headerLabels.map((lbl, idx) =>
          new TableCell({
            width: { size: colWidths[idx], type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            borders: cellBorders,
            shading: { fill: 'F1F5F9' },
            margins: { top: cellPadY, bottom: cellPadY, left: 28, right: 28 },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 0, after: 0, line: lineSp },
                children: [makeText(lbl, { bold: true, size: bodySz })],
              }),
            ],
          }),
        ),
      }),
      new TableRow({
        tableHeader: true,
        cantSplit: true,
        children: colNums.map((num, idx) =>
          new TableCell({
            width: { size: colWidths[idx], type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            borders: cellBorders,
            shading: { fill: 'F8FAFC' },
            margins: { top: 18, bottom: 18, left: 20, right: 20 },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 0, after: 0, line: lineSp },
                children: [makeText(num, { italic: true, size: bodySz })],
              }),
            ],
          }),
        ),
      }),
    ];

    for (const wr of calc.weeklyRows) {
      const notTaughtLines =
        wr.notTaughtPeriods > 0 ? [`${wr.notTaughtPeriods} tiết`, ...wr.notTaughtDetails] : [''];
      const makeupLines =
        wr.makeupPeriods > 0 ? [`${wr.makeupPeriods} tiết`, ...wr.makeupDetails] : [''];
      const subLines =
        wr.substitutionPeriods > 0 ? [`${wr.substitutionPeriods} tiết`, ...wr.substitutionDetails] : [''];
      const col3Lines =
        wr.assignedDetails.length > 0
          ? [formatPeriodsVi(wr.assignedPeriods), ...wr.assignedDetails]
          : [formatPeriodsVi(wr.assignedPeriods)];
      const dutyLines: string[] =
        wr.dutyPeriods > 0 ? [formatPeriodsVi(wr.dutyPeriods), ...wr.dutyDetails] : [''];

      const rowCells = [
        { lines: [`${wr.weekLabel}`, `(${fmtDM(wr.startDate)} – ${fmtDM(wr.endDate)})`], align: AlignmentType.CENTER, bold: false },
        { lines: [wr.classesTaught || '—'], align: AlignmentType.LEFT, bold: false },
        { lines: [wr.standardPeriods ? String(wr.standardPeriods) : ''], align: AlignmentType.CENTER, bold: false },
        { lines: col3Lines, align: AlignmentType.CENTER, bold: wr.assignedDetails.length > 0 },
        { lines: notTaughtLines, align: AlignmentType.LEFT, bold: false },
        { lines: makeupLines, align: AlignmentType.LEFT, bold: false },
        { lines: subLines, align: AlignmentType.LEFT, bold: false },
        { lines: dutyLines, align: AlignmentType.CENTER, bold: false },
        { lines: [String(wr.totalPeriods)], align: AlignmentType.CENTER, bold: true },
      ];

      tableRows.push(
        new TableRow({
          cantSplit: true,
          children: rowCells.map((rc, idx) => {
            // Riêng ô Cột 3 và Cột 7 khi có nhiều dòng: hàng 1 cỡ chuẩn, các hàng chi tiết nhỏ hơn 2pt
            if ((idx === 3 || idx === 7) && rc.lines.length > 1) {
              const detailSz = Math.max(18, bodySz - 4);
              const paras = rc.lines.map(
                (line, lIdx) =>
                  new Paragraph({
                    alignment: rc.align,
                    spacing: { before: 0, after: 0, line: lineSp },
                    children: [
                      new TextRun({
                        text: line,
                        font: FONT,
                        size: lIdx === 0 ? bodySz : detailSz,
                        bold: lIdx === 0,
                      }),
                    ],
                  }),
              );
              return new TableCell({
                width: { size: colWidths[idx], type: WidthType.DXA },
                verticalAlign: VerticalAlign.CENTER,
                borders: cellBorders,
                margins: { top: cellPadY, bottom: cellPadY, left: 30, right: 30 },
                children: paras,
              });
            }
            return new TableCell({
              width: { size: colWidths[idx], type: WidthType.DXA },
              verticalAlign: VerticalAlign.CENTER,
              borders: cellBorders,
              margins: { top: cellPadY, bottom: cellPadY, left: 30, right: 30 },
              children: makeLines(rc.lines, rc.align, bodySz, rc.bold),
            });
          }),
        }),
      );
    }

    // Dòng tổng cộng
    tableRows.push(
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            columnSpan: 8,
            width: { size: colWidths.slice(0, 8).reduce((a, b) => a + b, 0), type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            borders: { top: med, bottom: med, left: thin, right: thin },
            shading: { fill: 'F1F5F9' },
            margins: { top: cellPadY + 6, bottom: cellPadY + 6, left: 35, right: 35 },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 0, after: 0, line: lineSp },
                children: [makeText('TỔNG SỐ TIẾT', { bold: true, size: bodySz })],
              }),
            ],
          }),
          new TableCell({
            width: { size: colWidths[8], type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            borders: { top: med, bottom: med, left: thin, right: thin },
            shading: { fill: 'F1F5F9' },
            margins: { top: cellPadY + 6, bottom: cellPadY + 6, left: 35, right: 35 },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 0, after: 0, line: lineSp },
                children: [makeText(String(calc.taughtPeriods), { bold: true, size: bodySz })],
              }),
            ],
          }),
        ],
      }),
    );

    const dateLine = `Ea Drông, ${formatVnSignatureDate()}`;
    const headName = teacherFull?.subjectGroup?.headTeacher?.fullName ?? '';

    const makeRuleTable = (widthDxa: number) =>
      new Table({
        alignment: AlignmentType.CENTER,
        layout: TableLayoutType.FIXED,
        width: { size: widthDxa, type: WidthType.DXA },
        borders: noBorders,
        rows: [
          new TableRow({
            height: { value: 36, rule: 'atLeast' },
            children: [
              new TableCell({
                width: { size: widthDxa, type: WidthType.DXA },
                borders: {
                  top: noBorder,
                  left: noBorder,
                  right: noBorder,
                  bottom: { style: BorderStyle.SINGLE, size: 6, color: '000000' },
                },
                margins: { top: 0, bottom: 0, left: 0, right: 0 },
                children: [
                  new Paragraph({
                    spacing: { before: 0, after: 0, line: 40 },
                    children: [new TextRun({ text: '', font: FONT, size: 2 })],
                  }),
                ],
              }),
            ],
          }),
        ],
      });

    const doc = new Document({
      styles: {
        default: {
          document: {
            run: {
              font: FONT,
              size: bodySz,
            },
          },
        },
      },
      sections: [
        {
          properties: {
            page: {
              size: {
                width: 11906,
                height: 16838,
                orientation: PageOrientation.LANDSCAPE,
              },
              margin: { top: marginTB, bottom: marginTB, left: marginLR, right: marginLR },
            },
          },
          children: [
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              borders: noBorders,
              rows: [
                new TableRow({
                  cantSplit: true,
                  children: [
                    new TableCell({
                      width: { size: 48, type: WidthType.PERCENTAGE },
                      borders: noBorders,
                      children: [
                        new Paragraph({
                          alignment: AlignmentType.CENTER,
                          spacing: { before: 0, after: 15, line: lineSp },
                          children: [makeText('SỞ GIÁO DỤC VÀ ĐÀO TẠO ĐẮK LẮK', { size: bodySz })],
                        }),
                        new Paragraph({
                          alignment: AlignmentType.CENTER,
                          spacing: { before: 0, after: 0, line: lineSp },
                          children: [makeText('TRƯỜNG PTDTNT THPT ĐAM SAN', { bold: true, size: bodySz })],
                        }),
                        makeRuleTable(1300),
                      ],
                    }),
                    new TableCell({
                      width: { size: 52, type: WidthType.PERCENTAGE },
                      borders: noBorders,
                      children: [
                        new Paragraph({
                          alignment: AlignmentType.CENTER,
                          spacing: { before: 0, after: 15, line: lineSp },
                          children: [makeText('CỘNG HOÀ XÃ HỘI CHỦ NGHĨA VIỆT NAM', { bold: true, size: bodySz })],
                        }),
                        new Paragraph({
                          alignment: AlignmentType.CENTER,
                          spacing: { before: 0, after: 0, line: lineSp },
                          children: [makeText('Độc lập - Tự do - Hạnh phúc', { bold: true, size: bodySz })],
                        }),
                        makeRuleTable(3150),
                      ],
                    }),
                  ],
                }),
              ],
            }),
            new Paragraph({
              alignment: AlignmentType.CENTER,
              spacing: { before: isCompact ? 60 : 90, after: 20, line: lineSp },
              children: [makeText('BẢNG KÊ SỐ TIẾT DẠY', { bold: true, size: titleSz })],
            }),
            new Paragraph({
              alignment: AlignmentType.CENTER,
              spacing: { before: 0, after: isCompact ? 20 : 35, line: lineSp },
              children: [
                makeText(`${periodLabel || `${fromDate} – ${toDate}`} · Năm học ${year?.name ?? ''}`, {
                  italic: true,
                  size: bodySz,
                }),
              ],
            }),
            new Paragraph({
              spacing: { before: 0, after: personalNote ? 15 : isCompact ? 25 : 40, line: lineSp },
              children: [
                makeText('Họ và tên: ', { size: bodySz }),
                makeText(calc.teacher.fullName, { bold: true, size: bodySz }),
                makeText('     |     Chức vụ: ', { size: bodySz }),
                makeText(roleLabel[calc.teacher.role], { bold: true, size: bodySz }),
                makeText('     |     Tổ chuyên môn: ', { size: bodySz }),
                makeText(calc.teacher.subjectGroupName ?? '', { bold: true, size: bodySz }),
              ],
            }),
            ...(personalNote
              ? [
                  new Paragraph({
                    spacing: { before: 0, after: isCompact ? 25 : 40, line: lineSp },
                    children: [
                      makeText('Ghi chú: ', { bold: true, size: bodySz }),
                      makeText(personalNote, { size: bodySz }),
                    ],
                  }),
                ]
              : []),
            new Table({
              width: { size: usableDxa, type: WidthType.DXA },
              layout: TableLayoutType.FIXED,
              rows: tableRows,
            }),
            new Paragraph({
              alignment: AlignmentType.RIGHT,
              spacing: { before: isCompact ? 60 : 90, after: 25, line: lineSp },
              children: [makeText(dateLine, { italic: true, size: bodySz })],
            }),
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              borders: noBorders,
              rows: [
                new TableRow({
                  cantSplit: true,
                  children: [
                    new TableCell({
                      width: { size: 33, type: WidthType.PERCENTAGE },
                      borders: noBorders,
                      children: [
                        new Paragraph({
                          alignment: AlignmentType.CENTER,
                          spacing: { before: 0, after: sigGap, line: lineSp },
                          children: [makeText('NGƯỜI KÊ', { bold: true, size: bodySz })],
                        }),
                        new Paragraph({
                          alignment: AlignmentType.CENTER,
                          spacing: { before: 0, after: 0, line: lineSp },
                          children: [makeText(calc.teacher.fullName, { bold: true, size: bodySz })],
                        }),
                      ],
                    }),
                    new TableCell({
                      width: { size: 33, type: WidthType.PERCENTAGE },
                      borders: noBorders,
                      children: [
                        new Paragraph({
                          alignment: AlignmentType.CENTER,
                          spacing: { before: 0, after: sigGap, line: lineSp },
                          children: [makeText('TỔ TRƯỞNG', { bold: true, size: bodySz })],
                        }),
                        new Paragraph({
                          alignment: AlignmentType.CENTER,
                          spacing: { before: 0, after: 0, line: lineSp },
                          children: [makeText(headName, { bold: true, size: bodySz })],
                        }),
                      ],
                    }),
                    new TableCell({
                      width: { size: 34, type: WidthType.PERCENTAGE },
                      borders: noBorders,
                      children: [
                        new Paragraph({
                          alignment: AlignmentType.CENTER,
                          spacing: { before: 0, after: sigGap, line: lineSp },
                          children: [makeText('HIỆU TRƯỞNG', { bold: true, size: bodySz })],
                        }),
                      ],
                    }),
                  ],
                }),
              ],
            }),
          ],
        },
      ],
    });

    const buffer = await Packer.toBuffer(doc);
    const safePeriod = (periodLabel || `${fromDate}_${toDate}`)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .replace(/[^0-9A-Za-z_-]+/g, '_')
      .replace(/^_+|_+$/g, '');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="Bang_Ke_Tiet_Day_${safePeriod || 'ky'}.docx"`);
    res.send(buffer);
  } catch (err) {
    next(err);
  }
});

// Xuất PDF (.pdf) Bảng kê cá nhân chuẩn mẫu 8 cột Trường Đam San (1/1 trang A4 ngang)
statementsRouter.get('/years/:yearId/my-export-pdf', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const fromDate = String(req.query.fromDate ?? '').trim();
    const toDate = String(req.query.toDate ?? '').trim();
    const periodLabel = String(req.query.periodLabel ?? '').trim();
    const personalNote = String(req.query.personalNote ?? '').trim();
    const requestedTeacherId =
      typeof req.query.teacherId === 'string' && req.query.teacherId ? req.query.teacherId : undefined;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
      res.status(400).json({ error: 'Khoảng ngày xuất bảng kê không hợp lệ.' });
      return;
    }

    const canExportOther = (
      [UserRole.SUBJECT_HEAD, UserRole.DEPUTY_PRINCIPAL, UserRole.PRINCIPAL, UserRole.ADMIN] as UserRole[]
    ).includes(req.user!.role);
    const targetTeacherId = canExportOther && requestedTeacherId ? requestedTeacherId : req.user!.id;

    const [calc, year, teacherFull] = await Promise.all([
      computeTeacherStatement(yearId, targetTeacherId, fromDate, toDate),
      prisma.academicYear.findUnique({ where: { id: yearId }, select: { name: true } }),
      prisma.user.findUnique({
        where: { id: targetTeacherId },
        select: { subjectGroup: { select: { headTeacher: { select: { fullName: true } } } } },
      }),
    ]);

    if (!calc) {
      res.status(404).json({ error: 'Không tìm thấy dữ liệu bảng kê.' });
      return;
    }

    const roleLabel: Record<UserRole, string> = {
      ADMIN: 'Quản trị hệ thống',
      PRINCIPAL: 'Hiệu trưởng',
      DEPUTY_PRINCIPAL: 'Phó Hiệu trưởng',
      SUBJECT_HEAD: 'Tổ trưởng chuyên môn',
      TEACHER: 'Giáo viên',
      STAFF: 'Nhân viên',
    };

    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margin: 24,
      bufferPages: true,
    });
    const fonts = registerVietnameseFonts(doc);

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    const finished = new Promise<Buffer>((resolve, reject) => {
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
    });

    const pageW = doc.page.width;
    const pageH = doc.page.height;
    const marginX = 24;
    const marginTop = 22;
    const usableW = pageW - marginX * 2;
    // 9 cột: Tuần, Dạy lớp, ĐM chuẩn, PC dạy, Không dạy, Dạy bù, Dạy thay, Kiêm nhiệm, Tổng
    const colFrac = [0.11, 0.125, 0.068, 0.072, 0.155, 0.15, 0.145, 0.095, 0.08];
    const colW = colFrac.map((f) => usableW * f);
    const colX: number[] = [];
    colW.reduce((acc, w, i) => {
      colX[i] = acc;
      return acc + w;
    }, marginX);

    // Quốc hiệu & Tên trường (đường kẻ ngang tách rời chuẩn NĐ 30/2020)
    const leftBlockW = usableW * 0.45;
    const rightBlockW = usableW * 0.55;
    const schoolText = 'TRƯỜNG PTDTNT THPT ĐAM SAN';
    const mottoText = 'Độc lập - Tự do - Hạnh phúc';
    doc.font(fonts.regular).fontSize(11).text('SỞ GIÁO DỤC VÀ ĐÀO TẠO ĐẮK LẮK', marginX, marginTop, {
      width: leftBlockW,
      align: 'center',
    });
    doc.font(fonts.bold).fontSize(11).text(schoolText, marginX, marginTop + 14, {
      width: leftBlockW,
      align: 'center',
    });
    const schoolW = doc.widthOfString(schoolText);
    const schoolLineW = schoolW / 3;
    const schoolLineX = marginX + (leftBlockW - schoolLineW) / 2;
    const lineY = marginTop + 14 + 13.5;
    doc.save().lineWidth(0.75).strokeColor('#000000').moveTo(schoolLineX, lineY).lineTo(schoolLineX + schoolLineW, lineY).stroke().restore();

    doc.font(fonts.bold).fontSize(11).text('CỘNG HOÀ XÃ HỘI CHỦ NGHĨA VIỆT NAM', marginX + leftBlockW, marginTop, {
      width: rightBlockW,
      align: 'center',
    });
    doc.font(fonts.bold).fontSize(11).text(mottoText, marginX + leftBlockW, marginTop + 14, {
      width: rightBlockW,
      align: 'center',
    });
    const mottoW = doc.widthOfString(mottoText);
    const mottoLineX = marginX + leftBlockW + (rightBlockW - mottoW) / 2;
    doc.save().lineWidth(0.75).strokeColor('#000000').moveTo(mottoLineX, lineY).lineTo(mottoLineX + mottoW, lineY).stroke().restore();

    let y = marginTop + 34;
    doc.font(fonts.bold).fontSize(13).text('BẢNG KÊ SỐ TIẾT DẠY', marginX, y, { width: usableW, align: 'center' });
    y += 17;
    doc.font(fonts.italic).fontSize(12).text(
      `${periodLabel || `${fromDate} – ${toDate}`} · Năm học ${year?.name ?? ''}`,
      marginX,
      y,
      { width: usableW, align: 'center' },
    );
    y += 16;

    doc.font(fonts.regular).fontSize(12).text('Họ và tên: ', marginX, y, { continued: true });
    doc.font(fonts.bold).text(calc.teacher.fullName, { continued: true });
    doc.font(fonts.regular).text('     |     Chức vụ: ', { continued: true });
    doc.font(fonts.bold).text(roleLabel[calc.teacher.role], { continued: true });
    doc.font(fonts.regular).text('     |     Tổ chuyên môn: ', { continued: true });
    doc.font(fonts.bold).text(calc.teacher.subjectGroupName ?? '');
    y += 16;

    if (personalNote) {
      doc.font(fonts.bold).fontSize(12).text('Ghi chú: ', marginX, y, { continued: true });
      doc.font(fonts.regular).text(personalNote);
      y += 15;
    }

    const fmtDM = (iso: string) => {
      const [, m, d] = iso.slice(0, 10).split('-');
      return `${d}/${m}`;
    };

    const rowData: string[][] = calc.weeklyRows.map((wr) => {
      const notTaught =
        wr.notTaughtPeriods > 0 ? [`${wr.notTaughtPeriods} tiết`, ...wr.notTaughtDetails].join('\n') : '';
      const makeup = wr.makeupPeriods > 0 ? [`${wr.makeupPeriods} tiết`, ...wr.makeupDetails].join('\n') : '';
      const sub =
        wr.substitutionPeriods > 0 ? [`${wr.substitutionPeriods} tiết`, ...wr.substitutionDetails].join('\n') : '';
      const col3Text =
        wr.assignedDetails.length > 0
          ? [formatPeriodsVi(wr.assignedPeriods), ...wr.assignedDetails].join('\n')
          : formatPeriodsVi(wr.assignedPeriods);
      const dutyLines: string[] =
        wr.dutyPeriods > 0 ? [formatPeriodsVi(wr.dutyPeriods), ...wr.dutyDetails] : [''];
      return [
        `${wr.weekLabel}\n(${fmtDM(wr.startDate)} – ${fmtDM(wr.endDate)})`,
        wr.classesTaught || '—',
        wr.standardPeriods ? String(wr.standardPeriods) : '',
        col3Text,
        notTaught,
        makeup,
        sub,
        dutyLines.join('\n'),
        String(wr.totalPeriods),
      ];
    });

    const headerLabels = [
      'Tuần',
      'Dạy lớp',
      'Tiết tiêu chuẩn/tuần',
      'Số tiết PC dạy/tuần',
      'Không dạy (Lớp – Lí do)',
      'Dạy bù (Lớp – Thứ)',
      'Dạy thay (Lớp – Thứ – GV)',
      'Kiêm nhiệm',
      'Tổng số tiết/tuần',
    ];
    const colNums = ['', '1', '2', '3', '4', '5', '6', '7', '8=3-4+5+6+7'];

    // Tự động chọn cỡ chữ & padding vừa khít 1/1 trang A4 ngang (bắt đầu từ 12pt chuẩn)
    const sigReserve = 76;
    const maxTableH = pageH - 22 - sigReserve - y;
    let bodyFont = 12;
    let padY = 3.5;
    let h1H = 32;
    let h2H = 15;
    let totH = 22;
    let rowHeights: number[] = [];

    for (const candidate of [12, 11.5, 11, 10.5, 10, 9.5, 9, 8.5, 8, 7.5]) {
      bodyFont = candidate;
      padY = candidate >= 11 ? 3 : 2;
      doc.font(fonts.bold).fontSize(Math.min(12, candidate));
      h1H = Math.max(
        24,
        ...headerLabels.map((lbl, idx) => doc.heightOfString(lbl, { width: colW[idx] - 6 }) + 6),
      );
      h2H = Math.max(13, candidate + 3);
      totH = Math.max(18, candidate + 8);
      doc.font(fonts.regular).fontSize(bodyFont);
      rowHeights = rowData.map((cols) => {
        let maxH = bodyFont + padY * 2 + 3;
        cols.forEach((txt, c) => {
          if (!txt) return;
          const th = doc.heightOfString(txt, { width: colW[c] - 7, lineGap: 0.6 }) + padY * 2;
          if (th > maxH) maxH = th;
        });
        return maxH;
      });
      if (h1H + h2H + totH + rowHeights.reduce((a, b) => a + b, 0) <= maxTableH) break;
    }

    // Header 1
    doc.rect(marginX, y, usableW, h1H).fillAndStroke('#F1F5F9', '#000000');
    doc.fillColor('#000000').font(fonts.bold).fontSize(Math.min(11, bodyFont));
    headerLabels.forEach((lbl, i) => {
      if (i > 0) doc.moveTo(colX[i], y).lineTo(colX[i], y + h1H).strokeColor('#000000').lineWidth(0.5).stroke();
      const th = doc.heightOfString(lbl, { width: colW[i] - 6 });
      doc.text(lbl, colX[i] + 3, y + (h1H - th) / 2, { width: colW[i] - 6, align: 'center' });
    });
    y += h1H;

    // Header 2 (chỉ số cột)
    doc.rect(marginX, y, usableW, h2H).fillAndStroke('#F8FAFC', '#000000');
    doc.fillColor('#334155').font(fonts.italic).fontSize(Math.min(10, bodyFont - 0.5));
    colNums.forEach((num, i) => {
      if (i > 0) doc.moveTo(colX[i], y).lineTo(colX[i], y + h2H).strokeColor('#000000').lineWidth(0.5).stroke();
      doc.text(num, colX[i] + 2, y + (h2H - doc.currentLineHeight()) / 2, { width: colW[i] - 4, align: 'center' });
    });
    y += h2H;

    // Dữ liệu từng tuần
    rowData.forEach((cols, rIdx) => {
      const rh = rowHeights[rIdx];
      doc.rect(marginX, y, usableW, rh).strokeColor('#000000').lineWidth(0.5).stroke();
      cols.forEach((txt, c) => {
        if (c > 0) doc.moveTo(colX[c], y).lineTo(colX[c], y + rh).strokeColor('#000000').lineWidth(0.5).stroke();
        if (!txt) return;
        const align = c === 1 || c === 4 || c === 5 || c === 6 ? 'left' : 'center';
        doc.font(c === 8 ? fonts.bold : fonts.regular).fontSize(bodyFont).fillColor('#000000');
        const th = doc.heightOfString(txt, { width: colW[c] - 7, lineGap: 0.8 });
        doc.text(txt, colX[c] + 3.5, y + Math.max(padY, (rh - th) / 2), {
          width: colW[c] - 7,
          align,
          lineGap: 0.8,
        });
      });
      y += rh;
    });

    // Dòng tổng cộng
    doc.rect(marginX, y, usableW, totH).fillAndStroke('#F1F5F9', '#000000');
    doc.moveTo(colX[8], y).lineTo(colX[8], y + totH).strokeColor('#000000').lineWidth(0.7).stroke();
    doc.fillColor('#000000').font(fonts.bold).fontSize(Math.min(12, bodyFont + 0.5));
    doc.text('TỔNG SỐ TIẾT', marginX, y + (totH - doc.currentLineHeight()) / 2, {
      width: usableW - colW[8],
      align: 'center',
    });
    doc.text(String(calc.taughtPeriods), colX[8], y + (totH - doc.currentLineHeight()) / 2, {
      width: colW[8],
      align: 'center',
    });
    y += totH;

    // Ngày ký & 3 cột chữ ký
    const dateLine = `Ea Drông, ${formatVnSignatureDate()}`;
    const headName = teacherFull?.subjectGroup?.headTeacher?.fullName ?? '';

    const dateY = Math.min(pageH - 76, y + 10);
    doc.font(fonts.italic).fontSize(11).text(dateLine, marginX, dateY, { width: usableW, align: 'right' });
    const sigY = dateY + 18;
    const thirdW = usableW / 3;
    doc.font(fonts.bold).fontSize(11).text('NGƯỜI KÊ', marginX, sigY, { width: thirdW, align: 'center' });
    doc.font(fonts.bold).fontSize(11).text('TỔ TRƯỞNG', marginX + thirdW, sigY, { width: thirdW, align: 'center' });
    doc.font(fonts.bold).fontSize(11).text('HIỆU TRƯỞNG', marginX + thirdW * 2, sigY, {
      width: thirdW,
      align: 'center',
    });
    doc.font(fonts.bold).fontSize(11).text(calc.teacher.fullName, marginX, sigY + 40, {
      width: thirdW,
      align: 'center',
    });
    doc.font(fonts.bold).fontSize(11).text(headName, marginX + thirdW, sigY + 40, {
      width: thirdW,
      align: 'center',
    });

    doc.end();
    const pdfBuffer = await finished;
    const safePeriod = (periodLabel || `${fromDate}_${toDate}`)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .replace(/[^0-9A-Za-z_-]+/g, '_')
      .replace(/^_+|_+$/g, '');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Bang_Ke_Tiet_Day_${safePeriod || 'ky'}.pdf"`);
    res.send(pdfBuffer);
  } catch (err) {
    next(err);
  }
});

// Xuất Excel Tình hình nộp & phê duyệt Bảng kê
statementsRouter.get(
  '/years/:yearId/approvals/export-excel',
  requireRoles(UserRole.SUBJECT_HEAD, UserRole.DEPUTY_PRINCIPAL, UserRole.PRINCIPAL, UserRole.ADMIN),
  async (req, res, next) => {
    try {
      const yearId = String(req.params.yearId);
      const isSchoolWide = ([UserRole.DEPUTY_PRINCIPAL, UserRole.PRINCIPAL, UserRole.ADMIN] as UserRole[]).includes(
        req.user!.role,
      );

      const statements = await prisma.reportingStatement.findMany({
        where: {
          academicYearId: yearId,
          ...(!isSchoolWide && req.user!.subjectGroupId
            ? { teacher: { subjectGroupId: req.user!.subjectGroupId } }
            : {}),
        },
        include: {
          teacher: { select: { fullName: true, subjectGroup: { select: { name: true } } } },
          approver: { select: { fullName: true } },
        },
        orderBy: [{ submittedAt: 'desc' }, { createdAt: 'desc' }],
      });

      const statusVi: Record<StatementStatus, string> = {
        DRAFT: 'Bản nháp',
        SUBMITTED: 'Chờ duyệt',
        APPROVED: 'Đã phê duyệt',
        REJECTED: 'Trả lại chỉnh sửa',
        LOCKED: 'Đã chốt sổ',
      };

      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('TinhHinh_NopBangKe', {
        pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
      });
      const baseFont = { name: 'Times New Roman', size: 11 };

      ws.mergeCells('A1:L1');
      ws.getCell('A1').value = 'TỔNG HỢP TÌNH HÌNH NỘP VÀ PHÊ DUYỆT BẢNG KÊ SỐ TIẾT DẠY';
      ws.getCell('A1').font = { ...baseFont, size: 13, bold: true };
      ws.getCell('A1').alignment = { horizontal: 'center' };

      const hRow = ws.getRow(3);
      hRow.values = [
        'STT',
        'Giáo viên',
        'Tổ chuyên môn',
        'Kỳ kê khai',
        'Từ ngày',
        'Đến ngày',
        'Thực hiện',
        'Định mức',
        'Thừa/Thiếu',
        'Trạng thái',
        'Người duyệt',
        'Ghi chú duyệt',
      ];
      hRow.font = { ...baseFont, bold: true, color: { argb: 'FFFFFFFF' } };
      hRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
      hRow.alignment = { horizontal: 'center', vertical: 'middle' };

      statements.forEach((st, i) => {
        const r = ws.addRow([
          i + 1,
          st.teacher.fullName,
          st.teacher.subjectGroup?.name ?? '',
          st.periodLabel,
          isoDate(st.fromDate),
          isoDate(st.toDate),
          Number(st.taughtPeriods),
          Number(st.quotaPeriods),
          Number(st.balancePeriods),
          statusVi[st.status],
          st.approver?.fullName ?? '',
          st.reviewNote ?? '',
        ]);
        r.font = baseFont;
        r.eachCell((cell) => {
          cell.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
        });
      });

      [6, 24, 22, 20, 12, 12, 11, 11, 12, 16, 22, 26].forEach((w, i) => {
        ws.getColumn(i + 1).width = w;
      });
      ws.views = [{ state: 'frozen', xSplit: 2, ySplit: 3 }];

      const buffer = await wb.xlsx.writeBuffer();
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="TinhHinh_Nop_Duyet_BangKe.xlsx"');
      res.send(Buffer.from(buffer));
    } catch (err) {
      next(err);
    }
  },
);


// Xuất Excel Ma trận tổng hợp 35 tuần cuối năm học cho PHT (Mục 12.4)
statementsRouter.get(
  '/years/:yearId/export-annual-matrix',
  requireRoles(UserRole.DEPUTY_PRINCIPAL, UserRole.PRINCIPAL, UserRole.ADMIN),
  async (req, res, next) => {
    try {
      const yearId = String(req.params.yearId);
      const [year, weeks, teachers] = await Promise.all([
        prisma.academicYear.findUnique({ where: { id: yearId } }),
        prisma.academicWeek.findMany({
          where: { academicYearId: yearId },
          orderBy: { weekNumber: 'asc' },
        }),
        prisma.user.findMany({
          where: { isActive: true, isTeaching: true },
          include: { subjectGroup: { select: { name: true } } },
          orderBy: [{ subjectGroup: { name: 'asc' } }, { fullName: 'asc' }],
        }),
      ]);

      if (!year) {
        res.status(404).json({ error: 'Không tìm thấy năm học.' });
        return;
      }
      if (weeks.length === 0) {
        res.status(400).json({ error: 'Chưa khởi tạo danh sách tuần học (35 tuần) cho năm học này. Hãy vào mục Thiết lập -> Năm học & Tuần để sinh tuần trước.' });
        return;
      }

      const fromDate = isoDate(weeks[0].startDate);
      const toDate = isoDate(weeks[weeks.length - 1].endDate);

      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('MaTran_35_Tuan');

      const weekHeaders = weeks.map((w) => `T${w.weekNumber}${w.isHoliday ? '*' : ''}`);
      const headers = [
        'STT',
        'Họ và tên',
        'Tổ chuyên môn',
        'Tiêu chuẩn/tuần',
        ...weekHeaders,
        'Tổng thực hiện',
        'Tổng tiêu chuẩn',
        'Thừa (+) / Thiếu (-)',
      ];
      ws.addRow(headers);

      const headerRow = ws.getRow(1);
      headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
      headerRow.alignment = { horizontal: 'center', vertical: 'middle' };

      const preloaded = await loadSharedStatementContext(
        yearId,
        fromDate,
        toDate,
        teachers.map((t) => t.id),
      );
      const calculated = await Promise.all(
        teachers.map((t) => computeTeacherStatement(yearId, t.id, fromDate, toDate, preloaded)),
      );

      let stt = 1;
      for (const calc of calculated) {
        if (!calc) continue;
        const weekMap = new Map<number, number>();
        for (const wr of calc.weeklyRows) {
          if (wr.weekNumber !== null) {
            weekMap.set(wr.weekNumber, wr.totalPeriods);
          }
        }
        const weekValues = weeks.map((w) => weekMap.get(w.weekNumber) ?? 0);
        ws.addRow([
          stt++,
          calc.teacher.fullName,
          calc.teacher.subjectGroupName ?? '',
          calc.standardPeriodsPerWeek,
          ...weekValues,
          calc.taughtPeriods,
          calc.quotaPeriods,
          calc.balancePeriods,
        ]);
      }

      ws.getColumn(1).width = 6;
      ws.getColumn(2).width = 26;
      ws.getColumn(3).width = 22;
      ws.getColumn(4).width = 14;
      for (let i = 5; i < 5 + weeks.length; i++) {
        ws.getColumn(i).width = 6.5;
      }
      ws.getColumn(5 + weeks.length).width = 15;
      ws.getColumn(6 + weeks.length).width = 15;
      ws.getColumn(7 + weeks.length).width = 18;
      ws.views = [{ state: 'frozen', xSplit: 4, ySplit: 1 }];

      const buffer = await wb.xlsx.writeBuffer();
      const safeName = year.name.replace(/[^0-9A-Za-z_-]/g, '_');
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="MaTran_35Tuan_${safeName}.xlsx"`);
      res.send(Buffer.from(buffer));
    } catch (err) {
      next(err);
    }
  },
);
