import { Router } from 'express';
import { UserRole } from '@prisma/client';
import ExcelJS from 'exceljs';
import multer from 'multer';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { hashPassword } from '../lib/password';
import { recordAudit } from '../lib/audit';
import { requireAuth, requireRoles } from '../middleware/auth';

export const adminRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

// Tất cả route trong file này chỉ dành cho Quản trị viên (ADMIN)
adminRouter.use(requireAuth, requireRoles(UserRole.ADMIN));

const ROLE_LABELS: Record<UserRole, string> = {
  ADMIN: 'Quản trị viên',
  PRINCIPAL: 'Hiệu trưởng',
  DEPUTY_PRINCIPAL: 'Phó Hiệu trưởng chuyên môn',
  SUBJECT_HEAD: 'Tổ trưởng chuyên môn',
  TEACHER: 'Giáo viên',
  STAFF: 'Nhân viên',
};

const createUserSchema = z.object({
  fullName: z.string().trim().min(2, 'Họ và tên cần ít nhất 2 ký tự.').max(120),
  username: z
    .string()
    .trim()
    .min(3, 'Tên đăng nhập cần ít nhất 3 ký tự.')
    .max(50)
    .regex(/^[a-zA-Z0-9._-]+$/, 'Tên đăng nhập chỉ gồm chữ không dấu, số và dấu chấm/gạch ngang/gạch dưới.'),
  password: z.string().min(6, 'Mật khẩu khởi tạo cần ít nhất 6 ký tự.').max(100),
  role: z.nativeEnum(UserRole),
  isTeaching: z.boolean().optional(),
  subjectGroupId: z.string().nullable().optional(),
});

const updateUserSchema = z.object({
  fullName: z.string().trim().min(2, 'Họ và tên cần ít nhất 2 ký tự.').max(120).optional(),
  role: z.nativeEnum(UserRole).optional(),
  isTeaching: z.boolean().optional(),
  subjectGroupId: z.string().nullable().optional(),
});

const resetPasswordSchema = z.object({
  newPassword: z.string().min(6, 'Mật khẩu mới cần ít nhất 6 ký tự.').max(100),
});

async function checkUniqueLeadershipRole(role: UserRole, excludeUserId?: string): Promise<string | null> {
  if (role !== UserRole.PRINCIPAL && role !== UserRole.DEPUTY_PRINCIPAL) {
    return null;
  }
  const existing = await prisma.user.findFirst({
    where: {
      role,
      isActive: true,
      ...(excludeUserId ? { NOT: { id: excludeUserId } } : {}),
    },
    select: { fullName: true, username: true },
  });
  if (existing) {
    return `Hiện đã có ${ROLE_LABELS[role]} đang hoạt động là ${existing.fullName} (${existing.username}). Vui lòng chuyển vai trò hoặc khóa tài khoản cũ trước khi gán người mới.`;
  }
  return null;
}

// Tải file Excel mẫu nhập danh sách tài khoản
adminRouter.get('/users/template', async (_req, res, next) => {
  try {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('DanhSach_TaiKhoan');
    ws.addRow(['Họ và tên', 'Tên đăng nhập', 'Mật khẩu khởi tạo', 'Vai trò (TEACHER / SUBJECT_HEAD / STAFF)', 'Tên Tổ chuyên môn (tùy chọn)']);
    ws.addRow(['Nguyễn Văn An', 'gv.nguyenvanan', 'DamSan@2026', 'TEACHER', 'Tổ Khoa học Tự nhiên']);
    ws.addRow(['Trần Thị Bình', 'gv.tranthibinh', 'DamSan@2026', 'TEACHER', 'Tổ Khoa học Xã hội']);
    ws.getRow(1).font = { bold: true };
    ws.columns.forEach((col) => {
      col.width = 28;
    });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="mau-nhap-tai-khoan-damsan.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    next(err);
  }
});

