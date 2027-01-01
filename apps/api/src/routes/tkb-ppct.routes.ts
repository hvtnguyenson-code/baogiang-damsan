import { Router } from 'express';
import { PpctType, SessionShift, UserRole } from '@prisma/client';
import ExcelJS from 'exceljs';
import multer from 'multer';
import { prisma } from '../lib/prisma';
import { recordAudit } from '../lib/audit';
import { requireAuth, requireRoles } from '../middleware/auth';
import { getSpecializedOverrides } from '../lib/teaching-engine';
import { formatVnDateDisplay, todayVnIso } from '../lib/vn-time';

export const tkbPpctRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

tkbPpctRouter.use(requireAuth, requireRoles(UserRole.DEPUTY_PRINCIPAL, UserRole.ADMIN));

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function cleanTeacherName(value: string): string {
  return normalizeText(value.replace(/\s*\([^)]*\)\s*/g, ' '));
}

function compactKey(value: string): string {
  return cleanTeacherName(value).replace(/[^a-z0-9]/g, '');
}

function cellText(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object' && 'text' in (val as Record<string, unknown>)) {
    return String((val as { text: unknown }).text ?? '').trim();
  }
  if (typeof val === 'object' && 'result' in (val as Record<string, unknown>)) {
    return String((val as { result: unknown }).result ?? '').trim();
  }
  return String(val).trim();
}

// ============================================================================
// 1. TẢI FILE EXCEL MẪU TKB & PPCT CHUẨN ĐAM SAN V1
// ============================================================================

tkbPpctRouter.get('/templates/tkb', async (_req, res, next) => {
  try {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('TKB_Chuan');
    ws.addRow(['Thứ (2-7)', 'Buổi (Sáng/Chiều)', 'Tiết (1-5)', 'Lớp', 'Môn học', 'Giáo viên (Họ tên hoặc username)']);
    ws.addRow([2, 'Sáng', 1, '10A1', 'Địa lí', 'gv.diali']);
    ws.addRow([2, 'Sáng', 2, '10A1', 'Địa lí', 'gv.diali']);
    ws.addRow([3, 'Chiều', 1, '10A1', 'GDĐP', 'gv.diali']);
    ws.getRow(1).font = { bold: true };
    ws.columns.forEach((col) => {
      col.width = 24;
    });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="mau-tkb-damsan.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    next(err);
  }
});

