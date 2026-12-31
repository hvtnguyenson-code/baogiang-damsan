import type { Request, Response, NextFunction } from 'express';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { SESSION_COOKIE_NAME, verifySessionToken, clearSessionCookie } from '../lib/session';

export interface AuthUser {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
  isTeaching: boolean;
  isActive: boolean;
  mustChangePassword: boolean;
  subjectGroupId: string | null;
  subjectGroupName: string | null;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const token = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  if (!token) {
    res.status(401).json({ error: 'Vui lòng đăng nhập để tiếp tục.' });
    return;
  }

  const payload = verifySessionToken(token);
  if (!payload) {
    clearSessionCookie(res);
    res.status(401).json({ error: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.' });
    return;
  }

  const user = await prisma.user.findUnique({
    where: { id: payload.userId },
    include: {
      subjectGroup: { select: { name: true } },
      headedGroups: { select: { id: true, name: true }, take: 1 },
    },
  });

  if (!user || !user.isActive || user.tokenVersion !== payload.tokenVersion) {
    clearSessionCookie(res);
    res.status(401).json({ error: 'Phiên đăng nhập không còn hiệu lực. Vui lòng đăng nhập lại.' });
    return;
  }

  // Nếu giáo viên đang giữ vị trí Tổ trưởng chuyên môn của 1 tổ (do PHT bổ nhiệm)
  // nhưng tài khoản vẫn còn nhãn TEACHER, tự động kích hoạt quyền hiệu lực SUBJECT_HEAD.
  const headedGroup = user.headedGroups[0] ?? null;
  const effectiveRole: UserRole =
    user.role === UserRole.TEACHER && headedGroup ? UserRole.SUBJECT_HEAD : user.role;
  if (user.role === UserRole.TEACHER && headedGroup) {
    // Tự đồng bộ cột User.role trong DB cho các Tổ trưởng đã bổ nhiệm trước đó (không ảnh hưởng dữ liệu khác)
    void prisma.user.update({ where: { id: user.id }, data: { role: UserRole.SUBJECT_HEAD } }).catch(() => {});
  }

  req.user = {
    id: user.id,
    username: user.username,
    fullName: user.fullName,
    role: effectiveRole,
    isTeaching: user.isTeaching,
    isActive: user.isActive,
    mustChangePassword: user.mustChangePassword,
    subjectGroupId: user.subjectGroupId ?? headedGroup?.id ?? null,
    subjectGroupName: user.subjectGroup?.name ?? headedGroup?.name ?? null,
  };

  next();
}

export function requireRoles(...allowed: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Vui lòng đăng nhập để tiếp tục.' });
      return;
    }
    if (!allowed.includes(req.user.role)) {
      res.status(403).json({ error: 'Bạn không có thẩm quyền thực hiện thao tác này.' });
      return;
    }
    next();
  };
}