// Nhập tài khoản hàng loạt từ Excel
adminRouter.post('/users/import-excel', upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'Vui lòng chọn tệp Excel (.xlsx).' });
      return;
    }

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(req.file.buffer as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    if (!ws) {
      res.status(400).json({ error: 'Tệp Excel không có sheet nào.' });
      return;
    }

    const groups = await prisma.subjectGroup.findMany();
    const groupMap = new Map<string, string>();
    groups.forEach((g) => groupMap.set(g.name.trim().toLowerCase(), g.id));

    let createdCount = 0;
    const skipped: string[] = [];

    for (let r = 2; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const fullName = String(row.getCell(1).value ?? '').trim();
      const username = String(row.getCell(2).value ?? '').trim().toLowerCase();
      const password = String(row.getCell(3).value ?? '').trim() || 'DamSan@2026';
      const roleRaw = String(row.getCell(4).value ?? 'TEACHER').trim().toUpperCase();
      const groupName = String(row.getCell(5).value ?? '').trim().toLowerCase();

      if (!fullName && !username) continue;
      if (fullName.length < 2 || username.length < 3 || !/^[a-z0-9._-]+$/.test(username)) {
        skipped.push(`Dòng ${r}: Họ tên hoặc tên đăng nhập "${username}" không hợp lệ.`);
        continue;
      }

      // Chặn import tự động gán ADMIN/PRINCIPAL/DEPUTY_PRINCIPAL để tránh gán nhầm quyền lãnh đạo
      const role: UserRole =
        roleRaw === 'SUBJECT_HEAD'
          ? UserRole.SUBJECT_HEAD
          : roleRaw === 'STAFF'
            ? UserRole.STAFF
            : UserRole.TEACHER;

      const exists = await prisma.user.findUnique({ where: { username } });
      if (exists) {
        skipped.push(`Dòng ${r}: Tên đăng nhập "${username}" đã tồn tại — bỏ qua.`);
        continue;
      }

      const passwordHash = await hashPassword(password);
      await prisma.user.create({
        data: {
          fullName,
          username,
          passwordHash,
          role,
          isTeaching: role !== UserRole.STAFF,
          isActive: true,
          mustChangePassword: true,
          subjectGroupId: groupMap.get(groupName) ?? null,
        },
      });
      createdCount++;
    }

    await recordAudit({
      actorId: req.user!.id,
      action: 'USERS_IMPORTED_EXCEL',
      entityType: 'User',
      summary: `Nhập hàng loạt ${createdCount} tài khoản từ tệp ${req.file.originalname}`,
      req,
    });

    res.status(201).json({ createdCount, skipped });
  } catch (err) {
    next(err);
  }
});

// Danh sách tài khoản + tìm kiếm nhanh
adminRouter.get('/users', async (req, res, next) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const roleFilter = typeof req.query.role === 'string' && req.query.role in UserRole
      ? (req.query.role as UserRole)
      : undefined;

    const users = await prisma.user.findMany({
      where: {
        ...(roleFilter ? { role: roleFilter } : {}),
        ...(q
          ? {
              OR: [
                { fullName: { contains: q, mode: 'insensitive' } },
                { username: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: [{ isActive: 'desc' }, { fullName: 'asc' }],
      select: {
        id: true,
        username: true,
        fullName: true,
        role: true,
        isTeaching: true,
        isActive: true,
        mustChangePassword: true,
        subjectGroupId: true,
        subjectGroup: { select: { id: true, name: true } },
        createdAt: true,
      },
    });

    const subjectGroups = await prisma.subjectGroup.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    });

    res.json({ users, subjectGroups });
  } catch (err) {
    next(err);
  }
});

// Tạo tài khoản mới (4 trường chính, kích hoạt ngay, bắt đổi MK lần đầu)
adminRouter.post('/users', async (req, res, next) => {
  try {
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu không hợp lệ.' });
      return;
    }

    const username = parsed.data.username.toLowerCase();
    const exists = await prisma.user.findUnique({ where: { username } });
    if (exists) {
      res.status(409).json({ error: `Tên đăng nhập "${username}" đã tồn tại.` });
      return;
    }

    const conflict = await checkUniqueLeadershipRole(parsed.data.role);
    if (conflict) {
      res.status(409).json({ error: conflict });
      return;
    }

    const defaultTeaching =
      parsed.data.isTeaching ??
      (parsed.data.role !== UserRole.ADMIN && parsed.data.role !== UserRole.STAFF);

    const passwordHash = await hashPassword(parsed.data.password);
    const created = await prisma.user.create({
      data: {
        username,
        fullName: parsed.data.fullName,
        passwordHash,
        role: parsed.data.role,
        isTeaching: defaultTeaching,
        isActive: true,
        mustChangePassword: true,
        subjectGroupId: parsed.data.subjectGroupId || null,
      },
      select: {
        id: true,
        username: true,
        fullName: true,
        role: true,
        isTeaching: true,
        isActive: true,
        mustChangePassword: true,
        subjectGroupId: true,
        subjectGroup: { select: { id: true, name: true } },
        createdAt: true,
      },
    });

    await recordAudit({
      actorId: req.user!.id,
      action: 'USER_CREATED',
      entityType: 'User',
      entityId: created.id,
      summary: `Tạo tài khoản ${created.fullName} (${created.username}) — vai trò ${ROLE_LABELS[created.role]}`,
      req,
    });

    res.status(201).json({ user: created });
  } catch (err) {
    next(err);
  }
});