tkbPpctRouter.get('/templates/ppct', async (_req, res, next) => {
  try {
    const wb = new ExcelJS.Workbook();

    const infoWs = wb.addWorksheet('THONG_TIN');
    infoWs.addRow(['MẪU PHÂN PHỐI CHƯƠNG TRÌNH CHUẨN — TRƯỜNG PTDTNT THPT ĐAM SAN']);
    infoWs.addRow([]);
    infoWs.addRow(['Trường thông tin', 'Giá trị nhập']);
    infoWs.addRow(['Môn học *', 'Địa lí']);
    infoWs.addRow(['Năm học *', '2026-2027']);
    infoWs.addRow(['Phiên bản mẫu', 'PPCT_V1']);
    infoWs.getRow(1).font = { bold: true };
    infoWs.getRow(3).font = { bold: true };
    infoWs.getColumn(1).width = 24;
    infoWs.getColumn(2).width = 30;

    const coreWs = wb.addWorksheet('PPCT');
    coreWs.addRow([
      'Khối lớp *',
      'Loại nội dung',
      'Bài / Chủ đề',
      'Tên bài / Nội dung *',
      'Số tiết *',
      'Tuần bắt đầu dự kiến *',
      'Tuần kết thúc dự kiến *',
    ]);
    coreWs.addRow([10, 'Bài học', 'Bài 1', 'Môn Địa lí với định hướng nghề nghiệp', 2, 1, 1]);
    coreWs.addRow([10, 'Bài học', 'Bài 2', 'Sử dụng bản đồ', 3, 2, 3]);
    coreWs.getRow(1).font = { bold: true };
    coreWs.columns.forEach((c) => {
      c.width = 24;
    });

    const specWs = wb.addWorksheet('CHUYEN_DE');
    specWs.addRow([
      'Khối lớp *',
      'Chuyên đề số *',
      'Tên chuyên đề *',
      'Số tiết *',
      'Tuần bắt đầu dự kiến *',
      'Tuần kết thúc dự kiến *',
    ]);
    specWs.addRow([10, 'Chuyên đề 1', 'Biến đổi khí hậu', 10, 1, 10]);
    specWs.getRow(1).font = { bold: true };
    specWs.columns.forEach((c) => {
      c.width = 24;
    });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Mau_PPCT_Chuan_He_Thong_Dam_San_V1.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// 2. XEM CÁC PHIÊN BẢN TKB HIỆN CÓ
// ============================================================================

tkbPpctRouter.get('/years/:yearId/timetable', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const versions = await prisma.timetableVersion.findMany({
      where: { academicYearId: yearId },
      orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
      include: { _count: { select: { entries: true } } },
    });

    const activeVersion = versions.find((v) => v.isActive) ?? versions[0] ?? null;
    const rawEntries = activeVersion
      ? await prisma.timetableEntry.findMany({
          where: { timetableVersionId: activeVersion.id },
          include: {
            class: { select: { id: true, name: true, gradeLevel: true } },
            subject: { select: { id: true, name: true, shortName: true } },
            teacher: { select: { id: true, fullName: true, username: true } },
            timeSlot: { select: { id: true, dayOfWeek: true, shift: true, periodNumber: true, startTime: true, endTime: true } },
          },
          orderBy: [
            { class: { name: 'asc' } },
            { timeSlot: { dayOfWeek: 'asc' } },
            { timeSlot: { shift: 'asc' } },
            { timeSlot: { periodNumber: 'asc' } },
          ],
        })
      : [];

    // Ẩn hoàn toàn thông tin GVCN khỏi các ô GDĐP / HĐTN-HN (placeholder theo kế hoạch tuần)
    const entries = rawEntries.map((entry) => ({
      ...entry,
      teacher: entry.isSpecialMarker ? null : entry.teacher,
    }));

    res.json({ versions, activeVersion, entries });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// 3. BỘ ĐỌC TKB 4 SHEET ĐAM SAN ĐỐI CHIẾU 2 CHIỀU (LỚP <-> GIÁO VIÊN) + TỰ ĐỒNG BỘ PHÂN CÔNG
// ============================================================================

interface ParsedTkbRow {
  rowRef: string;
  dayOfWeek: number;
  shift: SessionShift;
  periodNumber: number;
  classId: string;
  className: string;
  subjectId: string;
  subjectName: string;
  teacherId: string;
  teacherName: string;
  timeSlotId: string;
  isSpecialMarker: boolean;
}

const SPECIAL_NON_PEER_CODES = new Set(['cc', 'chao co', 'gddp', 'tn-hn', 'hdtn', 'hdtn-hn', 'shl']);

function buildTeacherIndexFromSheet(
  ws: ExcelJS.Worksheet | undefined,
  shift: SessionShift,
  classMap: Map<string, { id: string; name: string }>,
): Map<string, string[]> {
  // Key: `${shift}:D${day}:P${period}:${classId}` -> danh sách tên GV đọc từ cột A của sheet TKB-GV
  const result = new Map<string, string[]>();
  if (!ws) return result;

  // Tìm dòng chứa số tiết (1, 2, 3, 4, 5 lặp lại cho Thứ 2..7)
  let periodHeaderRow = 7;
  for (let r = 4; r <= Math.min(10, ws.rowCount); r++) {
    let onesCount = 0;
    ws.getRow(r).eachCell((cell) => {
      if (cellText(cell.value) === '1') onesCount++;
    });
    if (onesCount >= 4) {
      periodHeaderRow = r;
      break;
    }
  }

  // Ánh xạ cột -> (dayOfWeek, periodNumber)
  const colToDayPeriod = new Map<number, { dayOfWeek: number; periodNumber: number }>();
  let currentDay = 2;
  let lastPeriod = 0;
  const pRow = ws.getRow(periodHeaderRow);
  const dRow = ws.getRow(Math.max(1, periodHeaderRow - 1));

  for (let c = 2; c <= ws.columnCount; c++) {
    const dRaw = normalizeText(cellText(dRow.getCell(c).value));
    const dMatch = dRaw.match(/thu\s*(\d)|^(\d)$/);
    if (dMatch) {
      const parsedDay = Number(dMatch[1] ?? dMatch[2]);
      if (parsedDay >= 2 && parsedDay <= 7) currentDay = parsedDay;
    }

    const pRaw = cellText(pRow.getCell(c).value);
    const pNum = Number(pRaw.replace(/\D/g, ''));
    if (pNum >= 1 && pNum <= 5) {
      if (pNum === 1 && lastPeriod >= 4 && !dMatch) {
        currentDay = Math.min(7, currentDay + 1);
      }
      colToDayPeriod.set(c, { dayOfWeek: currentDay, periodNumber: pNum });
      lastPeriod = pNum;
    }
  }

  // Quét từng dòng giáo viên
  for (let r = periodHeaderRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const teacherName = cellText(row.getCell(1).value);
    if (!teacherName) continue;

    colToDayPeriod.forEach(({ dayOfWeek, periodNumber }, colNum) => {
      const classRaw = cellText(row.getCell(colNum).value);
      if (!classRaw) return;
      const cls = classMap.get(normalizeText(classRaw));
      if (!cls) return;
      const key = `${shift}:D${dayOfWeek}:P${periodNumber}:${cls.id}`;
      const list = result.get(key) ?? [];
      list.push(teacherName);
      result.set(key, list);
    });
  }

  return result;
}

async function parseTkbWorkbook(yearId: string, buffer: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);

  const [classes, subjects, users, timeSlots, existingAssignments] = await Promise.all([
    prisma.schoolClass.findMany({ where: { academicYearId: yearId } }),
    prisma.subject.findMany({ where: { isActive: true } }),
    prisma.user.findMany({ where: { isActive: true } }),
    prisma.timeSlot.findMany({ where: { isActive: true } }),
    prisma.teachingAssignment.findMany({
      where: { academicYearId: yearId },
      select: { classId: true, subjectId: true, teacherId: true },
    }),
  ]);

  const userById = new Map(users.map((u) => [u.id, u]));
  // Map (classId:subjectId) -> danh sách teacherId đã được phân công giảng dạy (dự phòng khi tên trên sheet GV khác chính tả hoặc cho GDĐP/TN-HN)
  const assignmentTeacherMap = new Map<string, string[]>();
  existingAssignments.forEach((a) => {
    const k = `${a.classId}:${a.subjectId}`;
    const list = assignmentTeacherMap.get(k) ?? [];
    if (!list.includes(a.teacherId)) list.push(a.teacherId);
    assignmentTeacherMap.set(k, list);
  });

  const classMap = new Map(classes.map((c) => [normalizeText(c.name), c]));
  const subjectMap = new Map<string, typeof subjects[0]>();
  subjects.forEach((s) => {
    subjectMap.set(normalizeText(s.name), s);
    subjectMap.set(normalizeText(s.code), s);
    if (s.shortName) subjectMap.set(normalizeText(s.shortName), s);
  });
  const SUBJECT_ALIASES: Record<string, string[]> = {
    to: ['toan', 'toan hoc', 'to'],
    li: ['vat li', 'vat ly', 'li', 'ly'],
    ho: ['hoa hoc', 'hoa', 'ho'],
    si: ['sinh hoc', 'sinh', 'si'],
    ti: ['tin hoc', 'tin', 'ti'],
    cncn: ['cong nghe cong nghiep', 'cn cong nghiep', 'cn cn', 'cncn', 'cong_nghe_cn'],
    cnnn: ['cong nghe nong nghiep', 'cn nong nghiep', 'cn nn', 'cnnn', 'cong_nghe_nn'],
    cn: ['cong nghe', 'cn', 'cong nghe cong nghiep', 'cong nghe nong nghiep'],
    va: ['ngu van', 'van', 'va'],
    su: ['lich su', 'su'],
    di: ['dia li', 'dia ly', 'dia', 'di'],
    cd: ['gdkt & pl', 'gdkt pl', 'gdktpl', 'gdcd', 'cong dan', 'cd'],
    nn: ['tieng anh', 'ngoai ngu', 'anh', 'nn'],
    td: ['gdtc', 'the duc', 'giao duc the chat', 'td'],
    qp: ['gdqp & an', 'gdqp an', 'gdqp', 'quoc phong', 'qp'],
    sh: ['sinh hoat lop', 'shl', 'sh'],
    gddp: ['giao duc dia phuong', 'gddp'],
    'tn-hn': ['hdtn - huong nghiep', 'hdtn-hn', 'hdtn', 'tn-hn'],
  };
  Object.entries(SUBJECT_ALIASES).forEach(([codeKey, aliases]) => {
    const matched = subjects.find((s) => {
      const nName = normalizeText(s.name);
      const nCode = normalizeText(s.code);
      const nShort = s.shortName ? normalizeText(s.shortName) : '';
      return aliases.includes(nName) || aliases.includes(nCode) || aliases.includes(nShort);
    });
    if (matched) {
      subjectMap.set(codeKey, matched);
      aliases.forEach((a) => {
        if (!subjectMap.has(a)) subjectMap.set(a, matched);
      });
    }
  });

  const userMap = new Map<string, typeof users[0]>();
  const compactUserMap = new Map<string, typeof users[0]>();
  const lastNameBuckets = new Map<string, typeof users>();
  users.forEach((u) => {
    const cleaned = cleanTeacherName(u.fullName);
    userMap.set(normalizeText(u.fullName), u);
    userMap.set(cleaned, u);
    userMap.set(normalizeText(u.username), u);
    const ck = compactKey(u.fullName);
    if (ck) compactUserMap.set(ck, u);
    const parts = cleaned.split(' ').filter(Boolean);
    const last = parts[parts.length - 1];
    if (last) {
      const bucket = lastNameBuckets.get(last) ?? [];
      bucket.push(u);
      lastNameBuckets.set(last, bucket);
    }
  });
  // Chỉ dùng tên riêng (1 từ cuối) khi duy nhất 1 giáo viên có tên đó
  lastNameBuckets.forEach((list, lastName) => {
    if (list.length === 1 && !userMap.has(lastName)) {
      userMap.set(lastName, list[0]);
    }
  });

  const findUser = (rawName: string | undefined): typeof users[0] | undefined => {
    if (!rawName) return undefined;
    const direct = userMap.get(normalizeText(rawName)) ?? userMap.get(cleanTeacherName(rawName));
    if (direct) return direct;
    const ck = compactKey(rawName);
    return ck ? compactUserMap.get(ck) : undefined;
  };

  const slotMap = new Map(timeSlots.map((t) => [`${t.dayOfWeek}-${t.shift}-${t.periodNumber}`, t]));

  const validRows: ParsedTkbRow[] = [];
  const warnings: string[] = [];
  const missingSubjectCounts = new Map<string, number>();
  const missingTeacherCounts = new Map<string, number>();
  const missingSpecialTeacherClasses = new Set<string>();
  const derivedTeacherCodes = new Map<string, string>(); // teacherCode -> teacher fullName

  const classSheets = wb.worksheets.filter((s) => normalizeText(s.name).includes('theo lop'));
  const morningTeacherWs = wb.worksheets.find((s) => {
    const n = normalizeText(s.name);
    return n.includes('gv') && n.includes('sang');
  });
  const afternoonTeacherWs = wb.worksheets.find((s) => {
    const n = normalizeText(s.name);
    return n.includes('gv') && n.includes('chieu');
  });

  if (classSheets.length > 0) {
    // Đối chiếu 2 chiều: lập chỉ mục từ 2 sheet TKB-GV-SANG & TKB-GV-CHIỀU
    const teacherSlotIndex = new Map<string, string[]>();
    buildTeacherIndexFromSheet(morningTeacherWs, SessionShift.MORNING, classMap).forEach((v, k) => teacherSlotIndex.set(k, v));
    buildTeacherIndexFromSheet(afternoonTeacherWs, SessionShift.AFTERNOON, classMap).forEach((v, k) => teacherSlotIndex.set(k, v));

    for (const ws of classSheets) {
      const isAfternoon = normalizeText(ws.name).includes('chieu');
      const shift: SessionShift = isAfternoon ? SessionShift.AFTERNOON : SessionShift.MORNING;

      let headerRowIdx = -1;
      const colToClass = new Map<number, typeof classes[0]>();
      for (let r = 1; r <= Math.min(12, ws.rowCount); r++) {
        const row = ws.getRow(r);
        let matchedCount = 0;
        row.eachCell((cell, colNum) => {
          const c = classMap.get(normalizeText(cellText(cell.value)));
          if (c) matchedCount++;
          void colNum;
        });
        if (matchedCount >= 2) {
          headerRowIdx = r;
          row.eachCell((cell, colNum) => {
            const c = classMap.get(normalizeText(cellText(cell.value)));
            if (c) colToClass.set(colNum, c);
          });
          break;
        }
      }

      if (headerRowIdx < 0) {
        warnings.push(`Sheet "${ws.name}": không nhận diện được dòng tiêu đề tên lớp.`);
        continue;
      }

      let currentDay = 2;
      for (let r = headerRowIdx + 1; r <= ws.rowCount; r++) {
        const row = ws.getRow(r);
        const c1 = normalizeText(cellText(row.getCell(1).value));
        const c2 = normalizeText(cellText(row.getCell(2).value));

        const dayMatch = c1.match(/(\d)/);
        if (dayMatch) {
          const d = Number(dayMatch[1]);
          if (d >= 2 && d <= 7) currentDay = d;
        }
        const periodMatch = c2.match(/(\d)/);
        if (!periodMatch) continue;
        const periodNumber = Number(periodMatch[1]);
        const slot = slotMap.get(`${currentDay}-${shift}-${periodNumber}`);
        if (!slot) continue;

        colToClass.forEach((cls, colNum) => {
          const raw = cellText(row.getCell(colNum).value);
          if (!raw) return;

          const normRaw = normalizeText(raw);
          // 1. Các ô đặc thù không gắn giáo viên (CC, GDĐP, TN-HN)
          if (SPECIAL_NON_PEER_CODES.has(normRaw)) {
            if (normRaw === 'cc' || normRaw === 'chao co') {
              // Tiết Chào cờ toàn trường không đưa vào sổ báo giảng cá nhân
              return;
            }
            const specialSubj =
              subjectMap.get(normRaw) ??
              subjects.find((s) => normalizeText(s.name).includes(normRaw) || normalizeText(s.code).includes(normRaw));
            if (specialSubj) {
              const assignedIds = assignmentTeacherMap.get(`${cls.id}:${specialSubj.id}`) ?? [];
              const assignedTeacher = assignedIds.length >= 1 ? userById.get(assignedIds[0]) : undefined;
              const hr = cls.homeroomTeacherId ? userById.get(cls.homeroomTeacherId) : undefined;
              const resolvedTeacher = assignedTeacher ?? hr;
              if (resolvedTeacher) {
                validRows.push({
                  rowRef: `${ws.name}#${r}`,
                  dayOfWeek: currentDay,
                  shift,
                  periodNumber,
                  classId: cls.id,
                  className: cls.name,
                  subjectId: specialSubj.id,
                  subjectName: specialSubj.name,
                  teacherId: resolvedTeacher.id,
                  teacherName: resolvedTeacher.fullName,
                  timeSlotId: slot.id,
                  isSpecialMarker: true,
                });
              } else {
                missingSpecialTeacherClasses.add(`${cls.name} (${raw})`);
              }
            } else {
              missingSubjectCounts.set(raw, (missingSubjectCounts.get(raw) ?? 0) + 1);
            }
            return;
          }

          // 2. Định dạng chuẩn Đam San: <MãMôn>-<MãGV> (tách tại dấu gạch ngang cuối cùng)
          const lastDash = raw.lastIndexOf('-');
          let subjCode = '';
          let teacherCode = '';
          if (lastDash > 0 && lastDash < raw.length - 1) {
            subjCode = raw.slice(0, lastDash).trim();
            teacherCode = raw.slice(lastDash + 1).trim();
          } else {
            const parts = raw.split(/\n|\(|\/|–/).map((p) => p.replace(/\)$/, '').trim()).filter(Boolean);
            subjCode = parts[0] ?? '';
            teacherCode = parts[1] ?? '';
          }

          let subj = subjectMap.get(normalizeText(subjCode));
          // Tách riêng Công nghệ Công nghiệp (CN-L1/L2/L3) và Công nghệ Nông nghiệp (CN-SV1/SV3)
          if (normalizeText(subjCode) === 'cn') {
            const tCodeNorm = normalizeText(teacherCode);
            const cncnSubj = subjectMap.get('cncn') ?? subjectMap.get('cong nghe cong nghiep');
            const cnnnSubj = subjectMap.get('cnnn') ?? subjectMap.get('cong nghe nong nghiep');
            if (tCodeNorm.startsWith('sv') && cnnnSubj) {
              subj = cnnnSubj;
            } else if (tCodeNorm.startsWith('l') && cncnSubj) {
              subj = cncnSubj;
            }
          }
          if (!subj) {
            missingSubjectCounts.set(subjCode || raw, (missingSubjectCounts.get(subjCode || raw) ?? 0) + 1);
            warnings.push(`${ws.name} dòng ${r} lớp ${cls.name} ("${raw}"): không tìm thấy môn "${subjCode}".`);
            return;
          }

          // Đối chiếu 2 chiều với sheet TKB-GV tại cùng tọa độ (Buổi, Thứ, Tiết, Lớp)
          const coordKey = `${shift}:D${currentDay}:P${periodNumber}:${cls.id}`;
          const peerTeachers = teacherSlotIndex.get(coordKey) ?? [];
          if (peerTeachers.length > 1) {
            warnings.push(
              `Xung đột 2 chiều ${ws.name} dòng ${r} lớp ${cls.name}: sheet TKB-GV ghi tới ${peerTeachers.length} giáo viên (${peerTeachers.join(', ')}).`,
            );
          }

          let teacher =
            findUser(peerTeachers[0]) ??
            findUser(teacherCode);

          if (!teacher && teacherCode && derivedTeacherCodes.has(normalizeText(teacherCode))) {
            teacher = findUser(derivedTeacherCodes.get(normalizeText(teacherCode)));
          }

          // Dự phòng: đối chiếu theo bảng Phân công chuyên môn (nếu duy nhất 1 GV dạy môn đó ở lớp đó)
          if (!teacher) {
            const assignedIds = assignmentTeacherMap.get(`${cls.id}:${subj.id}`) ?? [];
            if (assignedIds.length === 1) {
              teacher = userById.get(assignedIds[0]);
            }
          }

          if (!teacher) {
            const label = peerTeachers[0]
              ? `${peerTeachers[0]} (mã ${teacherCode || '?'})`
              : `mã ${teacherCode || 'trống'}`;
            missingTeacherCounts.set(label, (missingTeacherCounts.get(label) ?? 0) + 1);
            warnings.push(
              `${ws.name} dòng ${r} lớp ${cls.name} (${subj.name}): không nhận diện được giáo viên "${label}".`,
            );
            return;
          }

          if (teacherCode) {
            derivedTeacherCodes.set(normalizeText(teacherCode), teacher.fullName);
          }

          const normSubj = normalizeText(subj.name);
          validRows.push({
            rowRef: `${ws.name}#${r}`,
            dayOfWeek: currentDay,
            shift,
            periodNumber,
            classId: cls.id,
            className: cls.name,
            subjectId: subj.id,
            subjectName: subj.name,
            teacherId: teacher.id,
            teacherName: teacher.fullName,
            timeSlotId: slot.id,
            isSpecialMarker: normSubj.includes('gddp') || normSubj.includes('hdtn') || normSubj.includes('trai nghiem'),
          });
        });
      }
    }

    const summaryWarnings: string[] = [];
    if (missingSubjectCounts.size > 0) {
      const list = Array.from(missingSubjectCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([k, n]) => `${k} (${n} tiết)`)
        .join(', ');
      summaryWarnings.push(`TỔNG HỢP — Không tìm thấy mã môn trong Danh mục môn học: ${list}.`);
    }
    if (missingTeacherCounts.size > 0) {
      const list = Array.from(missingTeacherCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([k, n]) => `${k}: ${n} tiết`)
        .join('; ');
      summaryWarnings.push(`TỔNG HỢP — Không khớp tên giáo viên trong Tài khoản: ${list}.`);
    }
    if (missingSpecialTeacherClasses.size > 0) {
      summaryWarnings.push(
        `TỔNG HỢP — Bỏ qua ${missingSpecialTeacherClasses.size} nhóm tiết GDĐP/TN-HN vì lớp chưa gắn GVCN hoặc chưa phân công: ${Array.from(missingSpecialTeacherClasses).slice(0, 12).join(', ')}.`,
      );
    }

    return {
      validRows,
      warnings: [...summaryWarnings, ...warnings],
      detectedFormat: 'damsan-4sheet',
      reconciledTeacherCodes: derivedTeacherCodes.size,
    };
  }

  // Fallback: file bảng chuẩn 6 cột
  const firstSheet = wb.worksheets[0];
  if (!firstSheet) {
    return { validRows: [], warnings: ['Tệp Excel không có sheet nào.'], detectedFormat: 'empty', reconciledTeacherCodes: 0 };
  }

  for (let r = 2; r <= firstSheet.rowCount; r++) {
    const row = firstSheet.getRow(r);
    const dayRaw = cellText(row.getCell(1).value);
    const shiftRaw = normalizeText(cellText(row.getCell(2).value));
    const periodRaw = cellText(row.getCell(3).value);
    const classRaw = cellText(row.getCell(4).value);
    const subjRaw = cellText(row.getCell(5).value);
    const teacherRaw = cellText(row.getCell(6).value);

    if (!dayRaw && !classRaw && !subjRaw) continue;

    const dayOfWeek = Number(dayRaw.replace(/\D/g, ''));
    const shift: SessionShift = shiftRaw.includes('chieu') ? SessionShift.AFTERNOON : SessionShift.MORNING;
    const periodNumber = Number(periodRaw.replace(/\D/g, ''));

    const slot = slotMap.get(`${dayOfWeek}-${shift}-${periodNumber}`);
    const cls = classMap.get(normalizeText(classRaw));
    const subj = subjectMap.get(normalizeText(subjRaw));
    const teacher = userMap.get(normalizeText(teacherRaw));

    if (!slot) {
      warnings.push(`Dòng ${r}: Không tìm thấy khung tiết Thứ ${dayOfWeek} ${shift === 'MORNING' ? 'Sáng' : 'Chiều'} tiết ${periodNumber}.`);
      continue;
    }
    if (!cls) {
      warnings.push(`Dòng ${r}: Chưa có lớp "${classRaw}" trong năm học đang chọn.`);
      continue;
    }
    if (!subj) {
      warnings.push(`Dòng ${r}: Chưa có môn học "${subjRaw}" trong danh mục.`);
      continue;
    }
    if (!teacher) {
      warnings.push(`Dòng ${r}: Không tìm thấy giáo viên "${teacherRaw}".`);
      continue;
    }

    const normSubj = normalizeText(subj.name);
    validRows.push({
      rowRef: `Dòng ${r}`,
      dayOfWeek,
      shift,
      periodNumber,
      classId: cls.id,
      className: cls.name,
      subjectId: subj.id,
      subjectName: subj.name,
      teacherId: teacher.id,
      teacherName: teacher.fullName,
      timeSlotId: slot.id,
      isSpecialMarker: normSubj.includes('gddp') || normSubj.includes('hdtn') || normSubj.includes('trai nghiem'),
    });
  }

  return { validRows, warnings, detectedFormat: 'standard-table', reconciledTeacherCodes: 0 };
}

tkbPpctRouter.post('/years/:yearId/timetable/preview', upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'Vui lòng chọn tệp Excel (.xlsx).' });
      return;
    }
    const result = await parseTkbWorkbook(String(req.params.yearId), req.file.buffer);
    res.json({
      fileName: req.file.originalname,
      detectedFormat: result.detectedFormat,
      reconciledTeacherCodes: result.reconciledTeacherCodes,
      validCount: result.validRows.length,
      warningCount: result.warnings.length,
      warnings: result.warnings.slice(0, 60),
      preview: result.validRows.slice(0, 60),
    });
  } catch (err) {
    next(err);
  }
});

