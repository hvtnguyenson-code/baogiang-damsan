import { Router } from 'express';
import { UserRole } from '@prisma/client';
import ExcelJS from 'exceljs';
import multer from 'multer';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { recordAudit } from '../lib/audit';
import { todayVnIso } from '../lib/vn-time';
import { requireAuth, requireRoles } from '../middleware/auth';
import { getDutyModeInfo, getDutyModeMap, resolveDutyPeriods } from '../lib/duty-calc';

export const assignmentsRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

assignmentsRouter.use(requireAuth, requireRoles(UserRole.DEPUTY_PRINCIPAL, UserRole.ADMIN));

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

function colLetter(colNumber: number): string {
  let n = colNumber;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

// Danh sách nhân sự để chọn phân công (chỉ các tài khoản đang hoạt động)
assignmentsRouter.get('/staff', async (_req, res, next) => {
  try {
    const staff = await prisma.user.findMany({
      where: { isActive: true },
      orderBy: { fullName: 'asc' },
      select: {
        id: true,
        username: true,
        fullName: true,
        role: true,
        isTeaching: true,
        subjectGroupId: true,
        subjectGroup: { select: { id: true, name: true } },
      },
    });
    res.json({ staff });
  } catch (err) {
    next(err);
  }
});

// Gán Tổ trưởng chuyên môn cho Tổ (mỗi tổ 1 TTCM)
assignmentsRouter.post('/subject-groups/:groupId/head', async (req, res, next) => {
  try {
    const headTeacherId = req.body?.headTeacherId ? String(req.body.headTeacherId) : null;
    const group = await prisma.subjectGroup.findUnique({ where: { id: String(req.params.groupId) } });
    if (!group) {
      res.status(404).json({ error: 'Không tìm thấy tổ chuyên môn.' });
      return;
    }

    const updated = await prisma.$transaction(async (tx) => {
      const previousHeadId = group.headTeacherId;

      if (headTeacherId) {
        await tx.subjectGroup.updateMany({
          where: { headTeacherId, NOT: { id: group.id } },
          data: { headTeacherId: null },
        });
        const nextHead = await tx.user.findUnique({
          where: { id: headTeacherId },
          select: { id: true, role: true },
        });
        await tx.user.update({
          where: { id: headTeacherId },
          data: {
            subjectGroupId: group.id,
            ...(nextHead?.role === 'TEACHER' ? { role: 'SUBJECT_HEAD' } : {}),
          },
        });
      }

      const savedGroup = await tx.subjectGroup.update({
        where: { id: group.id },
        data: { headTeacherId },
        include: { headTeacher: { select: { id: true, fullName: true, username: true } } },
      });

      // Nếu Tổ trưởng cũ bị gỡ / thay thế và không còn làm Tổ trưởng tổ nào khác -> hạ về TEACHER
      if (previousHeadId && previousHeadId !== headTeacherId) {
        const stillHeads = await tx.subjectGroup.count({ where: { headTeacherId: previousHeadId } });
        if (stillHeads === 0) {
          const prevUser = await tx.user.findUnique({
            where: { id: previousHeadId },
            select: { role: true },
          });
          if (prevUser?.role === 'SUBJECT_HEAD') {
            await tx.user.update({
              where: { id: previousHeadId },
              data: { role: 'TEACHER' },
            });
          }
        }
      }

      return savedGroup;
    });

    await recordAudit({
      actorId: req.user!.id,
      action: 'SUBJECT_GROUP_HEAD_ASSIGNED',
      entityType: 'SubjectGroup',
      entityId: updated.id,
      summary: updated.headTeacher
        ? `Bổ nhiệm ${updated.headTeacher.fullName} làm Tổ trưởng ${updated.name}`
        : `Gỡ Tổ trưởng khỏi ${updated.name}`,
      req,
    });

    res.json({ subjectGroup: updated });
  } catch (err) {
    next(err);
  }
});

// Xếp giáo viên vào Tổ chuyên môn
assignmentsRouter.post('/staff/:userId/group', async (req, res, next) => {
  try {
    const subjectGroupId = req.body?.subjectGroupId ? String(req.body.subjectGroupId) : null;
    const user = await prisma.user.update({
      where: { id: String(req.params.userId) },
      data: { subjectGroupId },
      select: {
        id: true,
        fullName: true,
        subjectGroupId: true,
        subjectGroup: { select: { id: true, name: true } },
      },
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'STAFF_GROUP_UPDATED',
      entityType: 'User',
      entityId: user.id,
      summary: `Xếp ${user.fullName} vào ${user.subjectGroup?.name ?? 'Chưa thuộc tổ'}`,
      req,
    });
    res.json({ user });
  } catch (err) {
    next(err);
  }
});

// Lấy toàn bộ phân công trong năm học (giảng dạy, GVCN, kiêm nhiệm)
assignmentsRouter.get('/years/:yearId/overview', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const [teachingAssignments, classes, rawDutyAssignments, dutyModeMap, workloadRules, headedGroups] = await Promise.all([
      prisma.teachingAssignment.findMany({
        where: { academicYearId: yearId },
        include: {
          teacher: { select: { id: true, fullName: true, username: true } },
          class: { select: { id: true, name: true, gradeLevel: true } },
          subject: { select: { id: true, name: true, shortName: true } },
        },
        orderBy: [{ class: { gradeLevel: 'asc' } }, { class: { name: 'asc' } }, { subject: { name: 'asc' } }],
      }),
      prisma.schoolClass.findMany({
        where: { academicYearId: yearId },
        orderBy: [{ gradeLevel: 'asc' }, { name: 'asc' }],
      }),
      prisma.dutyAssignment.findMany({
        where: { academicYearId: yearId },
        include: {
          user: { select: { id: true, fullName: true, username: true, role: true } },
          duty: { select: { id: true, code: true, name: true, reducedPeriodsPerWeek: true, isCoordinatorRole: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      getDutyModeMap(),
      prisma.workloadRule.findMany({
        where: { academicYearId: yearId },
        orderBy: { effectiveFrom: 'desc' },
      }),
      prisma.subjectGroup.findMany({
        where: { headTeacherId: { not: null } },
        select: { headTeacherId: true },
      }),
    ]);

    const headTeacherIds = new Set(headedGroups.map((g) => g.headTeacherId).filter((id): id is string => Boolean(id)));
    const resolveCurrentStandard = (userId: string, role: UserRole): number => {
      const effectiveRole: UserRole =
        role === UserRole.TEACHER && headTeacherIds.has(userId) ? UserRole.SUBJECT_HEAD : role;
      const allowed: UserRole[] =
        effectiveRole === UserRole.SUBJECT_HEAD ? [UserRole.SUBJECT_HEAD, UserRole.TEACHER] : [effectiveRole];
      const match =
        workloadRules.find((r) => r.role === effectiveRole) ??
        workloadRules.find((r) => allowed.includes(r.role)) ??
        null;
      return match?.standardPeriods ?? 0;
    };

    const dutyAssignments = rawDutyAssignments.map((da) => {
      const modeInfo = getDutyModeInfo(da.duty.id, dutyModeMap);
      const standardPeriods = resolveCurrentStandard(da.userId, da.user.role);
      const effectiveReducedPeriods = resolveDutyPeriods(da.duty, standardPeriods, dutyModeMap);
      return {
        ...da,
        calculationMode: modeInfo.calculationMode,
        percentOfQuota: modeInfo.percentOfQuota,
        effectiveReducedPeriods,
      };
    });

    res.json({ teachingAssignments, classes, dutyAssignments });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// MA TRẬN PHÂN CÔNG CHUYÊN MÔN KIỂU NGƯỢC (HÀNG = GIÁO VIÊN, CỘT = CÁC LỚP, Ô = x)
// ============================================================================

assignmentsRouter.get('/years/:yearId/matrix-template', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const [year, classes, subjects, staff, existingTeachings] = await Promise.all([
      prisma.academicYear.findUnique({ where: { id: yearId } }),
      prisma.schoolClass.findMany({
        where: { academicYearId: yearId, isActive: true },
        orderBy: [{ gradeLevel: 'asc' }, { name: 'asc' }],
      }),
      prisma.subject.findMany({
        where: { isActive: true },
        orderBy: { name: 'asc' },
      }),
      prisma.user.findMany({
        where: { isActive: true, isTeaching: true },
        include: { subjectGroup: { select: { name: true } } },
        orderBy: [{ subjectGroup: { name: 'asc' } }, { fullName: 'asc' }],
      }),
      prisma.teachingAssignment.findMany({
        where: { academicYearId: yearId },
        include: { subject: { select: { name: true } } },
      }),
    ]);

    if (!year) {
      res.status(404).json({ error: 'Không tìm thấy năm học.' });
      return;
    }

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('PhanCong_MaTran', { views: [{ state: 'frozen', xSplit: 4, ySplit: 1 }] });

    // Sheet 2: Danh mục môn học & hướng dẫn
    const refWs = wb.addWorksheet('DanhMuc_HuongDan');
    refWs.addRow(['Danh mục Môn học / Hoạt động', 'Mã môn', 'Hướng dẫn điền ma trận']);
    refWs.getRow(1).font = { bold: true };
    const hints = [
      '1. Mỗi hàng là 1 Giáo viên + 1 Môn/Hoạt động. Dạy lớp nào thì gõ "x" vào ô giao với cột lớp đó.',
      '2. Nếu 1 giáo viên dạy thêm Chuyên đề học tập, môn thứ 2, GDĐP hoặc HĐTN-HN: thêm 1 dòng cùng tên giáo viên với cột "Môn / Hoạt động" tương ứng rồi đánh dấu "x".',
      '3. Không cần nhập số tiết/tuần — hệ thống tự đồng bộ số tiết chính xác khi tải Thời khóa biểu (nếu muốn ghi tay có thể gõ số tiết thay cho chữ "x").',
      '4. Cột GVCN: ghi tên lớp chủ nhiệm (VD: 10A1). Nếu bảng cấu hình Kiêm nhiệm có dòng GVCN, hệ thống tự nối mức giảm trừ theo cấu hình của PHT.',
    ];
    subjects.forEach((s, idx) => {
      refWs.addRow([s.name, s.code, hints[idx] ?? '']);
    });
    refWs.getColumn(1).width = 28;
    refWs.getColumn(2).width = 16;
    refWs.getColumn(3).width = 82;

    const classesToRender =
      classes.length > 0
        ? classes
        : [
            { id: 's1', name: '10A1', homeroomTeacherId: null },
            { id: 's2', name: '10A2', homeroomTeacherId: null },
            { id: 's3', name: '11A1', homeroomTeacherId: null },
            { id: 's4', name: '12A1', homeroomTeacherId: null },
          ];

    const header = ['Tổ chuyên môn', 'Giáo viên', 'Môn / Hoạt động', 'GVCN', ...classesToRender.map((c) => c.name), 'Số lớp'];
    ws.addRow(header);
    const headerRow = ws.getRow(1);
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    headerRow.alignment = { vertical: 'middle', horizontal: 'center' };
    headerRow.height = 26;

    // Bản đồ lớp chủ nhiệm theo giáo viên
    const homeroomByTeacher = new Map<string, string>();
    classesToRender.forEach((c) => {
      if (c.homeroomTeacherId) homeroomByTeacher.set(c.homeroomTeacherId, c.name);
    });

    // Nhóm phân công hiện có theo (teacherId + subjectName)
    const teachingByTeacherSubject = new Map<string, { teacherId: string; subjectName: string; classes: Map<string, number> }>();
    existingTeachings.forEach((t) => {
      const k = `${t.teacherId}__${t.subject.name}`;
      if (!teachingByTeacherSubject.has(k)) {
        teachingByTeacherSubject.set(k, { teacherId: t.teacherId, subjectName: t.subject.name, classes: new Map() });
      }
      teachingByTeacherSubject.get(k)!.classes.set(t.classId, t.periodsPerWeek);
    });

    const subjectLastRow = Math.max(2, subjects.length + 1);
    const subjectDropdown = `DanhMuc_HuongDan!$A$2:$A$${subjectLastRow}`;
    const firstClassCol = 5;
    const lastClassCol = 4 + classesToRender.length;
    const countColIdx = lastClassCol + 1;

    let currentRow = 2;
    for (const teacher of staff) {
      const teacherRows = Array.from(teachingByTeacherSubject.values()).filter((x) => x.teacherId === teacher.id);
      const rowsForThisTeacher =
        teacherRows.length > 0
          ? teacherRows
          : [{ teacherId: teacher.id, subjectName: '', classes: new Map<string, number>() }];

      rowsForThisTeacher.forEach((entry, idx) => {
        const values: (string | number | { formula: string })[] = [
          teacher.subjectGroup?.name ?? '',
          teacher.fullName,
          entry.subjectName,
          idx === 0 ? homeroomByTeacher.get(teacher.id) ?? '' : '',
          ...classesToRender.map((cls) => (entry.classes.has(cls.id) ? 'x' : '')),
          { formula: `COUNTA(${colLetter(firstClassCol)}${currentRow}:${colLetter(lastClassCol)}${currentRow})` },
        ];
        const row = ws.addRow(values);
        row.getCell(3).dataValidation = {
          type: 'list',
          allowBlank: true,
          formulae: [subjectDropdown],
          showErrorMessage: false,
        };
        for (let c = firstClassCol; c <= countColIdx; c++) {
          row.getCell(c).alignment = { horizontal: 'center', vertical: 'middle' };
        }
        row.getCell(countColIdx).font = { bold: true };
        currentRow++;
      });
    }

    ws.getColumn(1).width = 22;
    ws.getColumn(2).width = 24;
    ws.getColumn(3).width = 22;
    ws.getColumn(4).width = 10;
    for (let c = firstClassCol; c <= lastClassCol; c++) {
      ws.getColumn(c).width = 8;
    }
    ws.getColumn(countColIdx).width = 10;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="ma-tran-phan-cong-${year.name}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    next(err);
  }
});

interface ParsedMatrixResult {
  homerooms: { classId: string; className: string; teacherId: string; teacherName: string }[];
  teachings: {
    classId: string;
    className: string;
    subjectId: string;
    subjectName: string;
    teacherId: string;
    teacherName: string;
    periodsPerWeek: number;
  }[];
  groupUpdates: { userId: string; subjectGroupId: string }[];
  warnings: string[];
  detectedLayout: 'teacher-rows' | 'class-rows';
}

async function parseAssignmentMatrix(yearId: string, buffer: Buffer): Promise<ParsedMatrixResult> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  if (!ws) {
    return { homerooms: [], teachings: [], groupUpdates: [], warnings: ['Tệp Excel không có sheet nào.'], detectedLayout: 'teacher-rows' };
  }

  const [classes, subjects, users, groups, activeVersion] = await Promise.all([
    prisma.schoolClass.findMany({ where: { academicYearId: yearId } }),
    prisma.subject.findMany({ where: { isActive: true } }),
    prisma.user.findMany({ where: { isActive: true } }),
    prisma.subjectGroup.findMany({ where: { isActive: true } }),
    prisma.timetableVersion.findFirst({ where: { academicYearId: yearId, isActive: true } }),
  ]);

  // Nếu đã có TKB đang áp dụng, đếm sẵn số tiết/tuần theo (teacherId-classId-subjectId) để tự đồng bộ!
  const tkbPeriodsMap = new Map<string, number>();
  if (activeVersion) {
    const tkbEntries = await prisma.timetableEntry.findMany({
      where: { timetableVersionId: activeVersion.id },
      select: { teacherId: true, classId: true, subjectId: true },
    });
    tkbEntries.forEach((e) => {
      const k = `${e.teacherId}-${e.classId}-${e.subjectId}`;
      tkbPeriodsMap.set(k, (tkbPeriodsMap.get(k) ?? 0) + 1);
    });
  }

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
  users.forEach((u) => {
    userMap.set(normalizeText(u.fullName), u);
    userMap.set(normalizeText(u.username), u);
  });
  const groupMap = new Map(groups.map((g) => [normalizeText(g.name), g]));

  const headerRow = ws.getRow(1);
  const warnings: string[] = [];
  const homerooms: ParsedMatrixResult['homerooms'] = [];
  const teachings: ParsedMatrixResult['teachings'] = [];
  const groupUpdates: ParsedMatrixResult['groupUpdates'] = [];

  // Nhận diện tự động kiểu ma trận: Hàng = Giáo viên (cột 2 là "Giáo viên", cột 5+ là tên các lớp)
  let groupCol = -1;
  let teacherCol = -1;
  let subjectCol = -1;
  let gvcnCol = -1;
  const colToClass = new Map<number, typeof classes[0]>();

  headerRow.eachCell((cell, colNum) => {
    const h = normalizeText(cellText(cell.value));
    if (!h) return;
    if (h.includes('to chuyen mon') || h === 'to') {
      groupCol = colNum;
    } else if (h.includes('giao vien') || h === 'ho ten' || h === 'ho va ten') {
      teacherCol = colNum;
    } else if (h.includes('mon') || h.includes('hoat dong')) {
      subjectCol = colNum;
    } else if (h === 'gvcn' || h.includes('chu nhiem')) {
      gvcnCol = colNum;
    } else {
      const cls = classMap.get(h);
      if (cls) colToClass.set(colNum, cls);
    }
  });

  if (teacherCol > 0 && colToClass.size > 0) {
    // Kiểu chuẩn mới: Hàng = Giáo viên, Cột = Các Lớp, ô = x / ✓ / số tiết
    for (let r = 2; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const teacherRaw = cellText(row.getCell(teacherCol).value);
      if (!teacherRaw) continue;

      const teacher = userMap.get(normalizeText(teacherRaw));
      if (!teacher) {
        warnings.push(`Dòng ${r}: Không tìm thấy tài khoản giáo viên "${teacherRaw}".`);
        continue;
      }

      if (groupCol > 0) {
        const grpRaw = cellText(row.getCell(groupCol).value);
        const grp = grpRaw ? groupMap.get(normalizeText(grpRaw)) : undefined;
        if (grp && teacher.subjectGroupId !== grp.id) {
          groupUpdates.push({ userId: teacher.id, subjectGroupId: grp.id });
        }
      }

      if (gvcnCol > 0) {
        const gvcnRaw = cellText(row.getCell(gvcnCol).value);
        if (gvcnRaw) {
          const hrClass = classMap.get(normalizeText(gvcnRaw));
          if (!hrClass) {
            warnings.push(`Dòng ${r} (${teacher.fullName}): Không tìm thấy lớp GVCN "${gvcnRaw}".`);
          } else {
            homerooms.push({
              classId: hrClass.id,
              className: hrClass.name,
              teacherId: teacher.id,
              teacherName: teacher.fullName,
            });
          }
        }
      }

      const subjRaw = subjectCol > 0 ? cellText(row.getCell(subjectCol).value) : '';
      const markedCols: { cls: typeof classes[0]; rawMark: string }[] = [];
      colToClass.forEach((cls, colNum) => {
        const rawMark = cellText(row.getCell(colNum).value);
        if (!rawMark) return;
        const normMark = normalizeText(rawMark);
        if (normMark === '0' || normMark === '-' || normMark === 'khong') return;
        markedCols.push({ cls, rawMark });
      });

      if (markedCols.length === 0) continue;

      const subj = subjRaw ? subjectMap.get(normalizeText(subjRaw)) : undefined;
      if (!subj) {
        warnings.push(`Dòng ${r} (${teacher.fullName}): Đã đánh dấu ${markedCols.length} lớp nhưng môn "${subjRaw || 'trống'}" không khớp danh mục.`);
        continue;
      }

      for (const { cls, rawMark } of markedCols) {
        const explicitNum = /^\d+$/.test(rawMark) ? Number(rawMark) : null;
        const syncedFromTkb = tkbPeriodsMap.get(`${teacher.id}-${cls.id}-${subj.id}`);
        const periodsPerWeek = explicitNum && explicitNum > 0 ? explicitNum : syncedFromTkb ?? 1;

        teachings.push({
          classId: cls.id,
          className: cls.name,
          subjectId: subj.id,
          subjectName: subj.name,
          teacherId: teacher.id,
          teacherName: teacher.fullName,
          periodsPerWeek,
        });
      }
    }

    return { homerooms, teachings, groupUpdates, warnings, detectedLayout: 'teacher-rows' };
  }

  // Fallback: tương thích ngược với ma trận cũ (Hàng = Lớp, Cột = Môn)
  const colToSubject = new Map<number, typeof subjects[0]>();
  headerRow.eachCell((cell, colNum) => {
    if (colNum === 1) return;
    const h = normalizeText(cellText(cell.value));
    if (!h) return;
    if (h === 'gvcn' || h.includes('chu nhiem')) {
      gvcnCol = colNum;
      return;
    }
    const subj = subjectMap.get(h);
    if (subj) colToSubject.set(colNum, subj);
  });

  for (let r = 2; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const classRaw = cellText(row.getCell(1).value);
    if (!classRaw) continue;
    const cls = classMap.get(normalizeText(classRaw));
    if (!cls) continue;

    if (gvcnCol > 0) {
      const gvcnRaw = cellText(row.getCell(gvcnCol).value);
      const teacher = gvcnRaw ? userMap.get(normalizeText(gvcnRaw)) : undefined;
      if (teacher) {
        homerooms.push({ classId: cls.id, className: cls.name, teacherId: teacher.id, teacherName: teacher.fullName });
      }
    }

    colToSubject.forEach((subj, colNum) => {
      const raw = cellText(row.getCell(colNum).value);
      if (!raw) return;
      const match = raw.match(/^(.*?)\s*\((\d+)\)\s*$/);
      const namePart = match ? match[1].trim() : raw.trim();
      const teacher = userMap.get(normalizeText(namePart));
      if (!teacher) {
        warnings.push(`Dòng ${r} (${cls.name} - ${subj.name}): Không tìm thấy giáo viên "${namePart}".`);
        return;
      }
      const synced = tkbPeriodsMap.get(`${teacher.id}-${cls.id}-${subj.id}`);
      const periods = match ? Number(match[2]) : synced ?? 1;
      teachings.push({
        classId: cls.id,
        className: cls.name,
        subjectId: subj.id,
        subjectName: subj.name,
        teacherId: teacher.id,
        teacherName: teacher.fullName,
        periodsPerWeek: periods,
      });
    });
  }

  return { homerooms, teachings, groupUpdates, warnings, detectedLayout: 'class-rows' };
}

assignmentsRouter.post('/years/:yearId/matrix-preview', upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'Vui lòng chọn tệp Excel ma trận phân công (.xlsx).' });
      return;
    }
    const result = await parseAssignmentMatrix(String(req.params.yearId), req.file.buffer);
    res.json({
      fileName: req.file.originalname,
      detectedLayout: result.detectedLayout,
      homeroomCount: result.homerooms.length,
      teachingCount: result.teachings.length,
      warningCount: result.warnings.length,
      warnings: result.warnings.slice(0, 50),
      previewTeachings: result.teachings.slice(0, 60),
    });
  } catch (err) {
    next(err);
  }
});

