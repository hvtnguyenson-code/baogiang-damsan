import { Router } from 'express';
import ExcelJS from 'exceljs';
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
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { requireAuth } from '../middleware/auth';
import { buildYearTeachingLedger, isoDate } from '../lib/teaching-engine';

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
        items: [],
        classes,
        teachers,
        activeVersion: null,
        teacherInfo,
        noWeeks: true,
        canViewAll,
      });
      return;
    }

    const todayStr = isoDate(new Date());
    const selectedWeek =
      weeks.find((w) => w.weekNumber === requestedWeek) ??
      weeks.find((w) => isoDate(w.startDate) <= todayStr && todayStr <= isoDate(w.endDate)) ??
      weeks[0];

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
      }))
      .sort((a, b) => a.date.localeCompare(b.date) || a.shift.localeCompare(b.shift) || a.periodNumber - b.periodNumber);

    res.json({
      weeks,
      selectedWeek,
      activeVersion,
      teacherInfo,
      noWeeks: false,
      items,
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

    const todayStr = isoDate(new Date());
    const selectedWeek =
      weeks.find((w) => w.weekNumber === requestedWeek) ??
      weeks.find((w) => isoDate(w.startDate) <= todayStr && todayStr <= isoDate(w.endDate)) ??
      weeks[0];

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

    const baseFont = { name: 'Times New Roman', size: 12 };

    // Quốc hiệu & Tên trường
    ws.mergeCells('A1:D1');
    ws.getCell('A1').value = 'SỞ GIÁO DỤC VÀ ĐÀO TẠO ĐẮK LẮK';
    ws.getCell('A1').font = { ...baseFont, size: 12 };
    ws.getCell('A1').alignment = { horizontal: 'center' };

    ws.mergeCells('E1:G1');
    ws.getCell('E1').value = 'CỘNG HOÀ XÃ HỘI CHỦ NGHĨA VIỆT NAM';
    ws.getCell('E1').font = { ...baseFont, size: 12, bold: true };
    ws.getCell('E1').alignment = { horizontal: 'center' };

    ws.mergeCells('A2:D2');
    ws.getCell('A2').value = 'TRƯỜNG PTDTNT THPT ĐAM SAN';
    ws.getCell('A2').font = { ...baseFont, size: 12, bold: true, underline: true };
    ws.getCell('A2').alignment = { horizontal: 'center' };

    ws.mergeCells('E2:G2');
    ws.getCell('E2').value = 'Độc lập - Tự do - Hạnh phúc';
    ws.getCell('E2').font = { ...baseFont, size: 11, bold: true, underline: true };
    ws.getCell('E2').alignment = { horizontal: 'center' };

    ws.mergeCells('A4:G4');
    ws.getCell('A4').value = 'LỊCH BÁO GIẢNG';
    ws.getCell('A4').font = { ...baseFont, size: 15, bold: true };
    ws.getCell('A4').alignment = { horizontal: 'center' };

    ws.mergeCells('A5:C5');
    ws.getCell('A5').value = `TUẦN HỌC THỨ: ${selectedWeek.weekNumber}${targetClass ? `  ·  Lớp ${targetClass.name}` : ''}`;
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

    const todayStr = isoDate(new Date());
    const selectedWeek =
      weeks.find((w) => w.weekNumber === requestedWeek) ??
      weeks.find((w) => isoDate(w.startDate) <= todayStr && todayStr <= isoDate(w.endDate)) ??
      weeks[0];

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
        size: opts?.size ?? 22,
        bold: opts?.bold ?? false,
        italics: opts?.italic ?? false,
        underline: opts?.underline ? {} : undefined,
      });

    const makeLines = (
      lines: string[],
      align: (typeof AlignmentType)[keyof typeof AlignmentType],
      size = 20,
      bold = false,
    ) =>
      (lines.length > 0 ? lines : ['']).map(
        (line) =>
          new Paragraph({
            alignment: align,
            spacing: { before: 15, after: 15, line: 220 },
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
            margins: { top: 40, bottom: 40, left: 40, right: 40 },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 0, after: 0 },
                children: [makeText(label, { bold: true, size: 22 })],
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
                      spacing: { before: 0, after: 0 },
                      children: [makeText(String(day), { bold: true, size: 22 })],
                    }),
                  ]
                : [new Paragraph({ children: [] })],
          }),
          new TableCell({
            width: { size: colWidths[1], type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            borders: { top: pIdx === 0 ? solidThin : dottedThin, bottom: bottomBorder, left: solidThin, right: solidThin },
            margins: { top: 20, bottom: 20, left: 20, right: 20 },
            children: makeLines([String(p)], AlignmentType.CENTER, 20),
          }),
          new TableCell({
            width: { size: colWidths[2], type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            borders: { top: pIdx === 0 ? solidThin : dottedThin, bottom: bottomBorder, left: solidThin, right: solidThin },
            margins: { top: 20, bottom: 20, left: 30, right: 30 },
            children: makeLines(subjLines, AlignmentType.CENTER, 20),
          }),
          new TableCell({
            width: { size: colWidths[3], type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            borders: { top: pIdx === 0 ? solidThin : dottedThin, bottom: bottomBorder, left: solidThin, right: solidThin },
            margins: { top: 20, bottom: 20, left: 20, right: 20 },
            children: makeLines(clsLines, AlignmentType.CENTER, 20),
          }),
          new TableCell({
            width: { size: colWidths[4], type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            borders: { top: pIdx === 0 ? solidThin : dottedThin, bottom: bottomBorder, left: solidThin, right: solidThin },
            margins: { top: 20, bottom: 20, left: 20, right: 20 },
            children: makeLines(ppctLines, AlignmentType.CENTER, 20),
          }),
          new TableCell({
            width: { size: colWidths[5], type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            borders: { top: pIdx === 0 ? solidThin : dottedThin, bottom: bottomBorder, left: solidThin, right: solidThin },
            margins: { top: 20, bottom: 20, left: 50, right: 40 },
            children: makeLines(titleLines, AlignmentType.LEFT, 20),
          }),
          new TableCell({
            width: { size: colWidths[6], type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            borders: { top: pIdx === 0 ? solidThin : dottedThin, bottom: bottomBorder, left: solidThin, right: solidMed },
            margins: { top: 20, bottom: 20, left: 40, right: 40 },
            children: makeLines(noteLines, AlignmentType.LEFT, 19),
          }),
        ];

        tableRows.push(new TableRow({ children: cells }));
      }
    }

    const groupName = targetTeacher?.subjectGroup?.name ?? headedGroup?.name ?? '';
    const headName = targetTeacher?.subjectGroup?.headTeacher?.fullName ?? (headedGroup ? targetTeacher?.fullName ?? '' : '');

    const doc = new Document({
      sections: [
        {
          properties: {
            page: {
              size: { width: 11906, height: 16838 }, // A4 Portrait
              margin: { top: 567, bottom: 567, left: 567, right: 567 },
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
                          spacing: { before: 0, after: 20 },
                          children: [makeText('SỞ GIÁO DỤC VÀ ĐÀO TẠO ĐẮK LẮK', { size: 21 })],
                        }),
                        new Paragraph({
                          alignment: AlignmentType.CENTER,
                          spacing: { before: 0, after: 0 },
                          children: [makeText('TRƯỜNG PTDTNT THPT ĐAM SAN', { bold: true, underline: true, size: 21 })],
                        }),
                      ],
                    }),
                    new TableCell({
                      width: { size: 52, type: WidthType.PERCENTAGE },
                      borders: noBorders,
                      children: [
                        new Paragraph({
                          alignment: AlignmentType.CENTER,
                          spacing: { before: 0, after: 20 },
                          children: [makeText('CỘNG HOÀ XÃ HỘI CHỦ NGHĨA VIỆT NAM', { bold: true, size: 21 })],
                        }),
                        new Paragraph({
                          alignment: AlignmentType.CENTER,
                          spacing: { before: 0, after: 0 },
                          children: [makeText('Độc lập - Tự do - Hạnh phúc', { bold: true, underline: true, size: 21 })],
                        }),
                      ],
                    }),
                  ],
                }),
              ],
            }),
            new Paragraph({
              alignment: AlignmentType.CENTER,
              spacing: { before: 140, after: 80 },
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
                          spacing: { before: 0, after: 30 },
                          children: [
                            makeText(
                              `TUẦN HỌC THỨ: ${selectedWeek.weekNumber}${targetClass ? `   ·   Lớp: ${targetClass.name}` : ''}`,
                              { bold: true, size: 22 },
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
                          spacing: { before: 0, after: 30 },
                          children: [
                            makeText(
                              `Từ ngày: ${fmtDayMonth(selectedWeek.startDate)} đến ngày: ${fmtDate(selectedWeek.endDate)}`,
                              { bold: true, size: 22 },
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
                                spacing: { before: 0, after: 60 },
                                children: [
                                  makeText('Họ và tên giáo viên: ', { size: 22 }),
                                  makeText(targetTeacher.fullName, { bold: true, size: 22 }),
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
                                spacing: { before: 0, after: 60 },
                                children: [
                                  makeText('Tổ chuyên môn: ', { size: 22 }),
                                  makeText(groupName, { bold: true, size: 22 }),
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
              width: { size: 10772, type: WidthType.DXA },
              layout: TableLayoutType.FIXED,
              rows: tableRows,
            }),
            new Paragraph({ spacing: { before: 120, after: 0 }, children: [] }),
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
                          spacing: { before: 0, after: 640 },
                          children: [makeText('GIÁO VIÊN', { bold: true, size: 22 })],
                        }),
                        new Paragraph({
                          alignment: AlignmentType.CENTER,
                          spacing: { before: 0, after: 0 },
                          children: [makeText(targetTeacher?.fullName ?? '', { bold: true, size: 22 })],
                        }),
                      ],
                    }),
                    new TableCell({
                      width: { size: 50, type: WidthType.PERCENTAGE },
                      borders: noBorders,
                      children: [
                        new Paragraph({
                          alignment: AlignmentType.CENTER,
                          spacing: { before: 0, after: 640 },
                          children: [makeText('TỔ TRƯỞNG', { bold: true, size: 22 })],
                        }),
                        new Paragraph({
                          alignment: AlignmentType.CENTER,
                          spacing: { before: 0, after: 0 },
                          children: [makeText(targetTeacher ? headName : '', { bold: true, size: 22 })],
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