tkbPpctRouter.post('/years/:yearId/timetable/apply', upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'Vui lòng chọn tệp Excel (.xlsx).' });
      return;
    }
    const yearId = String(req.params.yearId);
    const name = String(req.body?.name ?? '').trim() || `TKB áp dụng ${formatVnDateDisplay()}`;
    const effectiveWeek = Math.max(1, Number(req.body?.effectiveWeek || '1'));
    const matchedWeek = await prisma.academicWeek.findFirst({
      where: { academicYearId: yearId, weekNumber: effectiveWeek },
    });
    const rawDateStr = String(req.body?.effectiveDate ?? '').trim();
    const effectiveDate = matchedWeek
      ? (rawDateStr && /^\d{4}-\d{2}-\d{2}$/.test(rawDateStr) ? new Date(rawDateStr) : matchedWeek.startDate)
      : new Date(rawDateStr || todayVnIso());

    const parsed = await parseTkbWorkbook(yearId, req.file.buffer);
    if (parsed.validRows.length === 0) {
      res.status(400).json({
        error: 'Không có tiết học hợp lệ nào để áp dụng. Vui lòng kiểm tra cảnh báo.',
        warnings: parsed.warnings,
      });
      return;
    }

    const deduped = new Map<string, ParsedTkbRow>();
    parsed.validRows.forEach((r) => deduped.set(`${r.classId}-${r.timeSlotId}`, r));
    const finalEntries = Array.from(deduped.values());

    // Tự động tổng hợp số tiết/tuần từ TKB để đồng bộ sang bảng Phân công chuyên môn
    // Tuyệt đối không tạo/đồng bộ TeachingAssignment cho ô đặc thù GDĐP / TN-HN / HĐTN-HN
    const syncedAssignmentsMap = new Map<string, { teacherId: string; classId: string; subjectId: string; count: number }>();
    finalEntries.forEach((e) => {
      const normSubj = normalizeText(e.subjectName);
      if (
        e.isSpecialMarker ||
        normSubj.includes('gddp') ||
        normSubj.includes('dia phuong') ||
        normSubj.includes('hdtn') ||
        normSubj.includes('tn-hn') ||
        normSubj.includes('trai nghiem')
      ) {
        return;
      }
      const k = `${e.teacherId}-${e.classId}-${e.subjectId}`;
      const existing = syncedAssignmentsMap.get(k);
      if (existing) existing.count++;
      else syncedAssignmentsMap.set(k, { teacherId: e.teacherId, classId: e.classId, subjectId: e.subjectId, count: 1 });
    });

    const version = await prisma.$transaction(async (tx) => {
      await tx.timetableVersion.updateMany({
        where: { academicYearId: yearId },
        data: { isActive: false },
      });

      const created = await tx.timetableVersion.create({
        data: {
          academicYearId: yearId,
          name,
          effectiveWeek,
          effectiveDate,
          sourceFileName: req.file!.originalname,
          isActive: true,
          createdById: req.user!.id,
        },
      });

      await tx.timetableEntry.createMany({
        data: finalEntries.map((e) => ({
          timetableVersionId: created.id,
          classId: e.classId,
          subjectId: e.subjectId,
          teacherId: e.teacherId,
          timeSlotId: e.timeSlotId,
          isSpecialMarker: e.isSpecialMarker,
        })),
      });

      // Đồng bộ số tiết/tuần chính xác sang bảng TeachingAssignment
      for (const item of syncedAssignmentsMap.values()) {
        const existing = await tx.teachingAssignment.findFirst({
          where: {
            academicYearId: yearId,
            teacherId: item.teacherId,
            classId: item.classId,
            subjectId: item.subjectId,
          },
        });
        if (existing) {
          await tx.teachingAssignment.update({
            where: { id: existing.id },
            data: { periodsPerWeek: item.count },
          });
        } else {
          await tx.teachingAssignment.create({
            data: {
              academicYearId: yearId,
              teacherId: item.teacherId,
              classId: item.classId,
              subjectId: item.subjectId,
              periodsPerWeek: item.count,
              effectiveFrom: effectiveDate,
            },
          });
        }
      }

      return created;
    });

    await recordAudit({
      actorId: req.user!.id,
      action: 'TIMETABLE_APPLIED',
      entityType: 'TimetableVersion',
      entityId: version.id,
      summary: `Áp dụng TKB "${version.name}" từ tuần ${effectiveWeek} (${finalEntries.length} tiết, đồng bộ ${syncedAssignmentsMap.size} phân công)`,
      req,
    });

    res.status(201).json({
      version,
      appliedEntries: finalEntries.length,
      syncedAssignments: syncedAssignmentsMap.size,
      warnings: parsed.warnings.slice(0, 30),
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// 4. PHÂN PHỐI CHƯƠNG TRÌNH (PPCT) — CHUẨN ĐAM SAN V1 (THONG_TIN + PPCT + CHUYEN_DE) & ĐA MÔN
// ============================================================================

tkbPpctRouter.get('/years/:yearId/ppct/summary', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const [subjects, counts] = await Promise.all([
      prisma.subject.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } }),
      prisma.ppctLesson.groupBy({
        by: ['subjectId', 'gradeLevel', 'ppctType'],
        where: { academicYearId: yearId },
        _count: { _all: true },
      }),
    ]);

    const summary = subjects.map((s) => {
      const subCounts = counts.filter((c) => c.subjectId === s.id);
      const getCount = (grade: number, type: PpctType) =>
        subCounts.find((c) => c.gradeLevel === grade && c.ppctType === type)?._count._all ?? 0;

      const core10 = getCount(10, PpctType.CORE);
      const core11 = getCount(11, PpctType.CORE);
      const core12 = getCount(12, PpctType.CORE);
      const spec10 = getCount(10, PpctType.SPECIALIZED);
      const spec11 = getCount(11, PpctType.SPECIALIZED);
      const spec12 = getCount(12, PpctType.SPECIALIZED);

      return {
        subjectId: s.id,
        subjectName: s.name,
        core10,
        core11,
        core12,
        spec10,
        spec11,
        spec12,
        total: core10 + core11 + core12 + spec10 + spec11 + spec12,
      };
    });

    res.json({ summary });
  } catch (err) {
    next(err);
  }
});

