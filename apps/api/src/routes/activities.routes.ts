import { Router } from 'express';
import ExcelJS from 'exceljs';
import { ChangeStatus, SpecialProgrammeType, UserRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { recordAudit } from '../lib/audit';
import { requireAuth } from '../middleware/auth';

export const activitiesRouter = Router();
activitiesRouter.use(requireAuth);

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

// Danh sách hoạt động GDĐP & HĐTN-HN
activitiesRouter.get('/years/:yearId', async (req, res, next) => {
  try {
    const yearId = String(req.params.yearId);
    const perms = await getActivityPermissions(yearId, req.user!.id, req.user!.role);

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

    // Xác định subjectId của GDĐP và HĐTN-HN để liên kết trực tiếp với PPCT / Kế hoạch đã nạp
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
      activities,
      classes,
      teachers: perms.canManage ? teachers : [],
      ppctTopics: {
        GDDP: gddpLessons,
        HDTN_HN: hdtnLessons,
      },
      canManage: perms.canManage,
      canManageGddp: perms.canManageGddp,
      canManageHdtn: perms.canManageHdtn,
    });
  } catch (err) {
    next(err);
  }
});

// Đặc tả Mục 11 & Bảng T38:
// - scope === 'CLASS': Tổ chức theo lớp (hệ số 1,0) -> LUÔN tự động gán GVCN hiện hành của từng lớp được chọn (1 bản ghi/lớp)
// - scope === 'GRADE' | 'SCHOOL': Tổ chức theo khối / toàn trường (hệ số 1,5) -> giao cho 1 hoặc nhiều GV tham gia,
//   mỗi GV được tính = Số tiết thực dạy × 1,5 (1 bản ghi/GV, tuyệt đối không nhân theo số lớp)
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

    const perms = await getActivityPermissions(yearId, req.user!.id, req.user!.role);
    const allowedForProg =
      data.programmeType === SpecialProgrammeType.GDDP ? perms.canManageGddp : perms.canManageHdtn;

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

    // NHÁNH 1: THEO LỚP (Bảng T38R1 & B8) -> Tự động gán GVCN của từng lớp, hệ số 1,0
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
          error: `Các lớp sau chưa có Giáo viên chủ nhiệm: ${missingHomeroom.map((c) => c.name).join(', ')}. Theo đặc tả, hoạt động theo lớp luôn do GVCN thực hiện (hệ số 1,0) — vui lòng gán GVCN ở mục Phân công trước.`,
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
      const convertedPerClass = Number((rawP * 1.0).toFixed(2));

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
              note: finalNote || null,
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
        summary: `Giao hoạt động ${data.programmeType} theo lớp: "${finalTitle}" cho ${createdList.length} lớp (${classNames}) — ${rawP} tiết × 1,0 = ${convertedPerClass} tiết/GVCN`,
        req,
      });

      res.status(201).json({
        activity: createdList[0],
        activities: createdList,
        count: createdList.length,
        periodsPerTeacher: convertedPerClass,
      });
      return;
    }

    // NHÁNH 2: THEO KHỐI / TOÀN TRƯỜNG (Bảng T38R2/R3 & B9) -> Nhiều GV tham gia, mỗi GV = Số tiết thực dạy × 1,5 (1 bản ghi/GV)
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

    const rawP = data.rawPeriods ?? (data.periodsCount ? Number((data.periodsCount / 1.5).toFixed(2)) : 1);
    const convertedPerTeacher = Number((rawP * 1.5).toFixed(2));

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
            note: finalNote || null,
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
      summary: `Giao hoạt động ${data.programmeType} (${effectiveScope === 'SCHOOL' ? 'Toàn trường' : 'Theo khối'}): "${finalTitle}" cho ${createdList.length} GV (${teacherNames}) — ${rawP} tiết × 1,5 = ${convertedPerTeacher} tiết/GV`,
      req,
    });

    res.status(201).json({
      activity: createdList[0],
      activities: createdList,
      count: createdList.length,
      periodsPerTeacher: convertedPerTeacher,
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

// Xác nhận đã thực hiện hoạt động GDĐP / HĐTN-HN (Quy tắc OR: Đầu mối điều phối đúng chương trình HOẶC BGH)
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

    // Sheet 1: Tổng hợp theo GV (chỉ tính các buổi đã xác nhận)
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

    // Sheet 2: Chi tiết từng buổi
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
