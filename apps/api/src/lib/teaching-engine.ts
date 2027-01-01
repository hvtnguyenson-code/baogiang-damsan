import { ChangeStatus, PpctType, ScheduleChangeType, SessionShift } from '@prisma/client';
import { prisma } from './prisma';
import { parseWeekMeta } from './week-meta';

export function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(base: Date, days: number): Date {
  const d = new Date(base);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

export async function getSpecializedOverrides(yearId: string): Promise<Record<string, boolean>> {
  const latest = await prisma.auditLog.findFirst({
    where: {
      action: 'SPECIALIZED_MATRIX_UPDATED',
      entityType: 'AcademicYear',
      entityId: yearId,
    },
    orderBy: { createdAt: 'desc' },
    select: { metadata: true },
  });
  const raw = (latest?.metadata as { overrides?: unknown } | null)?.overrides;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'boolean') result[k] = v;
  }
  return result;
}

export interface ClassSubjectPpctProfile {
  classId: string;
  subjectId: string;
  gradeLevel: number;
  coreTotal: number;
  specTotal: number;
  hasSpecialized: boolean;
  /** Tổng trần tiết PPCT cả năm (Chính khóa + Chuyên đề nếu lớp có học CĐ). Null nếu môn chưa nạp PPCT. */
  maxPpctPeriods: number | null;
}

export interface LedgerSlotEvent {
  id: string;
  weekNumber: number;
  date: string;
  dayOfWeek: number;
  shift: SessionShift;
  periodNumber: number;
  timeRange: string;
  classId: string;
  className: string;
  gradeLevel: number;
  subjectId: string;
  subjectName: string;
  originalTeacherId: string;
  originalTeacherName: string;
  effectiveTeacherId: string;
  effectiveTeacherName: string;
  /** Nguồn: TKB chính khóa hoặc Dạy bù (MAKEUP) */
  source: 'TKB' | 'MAKEUP';
  /** Nghiệp vụ áp dụng lên tiết này */
  changeId: string | null;
  changeType: ScheduleChangeType | null;
  changeReason: string | null;
  isSpecialMarker: boolean;
  /** Loại PPCT thực tế tiêu thụ: CORE | SPECIALIZED | null */
  ppctType: PpctType | null;
  ppctNumber: number | null;
  ppctTitle: string | null;
  /** True nếu tiết này đã vượt trần tổng PPCT (chính khóa + chuyên đề) nên dừng tính tiết thực dạy */
  ppctCapped: boolean;
  /** True nếu tiết này được tính là 1 tiết thực dạy hợp lệ cho effectiveTeacherId */
  countsAsTaught: boolean;
  statusBadge: string;
  note: string | null;
}

function stripSystemTags(s: string | null | undefined): string | null {
  if (!s) return null;
  const cleaned = s.replace(/\s*\[BULK_MAKEUP:[^\]]+\]\s*/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.length > 0 ? cleaned : null;
}

export interface YearTeachingLedger {
  weeks: {
    id: string;
    semester: number;
    weekNumber: number;
    displayCode: string;
    isNoQuota: boolean;
    startDate: Date;
    endDate: Date;
    isHoliday: boolean;
    note: string | null;
  }[];
  sortedVersions: {
    id: string;
    name: string;
    effectiveWeek: number;
    effectiveDate: Date;
    isActive: boolean;
    createdAt: Date;
    entriesCount: number;
  }[];
  /** Tất cả các sự kiện tiết dạy (TKB + Dạy bù) theo từng tuần thực học, đã gắn PPCT (Chính khóa & Chuyên đề) và áp trần PPCT */
  eventsByWeek: Map<number, LedgerSlotEvent[]>;
  /** Tập ID của các bản ghi ScheduleChange (ABSENCE/SUBSTITUTION/SUPERVISION) đã khớp được với ô TKB */
  matchedNotTaughtChangeIds: Set<string>;
  /** Hồ sơ PPCT (Chính khóa + Chuyên đề + trần tối đa) của từng cặp classId-subjectId */
  ppctProfiles: Map<string, ClassSubjectPpctProfile>;
  /** Danh sách toàn bộ biến động đã xác nhận trong năm học */
  allChanges: {
    id: string;
    changeType: ScheduleChangeType;
    status: ChangeStatus;
    date: Date;
    shift: SessionShift;
    periodNumber: number;
    classId: string | null;
    originalTeacherId: string | null;
    substituteTeacherId: string | null;
    consumesPpct: boolean;
    reason: string | null;
    class: { id: string; name: string; gradeLevel: number } | null;
    originalTeacher: { id: string; fullName: string } | null;
    substituteTeacher: { id: string; fullName: string } | null;
  }[];
  /** Số ngày không có phiên bản TKB hiệu lực (phục vụ cảnh báo) */
  earliestVersion: {
    id: string;
    name: string;
    effectiveWeek: number;
    effectiveDate: Date;
    isActive: boolean;
    createdAt: Date;
    entriesCount: number;
  } | null;
}