// Cập nhật họ tên / vai trò / tổ
adminRouter.patch('/users/:id', async (req, res, next) => {
  try {
    const parsed = updateUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu không hợp lệ.' });
      return;
    }

    const target = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
      return;
    }

    if (target.id === req.user!.id && parsed.data.role && parsed.data.role !== UserRole.ADMIN) {
      res.status(400).json({ error: 'Bạn không thể tự đổi vai trò Quản trị viên của chính mình.' });
      return;
    }

    if (parsed.data.role && target.isActive) {
      const conflict = await checkUniqueLeadershipRole(parsed.data.role, target.id);
      if (conflict) {
        res.status(409).json({ error: conflict });
        return;
      }
    }

    const roleChanged = parsed.data.role && parsed.data.role !== target.role;
    const updated = await prisma.user.update({
      where: { id: target.id },
      data: {
        ...(parsed.data.fullName !== undefined ? { fullName: parsed.data.fullName } : {}),
        ...(parsed.data.role !== undefined ? { role: parsed.data.role } : {}),
        ...(parsed.data.isTeaching !== undefined ? { isTeaching: parsed.data.isTeaching } : {}),
        ...(parsed.data.subjectGroupId !== undefined ? { subjectGroupId: parsed.data.subjectGroupId } : {}),
        ...(roleChanged ? { tokenVersion: { increment: 1 } } : {}),
      },
      select: {
        id: true,
        username: true,
        fullName: true,
        role: true,
        isTeaching: true,
        isActive: true,
        mustChangePassword: true,
        subjectGroupId: true,
        subjectGroup: { select: { id: true, name: true } },
        createdAt: true,
      },
    });

    await recordAudit({
      actorId: req.user!.id,
      action: 'USER_UPDATED',
      entityType: 'User',
      entityId: updated.id,
      summary: `Cập nhật tài khoản ${updated.fullName} (${updated.username}) — vai trò ${ROLE_LABELS[updated.role]}`,
      req,
    });

    res.json({ user: updated });
  } catch (err) {
    next(err);
  }
});

// Khóa / Mở khóa tài khoản
adminRouter.post('/users/:id/toggle-active', async (req, res, next) => {
  try {
    const target = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
      return;
    }

    if (target.id === req.user!.id) {
      res.status(400).json({ error: 'Bạn không thể tự khóa tài khoản đang đăng nhập.' });
      return;
    }

    const nextActive = !target.isActive;
    if (nextActive) {
      const conflict = await checkUniqueLeadershipRole(target.role, target.id);
      if (conflict) {
        res.status(409).json({ error: conflict });
        return;
      }
    }

    const updated = await prisma.user.update({
      where: { id: target.id },
      data: {
        isActive: nextActive,
        tokenVersion: { increment: 1 },
      },
      select: {
        id: true,
        username: true,
        fullName: true,
        role: true,
        isTeaching: true,
        isActive: true,
        mustChangePassword: true,
        subjectGroupId: true,
        subjectGroup: { select: { id: true, name: true } },
        createdAt: true,
      },
    });

    await recordAudit({
      actorId: req.user!.id,
      action: nextActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
      entityType: 'User',
      entityId: updated.id,
      summary: `${nextActive ? 'Mở khóa' : 'Khóa'} tài khoản ${updated.fullName} (${updated.username})`,
      req,
    });

    res.json({ user: updated });
  } catch (err) {
    next(err);
  }
});