tkbPpctRouter.get('/years/:yearId/ppct', async (req, res, next) => {
  try {
    const subjectId = typeof req.query.subjectId === 'string' && req.query.subjectId ? req.query.subjectId : undefined;
    const gradeLevel = req.query.gradeLevel ? Number(req.query.gradeLevel) : undefined;

    const lessons = await prisma.ppctLesson.findMany({
      where: {
        academicYearId: String(req.params.yearId),
        ...(subjectId ? { subjectId } : {}),
        ...(gradeLevel ? { gradeLevel } : {}),
      },
      include: { subject: { select: { id: true, name: true } } },
      orderBy: [{ subject: { name: 'asc' } }, { gradeLevel: 'asc' }, { ppctType: 'asc' }, { lessonNumber: 'asc' }],
      take: 400,
    });

    res.json({ lessons });
  } catch (err) {
    next(err);
  }
});

interface ParsedPpctRow {
  gradeLevel: number;
  subjectId: string;
  subjectName: string;
  ppctType: PpctType;
  lessonNumber: number;
  title: string;
  note: string | null;
}

async function parsePpctWorkbook(buffer: Buffer, overrideSubjectId?: string) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);

  const subjects = await prisma.subject.findMany({ where: { isActive: true } });
  const subjectMap = new Map<string, typeof subjects[0]>();
  subjects.forEach((s) => {
    subjectMap.set(normalizeText(s.name), s);
    subjectMap.set(normalizeText(s.code), s);
    if (s.shortName) subjectMap.set(normalizeText(s.shortName), s);
  });
  const SUBJECT_ALIASES: Record<string, string[]> = {
    to: ['toan', 'toan hoc', 'to'],
    li: ['vat li', 'vat ly', 'li', 'ly'],
    ho: ['hoa hoc', 'hoa', 'ho'],
    si: ['sinh hoc', 'sinh', 'si'],
    ti: ['tin hoc', 'tin', 'ti'],
    cn: ['cong nghe', 'cn'],
    va: ['ngu van', 'van', 'va'],
    su: ['lich su', 'su'],
    di: ['dia li', 'dia ly', 'dia', 'di'],
    cd: ['gdkt & pl', 'gdkt pl', 'gdktpl', 'gdcd', 'cong dan', 'cd'],
    nn: ['tieng anh', 'ngoai ngu', 'anh', 'nn'],
    td: ['gdtc', 'the duc', 'giao duc the chat', 'td'],
    qp: ['gdqp & an', 'gdqp an', 'gdqp', 'quoc phong', 'qp'],
    sh: ['sinh hoat lop', 'shl', 'sh'],
    gddp: ['giao duc dia phuong', 'gddp'],
    'tn-hn': ['hdtn - huong nghiep', 'hdtn-hn', 'hdtn', 'tn-hn'],
  };
  Object.entries(SUBJECT_ALIASES).forEach(([codeKey, aliases]) => {
    const matched = subjects.find((s) => {
      const nName = normalizeText(s.name);
      const nCode = normalizeText(s.code);
      const nShort = s.shortName ? normalizeText(s.shortName) : '';
      return aliases.includes(nName) || aliases.includes(nCode) || aliases.includes(nShort);
    });
    if (matched) {
      subjectMap.set(codeKey, matched);
      aliases.forEach((a) => {
        if (!subjectMap.has(a)) subjectMap.set(a, matched);
      });
    }
  });

  const rows: ParsedPpctRow[] = [];
  const warnings: string[] = [];

  // Kiểm tra định dạng chuẩn Đam San V1 (có sheet THONG_TIN và/hoặc PPCT, CHUYEN_DE)
  const infoWs = wb.worksheets.find((s) => normalizeText(s.name) === 'thong_tin');
  const coreWs = wb.worksheets.find((s) => normalizeText(s.name) === 'ppct');
  const specWs = wb.worksheets.find((s) => normalizeText(s.name) === 'chuyen_de');

  if (infoWs || coreWs || specWs) {
    let targetSubject = overrideSubjectId ? subjects.find((s) => s.id === overrideSubjectId) : undefined;
    if (!targetSubject && infoWs) {
      const b4 = cellText(infoWs.getCell('B4').value);
      if (b4) targetSubject = subjectMap.get(normalizeText(b4));
      if (!targetSubject) {
        warnings.push(`Sheet THONG_TIN ô B4 ("${b4 || 'trống'}"): không khớp môn học nào trong danh mục. Bạn có thể chọn môn thủ công ở ô phía trên.`);
        return { rows, warnings, detectedFormat: 'damsan-ppct-v1', detectedSubject: null };
      }
    }

    if (!targetSubject) {
      warnings.push('Không xác định được môn học từ sheet THONG_TIN (ô B4). Vui lòng chọn môn học ở ô phía trên.');
      return { rows, warnings, detectedFormat: 'damsan-ppct-v1', detectedSubject: null };
    }

    // 1. Bung sheet PPCT (Chính khóa CORE): mỗi dòng là 1 bài học kéo dài "Số tiết *" tiết
    if (coreWs) {
      const seqByGrade = new Map<number, number>();
      for (let r = 2; r <= coreWs.rowCount; r++) {
        const row = coreWs.getRow(r);
        const gradeRaw = cellText(row.getCell(1).value);
        const topic = cellText(row.getCell(3).value);
        const titleRaw = cellText(row.getCell(4).value);
        const periodsRaw = cellText(row.getCell(5).value);
        const startWkRaw = cellText(row.getCell(6).value);
        const endWkRaw = cellText(row.getCell(7).value);
        const plannedWeekNote = startWkRaw
          ? (endWkRaw && endWkRaw !== startWkRaw ? `Tuần ${startWkRaw}–${endWkRaw}` : `Tuần ${startWkRaw}`)
          : null;

        if (!gradeRaw && !titleRaw) continue;
        const gradeLevel = Number(gradeRaw.replace(/\D/g, ''));
        const periods = Number(periodsRaw.replace(/\D/g, ''));
        if (![10, 11, 12].includes(gradeLevel)) {
          warnings.push(`Sheet PPCT dòng ${r}: Khối "${gradeRaw}" không hợp lệ (chỉ nhận 10, 11, 12).`);
          continue;
        }
        if (!titleRaw || !periods || periods < 1 || periods > 30) {
          warnings.push(`Sheet PPCT dòng ${r}: Thiếu tên bài hoặc số tiết ("${periodsRaw}") không hợp lệ.`);
          continue;
        }

        const baseTitle = topic ? `${topic}: ${titleRaw}` : titleRaw;
        for (let p = 1; p <= periods; p++) {
          const nextSeq = (seqByGrade.get(gradeLevel) ?? 0) + 1;
          seqByGrade.set(gradeLevel, nextSeq);
          rows.push({
            gradeLevel,
            subjectId: targetSubject.id,
            subjectName: targetSubject.name,
            ppctType: PpctType.CORE,
            lessonNumber: nextSeq,
            title: periods > 1 ? `${baseTitle} (Tiết ${p}/${periods})` : baseTitle,
            note: plannedWeekNote,
          });
        }
      }
    }

    // 2. Bung sheet CHUYEN_DE (Chuyên đề học tập SPECIALIZED)
    if (specWs) {
      const seqByGrade = new Map<number, number>();
      for (let r = 2; r <= specWs.rowCount; r++) {
        const row = specWs.getRow(r);
        const gradeRaw = cellText(row.getCell(1).value);
        const specCode = cellText(row.getCell(2).value);
        const titleRaw = cellText(row.getCell(3).value);
        const periodsRaw = cellText(row.getCell(4).value);
        const startWkSpec = cellText(row.getCell(5).value);
        const endWkSpec = cellText(row.getCell(6).value);
        const plannedSpecNote = startWkSpec
          ? (endWkSpec && endWkSpec !== startWkSpec ? `Tuần ${startWkSpec}–${endWkSpec}` : `Tuần ${startWkSpec}`)
          : null;

        if (!gradeRaw && !titleRaw) continue;
        const gradeLevel = Number(gradeRaw.replace(/\D/g, ''));
        const periods = Number(periodsRaw.replace(/\D/g, ''));
        if (![10, 11, 12].includes(gradeLevel)) {
          warnings.push(`Sheet CHUYEN_DE dòng ${r}: Khối "${gradeRaw}" không hợp lệ.`);
          continue;
        }
        if (!titleRaw || !periods || periods < 1 || periods > 35) {
          warnings.push(`Sheet CHUYEN_DE dòng ${r}: Thiếu tên chuyên đề hoặc số tiết không hợp lệ.`);
          continue;
        }

        const baseTitle = specCode ? `${specCode}: ${titleRaw}` : titleRaw;
        for (let p = 1; p <= periods; p++) {
          const nextSeq = (seqByGrade.get(gradeLevel) ?? 0) + 1;
          seqByGrade.set(gradeLevel, nextSeq);
          rows.push({
            gradeLevel,
            subjectId: targetSubject.id,
            subjectName: targetSubject.name,
            ppctType: PpctType.SPECIALIZED,
            lessonNumber: nextSeq,
            title: periods > 1 ? `${baseTitle} (Tiết ${p}/${periods})` : baseTitle,
            note: plannedSpecNote,
          });
        }
      }
    }

    return { rows, warnings, detectedFormat: 'damsan-ppct-v1', detectedSubject: targetSubject.name };
  }

  // Fallback: file bảng đơn giản 6 cột
  const ws = wb.worksheets[0];
  if (!ws) return { rows: [], warnings: ['Tệp Excel không có sheet nào.'], detectedFormat: 'empty', detectedSubject: null };

  for (let r = 2; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const gradeRaw = cellText(row.getCell(1).value);
    const subjRaw = cellText(row.getCell(2).value);
    const typeRaw = normalizeText(cellText(row.getCell(3).value));
    const numRaw = cellText(row.getCell(4).value);
    const title = cellText(row.getCell(5).value);
    const note = cellText(row.getCell(6).value) || null;

    if (!gradeRaw && !subjRaw && !title) continue;

    const gradeLevel = Number(gradeRaw.replace(/\D/g, ''));
    const lessonNumber = Number(numRaw.replace(/\D/g, ''));
    const subj = overrideSubjectId
      ? subjects.find((s) => s.id === overrideSubjectId)
      : subjectMap.get(normalizeText(subjRaw));

    if (![10, 11, 12].includes(gradeLevel) || !subj || !lessonNumber || !title) {
      warnings.push(`Dòng ${r}: Dữ liệu không hợp lệ (Khối/Môn/Tiết/Tên bài).`);
      continue;
    }

    rows.push({
      gradeLevel,
      subjectId: subj.id,
      subjectName: subj.name,
      ppctType: typeRaw.includes('chuyen de') ? PpctType.SPECIALIZED : PpctType.CORE,
      lessonNumber,
      title,
      note,
    });
  }

  return { rows, warnings, detectedFormat: 'simple-table', detectedSubject: rows[0]?.subjectName ?? null };
}

