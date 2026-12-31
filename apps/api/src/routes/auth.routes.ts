import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { hashPassword, verifyPassword } from '../lib/password';
import { signSessionToken, setSessionCookie, clearSessionCookie } from '../lib/session';
import { recordAudit } from '../lib/audit';
import { requireAuth } from '../middleware/auth';

export const authRouter = Router();

const loginSchema = z.object({
  username: z.string().trim().min(1, 'Vui lòng nhập tên đăng nhập.'),
  password: z.string().min(1, 'Vui lòng nhập mật khẩu.'),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Vui lòng nhập mật khẩu hiện tại.'),
  newPassword: z
    .string()
    .min(6, 'Mật khẩu mới cần ít nhất 6 ký tự.')
    .max(100, 'Mật khẩu mới quá dài.'),
});

authRouter.post('/login', async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu không hợp lệ.' });
      return;
    }

    const username = parsed.data.username.toLowerCase();
    const user = await prisma.user.findUnique({
      where: { username },
      include: {
        subjectGroup: { select: { name: true } },
        headedGroups: { select: { id: true, name: true }, take: 1 },
      },
    });

    if (!user) {
      res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu không đúng.' });
      return;
    }

    if (!user.isActive) {
      res.status(403).json({ error: 'Tài khoản đã bị khóa. Vui lòng liên hệ Quản trị viên.' });
      return;
    }

    const valid = await verifyPassword(parsed.data.password, user.passwordHash);
    if (!valid) {
      res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu không đúng.' });
      return;
    }

    const token = signSessionToken(user.id, user.tokenVersion);
    setSessionCookie(res, token);

    await recordAudit({
      actorId: user.id,
      action: 'AUTH_LOGIN',
      entityType: 'User',
      entityId: user.id,
      summary: `${user.fullName} (${user.username}) đăng nhập hệ thống`,
      req,
    });

    const headedGroup = user.headedGroups[0] ?? null;
    const effectiveRole: UserRole =
      user.role === UserRole.TEACHER && headedGroup ? UserRole.SUBJECT_HEAD : user.role;
    if (user.role === UserRole.TEACHER && headedGroup) {
      void prisma.user.update({ where: { id: user.id }, data: { role: UserRole.SUBJECT_HEAD } }).catch(() => {});
    }

    res.json({
      user: {
        id: user.id,
        username: user.username,
        fullName: user.fullName,
        role: effectiveRole,
        isTeaching: user.isTeaching,
        isActive: user.isActive,
        mustChangePassword: user.mustChangePassword,
        subjectGroupId: user.subjectGroupId ?? headedGroup?.id ?? null,
        subjectGroupName: user.subjectGroup?.name ?? headedGroup?.name ?? null,
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', requireAuth, async (req, res) => {
  if (req.user) {
    await recordAudit({
      actorId: req.user.id,
      action: 'AUTH_LOGOUT',
      entityType: 'User',
      entityId: req.user.id,
      summary: `${req.user.fullName} (${req.user.username}) đăng xuất`,
      req,
    });
  }
  clearSessionCookie(res);
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

authRouter.post('/change-password', requireAuth, async (req, res, next) => {
  try {
    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu không hợp lệ.' });
      return;
    }

    const currentUser = await prisma.user.findUnique({ where: { id: req.user!.id } });
    if (!currentUser) {
      res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
      return;
    }

    const valid = await verifyPassword(parsed.data.currentPassword, currentUser.passwordHash);
    if (!valid) {
      res.status(400).json({ error: 'Mật khẩu hiện tại không đúng.' });
      return;
    }

    if (parsed.data.currentPassword === parsed.data.newPassword) {
      res.status(400).json({ error: 'Mật khẩu mới phải khác mật khẩu hiện tại.' });
      return;
    }

    const newHash = await hashPassword(parsed.data.newPassword);
    const updated = await prisma.user.update({
      where: { id: currentUser.id },
      data: {
        passwordHash: newHash,
        mustChangePassword: false,
        tokenVersion: { increment: 1 },
      },
      include: { subjectGroup: { select: { name: true } } },
    });

    const newToken = signSessionToken(updated.id, updated.tokenVersion);
    setSessionCookie(res, newToken);

    await recordAudit({
      actorId: updated.id,
      action: 'AUTH_PASSWORD_CHANGED',
      entityType: 'User',
      entityId: updated.id,
      summary: `${updated.fullName} (${updated.username}) đã đổi mật khẩu`,
      req,
    });

    res.json({
      ok: true,
      user: {
        id: updated.id,
        username: updated.username,
        fullName: updated.fullName,
        role: updated.role,
        isTeaching: updated.isTeaching,
        isActive: updated.isActive,
        mustChangePassword: updated.mustChangePassword,
        subjectGroupId: updated.subjectGroupId,
        subjectGroupName: updated.subjectGroup?.name ?? null,
      },
    });
  } catch (err) {
    next(err);
  }
});
