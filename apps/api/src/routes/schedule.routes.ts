import { Router } from 'express';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  VerticalMergeType,
  WidthType,
} from 'docx';
import { ChangeStatus, ScheduleChangeType, SpecialProgrammeType, UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { requireAuth } from '../middleware/auth';
import { buildYearTeachingLedger, isoDate } from '../lib/teaching-engine';
import { registerVietnameseFonts } from '../lib/pdf-fonts';
import { selectDefaultSchoolWeek, todayVnIso } from '../lib/vn-time';
import { formatCoefLabel, getSpecialCoefficients } from '../lib/special-coefficients';
import { formatWeekDisplay, parseWeekMeta } from '../lib/week-meta';
import { getDutyModeInfo, getDutyModeMap, resolveDutyPeriods } from '../lib/duty-calc';

function normalizeSubjectVi(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function isExcludedFromQuotaSubject(subjectName: string, isSpecialMarker: boolean): boolean {
  if (isSpecialMarker) return true;
  const n = normalizeSubjectVi(subjectName);
  return (
    n === 'shl' ||
    n.includes('sinh hoat lop') ||
    n.includes('sinh hoat') ||
    n === 'cc' ||
    n.includes('chao co')
  );
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export const scheduleRouter = Router();
scheduleRouter.use(requireAuth);

// Lấy báo giảng tuần tự động ghép PPCT (Chính khóa + Chuyên đề) + biến động lịch dạy từ lõi teaching-engine dùng chung
scheduleRouter.get('/years/:yearId/weekly', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const requestedWeek = req.query.week ? Number(req.query.week) : undefined;
    const requestedTeacherId = typeof req.query.teacherId === 'string' && req.query.teacherId ? req.query.teacherId : undefined;
    const requestedClassId = typeof req.query.classId === 'string' && req.query.classId ? req.query.classId : undefined;

    const canViewAll = ([UserRole.ADMIN, UserRole.PRINCIPAL, UserRole.DEPUTY_PRINCIPAL, UserRole.SUBJECT_HEAD] as UserRole[]).includes(
      req.user!.role,
    );

    const targetTeacherId = requestedClassId
      ? undefined
      : canViewAll && requestedTeacherId
        ? requestedTeacherId
        : req.user!.id;

    const [weeks, classes, teachers, targetTeacher, headedGroup] = await Promise.all([
      prisma.academicWeek.findMany({ where: { academicYearId: yearId }, orderBy: { weekNumber: 'asc' } }),
      prisma.schoolClass.findMany({ where: { academicYearId: yearId }, orderBy: [{ gradeLevel: 'asc' }, { name: 'asc' }] }),
      canViewAll
        ? prisma.user.findMany({
            where: { isActive: true, isTeaching: true },
            orderBy: { fullName: 'asc' },
            select: { id: true, fullName: true, username: true },
          })
        : Promise.resolve([]),
      targetTeacherId
        ? prisma.user.findUnique({
            where: { id: targetTeacherId },
            select: {
              id: true,
              fullName: true,
              role: true,
              subjectGroup: {
                select: {
                  name: true,
                  headTeacher: { select: { fullName: true } },
                },
              },
            },
          })
        : Promise.resolve(null),
      targetTeacherId
        ? prisma.subjectGroup.findFirst({
            where: { headTeacherId: targetTeacherId },
            select: { name: true },
          })
        : Promise.resolve(null),
    ]);

    const teacherInfo = targetTeacher
      ? {
          id: targetTeacher.id,
          fullName: targetTeacher.fullName,
          subjectGroupName: targetTeacher.subjectGroup?.name ?? headedGroup?.name ?? null,
          subjectHeadName:
            targetTeacher.subjectGroup?.headTeacher?.fullName ?? (headedGroup ? targetTeacher.fullName : null),
        }
      : null;

    if (weeks.length === 0) {
      res.json({
        weeks: [],
        selectedWeek: null,
        todayVn: todayVnIso(),
        items: [],
        weeklySummary: null,
        classes,
        teachers,
        activeVersion: null,
        teacherInfo,
        noWeeks: true,
        canViewAll,
      });
      return;
    }

    const selectedWeek = selectDefaultSchoolWeek(weeks, requestedWeek);

    const ledger = await buildYearTeachingLedger(yearId, selectedWeek.weekNumber);

    const selectedWeekEndStr = isoDate(selectedWeek.endDate);
    let activeVersion: (typeof ledger.sortedVersions)[0] | null = null;
    for (const ver of ledger.sortedVersions) {
      if (ver.effectiveWeek <= selectedWeek.weekNumber || isoDate(ver.effectiveDate) <= selectedWeekEndStr) {
        activeVersion = ver;
      }
    }
    if (!activeVersion && ledger.sortedVersions.length > 0) {
      activeVersion = ledger.sortedVersions.find((v) => v.isActive) ?? ledger.sortedVersions[ledger.sortedVersions.length - 1];
    }

    const rawEvents = ledger.eventsByWeek.get(selectedWeek.weekNumber) ?? [];

    const items = rawEvents
      .filter((ev) => {
        if (requestedClassId) return ev.classId === requestedClassId;
        // Không bao giờ đưa các ô placeholder GDĐP / HĐTN-HN vào Lịch báo giảng cá nhân của GVCN
        if (ev.isSpecialMarker) return false;
        if (!targetTeacherId) return true;
        return ev.effectiveTeacherId === targetTeacherId || ev.originalTeacherId === targetTeacherId;
      })
      .map((ev) => ({
        id: ev.id,
        date: ev.date,
        dayOfWeek: ev.dayOfWeek,
        shift: ev.shift,
        periodNumber: ev.periodNumber,
        timeRange: ev.timeRange,
        classId: ev.classId,
        className: ev.className,
        subjectId: ev.subjectId,
        subjectName: ev.subjectName,
        teacherId: ev.isSpecialMarker ? '' : ev.effectiveTeacherId,
        teacherName: ev.isSpecialMarker ? '' : ev.effectiveTeacherName,
        source: ev.source,
        changeType: ev.changeType,
        changeReason: ev.changeReason,
        ppctType: ev.ppctType,
        ppctNumber: ev.ppctNumber,
        ppctTitle: ev.ppctTitle,
        ppctCapped: ev.ppctCapped,
        countsAsTaught: ev.countsAsTaught,
        statusBadge: ev.statusBadge,
        note: ev.note,
        isSpecialMarker: ev.isSpecialMarker,
        isExcludedFromQuota: isExcludedFromQuotaSubject(ev.subjectName, ev.isSpecialMarker),
      }))
      .sort((a, b) => a.date.localeCompare(b.date) || a.shift.localeCompare(b.shift) || a.periodNumber - b.periodNumber);

    // Tính weeklySummary khớp 100% logic Cột 8 của Bảng kê cá nhân (chỉ ở chế độ Giáo viên)
    let weeklySummary: {
      scheduledPeriods: number;
      absentPeriods: number;
      makeupPeriods: number;
      substitutePeriods: number;
      dutyPeriods: number;
      dutyDetails: string[];
      gddpPeriods: number;
      gddpDetail: string | null;
      hdtnPeriods: number;
      hdtnDetail: string | null;
      specialActivityPeriods: number;
      specialActivityDetails: string[];
      standardPeriods: number;
      totalPeriods: number;
    } | null = null;

    if (!requestedClassId && targetTeacherId && targetTeacher) {
      const wStart = selectedWeek.startDate;
      const wEnd = selectedWeek.endDate;
      const effectiveRole: UserRole =
        targetTeacher.role === UserRole.TEACHER && headedGroup ? UserRole.SUBJECT_HEAD : targetTeacher.role;
      const allowedRoles: UserRole[] =
        effectiveRole === UserRole.SUBJECT_HEAD ? [UserRole.SUBJECT_HEAD, UserRole.TEACHER] : [effectiveRole];

      const [workloadRules, dutyAssignments, weekActivities, specialCoefs, dutyModeMap] = await Promise.all([
        prisma.workloadRule.findMany({
          where: {
            academicYearId: yearId,
            role: { in: allowedRoles },
          },
          orderBy: { effectiveFrom: 'desc' },
        }),
        prisma.dutyAssignment.findMany({
          where: {
            academicYearId: yearId,
            userId: targetTeacherId,
            effectiveFrom: { lte: wEnd },
            OR: [{ effectiveTo: null }, { effectiveTo: { gte: wStart } }],
          },
          include: { duty: true },
        }),
        prisma.specialActivity.findMany({
          where: {
            academicYearId: yearId,
            teacherId: targetTeacherId,
            status: ChangeStatus.CONFIRMED,
            date: { gte: wStart, lte: wEnd },
          },
        }),
        getSpecialCoefficients(yearId),
        getDutyModeMap(),
      ]);

      // Định mức chuẩn đang hiệu lực (fallback bản ghi sớm nhất cùng vai trò nếu xem đầu năm)
      const activeRule =
        workloadRules.find(
          (r) =>
            r.effectiveFrom <= wEnd && (!r.effectiveTo || r.effectiveTo >= wStart),
        ) ??
        [...workloadRules]
          .sort((a, b) => a.effectiveFrom.getTime() - b.effectiveFrom.getTime())
          .find((r) => r.role === effectiveRole) ??
        workloadRules[workloadRules.length - 1] ??
        null;
      const selectedWeekMeta = parseWeekMeta(selectedWeek.note, selectedWeek.weekNumber);
      const standardPeriods =
        selectedWeek.isHoliday || selectedWeekMeta.isNoQuota
          ? 0
          : activeRule
            ? activeRule.standardPeriods
            : 0;

      // Kiêm nhiệm / CN đang hiệu lực trong tuần (chống trùng theo dutyId; tuần bổ sung B không cộng trùng kiêm nhiệm)
      const seenDutyIds = new Set<string>();
      const dutyDetails: string[] = [];
      let dutyPeriods = 0;
      if (!selectedWeek.isHoliday && !selectedWeekMeta.isNoQuota) {
        for (const da of dutyAssignments) {
          if (seenDutyIds.has(da.dutyId)) continue;
          const resolved = resolveDutyPeriods(da.duty, standardPeriods, dutyModeMap);
          if (resolved <= 0) continue;
          seenDutyIds.add(da.dutyId);
          dutyPeriods = round2(dutyPeriods + resolved);
          const mInfo = getDutyModeInfo(da.duty.id, dutyModeMap);
          const valStr = Number(resolved.toFixed(2)).toString().replace('.', ',');
          if (mInfo.calculationMode === 'PERCENT_OF_QUOTA' && mInfo.percentOfQuota !== null) {
            dutyDetails.push(`${da.duty.name} (${mInfo.percentOfQuota}% = +${valStr}t)`);
          } else {
            dutyDetails.push(`${da.duty.name} (+${valStr}t)`);
          }
        }
      }

      // GDĐP / HĐTN-HN đã xác nhận trong tuần (tách riêng 2 trường độc lập)
      const gddpActs = weekActivities.filter((a) => a.programmeType === SpecialProgrammeType.GDDP);
      const hdtnActs = weekActivities.filter((a) => a.programmeType === SpecialProgrammeType.HDTN_HN);
      const gddpPeriods = round2(gddpActs.reduce((sum, a) => sum + a.periodsCount, 0));
      const hdtnPeriods = round2(hdtnActs.reduce((sum, a) => sum + a.periodsCount, 0));

      const buildActivityDetail = (
        acts: typeof weekActivities,
        classCoef: number,
        groupCoef: number,
      ): string | null => {
        if (acts.length === 0) return null;
        const classCount = acts.filter((a) => a.classId !== null).length;
        const groupCount = acts.length - classCount;
        const parts: string[] = [];
        if (classCount > 0) parts.push(`${classCount} lớp (${formatCoefLabel(classCoef)})`);
        if (groupCount > 0) parts.push(`Theo khối (${formatCoefLabel(groupCoef)})`);
        return parts.length > 0 ? parts.join(' · ') : null;
      };

      const gddpDetail =
        gddpPeriods > 0
          ? buildActivityDetail(gddpActs, specialCoefs.gddpClassCoef, specialCoefs.gddpGroupCoef)
          : null;
      const hdtnDetail =
        hdtnPeriods > 0
          ? buildActivityDetail(hdtnActs, specialCoefs.hdtnClassCoef, specialCoefs.hdtnGroupCoef)
          : null;

      const specialActivityPeriods = round2(gddpPeriods + hdtnPeriods);
      const specialActivityDetails: string[] = [];
      if (gddpPeriods > 0) specialActivityDetails.push(`GDĐP +${gddpPeriods}`);
      if (hdtnPeriods > 0) specialActivityDetails.push(`HĐTN +${hdtnPeriods}`);

      // Đếm tiết TKB, Nghỉ, Dạy bù, Dạy thay / Coi lớp (loại trừ SHL/CC/marker khỏi scheduledPeriods)
      let scheduledPeriods = 0;
      let absentPeriods = 0;
      let makeupPeriods = 0;
      let substitutePeriods = 0;

      if (!selectedWeek.isHoliday) {
        for (const ev of rawEvents) {
          const excluded = isExcludedFromQuotaSubject(ev.subjectName, ev.isSpecialMarker);
          if (excluded) continue;

          if (ev.source === 'TKB' && ev.originalTeacherId === targetTeacherId) {
            if (!ev.ppctCapped) {
              scheduledPeriods += 1;
              if (
                ev.changeType === ScheduleChangeType.ABSENCE ||
                ev.changeType === ScheduleChangeType.SUBSTITUTION ||
                ev.changeType === ScheduleChangeType.SUPERVISION ||
                ev.changeType === ScheduleChangeType.SCHOOL_EXCEPTION
              ) {
                absentPeriods += 1;
              }
            }
          } else if (ev.source === 'MAKEUP' && ev.effectiveTeacherId === targetTeacherId) {
            if (!ev.ppctCapped && ev.countsAsTaught) {
              makeupPeriods += 1;
            }
          }

          if (
            ev.source === 'TKB' &&
            (ev.changeType === ScheduleChangeType.SUBSTITUTION || ev.changeType === ScheduleChangeType.SUPERVISION) &&
            ev.effectiveTeacherId === targetTeacherId
          ) {
            if (ev.changeType === ScheduleChangeType.SUPERVISION || ev.countsAsTaught) {
              substitutePeriods += 1;
            }
          }
        }
      }

      const totalPeriods = round2(
        scheduledPeriods - absentPeriods + makeupPeriods + substitutePeriods + dutyPeriods + gddpPeriods + hdtnPeriods,
      );

      weeklySummary = {
        scheduledPeriods,
        absentPeriods,
        makeupPeriods,
        substitutePeriods,
        dutyPeriods,
        dutyDetails,
        gddpPeriods,
        gddpDetail,
        hdtnPeriods,
        hdtnDetail,
        specialActivityPeriods,
        specialActivityDetails,
        standardPeriods,
        totalPeriods,
      };
    }

    const enrichWeek = (w: (typeof weeks)[0]) => {
      const m = parseWeekMeta(w.note, w.weekNumber);
      return { ...w, displayCode: m.displayCode, isNoQuota: m.isNoQuota, cleanNote: m.cleanNote };
    };

    res.json({
      weeks: weeks.map(enrichWeek),
      selectedWeek: enrichWeek(selectedWeek),
      todayVn: todayVnIso(),
      activeVersion,
      teacherInfo,
      noWeeks: false,
      items,
      weeklySummary,
      classes,
      teachers,
      canViewAll,
    });
  } catch (err) {
    next(err);
  }
});

// Xuất Excel Lịch báo giảng tuần đúng mẫu Trường PTDTNT THPT Đam San (1 trang A4)
scheduleRouter.get('/years/:yearId/weekly/export-excel', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const requestedWeek = req.query.week ? Number(req.query.week) : undefined;
    const requestedTeacherId = typeof req.query.teacherId === 'string' && req.query.teacherId ? req.query.teacherId : undefined;
    const requestedClassId = typeof req.query.classId === 'string' && req.query.classId ? req.query.classId : undefined;

    const canViewAll = ([UserRole.ADMIN, UserRole.PRINCIPAL, UserRole.DEPUTY_PRINCIPAL, UserRole.SUBJECT_HEAD] as UserRole[]).includes(
      req.user!.role,
    );
    const targetTeacherId = requestedClassId
      ? undefined
      : canViewAll && requestedTeacherId
        ? requestedTeacherId
        : req.user!.id;

    const [weeks, targetTeacher, headedGroup, targetClass] = await Promise.all([
      prisma.academicWeek.findMany({ where: { academicYearId: yearId }, orderBy: { weekNumber: 'asc' } }),
      targetTeacherId
        ? prisma.user.findUnique({
            where: { id: targetTeacherId },
            select: {
              id: true,
              fullName: true,
              subjectGroup: { select: { name: true, headTeacher: { select: { fullName: true } } } },
            },
          })
        : Promise.resolve(null),
      targetTeacherId
        ? prisma.subjectGroup.findFirst({ where: { headTeacherId: targetTeacherId }, select: { name: true } })
        : Promise.resolve(null),
      requestedClassId
        ? prisma.schoolClass.findUnique({ where: { id: requestedClassId }, select: { name: true } })
        : Promise.resolve(null),
    ]);

    if (weeks.length === 0) {
      res.status(400).json({ error: 'Năm học chưa có danh sách tuần học.' });
      return;
    }

    const selectedWeek = selectDefaultSchoolWeek(weeks, requestedWeek);

    const ledger = await buildYearTeachingLedger(yearId, selectedWeek.weekNumber);
    const rawEvents = ledger.eventsByWeek.get(selectedWeek.weekNumber) ?? [];
    const items = rawEvents
      .filter((ev) => {
        if (requestedClassId) return ev.classId === requestedClassId;
        // Không bao giờ đưa các ô placeholder GDĐP / HĐTN-HN vào Lịch báo giảng cá nhân của GVCN
        if (ev.isSpecialMarker) return false;
        if (!targetTeacherId) return true;
        return ev.effectiveTeacherId === targetTeacherId || ev.originalTeacherId === targetTeacherId;
      })
      .map((ev) =>
        ev.isSpecialMarker
          ? { ...ev, effectiveTeacherId: '', effectiveTeacherName: '' }
          : ev,
      )
      .sort((a, b) => a.date.localeCompare(b.date) || a.shift.localeCompare(b.shift) || a.periodNumber - b.periodNumber);

    const fmtDate = (d: Date) => {
      const [y, m, day] = isoDate(d).split('-');
      return `${day}/${m}/${y}`;
    };
    const fmtDayMonth = (d: Date) => {
      const [, m, day] = isoDate(d).split('-');
      return `${day}/${m}`;
    };

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(`Tuan_${selectedWeek.weekNumber}`, {
      pageSetup: {
        paperSize: 9,
        orientation: 'portrait',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 1,
        margins: { left: 0.4, right: 0.4, top: 0.35, bottom: 0.35, header: 0.2, footer: 0.2 },
      },
    });

    ws.columns = [
      { width: 5.5 },  // Thứ
      { width: 5.5 },  // Tiết
      { width: 10 },   // Môn
      { width: 8.5 },  // Lớp
      { width: 8.5 },  // PPCT
      { width: 38 },   // Tên bài dạy
      { width: 28 },   // Ghi chú
    ];

    const baseFont = { name: 'Times New Roman', size: 13 };

    // Quốc hiệu & Tên trường
    ws.mergeCells('A1:D1');
    ws.getCell('A1').value = 'SỞ GIÁO DỤC VÀ ĐÀO TẠO ĐẮK LẮK';
    ws.getCell('A1').font = { ...baseFont, size: 13 };
    ws.getCell('A1').alignment = { horizontal: 'center' };

    ws.mergeCells('E1:G1');
    ws.getCell('E1').value = 'CỘNG HOÀ XÃ HỘI CHỦ NGHĨA VIỆT NAM';
    ws.getCell('E1').font = { ...baseFont, size: 13, bold: true };
    ws.getCell('E1').alignment = { horizontal: 'center' };

    ws.mergeCells('A2:D2');
    ws.getCell('A2').value = 'TRƯỜNG PTDTNT THPT ĐAM SAN';
    ws.getCell('A2').font = { ...baseFont, size: 13, bold: true };
    ws.getCell('A2').alignment = { horizontal: 'center' };

    ws.mergeCells('E2:G2');
    ws.getCell('E2').value = 'Độc lập - Tự do - Hạnh phúc';
    ws.getCell('E2').font = { ...baseFont, size: 13, bold: true };
    ws.getCell('E2').alignment = { horizontal: 'center' };

    // Đường kẻ ngang tách rời chữ theo chuẩn NĐ 30/2020
    ws.getRow(3).height = 5;
    ws.getCell('C3').border = { bottom: { style: 'thin', color: { argb: 'FF000000' } } };
    ws.getCell('F3').border = { bottom: { style: 'thin', color: { argb: 'FF000000' } } };

    ws.mergeCells('A4:G4');
    ws.getCell('A4').value = 'LỊCH BÁO GIẢNG';
    ws.getCell('A4').font = { ...baseFont, size: 14, bold: true };
    ws.getCell('A4').alignment = { horizontal: 'center' };

    ws.mergeCells('A5:C5');
    ws.getCell('A5').value = `TUẦN HỌC THỨ: ${formatWeekDisplay(selectedWeek)}${targetClass ? `  ·  Lớp ${targetClass.name}` : ''}`;
    ws.getCell('A5').font = { ...baseFont, bold: true };

    ws.mergeCells('D5:G5');
    ws.getCell('D5').value = `Từ ngày: ${fmtDayMonth(selectedWeek.startDate)} đến ngày: ${fmtDate(selectedWeek.endDate)}`;
    ws.getCell('D5').font = { ...baseFont, bold: true };
    ws.getCell('D5').alignment = { horizontal: 'right' };

    const groupName = targetTeacher?.subjectGroup?.name ?? headedGroup?.name ?? '';
    if (targetTeacher) {
      ws.mergeCells('A6:D6');
      ws.getCell('A6').value = `Họ và tên giáo viên: ${targetTeacher.fullName}`;
      ws.getCell('A6').font = { ...baseFont, bold: true };

      ws.mergeCells('E6:G6');
      ws.getCell('E6').value = `Tổ chuyên môn: ${groupName}`;
      ws.getCell('E6').font = { ...baseFont, bold: true };
      ws.getCell('E6').alignment = { horizontal: 'right' };
    }

    // Header bảng 7 cột
    const headerRow = ws.getRow(targetTeacher ? 7 : 6);
    headerRow.values = ['Thứ', 'Tiết', 'Môn', 'Lớp', 'PPCT', 'Tên bài dạy', 'Ghi chú'];
    headerRow.font = { ...baseFont, bold: true };
    headerRow.alignment = { horizontal: 'center', vertical: 'middle' };
    headerRow.height = 20;
    headerRow.eachCell((cell) => {
      cell.border = {
        top: { style: 'medium' },
        bottom: { style: 'medium' },
        left: { style: 'thin' },
        right: { style: 'thin' },
      };
    });

    const byDayMorning = new Map<string, typeof items>();
    const byDayAfternoon = new Map<number, typeof items>();
    for (const it of items) {
      if (it.shift === 'MORNING' && it.periodNumber >= 1 && it.periodNumber <= 5) {
        const k = `${it.dayOfWeek}-${it.periodNumber}`;
        const arr = byDayMorning.get(k) ?? [];
        arr.push(it);
        byDayMorning.set(k, arr);
      } else {
        const arr = byDayAfternoon.get(it.dayOfWeek) ?? [];
        arr.push(it);
        byDayAfternoon.set(it.dayOfWeek, arr);
      }
    }

    let curRow = targetTeacher ? 8 : 7;
    for (const day of [2, 3, 4, 5, 6, 7]) {
      const startRow = curRow;
      const afList = (byDayAfternoon.get(day) ?? []).sort((a, b) => a.periodNumber - b.periodNumber);
      const noteBuckets: string[][] = [[], [], [], [], []];

      for (let pIdx = 0; pIdx < 5; pIdx++) {
        const mItems = byDayMorning.get(`${day}-${pIdx + 1}`) ?? [];
        for (const m of mItems) {
          if (m.source === 'MAKEUP') noteBuckets[pIdx].push(`Dạy bù${m.changeReason ? `: ${m.changeReason}` : ''}`);
          else if (m.statusBadge.startsWith('Dạy thay') || m.statusBadge.startsWith('Quản lớp')) {
            noteBuckets[pIdx].push(m.note ? `${m.statusBadge} (${m.note})` : m.statusBadge);
          } else if (m.note && m.changeType !== 'SCHOOL_EXCEPTION' && m.changeType !== 'ABSENCE') {
            noteBuckets[pIdx].push(m.note);
          }
        }
      }
      afList.forEach((af, afIdx) => {
        const tag = af.source === 'MAKEUP' ? 'Dạy bù' : af.changeType === 'SUBSTITUTION' ? 'Dạy thay' : 'Chiều';
        const ppctPart = af.ppctNumber ? (af.ppctType === 'SPECIALIZED' ? ` · CĐ ${af.ppctNumber}` : ` · PPCT ${af.ppctNumber}`) : '';
        const titlePart = af.ppctTitle ? `: ${af.ppctTitle}` : '';
        const reasonPart = af.changeReason ? ` (${af.changeReason})` : '';
        const text = `Chiều T${af.periodNumber} · ${af.className} [${tag}${ppctPart}${titlePart}]${reasonPart}`;
        const freeIdx = noteBuckets.findIndex((b) => b.length === 0);
        noteBuckets[freeIdx >= 0 ? freeIdx : Math.min(4, afIdx)].push(text);
      });

      for (let pIdx = 0; pIdx < 5; pIdx++) {
        const p = pIdx + 1;
        const mItems = byDayMorning.get(`${day}-${p}`) ?? [];
        const subjStr = mItems.map((m) => m.subjectName).join('\n');
        const clsStr = mItems.map((m) => m.className).join('\n');
        const ppctStr = mItems
          .map((m) => {
            if (m.isSpecialMarker || m.changeType === 'ABSENCE' || m.changeType === 'SCHOOL_EXCEPTION' || m.changeType === 'SUPERVISION') return '';
            if (m.ppctCapped) return 'Hết';
            if (m.ppctType === 'SPECIALIZED') return m.ppctNumber ? `CĐ ${m.ppctNumber}` : 'CĐ';
            return m.ppctNumber ? String(m.ppctNumber) : '';
          })
          .filter(Boolean)
          .join('\n');
        const titleStr = mItems
          .map((m) => {
            if (m.changeType === 'SCHOOL_EXCEPTION') return m.changeReason ? `Nghỉ: ${m.changeReason}` : 'Nghỉ lễ';
            if (m.changeType === 'ABSENCE') return m.changeReason ? `Nghỉ dạy (${m.changeReason})` : 'Nghỉ dạy';
            if (m.isSpecialMarker) return `${m.subjectName} (GDĐP/HĐTN)`;
            if (m.ppctCapped) return 'Đã hoàn thành trần PPCT';
            return m.ppctTitle ?? (m.ppctType === 'SPECIALIZED' ? 'Chuyên đề' : '');
          })
          .filter(Boolean)
          .join('\n');
        const noteStr = noteBuckets[pIdx].join('\n');

        const row = ws.getRow(curRow);
        row.values = [pIdx === 0 ? day : '', p, subjStr, clsStr, ppctStr, titleStr, noteStr];
        row.font = { ...baseFont, size: 12 };
        row.height = titleStr.length > 42 || noteStr.length > 32 ? 30 : 21;

        const bottomStyle = pIdx === 4 ? 'thin' : 'dotted';
        for (let c = 1; c <= 7; c++) {
          const cell = row.getCell(c);
          cell.alignment = {
            horizontal: c <= 5 ? 'center' : 'left',
            vertical: 'middle',
            wrapText: true,
          };
          cell.border = {
            left: { style: c === 1 ? 'medium' : 'thin' },
            right: { style: c === 7 ? 'medium' : 'thin' },
            bottom: { style: c === 1 ? (pIdx === 4 ? 'thin' : undefined) : bottomStyle },
          };
        }
        curRow++;
      }
      ws.mergeCells(`A${startRow}:A${startRow + 4}`);
      const dayCell = ws.getCell(`A${startRow}`);
      dayCell.font = { ...baseFont, bold: true };
      dayCell.alignment = { horizontal: 'center', vertical: 'middle' };
      dayCell.border = {
        left: { style: 'medium' },
        right: { style: 'thin' },
        top: { style: 'thin' },
        bottom: { style: 'thin' },
      };
    }

    // Chữ ký
    const sigRow = curRow + 1;
    ws.mergeCells(`A${sigRow}:D${sigRow}`);
    ws.getCell(`A${sigRow}`).value = 'GIÁO VIÊN';
    ws.getCell(`A${sigRow}`).font = { ...baseFont, bold: true };
    ws.getCell(`A${sigRow}`).alignment = { horizontal: 'center' };

    ws.mergeCells(`E${sigRow}:G${sigRow}`);
    ws.getCell(`E${sigRow}`).value = 'TỔ TRƯỞNG';
    ws.getCell(`E${sigRow}`).font = { ...baseFont, bold: true };
    ws.getCell(`E${sigRow}`).alignment = { horizontal: 'center' };

    const nameRow = sigRow + 4;
    const headName = targetTeacher?.subjectGroup?.headTeacher?.fullName ?? (headedGroup ? targetTeacher?.fullName : '') ?? '';
    ws.mergeCells(`A${nameRow}:D${nameRow}`);
    ws.getCell(`A${nameRow}`).value = targetTeacher?.fullName ?? '';
    ws.getCell(`A${nameRow}`).font = { ...baseFont, bold: true };
    ws.getCell(`A${nameRow}`).alignment = { horizontal: 'center' };

    ws.mergeCells(`E${nameRow}:G${nameRow}`);
    ws.getCell(`E${nameRow}`).value = headName;
    ws.getCell(`E${nameRow}`).font = { ...baseFont, bold: true };
    ws.getCell(`E${nameRow}`).alignment = { horizontal: 'center' };

    const buffer = await wb.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Lich_Bao_Giang_Tuan_${selectedWeek.weekNumber}.xlsx"`);
    res.send(Buffer.from(buffer));
  } catch (err) {
    next(err);
  }
});