// Helper: nối GVCN sang dòng cấu hình kiêm nhiệm GVCN của PHT (nếu PHT có khai báo trong DutyCatalog)
async function syncHomeroomDutyIfConfigured(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  yearId: string,
  classId: string,
  className: string,
  teacherId: string | null,
  effectiveFrom: Date,
) {
  const duties = await tx.dutyCatalog.findMany({ where: { isActive: true } });
  const gvcnDuty = duties.find((d) => {
    const n = normalizeText(d.name);
    return n.includes('chu nhiem') || n === 'gvcn';
  });
  if (!gvcnDuty) return;

  const scopeTag = `Chủ nhiệm ${className}`;
  await tx.dutyAssignment.deleteMany({
    where: { academicYearId: yearId, dutyId: gvcnDuty.id, scopeNote: scopeTag },
  });
  if (teacherId) {
    await tx.dutyAssignment.create({
      data: {
        academicYearId: yearId,
        userId: teacherId,
        dutyId: gvcnDuty.id,
        scopeNote: scopeTag,
        effectiveFrom,
      },
    });
  }
  void classId;
}

assignmentsRouter.post('/years/:yearId/matrix-apply', upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'Vui lòng chọn tệp Excel ma trận phân công (.xlsx).' });
      return;
    }
    const yearId = String(req.params.yearId);
    const effectiveFromStr = String(req.body?.effectiveFrom ?? '').trim() || todayVnIso();
    const effectiveFrom = new Date(effectiveFromStr);

    const parsed = await parseAssignmentMatrix(yearId, req.file.buffer);
    if (parsed.homerooms.length === 0 && parsed.teachings.length === 0) {
      res.status(400).json({
        error: 'Không có phân công hợp lệ nào để áp dụng. Vui lòng kiểm tra cảnh báo.',
        warnings: parsed.warnings,
      });
      return;
    }

    await prisma.$transaction(async (tx) => {
      for (const gu of parsed.groupUpdates) {
        await tx.user.update({ where: { id: gu.userId }, data: { subjectGroupId: gu.subjectGroupId } });
      }

      for (const hr of parsed.homerooms) {
        await tx.schoolClass.update({
          where: { id: hr.classId },
          data: { homeroomTeacherId: hr.teacherId },
        });
        await syncHomeroomDutyIfConfigured(tx, yearId, hr.classId, hr.className, hr.teacherId, effectiveFrom);
      }

      if (parsed.teachings.length > 0) {
        await tx.teachingAssignment.deleteMany({ where: { academicYearId: yearId } });
        await tx.teachingAssignment.createMany({
          data: parsed.teachings.map((t) => ({
            academicYearId: yearId,
            teacherId: t.teacherId,
            classId: t.classId,
            subjectId: t.subjectId,
            periodsPerWeek: t.periodsPerWeek,
            effectiveFrom,
          })),
        });
      }
    });

    await recordAudit({
      actorId: req.user!.id,
      action: 'ASSIGNMENTS_MATRIX_IMPORTED',
      entityType: 'AcademicYear',
      entityId: yearId,
      summary: `Nhập ma trận phân công từ ${req.file.originalname}: ${parsed.teachings.length} phân công giảng dạy và ${parsed.homerooms.length} GVCN`,
      req,
    });

    res.status(201).json({
      appliedHomerooms: parsed.homerooms.length,
      appliedTeachings: parsed.teachings.length,
      warnings: parsed.warnings.slice(0, 30),
    });
  } catch (err) {
    next(err);
  }
});