tkbPpctRouter.post('/years/:yearId/ppct/preview', upload.array('files', 20), async (req, res, next) => {
  try {
    const files = (req.files as Express.Multer.File[]) ?? [];
    if (files.length === 0) {
      res.status(400).json({ error: 'Vui lòng chọn ít nhất 1 tệp Excel PPCT (.xlsx).' });
      return;
    }
    const overrideSubjectId = typeof req.body?.subjectId === 'string' && req.body.subjectId ? req.body.subjectId : undefined;

    const allRows: ParsedPpctRow[] = [];
    const allWarnings: string[] = [];
    const fileSummaries: { fileName: string; detectedSubject: string | null; count: number }[] = [];

    for (const f of files) {
      const parsed = await parsePpctWorkbook(f.buffer, files.length === 1 ? overrideSubjectId : undefined);
      allRows.push(...parsed.rows);
      parsed.warnings.forEach((w) => allWarnings.push(`[${f.originalname}] ${w}`));
      fileSummaries.push({ fileName: f.originalname, detectedSubject: parsed.detectedSubject, count: parsed.rows.length });
    }

    res.json({
      fileCount: files.length,
      fileSummaries,
      validCount: allRows.length,
      warningCount: allWarnings.length,
      warnings: allWarnings.slice(0, 60),
      preview: allRows.slice(0, 60),
    });
  } catch (err) {
    next(err);
  }
});

