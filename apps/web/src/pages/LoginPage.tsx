import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogIn, ShieldCheck, AlertCircle } from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { getDefaultRouteForUser } from '../lib/roles';
import type { AuthUser } from '../types';

export function LoginPage() {
  const { setUser } = useAuth();
  const navigate = useNavigate();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      setUser(res.user);
      navigate(getDefaultRouteForUser(res.user), { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Đăng nhập không thành công.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-[100dvh] bg-[#cbd5e1] flex items-center justify-center p-3 md:p-4">
      <div className="w-full max-w-4xl grid grid-cols-1 md:grid-cols-12 gap-3 md:gap-5 items-stretch">
        {/* Cột thông tin nhà trường (5/12) */}
        <div className="md:col-span-5 bg-[#0f172a] text-[#f8fafc] rounded-lg border border-[#334155] p-4 md:p-6 flex flex-col justify-between">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded bg-[#1e3a8a] text-xs font-semibold mb-2.5 md:mb-4">
              <ShieldCheck className="w-4 h-4" />
              Hệ thống chuyên môn nội bộ
            </div>
            <h1 className="text-xl md:text-2xl font-bold leading-snug mb-1.5 md:mb-3">
              Báo giảng &amp; Thống kê Tiết dạy
            </h1>
            <p className="text-xs md:text-sm text-[#cbd5e1] leading-snug md:leading-relaxed">
              Trường PTDTNT THPT Đam San — Tự động hóa lịch báo giảng từ Thời khóa biểu, Phân phối
              chương trình và theo dõi định mức tiết dạy.
            </p>
          </div>

          <div className="mt-3 pt-2.5 md:mt-6 md:pt-4 border-t border-[#334155] text-[11px] md:text-xs text-[#94a3b8] space-y-0.5 md:space-y-1.5">
            <div>Tài khoản do Quản trị viên nhà trường cấp.</div>
            <div>Lần đầu đăng nhập, hệ thống sẽ yêu cầu đổi mật khẩu mới.</div>
          </div>
        </div>

        {/* Cột biểu mẫu đăng nhập (7/12) */}
        <div className="md:col-span-7 ds-card overflow-hidden flex flex-col">
          <div className="bg-[#1e293b] text-white px-4 py-3 md:px-6 md:py-4">
            <h2 className="text-base md:text-lg font-bold">Đăng nhập hệ thống</h2>
            <p className="text-xs text-[#cbd5e1] mt-0.5">
              Nhập tên đăng nhập và mật khẩu đã được cấp
            </p>
          </div>

          <form onSubmit={handleSubmit} className="p-4 space-y-3.5 md:p-6 md:space-y-5 flex-1 flex flex-col justify-center">
            {error && (
              <div
                role="alert"
                className="flex items-start gap-2.5 p-3.5 rounded bg-[#fff1f2] border border-[#9f1239] text-[#9f1239] text-sm font-medium"
              >
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div>
              <label htmlFor="username" className="block text-sm font-semibold text-[#1e293b] mb-1 md:mb-1.5">
                Tên đăng nhập
              </label>
              <input
                id="username"
                type="text"
                autoComplete="username"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Ví dụ: admin hoặc gv.diali"
                className="ds-input"
              />
            </div>

            <div>
              <label htmlFor="password" className="block text-sm font-semibold text-[#1e293b] mb-1 md:mb-1.5">
                Mật khẩu
              </label>
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Nhập mật khẩu"
                className="ds-input"
              />
            </div>

            <button type="submit" disabled={submitting} className="ds-btn-primary w-full">
              <LogIn className="w-4 h-4" />
              <span>{submitting ? 'Đang đăng nhập...' : 'Đăng nhập'}</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
