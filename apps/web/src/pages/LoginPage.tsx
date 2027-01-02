import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogIn, ShieldCheck, AlertCircle, User, Lock, Eye, EyeOff } from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { getDefaultRouteForUser } from '../lib/roles';
import type { AuthUser } from '../types';

/** Biểu trưng tròn Trường Đam San, tự chuyển sang huy hiệu SVG DS khi chưa có file ảnh */
function SchoolLogo({ sizeClass }: { sizeClass: string }) {
  const [imgError, setImgError] = useState(false);

  return (
    <div
      className={`${sizeClass} rounded-full bg-white border border-amber-200/80 shadow-md flex items-center justify-center overflow-hidden shrink-0`}
    >
      {!imgError ? (
        <img
          src="/logo-damsan.png"
          alt="Logo Trường PTDTNT THPT Đam San"
          onError={() => setImgError(true)}
          className="w-full h-full object-contain p-0.5"
        />
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-[#1e3a8a] to-[#0f172a] text-white">
          <ShieldCheck className="w-[42%] h-[42%] text-amber-300" />
          <span className="text-[9px] font-extrabold tracking-tight leading-none mt-0.5">DS</span>
        </div>
      )}
    </div>
  );
}

/** Dải hoa văn thổ cẩm Êđê lặp ngang ở cạnh đáy trang đăng nhập */
function EdeBrocadeStrip() {
  return (
    <div className="relative z-10 w-full shrink-0 select-none pointer-events-none">
      {/* Đường lượn sóng xanh đậm tạo chiều sâu phía trên dải thổ cẩm */}
      <svg
        viewBox="0 0 1440 28"
        preserveAspectRatio="none"
        className="block w-full h-3 md:h-4 text-[#0f172a]/50"
        aria-hidden="true"
      >
        <path
          fill="currentColor"
          d="M0,16 C240,28 480,0 720,14 C960,28 1200,2 1440,14 L1440,28 L0,28 Z"
        />
      </svg>
      <div className="w-full h-3.5 md:h-4 bg-[#0f172a] overflow-hidden border-t border-amber-400/50">
        <svg className="w-full h-full" aria-hidden="true">
          <defs>
            <pattern id="ede-brocade" width="32" height="16" patternUnits="userSpaceOnUse">
              {/* Nền xanh đen */}
              <rect width="32" height="16" fill="#0f172a" />
              {/* Hình thoi lớn đỏ đô */}
              <polygon points="16,1 30,8 16,15 2,8" fill="#b91c1c" />
              {/* Hình thoi giữa trắng */}
              <polygon points="16,3.5 24,8 16,12.5 8,8" fill="#f8fafc" />
              {/* Tâm thoi vàng đồng */}
              <polygon points="16,5.5 20,8 16,10.5 12,8" fill="#f59e0b" />
              {/* Họa tiết góc */}
              <polygon points="0,0 4,0 0,3" fill="#f59e0b" />
              <polygon points="32,0 28,0 32,3" fill="#f59e0b" />
              <polygon points="0,16 4,16 0,13" fill="#f59e0b" />
              <polygon points="32,16 28,16 32,13" fill="#f59e0b" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#ede-brocade)" />
        </svg>
      </div>
    </div>
  );
}

export function LoginPage() {
  const { setUser } = useAuth();
  const navigate = useNavigate();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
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
    <div className="relative min-h-[100dvh] w-full overflow-hidden flex flex-col justify-between bg-[#0f172a]">
      {/* Lớp ảnh nền bình minh cao nguyên kèm fallback gradient xanh navy */}
      <div
        className="absolute inset-0 bg-cover bg-center"
        style={{
          backgroundImage:
            "url('/login-bg.webp'), linear-gradient(135deg, #0f172a 0%, #1e3a8a 100%)",
        }}
        aria-hidden="true"
      />
      {/* Lớp phủ gradient giữ chữ bên trái sắc nét nhưng vẫn khoe trọn ngôi trường ở giữa */}
      <div
        className="absolute inset-0 bg-gradient-to-b from-[#0f172a]/70 via-[#0f172a]/35 to-[#0f172a]/70 md:bg-gradient-to-r md:from-[#0f172a]/75 md:via-[#0f172a]/20 md:to-[#0f172a]/35"
        aria-hidden="true"
      />

      {/* Nội dung chính */}
      <main className="relative z-10 flex-1 w-full max-w-6xl mx-auto px-3 md:px-8 py-3 md:py-8 flex flex-col md:grid md:grid-cols-12 md:gap-8 md:items-center justify-between">
        {/* Banner gọn trên Mobile (< md) */}
        <div className="md:hidden pt-3 pb-2 px-2 text-center flex flex-col items-center gap-1.5">
          <SchoolLogo sizeClass="w-12 h-12" />
          <div className="text-[11px] font-semibold tracking-[0.16em] text-amber-200 uppercase drop-shadow">
            Trường PTDTNT THPT Đam San
          </div>
          <h1 className="text-xl font-extrabold tracking-wide text-white uppercase drop-shadow">
            Hệ thống Báo giảng
          </h1>
          <span className="inline-flex rounded-full bg-[#0f172a]/55 backdrop-blur-sm border border-amber-300/40 px-3 py-1 text-[11px] font-medium text-amber-100">
            Chuyên môn – Chính xác – Minh bạch
          </span>
        </div>

        {/* Cột trái nhận diện trường trên Desktop (md+) */}
        <div className="hidden md:flex md:col-span-7 flex-col items-start text-left space-y-5">
          <div className="flex items-center gap-4">
            <SchoolLogo sizeClass="w-14 h-14" />
            <div className="h-10 w-px bg-white/30" aria-hidden="true" />
            <div>
              <div className="text-sm font-semibold tracking-[0.18em] text-blue-100 uppercase drop-shadow">
                TRƯỜNG PTDTNT THPT
              </div>
              <div
                className="text-4xl lg:text-5xl font-extrabold tracking-wide text-white leading-none mt-1"
                style={{ textShadow: '0 2px 14px rgba(245, 158, 11, 0.35), 0 2px 6px rgba(15, 23, 42, 0.7)' }}
              >
                ĐAM SAN
              </div>
            </div>
          </div>

          {/* Dải phân cách kim cương */}
          <div className="flex items-center gap-2.5 w-64" aria-hidden="true">
            <div className="h-px flex-1 bg-gradient-to-r from-amber-300/80 to-white/40" />
            <span className="w-1.5 h-1.5 rotate-45 bg-white/80" />
            <span className="w-2.5 h-2.5 rotate-45 bg-amber-300 shadow-sm" />
            <span className="w-1.5 h-1.5 rotate-45 bg-white/80" />
            <div className="h-px flex-1 bg-gradient-to-l from-amber-300/80 to-white/40" />
          </div>

          <h1 className="text-2xl lg:text-3xl font-bold leading-snug text-white drop-shadow max-w-xl">
            HỆ THỐNG BÁO GIẢNG &amp; THỐNG KÊ TIẾT DẠY
          </h1>

          <div className="inline-flex rounded-full bg-[#0f172a]/55 backdrop-blur-sm border border-amber-300/40 px-4 py-1.5 text-sm font-medium text-amber-100 shadow-sm">
            Chuyên môn – Chính xác – Minh bạch
          </div>
        </div>

        {/* Cột phải: Thẻ đăng nhập nổi màu trắng */}
        <div className="w-full md:col-span-5">
          <div className="bg-white/95 backdrop-blur-md rounded-2xl border border-white/60 shadow-2xl p-4 sm:p-5 md:p-7 lg:p-8 mx-auto w-full max-w-md md:max-w-none">
            <div className="flex flex-col items-center text-center mb-3.5 md:mb-5">
              <div className="hidden md:block mb-2.5">
                <SchoolLogo sizeClass="w-12 h-12" />
              </div>
              <h2 className="text-lg md:text-xl font-bold text-[#0f172a] tracking-tight">
                ĐĂNG NHẬP HỆ THỐNG
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Nhập tài khoản và mật khẩu đã được cấp
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3 md:space-y-4">
              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2 p-2.5 md:p-3 rounded-lg bg-[#fff1f2] border border-[#9f1239] text-[#9f1239] text-xs md:text-sm font-medium"
                >
                  <AlertCircle className="w-4 h-4 md:w-5 md:h-5 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <div>
                <label htmlFor="username" className="block text-xs md:text-sm font-semibold text-[#1e293b] mb-1">
                  Tên đăng nhập
                </label>
                <div className="relative">
                  <User
                    className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="username"
                    type="text"
                    autoComplete="username"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Ví dụ: admin hoặc gv.diali"
                    className="w-full h-11 pl-9 pr-3 rounded-lg border border-slate-300 bg-white text-sm text-[#0f172a] placeholder:text-slate-400 focus:outline-none focus:border-[#2563eb] focus:ring-2 focus:ring-[#2563eb]/20 transition-colors"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="password" className="block text-xs md:text-sm font-semibold text-[#1e293b] mb-1">
                  Mật khẩu
                </label>
                <div className="relative">
                  <Lock
                    className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Nhập mật khẩu"
                    className="w-full h-11 pl-9 pr-10 rounded-lg border border-slate-300 bg-white text-sm text-[#0f172a] placeholder:text-slate-400 focus:outline-none focus:border-[#2563eb] focus:ring-2 focus:ring-[#2563eb]/20 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-slate-700 focus:outline-none"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 rounded-lg bg-gradient-to-r from-[#1d4ed8] to-[#2563eb] hover:from-[#1e40af] hover:to-[#1d4ed8] disabled:opacity-60 text-white font-semibold text-sm shadow-md inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                <span>{submitting ? 'Đang đăng nhập...' : 'Đăng nhập'}</span>
              </button>
            </form>

            <div className="mt-3.5 md:mt-5 pt-3 border-t border-slate-200 text-[11px] text-slate-500 text-center leading-relaxed">
              <div>Tài khoản do Quản trị viên nhà trường cấp.</div>
              <div>Lần đầu đăng nhập, hệ thống sẽ yêu cầu đổi mật khẩu mới.</div>
            </div>
          </div>
        </div>
      </main>

      {/* Dải hoa văn thổ cẩm Êđê ở cạnh đáy */}
      <EdeBrocadeStrip />
    </div>
  );
}