/**
 * Lõi tính toán một nguồn sự thật (Single Source of Truth):
 * TKB + PPCT (Chính khóa CORE + Chuyên đề SPECIALIZED) + Biến động (Nghỉ/Thay/Bù/Ngoại lệ)
 * -> Tiết thực dạy (đã khóa trần tổng PPCT cả năm) -> dùng chung cho cả Báo giảng tuần và Bảng kê.
 */
export async function buildYearTeachingLedger(
  yearId: string,
  upToWeekNumber?: number,
): Promise<YearTeachingLedger> {
  const [weeks, rawVersions, ppctLessons, allChanges, specializedOverrides] = await Promise.all([
    prisma.academicWeek.findMany({
      where: { academicYearId: yearId },
      orderBy: { weekNumber: 'asc' },
    }),
    prisma.timetableVersion.findMany({
      where: { academicYearId: yearId },
      orderBy: [{ effectiveWeek: 'asc' }, { effectiveDate: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.ppctLesson.findMany({
      where: { academicYearId: yearId },
      orderBy: { lessonNumber: 'asc' },
    }),
    prisma.scheduleChange.findMany({
      where: {
        academicYearId: yearId,
        status: ChangeStatus.CONFIRMED,
      },
      include: {
        class: { select: { id: true, name: true, gradeLevel: true } },
        originalTeacher: { select: { id: true, fullName: true } },
        substituteTeacher: { select: { id: true, fullName: true } },
      },
    }),
    getSpecializedOverrides(yearId),
  ]);

  const sortedVersionsRaw = [...rawVersions].sort(
    (a, b) =>
      a.effectiveWeek - b.effectiveWeek ||
      a.effectiveDate.getTime() - b.effectiveDate.getTime() ||
      a.createdAt.getTime() - b.createdAt.getTime(),
  );

  const allEntries =
    sortedVersionsRaw.length > 0
      ? await prisma.timetableEntry.findMany({
          where: { timetableVersionId: { in: sortedVersionsRaw.map((v) => v.id) } },
          include: {
            class: { select: { id: true, name: true, gradeLevel: true } },
            subject: { select: { id: true, name: true, shortName: true } },
            teacher: { select: { id: true, fullName: true } },
            timeSlot: true,
          },
          orderBy: [
            { timeSlot: { dayOfWeek: 'asc' } },
            { timeSlot: { shift: 'asc' } },
            { timeSlot: { periodNumber: 'asc' } },
          ],
        })
      : [];

  const entriesByVersionId = new Map<string, typeof allEntries>();
  for (const e of allEntries) {
    const arr = entriesByVersionId.get(e.timetableVersionId) ?? [];
    arr.push(e);
    entriesByVersionId.set(e.timetableVersionId, arr);
  }

  const sortedVersions = sortedVersionsRaw.map((v) => ({
    id: v.id,
    name: v.name,
    effectiveWeek: v.effectiveWeek,
    effectiveDate: v.effectiveDate,
    isActive: v.isActive,
    createdAt: v.createdAt,
    entriesCount: entriesByVersionId.get(v.id)?.length ?? 0,
  }));

  const earliestVersion = sortedVersions[0] ?? null;

  // 1. Bản đồ PPCT (CORE & SPECIALIZED) theo (subjectId + gradeLevel)
  const coreTitleMap = new Map<string, string>();
  const specTitleMap = new Map<string, string>();
  const coreCountBySubjGrade = new Map<string, number>();
  const specCountBySubjGrade = new Map<string, number>();

  for (const p of ppctLessons) {
    const sgKey = `${p.subjectId}-${p.gradeLevel}`;
    if (p.ppctType === PpctType.SPECIALIZED) {
      specTitleMap.set(`${sgKey}-${p.lessonNumber}`, p.title);
      specCountBySubjGrade.set(sgKey, Math.max(specCountBySubjGrade.get(sgKey) ?? 0, p.lessonNumber));
    } else {
      coreTitleMap.set(`${sgKey}-${p.lessonNumber}`, p.title);
      coreCountBySubjGrade.set(sgKey, Math.max(coreCountBySubjGrade.get(sgKey) ?? 0, p.lessonNumber));
    }
  }

  // 2. Xác định hồ sơ PPCT + Chuyên đề cho từng cặp (classId-subjectId)
  // Quy tắc Trường Đam San: Chuyên đề (35 tiết/năm = 1 tiết/tuần) được gộp chung mã môn trên TKB
  // VD: Địa lí 2 tiết/tuần (70 tiết CORE) -> lớp có Chuyên đề sẽ xếp 3 tiết/tuần (70 + 35 = 105 tiết).
  const totalTeachingWeeksInYear = Math.max(
    1,
    weeks.filter((w) => !w.isHoliday && !parseWeekMeta(w.note, w.weekNumber).isNoQuota).length || 35,
  );
  const maxWeeklyByClassSubj = new Map<string, { maxWeekly: number; classId: string; subjectId: string; gradeLevel: number }>();

  for (const ver of sortedVersions) {
    const perWeek = new Map<string, { count: number; classId: string; subjectId: string; gradeLevel: number }>();
    for (const e of entriesByVersionId.get(ver.id) ?? []) {
      if (e.isSpecialMarker) continue;
      const key = `${e.classId}-${e.subjectId}`;
      const cur = perWeek.get(key) ?? { count: 0, classId: e.classId, subjectId: e.subjectId, gradeLevel: e.class.gradeLevel };
      cur.count += 1;
      perWeek.set(key, cur);
    }
    perWeek.forEach((info, key) => {
      const prev = maxWeeklyByClassSubj.get(key);
      if (!prev || info.count > prev.maxWeekly) {
        maxWeeklyByClassSubj.set(key, {
          maxWeekly: info.count,
          classId: info.classId,
          subjectId: info.subjectId,
          gradeLevel: info.gradeLevel,
        });
      }
    });
  }

  const ppctProfiles = new Map<string, ClassSubjectPpctProfile>();
  maxWeeklyByClassSubj.forEach((info, key) => {
    const sgKey = `${info.subjectId}-${info.gradeLevel}`;
    const coreTotal = coreCountBySubjGrade.get(sgKey) ?? 0;
    const specTotal = specCountBySubjGrade.get(sgKey) ?? 0;
    const coreWeeklyCeiling = coreTotal > 0 ? Math.ceil(coreTotal / totalTeachingWeeksInYear) : 0;
    const autoHasSpecialized = coreTotal > 0 && specTotal > 0 && info.maxWeekly > coreWeeklyCeiling;
    const overrideVal = specializedOverrides[key];
    const hasSpecialized =
      coreTotal > 0 && specTotal > 0
        ? overrideVal !== undefined
          ? overrideVal
          : autoHasSpecialized
        : false;
    const maxPpctPeriods = coreTotal > 0 ? coreTotal + (hasSpecialized ? specTotal : 0) : null;
    ppctProfiles.set(key, {
      classId: info.classId,
      subjectId: info.subjectId,
      gradeLevel: info.gradeLevel,
      coreTotal,
      specTotal,
      hasSpecialized,
      maxPpctPeriods,
    });
  });

  // 3. Duyệt tuần tự từ Tuần 1 đến hết năm (hoặc upToWeekNumber) để tích lũy PPCT & chốt tiết thực dạy
  const coreCounter = new Map<string, number>();
  const specCounter = new Map<string, number>();
  const eventsByWeek = new Map<number, LedgerSlotEvent[]>();
  const matchedNotTaughtChangeIds = new Set<string>();

  if (!earliestVersion || weeks.length === 0) {
    return {
      weeks: weeks.map((w) => {
        const m = parseWeekMeta(w.note, w.weekNumber);
        return {
          ...w,
          displayCode: m.displayCode,
          isNoQuota: m.isNoQuota,
          note: m.cleanNote,
        };
      }),
      sortedVersions,
      eventsByWeek,
      matchedNotTaughtChangeIds,
      ppctProfiles,
      allChanges,
      earliestVersion,
    };
  }

  // Hỗ trợ triển khai giữa năm (VD: bắt đầu dùng app từ Tuần 19 HK2):
  // Đếm số tuần thực học nằm TRƯỚC phiên bản TKB đầu tiên để nối nhịp đúng tiết đầu HK2 (không reset về Tiết 1)
  const preTrackingWeeksCount = weeks.filter(
    (w) => !w.isHoliday && w.weekNumber < earliestVersion.effectiveWeek,
  ).length;

  if (preTrackingWeeksCount > 0) {
    const earliestEntries = entriesByVersionId.get(earliestVersion.id) ?? [];
    const earliestWeeklyMap = new Map<string, number>();
    for (const e of earliestEntries) {
      if (e.isSpecialMarker) continue;
      const key = `${e.classId}-${e.subjectId}`;
      earliestWeeklyMap.set(key, (earliestWeeklyMap.get(key) ?? 0) + 1);
    }

    earliestWeeklyMap.forEach((perWeek, key) => {
      const prof = ppctProfiles.get(key);
      if (!prof || prof.coreTotal === 0) {
        coreCounter.set(key, preTrackingWeeksCount * perWeek);
        return;
      }
      const remainingTeachingWeeks = Math.max(0, totalTeachingWeeksInYear - preTrackingWeeksCount);
      if (prof.hasSpecialized) {
        const corePerW = Math.max(1, perWeek - 1);
        const estCore = Math.max(0, Math.min(prof.coreTotal, prof.coreTotal - remainingTeachingWeeks * corePerW));
        const estSpec = Math.max(0, Math.min(prof.specTotal, prof.specTotal - remainingTeachingWeeks * 1));
        coreCounter.set(key, estCore);
        specCounter.set(key, estSpec);
      } else {
        const estCore = Math.max(0, Math.min(prof.coreTotal, prof.coreTotal - remainingTeachingWeeks * perWeek));
        coreCounter.set(key, estCore);
      }
    });
  }

  // Hàm tiêu thụ 1 tiết PPCT cho (classId-subjectId), tôn trọng trần tổng PPCT (CORE + SPECIALIZED)
  const consumeNextLesson = (
    csKey: string,
    preferSpecialized: boolean,
  ): { ppctType: PpctType | null; ppctNumber: number | null; ppctTitle: string | null; capped: boolean } => {
    const prof = ppctProfiles.get(csKey);
    if (!prof || prof.maxPpctPeriods === null) {
      // Môn chưa nạp PPCT -> vẫn tính tiết bình thường, không áp trần 0
      const next = (coreCounter.get(csKey) ?? 0) + 1;
      coreCounter.set(csKey, next);
      return { ppctType: null, ppctNumber: null, ppctTitle: null, capped: false };
    }

    const curCore = coreCounter.get(csKey) ?? 0;
    const curSpec = specCounter.get(csKey) ?? 0;
    if (curCore + curSpec >= prof.maxPpctPeriods) {
      return { ppctType: null, ppctNumber: null, ppctTitle: null, capped: true };
    }

    const sgKey = `${prof.subjectId}-${prof.gradeLevel}`;
    const canSpec = prof.hasSpecialized && curSpec < prof.specTotal;
    const canCore = curCore < prof.coreTotal;

    if ((preferSpecialized && canSpec) || (!canCore && canSpec)) {
      const nextSpec = curSpec + 1;
      specCounter.set(csKey, nextSpec);
      return {
        ppctType: PpctType.SPECIALIZED,
        ppctNumber: nextSpec,
        ppctTitle: specTitleMap.get(`${sgKey}-${nextSpec}`) ?? null,
        capped: false,
      };
    }

    if (canCore) {
      const nextCore = curCore + 1;
      coreCounter.set(csKey, nextCore);
      return {
        ppctType: PpctType.CORE,
        ppctNumber: nextCore,
        ppctTitle: coreTitleMap.get(`${sgKey}-${nextCore}`) ?? null,
        capped: false,
      };
    }

    return { ppctType: null, ppctNumber: null, ppctTitle: null, capped: true };
  };

  // Duyệt từng tuần học
  for (const w of weeks) {
    if (upToWeekNumber !== undefined && w.weekNumber > upToWeekNumber) break;
    if (w.isHoliday) {
      eventsByWeek.set(w.weekNumber, []);
      continue;
    }

    const wStartStr = isoDate(w.startDate);
    const wEndStr = isoDate(w.endDate);

    // Xác định phiên bản TKB áp dụng cho tuần này (nếu chưa có TKB hiệu lực tại tuần này -> bỏ qua, đã nối nhịp ở bước trên)
    let versionForWeek: (typeof sortedVersions)[0] | null = null;
    for (const ver of sortedVersions) {
      if (ver.effectiveWeek <= w.weekNumber || isoDate(ver.effectiveDate) <= wEndStr) {
        versionForWeek = ver;
      }
    }
    if (!versionForWeek || w.weekNumber < earliestVersion.effectiveWeek) {
      eventsByWeek.set(w.weekNumber, []);
      continue;
    }

    const versionEntries = entriesByVersionId.get(versionForWeek.id) ?? [];
    const weekChanges = allChanges.filter((ch) => {
      const dStr = isoDate(ch.date);
      return dStr >= wStartStr && dStr <= wEndStr;
    });

    // Đếm tổng số tiết TKB trong tuần của từng cặp (classId-subjectId) để xác định tiết cuối trong tuần là Chuyên đề (nếu lớp học CĐ)
    const weeklyTotalForKey = new Map<string, number>();
    const teacherClassSubjectMap = new Map<
      string,
      { subjectId: string; subjectName: string; gradeLevel: number }
    >();
    for (const e of versionEntries) {
      if (e.isSpecialMarker) continue;
      const key = `${e.classId}-${e.subjectId}`;
      weeklyTotalForKey.set(key, (weeklyTotalForKey.get(key) ?? 0) + 1);
      const tcKey = `${e.teacherId}-${e.classId}`;
      if (!teacherClassSubjectMap.has(tcKey)) {
        teacherClassSubjectMap.set(tcKey, {
          subjectId: e.subjectId,
          subjectName: e.subject.name,
          gradeLevel: e.class.gradeLevel,
        });
      }
    }

    const seenInWeekForKey = new Map<string, number>();
    const weekEvents: LedgerSlotEvent[] = [];

    // 3a. Duyệt từng ô TKB theo thứ tự ngày/buổi/tiết
    for (const entry of versionEntries) {
      const lessonDate = addDays(w.startDate, entry.timeSlot.dayOfWeek - 2);
      const dateStr = isoDate(lessonDate);
      if (dateStr < isoDate(versionForWeek.effectiveDate) && versionForWeek.effectiveWeek > w.weekNumber) {
        continue;
      }
      // Nếu ngày nằm trước effectiveDate của phiên bản TKB đầu tiên (trường hợp triển khai giữa tuần 1)
      if (
        versionForWeek.id === earliestVersion.id &&
        w.weekNumber === earliestVersion.effectiveWeek &&
        dateStr < isoDate(earliestVersion.effectiveDate)
      ) {
        continue;
      }

      const csKey = `${entry.classId}-${entry.subjectId}`;
      const prof = ppctProfiles.get(csKey);
      const seqInWeek = (seenInWeekForKey.get(csKey) ?? 0) + 1;
      seenInWeekForKey.set(csKey, seqInWeek);
      const totalInWeek = weeklyTotalForKey.get(csKey) ?? 1;
      const isSpecializedSlot = Boolean(prof?.hasSpecialized && seqInWeek === totalInWeek);

      const change = weekChanges.find(
        (ch) =>
          isoDate(ch.date) === dateStr &&
          ch.shift === entry.timeSlot.shift &&
          ch.periodNumber === entry.timeSlot.periodNumber &&
          ((ch.changeType === ScheduleChangeType.SCHOOL_EXCEPTION && (!ch.classId || ch.classId === entry.classId)) ||
            ((ch.changeType === ScheduleChangeType.ABSENCE ||
              ch.changeType === ScheduleChangeType.SUBSTITUTION ||
              ch.changeType === ScheduleChangeType.SUPERVISION) &&
              ch.originalTeacherId === entry.teacherId &&
              (!ch.classId || ch.classId === entry.classId))),
      );

      let effectiveTeacherId = entry.teacherId;
      let effectiveTeacherName = entry.teacher.fullName;
      let statusBadge = entry.isSpecialMarker
        ? 'Marker GDĐP/HĐTN'
        : isSpecializedSlot
          ? 'Chuyên đề'
          : 'Chính khóa';
      let consumesPpct = !entry.isSpecialMarker;
      let countsAsTaught = !entry.isSpecialMarker;
      let note: string | null = null;

      if (change) {
        note = change.reason;
        if (change.changeType === ScheduleChangeType.ABSENCE) {
          matchedNotTaughtChangeIds.add(change.id);
          statusBadge = 'Nghỉ dạy';
          consumesPpct = false;
          countsAsTaught = false;
        } else if (change.changeType === ScheduleChangeType.SCHOOL_EXCEPTION) {
          matchedNotTaughtChangeIds.add(change.id);
          statusBadge = change.classId ? 'Nghỉ lớp / Ngoại lệ' : 'Nghỉ toàn trường';
          consumesPpct = false;
          countsAsTaught = false;
        } else if (change.changeType === ScheduleChangeType.SUBSTITUTION && change.substituteTeacher) {
          matchedNotTaughtChangeIds.add(change.id);
          effectiveTeacherId = change.substituteTeacher.id;
          effectiveTeacherName = change.substituteTeacher.fullName;
          statusBadge = `Dạy thay (${entry.teacher.fullName})`;
          consumesPpct = !entry.isSpecialMarker;
          countsAsTaught = !entry.isSpecialMarker;
        } else if (change.changeType === ScheduleChangeType.SUPERVISION && change.substituteTeacher) {
          matchedNotTaughtChangeIds.add(change.id);
          effectiveTeacherId = change.substituteTeacher.id;
          effectiveTeacherName = change.substituteTeacher.fullName;
          statusBadge = `Quản lớp (${entry.teacher.fullName})`;
          consumesPpct = false;
          countsAsTaught = false;
        }
      }

      let ppctType: PpctType | null = null;
      let ppctNumber: number | null = null;
      let ppctTitle: string | null = null;
      let ppctCapped = false;

      if (consumesPpct) {
        const res = consumeNextLesson(csKey, isSpecializedSlot);
        ppctType = res.ppctType;
        ppctNumber = res.ppctNumber;
        ppctTitle = res.ppctTitle;
        ppctCapped = res.capped;
        if (ppctCapped) {
          countsAsTaught = false;
          statusBadge = 'Đã hết PPCT (dừng tính tiết)';
        } else if (ppctType === PpctType.SPECIALIZED && statusBadge === 'Chính khóa') {
          statusBadge = 'Chuyên đề';
        }
      }

      weekEvents.push({
        id: `${entry.id}-${dateStr}`,
        weekNumber: w.weekNumber,
        date: dateStr,
        dayOfWeek: entry.timeSlot.dayOfWeek,
        shift: entry.timeSlot.shift,
        periodNumber: entry.timeSlot.periodNumber,
        timeRange: `${entry.timeSlot.startTime}–${entry.timeSlot.endTime}`,
        classId: entry.classId,
        className: entry.class.name,
        gradeLevel: entry.class.gradeLevel,
        subjectId: entry.subjectId,
        subjectName: entry.subject.name,
        originalTeacherId: entry.teacherId,
        originalTeacherName: entry.teacher.fullName,
        effectiveTeacherId,
        effectiveTeacherName,
        source: 'TKB',
        changeId: change?.id ?? null,
        changeType: change?.changeType ?? null,
        changeReason: stripSystemTags(change?.reason),
        isSpecialMarker: entry.isSpecialMarker,
        ppctType,
        ppctNumber,
        ppctTitle,
        ppctCapped,
        countsAsTaught,
        statusBadge,
        note,
      });
    }

    // 3b. Bổ sung các tiết DẠY BÙ (MAKEUP) trong tuần — nối tiếp đúng PPCT và cũng tôn trọng trần PPCT
    for (const ch of weekChanges) {
      if (ch.changeType !== ScheduleChangeType.MAKEUP) continue;
      const teacherId = ch.substituteTeacherId ?? ch.originalTeacherId ?? '';
      const teacherName = ch.substituteTeacher?.fullName ?? ch.originalTeacher?.fullName ?? 'Giáo viên';
      const subjInfo = ch.classId ? teacherClassSubjectMap.get(`${teacherId}-${ch.classId}`) : undefined;

      const cleanReason = stripSystemTags(ch.reason);
      let ppctType: PpctType | null = null;
      let ppctNumber: number | null = null;
      let ppctTitle: string | null = cleanReason ?? 'Trả nợ tiết theo kế hoạch';
      let ppctCapped = false;
      let countsAsTaught = true;
      let statusBadge = 'Dạy bù';

      if (ch.consumesPpct && ch.classId && subjInfo) {
        const csKey = `${ch.classId}-${subjInfo.subjectId}`;
        const res = consumeNextLesson(csKey, false);
        ppctType = res.ppctType;
        ppctNumber = res.ppctNumber;
        ppctTitle = res.ppctTitle ?? ppctTitle;
        ppctCapped = res.capped;
        if (ppctCapped) {
          countsAsTaught = false;
          statusBadge = 'Dạy bù (Đã hết trần PPCT)';
        }
      }

      const dayOfWeek = ch.date.getUTCDay() === 0 ? 8 : ch.date.getUTCDay() + 1;
      weekEvents.push({
        id: `makeup-${ch.id}`,
        weekNumber: w.weekNumber,
        date: isoDate(ch.date),
        dayOfWeek,
        shift: ch.shift,
        periodNumber: ch.periodNumber,
        timeRange: 'Dạy bù',
        classId: ch.classId ?? '',
        className: ch.class?.name ?? 'Lớp',
        gradeLevel: ch.class?.gradeLevel ?? 10,
        subjectId: subjInfo?.subjectId ?? '',
        subjectName: subjInfo?.subjectName ?? 'Tiết dạy bù',
        originalTeacherId: ch.originalTeacherId ?? teacherId,
        originalTeacherName: ch.originalTeacher?.fullName ?? teacherName,
        effectiveTeacherId: teacherId,
        effectiveTeacherName: teacherName,
        source: 'MAKEUP',
        changeId: ch.id,
        changeType: ScheduleChangeType.MAKEUP,
        changeReason: cleanReason,
        isSpecialMarker: false,
        ppctType,
        ppctNumber,
        ppctTitle,
        ppctCapped,
        countsAsTaught,
        statusBadge,
        note: cleanReason,
      });
    }

    eventsByWeek.set(w.weekNumber, weekEvents);
  }

  return {
    weeks: weeks.map((w) => {
      const m = parseWeekMeta(w.note, w.weekNumber);
      return {
        ...w,
        displayCode: m.displayCode,
        isNoQuota: m.isNoQuota,
        note: m.cleanNote,
      };
    }),
    sortedVersions,
    eventsByWeek,
    matchedNotTaughtChangeIds,
    ppctProfiles,
    allChanges,
    earliestVersion,
  };
}