// Thêm phân công giảng dạy đơn lẻ
const createTeachingSchema = z.object({
  teacherId: z.string().min(1),
  classId: z.string().min(1),
  subjectId: z.string().min(1),
  periodsPerWeek: z.number().int().min(1).max(20).default(2),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

assignmentsRouter.post('/years/:yearId/teaching', async (req, res, next) => {
  try {
    const parsed = createTeachingSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Thông tin phân công không hợp lệ.' });
      return;
    }

    const created = await prisma.teachingAssignment.create({
      data: {
        academicYearId: String(req.params.yearId),
        teacherId: parsed.data.teacherId,
        classId: parsed.data.classId,
        subjectId: parsed.data.subjectId,
        periodsPerWeek: parsed.data.periodsPerWeek,
        effectiveFrom: new Date(parsed.data.effectiveFrom),
      },
      include: {
        teacher: { select: { id: true, fullName: true, username: true } },
        class: { select: { id: true, name: true } },
        subject: { select: { id: true, name: true } },
      },
    });

    await recordAudit({
      actorId: req.user!.id,
      action: 'TEACHING_ASSIGNMENT_CREATED',
      entityType: 'TeachingAssignment',
      entityId: created.id,
      summary: `Phân công ${created.teacher.fullName} dạy ${created.subject.name} lớp ${created.class.name} (${created.periodsPerWeek} tiết/tuần)`,
      req,
    });

    res.status(201).json({ assignment: created });
  } catch (err) {
    next(err);
  }
});

assignmentsRouter.delete('/teaching/:id', async (req, res, next) => {
  try {
    await prisma.teachingAssignment.delete({ where: { id: String(req.params.id) } });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Gán Giáo viên chủ nhiệm cho lớp (tự đồng bộ sang kiêm nhiệm GVCN nếu PHT có cấu hình)
assignmentsRouter.post('/classes/:classId/homeroom', async (req, res, next) => {
  try {
    const homeroomTeacherId = req.body?.homeroomTeacherId ? String(req.body.homeroomTeacherId) : null;
    const updated = await prisma.$transaction(async (tx) => {
      const cls = await tx.schoolClass.update({
        where: { id: String(req.params.classId) },
        data: { homeroomTeacherId },
      });
      await syncHomeroomDutyIfConfigured(tx, cls.academicYearId, cls.id, cls.name, homeroomTeacherId, new Date());
      return cls;
    });

    await recordAudit({
      actorId: req.user!.id,
      action: 'HOMEROOM_ASSIGNED',
      entityType: 'SchoolClass',
      entityId: updated.id,
      summary: `Cập nhật GVCN lớp ${updated.name}`,
      req,
    });
    res.json({ schoolClass: updated });
  } catch (err) {
    next(err);
  }
});

// Phân công kiêm nhiệm & Điều phối GDĐP / HĐTN-HN
const createDutyAssignSchema = z.object({
  userId: z.string().min(1),
  dutyId: z.string().min(1),
  scopeNote: z.string().max(200).optional(),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

assignmentsRouter.post('/years/:yearId/duties', async (req, res, next) => {
  try {
    const parsed = createDutyAssignSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Thông tin kiêm nhiệm không hợp lệ.' });
      return;
    }

    const created = await prisma.dutyAssignment.create({
      data: {
        academicYearId: String(req.params.yearId),
        userId: parsed.data.userId,
        dutyId: parsed.data.dutyId,
        scopeNote: parsed.data.scopeNote?.trim() || null,
        effectiveFrom: new Date(parsed.data.effectiveFrom),
      },
      include: {
        user: { select: { id: true, fullName: true } },
        duty: { select: { id: true, name: true, reducedPeriodsPerWeek: true } },
      },
    });

    await recordAudit({
      actorId: req.user!.id,
      action: 'DUTY_ASSIGNED',
      entityType: 'DutyAssignment',
      entityId: created.id,
      summary: `Phân công kiêm nhiệm "${created.duty.name}" cho ${created.user.fullName}`,
      req,
    });

    res.status(201).json({ dutyAssignment: created });
  } catch (err) {
    next(err);
  }
});

// Chỉ định Đầu mối Điều phối GDĐP / HĐTN-HN (0 tiết/tuần — chỉ cấp quyền giao việc & xác nhận hoạt động theo đặc tả T9R2/T9R3)
const createCoordinatorSchema = z.object({
  userId: z.string().min(1),
  programme: z.enum(['GDDP', 'HDTN_HN']),
  scopeNote: z.string().max(200).optional(),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

assignmentsRouter.post('/years/:yearId/coordinators', async (req, res, next) => {
  try {
    const parsed = createCoordinatorSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Thông tin đầu mối điều phối không hợp lệ.' });
      return;
    }

    const yearId = String(req.params.yearId);
    const isGddp = parsed.data.programme === 'GDDP';
    const code = isGddp ? 'DIEU_PHOI_GDDP' : 'DIEU_PHOI_HDTN_HN';
    const name = isGddp ? 'Đầu mối Điều phối GDĐP' : 'Đầu mối Điều phối HĐTN-HN';

    const catalog = await prisma.dutyCatalog.upsert({
      where: { code },
      update: { name, reducedPeriodsPerWeek: 0, isCoordinatorRole: true, isActive: true },
      create: { code, name, reducedPeriodsPerWeek: 0, isCoordinatorRole: true, isActive: true },
    });

    const existing = await prisma.dutyAssignment.findFirst({
      where: { academicYearId: yearId, userId: parsed.data.userId, dutyId: catalog.id },
    });
    if (existing) {
      res.status(409).json({ error: `Giáo viên này đã được chỉ định làm ${name} trong năm học hiện tại.` });
      return;
    }

    const created = await prisma.dutyAssignment.create({
      data: {
        academicYearId: yearId,
        userId: parsed.data.userId,
        dutyId: catalog.id,
        scopeNote: parsed.data.scopeNote?.trim() || (isGddp ? 'Toàn trường (GDĐP)' : 'Theo khối / Toàn trường (HĐTN-HN)'),
        effectiveFrom: new Date(parsed.data.effectiveFrom),
      },
      include: {
        user: { select: { id: true, fullName: true } },
        duty: { select: { id: true, code: true, name: true, reducedPeriodsPerWeek: true, isCoordinatorRole: true } },
      },
    });

    await recordAudit({
      actorId: req.user!.id,
      action: 'COORDINATOR_ASSIGNED',
      entityType: 'DutyAssignment',
      entityId: created.id,
      summary: `Chỉ định ${created.user.fullName} làm ${name} (0 tiết/tuần, quyền quản lý & xác nhận)`,
      req,
    });

    res.status(201).json({ dutyAssignment: created });
  } catch (err) {
    next(err);
  }
});

const endDutySchema = z.object({
  effectiveTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày kết thúc không hợp lệ.').nullable(),
});

assignmentsRouter.patch('/duties/:id/end', async (req, res, next) => {
  try {
    const parsed = endDutySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Ngày kết thúc không hợp lệ.' });
      return;
    }
    const existing = await prisma.dutyAssignment.findUnique({
      where: { id: String(req.params.id) },
      include: { user: { select: { fullName: true } }, duty: { select: { name: true } } },
    });
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy phân công kiêm nhiệm.' });
      return;
    }
    const nextEnd = parsed.data.effectiveTo ? new Date(parsed.data.effectiveTo) : null;
    if (nextEnd && nextEnd < existing.effectiveFrom) {
      res.status(400).json({ error: 'Ngày kết thúc hiệu lực phải lớn hơn hoặc bằng ngày bắt đầu.' });
      return;
    }
    const updated = await prisma.dutyAssignment.update({
      where: { id: existing.id },
      data: { effectiveTo: nextEnd },
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'DUTY_EFFECTIVE_TO_UPDATED',
      entityType: 'DutyAssignment',
      entityId: updated.id,
      summary: nextEnd
        ? `Chốt kết thúc kiêm nhiệm "${existing.duty.name}" của ${existing.user.fullName} từ sau ngày ${parsed.data.effectiveTo}`
        : `Mở lại hiệu lực kiêm nhiệm "${existing.duty.name}" của ${existing.user.fullName}`,
      req,
    });
    res.json({ dutyAssignment: updated });
  } catch (err) {
    next(err);
  }
});

assignmentsRouter.delete('/duties/:id', async (req, res, next) => {
  try {
    await prisma.dutyAssignment.delete({ where: { id: String(req.params.id) } });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});


// Tự động xếp tổ chuyên môn cho giáo viên dựa theo môn chính đang giảng dạy trong năm học
assignmentsRouter.post('/years/:yearId/auto-assign-groups', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const list = await prisma.teachingAssignment.findMany({
      where: { academicYearId: yearId },
      include: { subject: { select: { code: true, subjectGroupId: true } } },
    });

    // Đếm số tiết/lớp theo từng (teacherId -> subjectGroupId), bỏ qua môn chung (SHL, GDDP, HDTN_HN)
    const skipCodes = new Set(['SHL', 'GDDP', 'HDTN_HN']);
    const teacherGroupScores = new Map<string, Map<string, number>>();
    for (const item of list) {
      if (!item.subject.subjectGroupId || skipCodes.has(item.subject.code)) continue;
      let scoreMap = teacherGroupScores.get(item.teacherId);
      if (!scoreMap) {
        scoreMap = new Map<string, number>();
        teacherGroupScores.set(item.teacherId, scoreMap);
      }
      const weight = item.periodsPerWeek > 0 ? item.periodsPerWeek : 1;
      scoreMap.set(item.subject.subjectGroupId, (scoreMap.get(item.subject.subjectGroupId) ?? 0) + weight);
    }

    let updatedCount = 0;
    for (const [teacherId, scoreMap] of teacherGroupScores.entries()) {
      let bestGroupId: string | null = null;
      let bestScore = -1;
      for (const [gid, sc] of scoreMap.entries()) {
        if (sc > bestScore) {
          bestScore = sc;
          bestGroupId = gid;
        }
      }
      if (bestGroupId) {
        await prisma.user.update({
          where: { id: teacherId },
          data: { subjectGroupId: bestGroupId },
        });
        updatedCount += 1;
      }
    }

    await recordAudit({
      actorId: req.user!.id,
      action: 'AUTO_ASSIGN_TEACHER_GROUPS',
      entityType: 'SubjectGroup',
      entityId: yearId,
      summary: `Tự động xếp tổ chuyên môn cho ${updatedCount} giáo viên theo môn giảng dạy`,
      req,
    });

    res.json({ updatedCount });
  } catch (err) {
    next(err);
  }
});