// Đặt lại mật khẩu
adminRouter.post('/users/:id/reset-password', async (req, res, next) => {
  try {
    const parsed = resetPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu không hợp lệ.' });
      return;
    }

    const target = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
      return;
    }

    const passwordHash = await hashPassword(parsed.data.newPassword);
    await prisma.user.update({
      where: { id: target.id },
      data: {
        passwordHash,
        mustChangePassword: true,
        tokenVersion: { increment: 1 },
      },
    });

    await recordAudit({
      actorId: req.user!.id,
      action: 'USER_PASSWORD_RESET',
      entityType: 'User',
      entityId: target.id,
      summary: `Đặt lại mật khẩu cho ${target.fullName} (${target.username})`,
      req,
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Nhật ký thao tác (hỗ trợ tìm kiếm theo nội dung hoặc người thực hiện)

// Xóa tài khoản giáo viên an toàn (chặn xóa chính mình, chặn xóa Admin cuối cùng, cảnh báo nếu đã có dữ liệu lịch sử)
adminRouter.delete('/users/:id', async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const force = req.query.force === 'true';

    if (id === req.user!.id) {
      res.status(400).json({ error: 'Không thể tự xóa tài khoản đang đăng nhập.' });
      return;
    }

    const target = await prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        username: true,
        fullName: true,
        role: true,
        isActive: true,
      },
    });
    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
      return;
    }

    if (target.role === UserRole.ADMIN && target.isActive) {
      const otherAdmins = await prisma.user.count({
        where: { role: UserRole.ADMIN, isActive: true, id: { not: id } },
      });
      if (otherAdmins === 0) {
        res.status(400).json({ error: 'Không thể xóa tài khoản Quản trị hệ thống hoạt động duy nhất.' });
        return;
      }
    }

    // Kiểm tra các dữ liệu nghiệp vụ gắn với tài khoản
    const [tkbCount, assignCount, stmtCount, actCount, changeCount] = await Promise.all([
      prisma.timetableEntry.count({ where: { teacherId: id } }),
      prisma.teachingAssignment.count({ where: { teacherId: id } }),
      prisma.reportingStatement.count({ where: { teacherId: id } }),
      prisma.specialActivity.count({ where: { teacherId: id } }),
      prisma.scheduleChange.count({
        where: { OR: [{ originalTeacherId: id }, { substituteTeacherId: id }] },
      }),
    ]);

    const linkedParts: string[] = [];
    if (tkbCount > 0) linkedParts.push(`${tkbCount} tiết TKB`);
    if (assignCount > 0) linkedParts.push(`${assignCount} phân công giảng dạy`);
    if (stmtCount > 0) linkedParts.push(`${stmtCount} bảng kê`);
    if (actCount > 0) linkedParts.push(`${actCount} hoạt động GDĐP/HĐTN`);
    if (changeCount > 0) linkedParts.push(`${changeCount} biến động lịch dạy`);

    if (linkedParts.length > 0 && !force) {
      res.status(409).json({
        error: `Tài khoản "${target.fullName}" đang gắn với ${linkedParts.join(', ')}. Khuyên dùng "Khóa tài khoản" để bảo toàn lịch sử; chỉ xóa vĩnh viễn nếu đây là tài khoản mẫu hoặc tạo nhầm.`,
        requiresForce: true,
        linkedSummary: linkedParts.join(', '),
      });
      return;
    }

    await prisma.$transaction([
      prisma.schoolClass.updateMany({ where: { homeroomTeacherId: id }, data: { homeroomTeacherId: null } }),
      prisma.subjectGroup.updateMany({ where: { headTeacherId: id }, data: { headTeacherId: null } }),
      prisma.user.delete({ where: { id } }),
    ]);

    await recordAudit({
      actorId: req.user!.id,
      action: force ? 'USER_FORCE_DELETED' : 'USER_DELETED',
      entityType: 'User',
      entityId: id,
      summary: `Xóa tài khoản ${target.fullName} (${target.username})${linkedParts.length > 0 ? ` [xóa kèm: ${linkedParts.join(', ')}]` : ''}`,
      req,
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Dọn sạch toàn bộ tài khoản mẫu "(Mẫu)" và tổ chuyên môn mẫu (TO_KHTN, TO_KHXH) trong 1 giao dịch
adminRouter.post('/cleanup-sample-data', async (req, res, next) => {
  try {
    const sampleUsers = await prisma.user.findMany({
      where: {
        id: { not: req.user!.id },
        role: { not: UserRole.ADMIN },
        OR: [
          { fullName: { contains: '(Mẫu)', mode: 'insensitive' } },
          { username: { in: ['hieutruong', 'phohieutruong', 'totruong.khxh', 'gv.diali'] } },
        ],
      },
      select: { id: true, fullName: true, username: true },
    });

    const sampleGroups = await prisma.subjectGroup.findMany({
      where: {
        OR: [
          { code: { in: ['TO_KHTN', 'TO_KHXH'] } },
          { name: { in: ['Tổ Khoa học Tự nhiên', 'Tổ Khoa học Xã hội'] } },
        ],
      },
      select: { id: true, name: true },
    });

    const userIds = sampleUsers.map((u) => u.id);
    const groupIds = sampleGroups.map((g) => g.id);

    await prisma.$transaction(async (tx) => {
      if (userIds.length > 0) {
        await tx.schoolClass.updateMany({
          where: { homeroomTeacherId: { in: userIds } },
          data: { homeroomTeacherId: null },
        });
        await tx.subjectGroup.updateMany({
          where: { headTeacherId: { in: userIds } },
          data: { headTeacherId: null },
        });
        await tx.user.deleteMany({ where: { id: { in: userIds } } });
      }
      if (groupIds.length > 0) {
        await tx.user.updateMany({
          where: { subjectGroupId: { in: groupIds } },
          data: { subjectGroupId: null },
        });
        await tx.subject.updateMany({
          where: { subjectGroupId: { in: groupIds } },
          data: { subjectGroupId: null },
        });
        await tx.subjectGroup.deleteMany({ where: { id: { in: groupIds } } });
      }
    });

    await recordAudit({
      actorId: req.user!.id,
      action: 'CLEANUP_SAMPLE_DATA',
      entityType: 'System',
      summary: `Dọn sạch dữ liệu mẫu: ${userIds.length} tài khoản mẫu, ${groupIds.length} tổ mẫu`,
      req,
    });

    res.json({
      deletedUsers: userIds.length,
      deletedGroups: groupIds.length,
      deletedUserNames: sampleUsers.map((u) => u.fullName),
      deletedGroupNames: sampleGroups.map((g) => g.name),
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/audit-logs', async (req, res, next) => {
  try {
    const limit = Math.min(Number(req.query.limit || '150'), 300);
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';

    const logs = await prisma.auditLog.findMany({
      take: limit,
      where: q
        ? {
            OR: [
              { summary: { contains: q, mode: 'insensitive' } },
              { action: { contains: q, mode: 'insensitive' } },
              { actor: { fullName: { contains: q, mode: 'insensitive' } } },
              { actor: { username: { contains: q, mode: 'insensitive' } } },
            ],
          }
        : undefined,
      orderBy: { createdAt: 'desc' },
      include: {
        actor: { select: { id: true, fullName: true, username: true, role: true } },
      },
    });
    res.json({ logs });
  } catch (err) {
    next(err);
  }
});

// Trạng thái hệ thống
adminRouter.get('/system-status', async (_req, res, next) => {
  try {
    const startedAt = Date.now();
    await prisma.$queryRaw`SELECT 1`;
    const dbLatencyMs = Date.now() - startedAt;

    const [totalUsers, activeUsers, totalYears, totalAuditLogs] = await Promise.all([
      prisma.user.count(),
      prisma.user.count({ where: { isActive: true } }),
      prisma.academicYear.count(),
      prisma.auditLog.count(),
    ]);

    res.json({
      status: 'ok',
      version: '2.0.0',
      nodeVersion: process.version,
      uptimeSeconds: Math.floor(process.uptime()),
      dbLatencyMs,
      counts: {
        totalUsers,
        activeUsers,
        totalYears,
        totalAuditLogs,
      },
    });
  } catch (err) {
    next(err);
  }
});