tkbPpctRouter.post('/years/:yearId/ppct/apply', upload.array('files', 20), async (req, res, next) => {
  try {
    const files = (req.files as Express.Multer.File[]) ?? [];
    if (files.length === 0) {
      res.status(400).json({ error: 'Vui lòng chọn ít nhất 1 tệp Excel PPCT (.xlsx).' });
      return;
    }
    const yearId = String(req.params.yearId);
    const overrideSubjectId = typeof req.body?.subjectId === 'string' && req.body.subjectId ? req.body.subjectId : undefined;

    const allRows: ParsedPpctRow[] = [];
    const allWarnings: string[] = [];
    for (const f of files) {
      const parsed = await parsePpctWorkbook(f.buffer, files.length === 1 ? overrideSubjectId : undefined);
      allRows.push(...parsed.rows);
      parsed.warnings.forEach((w) => allWarnings.push(`[${f.originalname}] ${w}`));
    }

    if (allRows.length === 0) {
      res.status(400).json({ error: 'Không có dòng PPCT hợp lệ nào để nhập.', warnings: allWarnings });
      return;
    }

    // Xóa sạch đúng phạm vi các môn vừa tải (không đụng môn khác), sau đó nạp mới sạch sẽ
    const affectedSubjectIds = Array.from(new Set(allRows.map((r) => r.subjectId)));
    const deduped = new Map<string, ParsedPpctRow>();
    allRows.forEach((r) => deduped.set(`${r.subjectId}-${r.gradeLevel}-${r.ppctType}-${r.lessonNumber}`, r));
    const finalRows = Array.from(deduped.values());

    await prisma.$transaction(async (tx) => {
      await tx.ppctLesson.deleteMany({
        where: {
          academicYearId: yearId,
          subjectId: { in: affectedSubjectIds },
        },
      });
      await tx.ppctLesson.createMany({
        data: finalRows.map((item) => ({
          academicYearId: yearId,
          subjectId: item.subjectId,
          gradeLevel: item.gradeLevel,
          ppctType: item.ppctType,
          lessonNumber: item.lessonNumber,
          title: item.title,
          note: item.note,
        })),
      });
    });

    await recordAudit({
      actorId: req.user!.id,
      action: 'PPCT_IMPORTED',
      entityType: 'AcademicYear',
      entityId: yearId,
      summary: `Nhập ${finalRows.length} tiết PPCT cho ${affectedSubjectIds.length} môn từ ${files.length} tệp Excel`,
      req,
    });

    res.status(201).json({
      importedCount: finalRows.length,
      subjectCount: affectedSubjectIds.length,
      warnings: allWarnings.slice(0, 30),
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// 5. BẢNG ĐÁNH DẤU LỚP HỌC CHUYÊN ĐỀ (MÔN × LỚP) DỰ PHÒNG CHO PHT (3 TRẠNG THÁI)
// ============================================================================

tkbPpctRouter.get('/years/:yearId/specialized-matrix', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const [classes, subjects, weeks, versions, ppctLessons, overrides] = await Promise.all([
      prisma.schoolClass.findMany({
        where: { academicYearId: yearId, isActive: true },
        orderBy: [{ gradeLevel: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true, gradeLevel: true },
      }),
      prisma.subject.findMany({
        where: { isActive: true },
        orderBy: { name: 'asc' },
        select: { id: true, code: true, name: true, shortName: true },
      }),
      prisma.academicWeek.findMany({
        where: { academicYearId: yearId, isHoliday: false },
        select: { id: true },
      }),
      prisma.timetableVersion.findMany({
        where: { academicYearId: yearId },
        include: {
          entries: {
            where: { isSpecialMarker: false },
            select: { classId: true, subjectId: true },
          },
        },
      }),
      prisma.ppctLesson.findMany({
        where: { academicYearId: yearId },
        select: { subjectId: true, gradeLevel: true, ppctType: true, lessonNumber: true },
      }),
      getSpecializedOverrides(yearId),
    ]);

    const totalTeachingWeeks = Math.max(1, weeks.length || 35);
    const coreCount = new Map<string, number>();
    const specCount = new Map<string, number>();
    const subjectsWithSpec = new Set<string>();
    for (const p of ppctLessons) {
      const k = `${p.subjectId}-${p.gradeLevel}`;
      if (p.ppctType === PpctType.SPECIALIZED) {
        specCount.set(k, Math.max(specCount.get(k) ?? 0, p.lessonNumber));
        subjectsWithSpec.add(p.subjectId);
      } else {
        coreCount.set(k, Math.max(coreCount.get(k) ?? 0, p.lessonNumber));
      }
    }

    const maxWeeklyMap = new Map<string, number>();
    for (const v of versions) {
      const perWeek = new Map<string, number>();
      for (const e of v.entries) {
        const k = `${e.classId}-${e.subjectId}`;
        perWeek.set(k, (perWeek.get(k) ?? 0) + 1);
      }
      perWeek.forEach((cnt, k) => {
        if (cnt > (maxWeeklyMap.get(k) ?? 0)) maxWeeklyMap.set(k, cnt);
      });
    }

    // Lọc các môn chuyên môn (bỏ SHL, GDĐP, HĐTN-HN, GDTC, GDQP) ưu tiên các môn đã có PPCT Chuyên đề lên đầu
    const NON_SPEC_CODES = new Set(['SHL', 'GDDP', 'HDTN_HN', 'GDTC', 'GDQP_AN']);
    const eligibleSubjects = subjects
      .filter((s) => !NON_SPEC_CODES.has(s.code))
      .sort((a, b) => Number(subjectsWithSpec.has(b.id)) - Number(subjectsWithSpec.has(a.id)) || a.name.localeCompare(b.name, 'vi'));

    const cells: Record<
      string,
      {
        weeklyPeriods: number;
        coreTotal: number;
        specTotal: number;
        autoHasSpecialized: boolean;
        override: boolean | null;
        effectiveHasSpecialized: boolean;
      }
    > = {};

    for (const cls of classes) {
      for (const subj of eligibleSubjects) {
        const key = `${cls.id}-${subj.id}`;
        const weeklyPeriods = maxWeeklyMap.get(key) ?? 0;
        const sgKey = `${subj.id}-${cls.gradeLevel}`;
        const cTotal = coreCount.get(sgKey) ?? 0;
        const sTotal = specCount.get(sgKey) ?? 0;
        const ceiling = cTotal > 0 ? Math.ceil(cTotal / totalTeachingWeeks) : 0;
        const autoHasSpecialized = cTotal > 0 && sTotal > 0 && weeklyPeriods > ceiling;
        const ov = overrides[key] !== undefined ? overrides[key] : null;
        const effectiveHasSpecialized =
          cTotal > 0 && sTotal > 0 ? (ov !== null ? ov : autoHasSpecialized) : ov === true;
        cells[key] = {
          weeklyPeriods,
          coreTotal: cTotal,
          specTotal: sTotal,
          autoHasSpecialized,
          override: ov,
          effectiveHasSpecialized,
        };
      }
    }

    res.json({
      classes,
      subjects: eligibleSubjects.map((s) => ({
        ...s,
        hasSpecPpct: subjectsWithSpec.has(s.id),
      })),
      cells,
      overrides,
    });
  } catch (err) {
    next(err);
  }
});

tkbPpctRouter.put('/years/:yearId/specialized-matrix', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const raw = (req.body as { overrides?: unknown })?.overrides;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      res.status(400).json({ error: 'Dữ liệu đánh dấu Chuyên đề không hợp lệ.' });
      return;
    }

    const cleanOverrides: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v === 'boolean' && k.includes('-')) {
        cleanOverrides[k] = v;
      }
    }

    const onCount = Object.values(cleanOverrides).filter((v) => v === true).length;
    const offCount = Object.values(cleanOverrides).filter((v) => v === false).length;

    await recordAudit({
      actorId: req.user!.id,
      action: 'SPECIALIZED_MATRIX_UPDATED',
      entityType: 'AcademicYear',
      entityId: yearId,
      summary: `Cập nhật bảng đánh dấu lớp học Chuyên đề (${onCount} bật thủ công, ${offCount} tắt thủ công)`,
      metadata: { overrides: cleanOverrides },
      req,
    });

    res.json({ ok: true, overrides: cleanOverrides, onCount, offCount });
  } catch (err) {
    next(err);
  }
});
