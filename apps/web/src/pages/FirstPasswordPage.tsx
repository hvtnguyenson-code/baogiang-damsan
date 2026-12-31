import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { KeyRound, AlertCircle, CheckCircle2 } from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { getDefaultRouteForUser } from '../lib/roles';
import type { AuthUser } from '../types';

export function FirstPasswordPage() {
  const { user, setUser, logout } = useAuth();
  const navigate = useNavigate();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (newPassword.length < 6) {
      setError('Mật khẩu mới cần ít nhất 6 ký tự.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Xác nhận mật khẩu mới chưa khớp.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest<{ ok: boolean; user: AuthUser }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setUser(res.user);
      setSuccess(true);
      setTimeout(() => {
        navigate(getDefaultRouteForUser(res.user), { replace: true });
      }, 700);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không thể đổi mật khẩu.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#cbd5e1] flex items-center justify-center p-4">
      <div className="w-full max-w-lg ds-card overflow-hidden">
        <div className="bg-[#1e3a8a] text-white px-6 py-4">
          <h1 className="text-lg font-bold flex items-center gap-2">
            <KeyRound className="w-5 h-5" />
            {user?.mustChangePassword ? 'Đổi mật khẩu lần đầu' : 'Đổi mật khẩu tài khoản'}
          </h1>
          <p className="text-xs text-[#dbeafe] mt-1">
            Tài khoản: <strong>{user?.fullName}</strong> ({user?.username})
          </p>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {user?.mustChangePassword && (
            <div className="p-3 rounded bg-[#fffbeb] border border-[#78350f] text-[#78350f] text-sm">
              Để đảm bảo an toàn, vui lòng đổi mật khẩu khởi tạo trước khi vào hệ thống.
            </div>
          )}

          {error && (
            <div role="alert" className="flex items-start gap-2 p-3 rounded bg-[#fff1f2] border border-[#9f1239] text-[#9f1239] text-sm font-medium">
              <AlertCircle className="w-5 h-5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {success && (
            <div className="flex items-center gap-2 p-3 rounded bg-[#ecfdf5] border border-[#065f46] text-[#065f46] text-sm font-medium">
              <CheckCircle2 className="w-5 h-5 shrink-0" />
              <span>Đổi mật khẩu thành công! Đang chuyển vào hệ thống...</span>
            </div>
          )}

          <div>
            <label htmlFor="currentPassword" className="block text-sm font-semibold text-[#1e293b] mb-1">
              Mật khẩu hiện tại
            </label>
            <input
              id="currentPassword"
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="ds-input"
            />
          </div>

          <div>
            <label htmlFor="newPassword" className="block text-sm font-semibold text-[#1e293b] mb-1">
              Mật khẩu mới (tối thiểu 6 ký tự)
            </label>
            <input
              id="newPassword"
              type="password"
              required
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="ds-input"
            />
          </div>

          <div>
            <label htmlFor="confirmPassword" className="block text-sm font-semibold text-[#1e293b] mb-1">
              Nhập lại mật khẩu mới
            </label>
            <input
              id="confirmPassword"
              type="password"
              required
              minLength={6}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="ds-input"
            />
          </div>

          <div className="flex items-center gap-3 pt-2">
            <button type="submit" disabled={submitting || success} className="ds-btn-primary flex-1">
              {submitting ? 'Đang lưu...' : 'Lưu mật khẩu mới'}
            </button>
            {user?.mustChangePassword ? (
              <button
                type="button"
                onClick={async () => {
                  await logout();
                  navigate('/dang-nhap', { replace: true });
                }}
                className="ds-btn-secondary"
              >
                Đăng xuất
              </button>
            ) : (
              <button type="button" onClick={() => navigate(-1)} className="ds-btn-secondary">
                Quay lại
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