// Xuất Word (.docx) Lịch báo giảng tuần chuẩn mẫu Trường PTDTNT THPT Đam San (1 trang A4 dọc)
scheduleRouter.get('/years/:yearId/weekly/export-word', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const requestedWeek = req.query.week ? Number(req.query.week) : undefined;
    const requestedTeacherId =
      typeof req.query.teacherId === 'string' && req.query.teacherId ? req.query.teacherId : undefined;
    const requestedClassId =
      typeof req.query.classId === 'string' && req.query.classId ? req.query.classId : undefined;

    const canViewAll = (
      [UserRole.ADMIN, UserRole.PRINCIPAL, UserRole.DEPUTY_PRINCIPAL, UserRole.SUBJECT_HEAD] as UserRole[]
    ).includes(req.user!.role);
    const targetTeacherId = requestedClassId
      ? undefined
      : canViewAll && requestedTeacherId
        ? requestedTeacherId
        : req.user!.id;

    const [weeks, targetTeacher, headedGroup, targetClass] = await Promise.all([
      prisma.academicWeek.findMany({ where: { academicYearId: yearId }, orderBy: { weekNumber: 'asc' } }),
      targetTeacherId
        ? prisma.user.findUnique({
            where: { id: targetTeacherId },
            select: {
              id: true,
              fullName: true,
              subjectGroup: { select: { name: true, headTeacher: { select: { fullName: true } } } },
            },
          })
        : Promise.resolve(null),
      targetTeacherId
        ? prisma.subjectGroup.findFirst({ where: { headTeacherId: targetTeacherId }, select: { name: true } })
        : Promise.resolve(null),
      requestedClassId
        ? prisma.schoolClass.findUnique({ where: { id: requestedClassId }, select: { name: true } })
        : Promise.resolve(null),
    ]);

    if (weeks.length === 0) {
      res.status(400).json({ error: 'Năm học chưa có danh sách tuần học.' });
      return;
    }

    const selectedWeek = selectDefaultSchoolWeek(weeks, requestedWeek);

    const ledger = await buildYearTeachingLedger(yearId, selectedWeek.weekNumber);
    const rawEvents = ledger.eventsByWeek.get(selectedWeek.weekNumber) ?? [];
    const items = rawEvents
      .filter((ev) => {
        if (requestedClassId) return ev.classId === requestedClassId;
        if (ev.isSpecialMarker) return false;
        if (!targetTeacherId) return true;
        return ev.effectiveTeacherId === targetTeacherId || ev.originalTeacherId === targetTeacherId;
      })
      .map((ev) => (ev.isSpecialMarker ? { ...ev, effectiveTeacherId: '', effectiveTeacherName: '' } : ev))
      .sort((a, b) => a.date.localeCompare(b.date) || a.shift.localeCompare(b.shift) || a.periodNumber - b.periodNumber);

    const fmtDate = (d: Date) => {
      const [y, m, day] = isoDate(d).split('-');
      return `${day}/${m}/${y}`;
    };
    const fmtDayMonth = (d: Date) => {
      const [, m, day] = isoDate(d).split('-');
      return `${day}/${m}`;
    };

    const byDayMorning = new Map<string, typeof items>();
    const byDayAfternoon = new Map<number, typeof items>();
    for (const it of items) {
      if (it.shift === 'MORNING' && it.periodNumber >= 1 && it.periodNumber <= 5) {
        const k = `${it.dayOfWeek}-${it.periodNumber}`;
        const arr = byDayMorning.get(k) ?? [];
        arr.push(it);
        byDayMorning.set(k, arr);
      } else {
        const arr = byDayAfternoon.get(it.dayOfWeek) ?? [];
        arr.push(it);
        byDayAfternoon.set(it.dayOfWeek, arr);
      }
    }

    const FONT = 'Times New Roman';
    const noBorder = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
    const noBorders = { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder };
    const solidThin = { style: BorderStyle.SINGLE, size: 4, color: '000000' };
    const solidMed = { style: BorderStyle.SINGLE, size: 8, color: '000000' };
    const dottedThin = { style: BorderStyle.DOTTED, size: 4, color: '64748B' };

    const makeText = (
      text: string,
      opts?: { bold?: boolean; italic?: boolean; underline?: boolean; size?: number },
    ) =>
      new TextRun({
        text,
        font: FONT,
        size: opts?.size ?? 26, // 13pt chuẩn
        bold: opts?.bold ?? false,
        italics: opts?.italic ?? false,
        underline: opts?.underline ? {} : undefined,
      });

    const makeLines = (
      lines: string[],
      align: (typeof AlignmentType)[keyof typeof AlignmentType],
      size = 26,
      bold = false,
    ) =>
      (lines.length > 0 ? lines : ['']).map(
        (line) =>
          new Paragraph({
            alignment: align,
            spacing: { before: 10, after: 10, line: 220 },
            children: [makeText(line, { size, bold })],
          }),
      );

    // Chiều rộng khả dụng A4 dọc với lề ~10mm (567 twips mỗi bên): 11906 - 1134 = 10772 twips
    const colWidths = [540, 540, 1080, 760, 860, 4292, 2700];

    const tableRows: TableRow[] = [
      new TableRow({
        tableHeader: true,
        children: ['Thứ', 'Tiết', 'Môn', 'Lớp', 'PPCT', 'Tên bài dạy', 'Ghi chú'].map((label, idx) =>
          new TableCell({
            width: { size: colWidths[idx], type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            borders: {
              top: solidMed,
              bottom: solidMed,
              left: idx === 0 ? solidMed : solidThin,
              right: idx === 6 ? solidMed : solidThin,
            },
            margins: { top: 25, bottom: 25, left: 30, right: 30 },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 0, after: 0, line: 220 },
                children: [makeText(label, { bold: true, size: 24 })],
              }),
            ],
          }),
        ),
      }),
    ];

    for (const day of [2, 3, 4, 5, 6, 7]) {
      const afList = (byDayAfternoon.get(day) ?? []).sort((a, b) => a.periodNumber - b.periodNumber);
      const noteBuckets: string[][] = [[], [], [], [], []];

      for (let pIdx = 0; pIdx < 5; pIdx++) {
        const mItems = byDayMorning.get(`${day}-${pIdx + 1}`) ?? [];
        for (const m of mItems) {
          if (m.source === 'MAKEUP') noteBuckets[pIdx].push(`Dạy bù${m.changeReason ? `: ${m.changeReason}` : ''}`);
          else if (m.statusBadge.startsWith('Dạy thay') || m.statusBadge.startsWith('Quản lớp')) {
            noteBuckets[pIdx].push(m.note ? `${m.statusBadge} (${m.note})` : m.statusBadge);
          } else if (m.note && m.changeType !== 'SCHOOL_EXCEPTION' && m.changeType !== 'ABSENCE') {
            noteBuckets[pIdx].push(m.note);
          }
        }
      }
      afList.forEach((af, afIdx) => {
        const tag = af.source === 'MAKEUP' ? 'Dạy bù' : af.changeType === 'SUBSTITUTION' ? 'Dạy thay' : 'Chiều';
        const ppctPart = af.ppctNumber
          ? af.ppctType === 'SPECIALIZED'
            ? ` · CĐ ${af.ppctNumber}`
            : ` · PPCT ${af.ppctNumber}`
          : '';
        const titlePart = af.ppctTitle ? `: ${af.ppctTitle}` : '';
        const reasonPart = af.changeReason ? ` (${af.changeReason})` : '';
        const text = `Chiều T${af.periodNumber} · ${af.className} [${tag}${ppctPart}${titlePart}]${reasonPart}`;
        const freeIdx = noteBuckets.findIndex((b) => b.length === 0);
        noteBuckets[freeIdx >= 0 ? freeIdx : Math.min(4, afIdx)].push(text);
      });

      for (let pIdx = 0; pIdx < 5; pIdx++) {
        const p = pIdx + 1;
        const mItems = byDayMorning.get(`${day}-${p}`) ?? [];
        const isLast = pIdx === 4;
        const bottomBorder = isLast ? solidThin : dottedThin;

        const subjLines = mItems.map((m) => m.subjectName);
        const clsLines = mItems.map((m) => m.className);
        const ppctLines = mItems
          .map((m) => {
            if (
              m.isSpecialMarker ||
              m.changeType === 'ABSENCE' ||
              m.changeType === 'SCHOOL_EXCEPTION' ||
              m.changeType === 'SUPERVISION'
            )
              return '';
            if (m.ppctCapped) return 'Hết';
            if (m.ppctType === 'SPECIALIZED') return m.ppctNumber ? `CĐ ${m.ppctNumber}` : 'CĐ';
            return m.ppctNumber ? String(m.ppctNumber) : '';
          })
          .filter(Boolean);
        const titleLines = mItems
          .map((m) => {
            if (m.changeType === 'SCHOOL_EXCEPTION') return m.changeReason ? `Nghỉ: ${m.changeReason}` : 'Nghỉ lễ';
            if (m.changeType === 'ABSENCE') return m.changeReason ? `Nghỉ dạy (${m.changeReason})` : 'Nghỉ dạy';
            if (m.isSpecialMarker) return `${m.subjectName} (GDĐP/HĐTN)`;
            if (m.ppctCapped) return 'Đã hoàn thành trần PPCT';
            const baseTitle = m.ppctTitle ?? (m.ppctType === 'SPECIALIZED' ? 'Chuyên đề' : '');
            return requestedClassId && !m.isSpecialMarker && m.effectiveTeacherName
              ? `${baseTitle} (${m.effectiveTeacherName})`
              : baseTitle;
          })
          .filter(Boolean);
        const noteLines = noteBuckets[pIdx];

        const cells: TableCell[] = [
          new TableCell({
            width: { size: colWidths[0], type: WidthType.DXA },
            verticalMerge: pIdx === 0 ? VerticalMergeType.RESTART : VerticalMergeType.CONTINUE,
            verticalAlign: VerticalAlign.CENTER,
            borders: {
              top: pIdx === 0 ? solidThin : undefined,
              bottom: solidThin,
              left: solidMed,
              right: solidThin,
            },
            children:
              pIdx === 0
                ? [
                    new Paragraph({
                      alignment: AlignmentType.CENTER,
                      spacing: { before: 0, after: 0, line: 220 },
                      children: [makeText(String(day), { bold: true, size: 24 })],
                    }),
                  ]
                : [new Paragraph({ children: [] })],
          }),
          new TableCell({
            width: { size: colWidths[1], type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            borders: { top: pIdx === 0 ? solidThin : dottedThin, bottom: bottomBorder, left: solidThin, right: solidThin },
            margins: { top: 15, bottom: 15, left: 15, right: 15 },
            children: makeLines([String(p)], AlignmentType.CENTER, 24),
          }),
          new TableCell({
            width: { size: colWidths[2], type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            borders: { top: pIdx === 0 ? solidThin : dottedThin, bottom: bottomBorder, left: solidThin, right: solidThin },
            margins: { top: 15, bottom: 15, left: 25, right: 25 },
            children: makeLines(subjLines, AlignmentType.CENTER, 24),
          }),
          new TableCell({
            width: { size: colWidths[3], type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            borders: { top: pIdx === 0 ? solidThin : dottedThin, bottom: bottomBorder, left: solidThin, right: solidThin },
            margins: { top: 15, bottom: 15, left: 15, right: 15 },
            children: makeLines(clsLines, AlignmentType.CENTER, 24),
          }),
          new TableCell({
            width: { size: colWidths[4], type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            borders: { top: pIdx === 0 ? solidThin : dottedThin, bottom: bottomBorder, left: solidThin, right: solidThin },
            margins: { top: 15, bottom: 15, left: 15, right: 15 },
            children: makeLines(ppctLines, AlignmentType.CENTER, 24),
          }),
          new TableCell({
            width: { size: colWidths[5], type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            borders: { top: pIdx === 0 ? solidThin : dottedThin, bottom: bottomBorder, left: solidThin, right: solidThin },
            margins: { top: 15, bottom: 15, left: 40, right: 30 },
            children: makeLines(titleLines, AlignmentType.LEFT, 24),
          }),
          new TableCell({
            width: { size: colWidths[6], type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            borders: { top: pIdx === 0 ? solidThin : dottedThin, bottom: bottomBorder, left: solidThin, right: solidMed },
            margins: { top: 15, bottom: 15, left: 30, right: 30 },
            children: makeLines(noteLines, AlignmentType.LEFT, 24),
          }),
        ];

        tableRows.push(new TableRow({ children: cells }));
      }
    }

    const groupName = targetTeacher?.subjectGroup?.name ?? headedGroup?.name ?? '';
    const headName = targetTeacher?.subjectGroup?.headTeacher?.fullName ?? (headedGroup ? targetTeacher?.fullName ?? '' : '');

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
              size: 26,
            },
          },
        },
      },
      sections: [
        {
          properties: {
            page: {
              size: { width: 11906, height: 16838 }, // A4 Portrait
              margin: { top: 480, bottom: 480, left: 520, right: 520 },
            },
          },
          children: [
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              borders: noBorders,
              rows: [
                new TableRow({
                  children: [
                    new TableCell({
                      width: { size: 48, type: WidthType.PERCENTAGE },
                      borders: noBorders,
                      children: [
                        new Paragraph({
                          alignment: AlignmentType.CENTER,
                          spacing: { before: 0, after: 15, line: 240 },
                          children: [makeText('SỞ GIÁO DỤC VÀ ĐÀO TẠO ĐẮK LẮK', { size: 26 })],
                        }),
                        new Paragraph({
                          alignment: AlignmentType.CENTER,
                          spacing: { before: 0, after: 0, line: 240 },
                          children: [makeText('TRƯỜNG PTDTNT THPT ĐAM SAN', { bold: true, size: 26 })],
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
                          spacing: { before: 0, after: 15, line: 240 },
                          children: [makeText('CỘNG HOÀ XÃ HỘI CHỦ NGHĨA VIỆT NAM', { bold: true, size: 26 })],
                        }),
                        new Paragraph({
                          alignment: AlignmentType.CENTER,
                          spacing: { before: 0, after: 0, line: 240 },
                          children: [makeText('Độc lập - Tự do - Hạnh phúc', { bold: true, size: 26 })],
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
              spacing: { before: 90, after: 40, line: 240 },
              children: [makeText('LỊCH BÁO GIẢNG', { bold: true, size: 28 })],
            }),
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              borders: noBorders,
              rows: [
                new TableRow({
                  children: [
                    new TableCell({
                      width: { size: 50, type: WidthType.PERCENTAGE },
                      borders: noBorders,
                      children: [
                        new Paragraph({
                          spacing: { before: 0, after: 20, line: 240 },
                          children: [
                            makeText(
                              `TUẦN HỌC THỨ: ${formatWeekDisplay(selectedWeek)}${targetClass ? `   ·   Lớp: ${targetClass.name}` : ''}`,
                              { bold: true, size: 26 },
                            ),
                          ],
                        }),
                      ],
                    }),
                    new TableCell({
                      width: { size: 50, type: WidthType.PERCENTAGE },
                      borders: noBorders,
                      children: [
                        new Paragraph({
                          alignment: AlignmentType.RIGHT,
                          spacing: { before: 0, after: 20, line: 240 },
                          children: [
                            makeText(
                              `Từ ngày: ${fmtDayMonth(selectedWeek.startDate)} đến ngày: ${fmtDate(selectedWeek.endDate)}`,
                              { bold: true, size: 26 },
                            ),
                          ],
                        }),
                      ],
                    }),
                  ],
                }),
                ...(targetTeacher
                  ? [
                      new TableRow({
                        children: [
                          new TableCell({
                            width: { size: 55, type: WidthType.PERCENTAGE },
                            borders: noBorders,
                            children: [
                              new Paragraph({
                                spacing: { before: 0, after: 40, line: 240 },
                                children: [
                                  makeText('Họ và tên giáo viên: ', { size: 26 }),
                                  makeText(targetTeacher.fullName, { bold: true, size: 26 }),
                                ],
                              }),
                            ],
                          }),
                          new TableCell({
                            width: { size: 45, type: WidthType.PERCENTAGE },
                            borders: noBorders,
                            children: [
                              new Paragraph({
                                alignment: AlignmentType.RIGHT,
                                spacing: { before: 0, after: 40, line: 240 },
                                children: [
                                  makeText('Tổ chuyên môn: ', { size: 26 }),
                                  makeText(groupName, { bold: true, size: 26 }),
                                ],
                              }),
                            ],
                          }),
                        ],
                      }),
                    ]
                  : []),
              ],
            }),
            new Table({
              width: { size: 10866, type: WidthType.DXA },
              layout: TableLayoutType.FIXED,
              rows: tableRows,
            }),
            new Paragraph({ spacing: { before: 80, after: 0 }, children: [] }),
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              borders: noBorders,
              rows: [
                new TableRow({
                  children: [
                    new TableCell({
                      width: { size: 50, type: WidthType.PERCENTAGE },
                      borders: noBorders,
                      children: [
                        new Paragraph({
                          alignment: AlignmentType.CENTER,
                          spacing: { before: 0, after: 560, line: 240 },
                          children: [makeText('GIÁO VIÊN', { bold: true, size: 26 })],
                        }),
                        new Paragraph({
                          alignment: AlignmentType.CENTER,
                          spacing: { before: 0, after: 0, line: 240 },
                          children: [makeText(targetTeacher?.fullName ?? '', { bold: true, size: 26 })],
                        }),
                      ],
                    }),
                    new TableCell({
                      width: { size: 50, type: WidthType.PERCENTAGE },
                      borders: noBorders,
                      children: [
                        new Paragraph({
                          alignment: AlignmentType.CENTER,
                          spacing: { before: 0, after: 560, line: 240 },
                          children: [makeText('TỔ TRƯỞNG', { bold: true, size: 26 })],
                        }),
                        new Paragraph({
                          alignment: AlignmentType.CENTER,
                          spacing: { before: 0, after: 0, line: 240 },
                          children: [makeText(targetTeacher ? headName : '', { bold: true, size: 26 })],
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
    const weekPad = String(selectedWeek.weekNumber).padStart(2, '0');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="Lich_Bao_Giang_Tuan_${weekPad}.docx"`);
    res.send(buffer);
  } catch (err) {
    next(err);
  }
});

// Xuất PDF (.pdf) Lịch báo giảng tuần chuẩn mẫu Trường PTDTNT THPT Đam San (1/1 trang A4 dọc)
scheduleRouter.get('/years/:yearId/weekly/export-pdf', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const requestedWeek = req.query.week ? Number(req.query.week) : undefined;
    const requestedTeacherId =
      typeof req.query.teacherId === 'string' && req.query.teacherId ? req.query.teacherId : undefined;
    const requestedClassId =
      typeof req.query.classId === 'string' && req.query.classId ? req.query.classId : undefined;

    const canViewAll = (
      [UserRole.ADMIN, UserRole.PRINCIPAL, UserRole.DEPUTY_PRINCIPAL, UserRole.SUBJECT_HEAD] as UserRole[]
    ).includes(req.user!.role);
    const targetTeacherId = requestedClassId
      ? undefined
      : canViewAll && requestedTeacherId
        ? requestedTeacherId
        : req.user!.id;

    const [weeks, targetTeacher, headedGroup, targetClass] = await Promise.all([
      prisma.academicWeek.findMany({ where: { academicYearId: yearId }, orderBy: { weekNumber: 'asc' } }),
      targetTeacherId
        ? prisma.user.findUnique({
            where: { id: targetTeacherId },
            select: {
              id: true,
              fullName: true,
              subjectGroup: { select: { name: true, headTeacher: { select: { fullName: true } } } },
            },
          })
        : Promise.resolve(null),
      targetTeacherId
        ? prisma.subjectGroup.findFirst({ where: { headTeacherId: targetTeacherId }, select: { name: true } })
        : Promise.resolve(null),
      requestedClassId
        ? prisma.schoolClass.findUnique({ where: { id: requestedClassId }, select: { name: true } })
        : Promise.resolve(null),
    ]);

    if (weeks.length === 0) {
      res.status(400).json({ error: 'Năm học chưa có danh sách tuần học.' });
      return;
    }

    const selectedWeek = selectDefaultSchoolWeek(weeks, requestedWeek);

    const ledger = await buildYearTeachingLedger(yearId, selectedWeek.weekNumber);
    const rawEvents = ledger.eventsByWeek.get(selectedWeek.weekNumber) ?? [];
    const items = rawEvents
      .filter((ev) => {
        if (requestedClassId) return ev.classId === requestedClassId;
        if (ev.isSpecialMarker) return false;
        if (!targetTeacherId) return true;
        return ev.effectiveTeacherId === targetTeacherId || ev.originalTeacherId === targetTeacherId;
      })
      .map((ev) => (ev.isSpecialMarker ? { ...ev, effectiveTeacherId: '', effectiveTeacherName: '' } : ev))
      .sort((a, b) => a.date.localeCompare(b.date) || a.shift.localeCompare(b.shift) || a.periodNumber - b.periodNumber);

    const fmtDate = (d: Date) => {
      const [y, m, day] = isoDate(d).split('-');
      return `${day}/${m}/${y}`;
    };
    const fmtDayMonth = (d: Date) => {
      const [, m, day] = isoDate(d).split('-');
      return `${day}/${m}`;
    };

    const byDayMorning = new Map<string, typeof items>();
    const byDayAfternoon = new Map<number, typeof items>();
    for (const it of items) {
      if (it.shift === 'MORNING' && it.periodNumber >= 1 && it.periodNumber <= 5) {
        const k = `${it.dayOfWeek}-${it.periodNumber}`;
        const arr = byDayMorning.get(k) ?? [];
        arr.push(it);
        byDayMorning.set(k, arr);
      } else {
        const arr = byDayAfternoon.get(it.dayOfWeek) ?? [];
        arr.push(it);
        byDayAfternoon.set(it.dayOfWeek, arr);
      }
    }

    const rowData: { day: number; period: number; cols: string[] }[] = [];
    for (const day of [2, 3, 4, 5, 6, 7]) {
      const afList = (byDayAfternoon.get(day) ?? []).sort((a, b) => a.periodNumber - b.periodNumber);
      const noteBuckets: string[][] = [[], [], [], [], []];
      for (let pIdx = 0; pIdx < 5; pIdx++) {
        const mItems = byDayMorning.get(`${day}-${pIdx + 1}`) ?? [];
        for (const m of mItems) {
          if (m.source === 'MAKEUP') noteBuckets[pIdx].push(`Dạy bù${m.changeReason ? `: ${m.changeReason}` : ''}`);
          else if (m.statusBadge.startsWith('Dạy thay') || m.statusBadge.startsWith('Quản lớp')) {
            noteBuckets[pIdx].push(m.note ? `${m.statusBadge} (${m.note})` : m.statusBadge);
          } else if (m.note && m.changeType !== 'SCHOOL_EXCEPTION' && m.changeType !== 'ABSENCE') {
            noteBuckets[pIdx].push(m.note);
          }
        }
      }
      afList.forEach((af, afIdx) => {
        const tag = af.source === 'MAKEUP' ? 'Dạy bù' : af.changeType === 'SUBSTITUTION' ? 'Dạy thay' : 'Chiều';
        const ppctPart = af.ppctNumber
          ? af.ppctType === 'SPECIALIZED'
            ? ` · CĐ ${af.ppctNumber}`
            : ` · PPCT ${af.ppctNumber}`
          : '';
        const titlePart = af.ppctTitle ? `: ${af.ppctTitle}` : '';
        const reasonPart = af.changeReason ? ` (${af.changeReason})` : '';
        const text = `Chiều T${af.periodNumber} · ${af.className} [${tag}${ppctPart}${titlePart}]${reasonPart}`;
        const freeIdx = noteBuckets.findIndex((b) => b.length === 0);
        noteBuckets[freeIdx >= 0 ? freeIdx : Math.min(4, afIdx)].push(text);
      });

      for (let pIdx = 0; pIdx < 5; pIdx++) {
        const p = pIdx + 1;
        const mItems = byDayMorning.get(`${day}-${p}`) ?? [];
        const subjStr = mItems.map((m) => m.subjectName).join('\n');
        const clsStr = mItems.map((m) => m.className).join('\n');
        const ppctStr = mItems
          .map((m) => {
            if (
              m.isSpecialMarker ||
              m.changeType === 'ABSENCE' ||
              m.changeType === 'SCHOOL_EXCEPTION' ||
              m.changeType === 'SUPERVISION'
            )
              return '';
            if (m.ppctCapped) return 'Hết';
            if (m.ppctType === 'SPECIALIZED') return m.ppctNumber ? `CĐ ${m.ppctNumber}` : 'CĐ';
            return m.ppctNumber ? String(m.ppctNumber) : '';
          })
          .filter(Boolean)
          .join('\n');
        const titleStr = mItems
          .map((m) => {
            if (m.changeType === 'SCHOOL_EXCEPTION') return m.changeReason ? `Nghỉ: ${m.changeReason}` : 'Nghỉ lễ';
            if (m.changeType === 'ABSENCE') return m.changeReason ? `Nghỉ dạy (${m.changeReason})` : 'Nghỉ dạy';
            if (m.isSpecialMarker) return `${m.subjectName} (GDĐP/HĐTN)`;
            if (m.ppctCapped) return 'Đã hoàn thành trần PPCT';
            const baseTitle = m.ppctTitle ?? (m.ppctType === 'SPECIALIZED' ? 'Chuyên đề' : '');
            return requestedClassId && !m.isSpecialMarker && m.effectiveTeacherName
              ? `${baseTitle} (${m.effectiveTeacherName})`
              : baseTitle;
          })
          .filter(Boolean)
          .join('\n');
        rowData.push({ day, period: p, cols: [String(day), String(p), subjStr, clsStr, ppctStr, titleStr, noteBuckets[pIdx].join('\n')] });
      }
    }

    const doc = new PDFDocument({
      size: 'A4',
      layout: 'portrait',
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
    // 7 cột: Thứ, Tiết, Môn, Lớp, PPCT, Tên bài dạy, Ghi chú
    const colFrac = [0.05, 0.05, 0.11, 0.07, 0.08, 0.39, 0.25];
    const colW = colFrac.map((f) => usableW * f);
    const colX: number[] = [];
    colW.reduce((acc, w, i) => {
      colX[i] = acc;
      return acc + w;
    }, marginX);

    const groupName = targetTeacher?.subjectGroup?.name ?? headedGroup?.name ?? '';
    const headName =
      targetTeacher?.subjectGroup?.headTeacher?.fullName ?? (headedGroup ? targetTeacher?.fullName ?? '' : '');

    // Quốc hiệu & Tên trường (đường kẻ ngang tách rời chuẩn NĐ 30/2020)
    const leftBlockW = usableW * 0.48;
    const rightBlockW = usableW * 0.52;
    const schoolText = 'TRƯỜNG PTDTNT THPT ĐAM SAN';
    const mottoText = 'Độc lập - Tự do - Hạnh phúc';
    doc.font(fonts.regular).fontSize(10.5).text('SỞ GIÁO DỤC VÀ ĐÀO TẠO ĐẮK LẮK', marginX, marginTop, {
      width: leftBlockW,
      align: 'center',
    });
    doc.font(fonts.bold).fontSize(10.5).text(schoolText, marginX, marginTop + 13, {
      width: leftBlockW,
      align: 'center',
    });
    const schoolW = doc.widthOfString(schoolText);
    const schoolLineW = schoolW / 3;
    const schoolLineX = marginX + (leftBlockW - schoolLineW) / 2;
    const lineY = marginTop + 13 + 13;
    doc.save().lineWidth(0.75).strokeColor('#000000').moveTo(schoolLineX, lineY).lineTo(schoolLineX + schoolLineW, lineY).stroke().restore();

    doc.font(fonts.bold).fontSize(10.5).text('CỘNG HOÀ XÃ HỘI CHỦ NGHĨA VIỆT NAM', marginX + leftBlockW, marginTop, {
      width: rightBlockW,
      align: 'center',
    });
    doc.font(fonts.bold).fontSize(10.5).text(mottoText, marginX + leftBlockW, marginTop + 13, {
      width: rightBlockW,
      align: 'center',
    });
    const mottoW = doc.widthOfString(mottoText);
    const mottoLineX = marginX + leftBlockW + (rightBlockW - mottoW) / 2;
    doc.save().lineWidth(0.75).strokeColor('#000000').moveTo(mottoLineX, lineY).lineTo(mottoLineX + mottoW, lineY).stroke().restore();

    let y = marginTop + 34;
    doc.font(fonts.bold).fontSize(14).text('LỊCH BÁO GIẢNG', marginX, y, { width: usableW, align: 'center' });
    y += 19;

    doc.font(fonts.bold).fontSize(11).text(
      `TUẦN HỌC THỨ: ${formatWeekDisplay(selectedWeek)}${targetClass ? `  ·  Lớp: ${targetClass.name}` : ''}`,
      marginX,
      y,
      { width: usableW * 0.5, align: 'left' },
    );
    doc.font(fonts.bold).fontSize(11).text(
      `Từ ngày: ${fmtDayMonth(selectedWeek.startDate)} đến ngày: ${fmtDate(selectedWeek.endDate)}`,
      marginX + usableW * 0.5,
      y,
      { width: usableW * 0.5, align: 'right' },
    );
    y += 15;

    if (targetTeacher) {
      doc.font(fonts.regular).fontSize(11).text(`Họ và tên giáo viên: `, marginX, y, { continued: true });
      doc.font(fonts.bold).text(targetTeacher.fullName);
      doc.font(fonts.regular).fontSize(11).text(`Tổ chuyên môn: `, marginX + usableW * 0.55, y, { continued: true });
      doc.font(fonts.bold).text(groupName);
      y += 16;
    }

    // Tự động chọn cỡ chữ & padding vừa khít đúng 1/1 trang A4 dọc
    const sigReserve = 68;
    const maxTableH = pageH - 22 - sigReserve - y;
    let bodyFont = 13;
    let padY = 2.5;
    let headerH = 20;
    let rowHeights: number[] = [];

    const measureHeights = (fSize: number, pY: number) => {
      doc.font(fonts.regular).fontSize(fSize);
      const minH = fSize + pY * 2 + 2;
      return rowData.map((r) => {
        let h = minH;
        for (let c = 1; c < 7; c++) {
          const text = r.cols[c] || '';
          if (!text) continue;
          const th = doc.heightOfString(text, { width: colW[c] - 5, lineGap: 0.5 }) + pY * 2 + 1;
          if (th > h) h = th;
        }
        return h;
      });
    };

    for (const candidate of [13, 12, 11, 10.5, 10, 9.5, 9, 8.5, 8]) {
      bodyFont = candidate;
      padY = candidate >= 11 ? 2.2 : candidate >= 9.5 ? 1.6 : 1.1;
      headerH = Math.max(16, candidate + 6);
      rowHeights = measureHeights(bodyFont, padY);
      const totalH = headerH + rowHeights.reduce((a, b) => a + b, 0);
      if (totalH <= maxTableH) break;
    }

    // Vẽ tiêu đề bảng
    const headers = ['Thứ', 'Tiết', 'Môn', 'Lớp', 'PPCT', 'Tên bài dạy', 'Ghi chú'];
    doc.rect(marginX, y, usableW, headerH).fillAndStroke('#F1F5F9', '#000000');
    doc.fillColor('#000000').font(fonts.bold).fontSize(Math.min(11, bodyFont));
    headers.forEach((h, i) => {
      if (i > 0) {
        doc.moveTo(colX[i], y).lineTo(colX[i], y + headerH).strokeColor('#000000').lineWidth(0.5).stroke();
      }
      doc.text(h, colX[i] + 1, y + (headerH - doc.currentLineHeight()) / 2, {
        width: colW[i] - 2,
        align: 'center',
      });
    });
    y += headerH;

    // Vẽ 30 hàng (gộp dọc cột Thứ theo 5 tiết)
    let rowIdx = 0;
    for (const day of [2, 3, 4, 5, 6, 7]) {
      const blockStartY = y;
      let blockH = 0;
      for (let pIdx = 0; pIdx < 5; pIdx++) {
        const rh = rowHeights[rowIdx];
        const r = rowData[rowIdx];
        blockH += rh;
        const isLast = pIdx === 4;

        // Kẻ ngang dưới từng dòng (chỉ từ cột 1..6)
        doc
          .moveTo(colX[1], y + rh)
          .lineTo(marginX + usableW, y + rh)
          .strokeColor(isLast ? '#000000' : '#64748B')
          .lineWidth(isLast ? 0.7 : 0.35)
          .stroke();

        // Kẻ dọc
        for (let c = 1; c < 7; c++) {
          doc.moveTo(colX[c], y).lineTo(colX[c], y + rh).strokeColor('#000000').lineWidth(0.5).stroke();
        }
        doc.moveTo(marginX + usableW, y).lineTo(marginX + usableW, y + rh).strokeColor('#000000').lineWidth(0.8).stroke();

        doc.font(fonts.regular).fontSize(bodyFont).fillColor('#000000');
        for (let c = 1; c < 7; c++) {
          const text = r.cols[c];
          if (!text) continue;
          const align = c <= 4 ? 'center' : 'left';
          const textH = doc.heightOfString(text, { width: colW[c] - 5, lineGap: 0.5 });
          const textY = y + Math.max(padY, (rh - textH) / 2);
          doc.text(text, colX[c] + 2.5, textY, {
            width: colW[c] - 5,
            align,
            lineGap: 0.5,
          });
        }

        y += rh;
        rowIdx++;
      }

      // Ô cột Thứ gộp dọc 5 dòng
      doc.moveTo(colX[0], blockStartY).lineTo(colX[0], y).strokeColor('#000000').lineWidth(0.8).stroke();
      doc.moveTo(colX[0], y).lineTo(colX[1], y).strokeColor('#000000').lineWidth(0.7).stroke();
      doc.font(fonts.bold).fontSize(Math.min(12, bodyFont + 0.5)).fillColor('#000000');
      doc.text(String(day), colX[0], blockStartY + (blockH - doc.currentLineHeight()) / 2, {
        width: colW[0],
        align: 'center',
      });
    }

    // Khối chữ ký 2 cột
    const sigY = Math.min(pageH - 64, y + 12);
    doc.font(fonts.bold).fontSize(11).text('GIÁO VIÊN', marginX, sigY, { width: usableW * 0.5, align: 'center' });
    doc.font(fonts.bold).fontSize(11).text('TỔ TRƯỞNG', marginX + usableW * 0.5, sigY, {
      width: usableW * 0.5,
      align: 'center',
    });
    if (targetTeacher) {
      doc.font(fonts.bold).fontSize(11).text(targetTeacher.fullName, marginX, sigY + 40, {
        width: usableW * 0.5,
        align: 'center',
      });
      doc.font(fonts.bold).fontSize(11).text(headName, marginX + usableW * 0.5, sigY + 40, {
        width: usableW * 0.5,
        align: 'center',
      });
    }

    doc.end();
    const pdfBuffer = await finished;
    const weekPad = String(selectedWeek.weekNumber).padStart(2, '0');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Lich_Bao_Giang_Tuan_${weekPad}.pdf"`);
    res.send(pdfBuffer);
  } catch (err) {
    next(err);
  }
});
