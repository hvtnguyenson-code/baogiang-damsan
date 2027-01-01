import { useEffect, useState, useCallback, useRef } from 'react';
import { NavLink, Outlet, useNavigate, useLocation } from 'react-router-dom';
import {
  LogOut,
  KeyRound,
  ShieldCheck,
  Calendar,
  Bell,
  CheckCheck,
  BookOpen,
  CalendarPlus,
  FileSpreadsheet,
  LayoutGrid,
  UserCircle,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useWorkingYear } from '../context/WorkingYearContext';
import { getNavTabsForUser, ROLE_LABELS } from '../lib/roles';
import { apiRequest } from '../lib/api';

interface NotificationItem {
  id: string;
  title: string;
  message: string;
  link: string | null;
  isRead: boolean;
  createdAt: string;
}

export function Layout() {
  const { user, logout } = useAuth();
  const { years, selectedYearId, setSelectedYearId } = useWorkingYear();
  const navigate = useNavigate();
  const location = useLocation();

  const [notiOpen, setNotiOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);

  const loadNotifications = useCallback(async () => {
    try {
      const res = await apiRequest<{ notifications: NotificationItem[]; unreadCount: number }>('/api/notifications');
      setNotifications(res.notifications);
      setUnreadCount(res.unreadCount);
    } catch {
      // Bỏ qua lỗi mạng tạm thời khi tải thông báo
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    void loadNotifications();
    const timer = window.setInterval(() => void loadNotifications(), 60_000);
    return () => window.clearInterval(timer);
  }, [user, loadNotifications]);

  useEffect(() => {
    setMoreOpen(false);
    setAccountOpen(false);
    setNotiOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!accountOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target as Node)) {
        setAccountOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [accountOpen]);

  if (!user) return null;

  const tabs = getNavTabsForUser(user);
  const changeRoute = tabs.some((t) => t.to === '/ttcm/day-thay') ? '/ttcm/day-thay' : '/day-bu-thay';
  const primaryPaths = new Set(['/lich-day', changeRoute, '/bang-ke']);
  const moreTabs = tabs.filter((t) => !primaryPaths.has(t.to));

  const handleLogout = async () => {
    await logout();
    navigate('/dang-nhap', { replace: true });
  };

  const handleOpenNotification = async (item: NotificationItem) => {
    setNotiOpen(false);
    if (!item.isRead) {
      await apiRequest(`/api/notifications/${item.id}/read`, { method: 'POST' }).catch(() => undefined);
      void loadNotifications();
    }
    if (item.link) navigate(item.link);
  };

  const handleMarkAllRead = async () => {
    await apiRequest('/api/notifications/read-all', { method: 'POST' }).catch(() => undefined);
    void loadNotifications();
  };

  const isMoreActive = moreTabs.some((t) => location.pathname.startsWith(t.to));

  return (
    <div className="min-h-screen flex flex-col bg-[#cbd5e1] overflow-x-hidden">
      <header className="bg-[#0f172a] text-[#f8fafc] border-b-2 border-[#2563eb] print:hidden">
        {/* Header Desktop (md trở lên) + Compact Mobile Header (< 768px, cao <= 56px) */}
        <div className="max-w-7xl mx-auto px-3 md:px-4 h-14 md:h-auto md:py-3 flex items-center justify-between gap-2 md:gap-3">
          <div className="flex items-center gap-2 md:gap-3 min-w-0">
            <div className="w-8 h-8 md:w-9 md:h-9 rounded bg-[#2563eb] flex items-center justify-center font-bold text-white shrink-0">
              <ShieldCheck className="w-4 h-4 md:w-5 md:h-5" />
            </div>
            <div className="min-w-0">
              <div className="font-bold text-sm md:text-base leading-tight tracking-tight truncate">
                Báo giảng Đam San
              </div>
              <div className="hidden md:block text-xs text-[#94a3b8]">
                Trường PTDTNT THPT Đam San · Phiên bản tinh gọn V2
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 md:gap-2.5 shrink-0">
            {years.length > 0 && (
              <label className="inline-flex items-center gap-1 bg-[#1e293b] border border-[#475569] rounded px-2 md:px-2.5 min-h-[36px] md:min-h-[40px] text-xs">
                <Calendar className="w-3.5 h-3.5 md:w-4 md:h-4 text-[#60a5fa] shrink-0 hidden sm:inline" />
                <span className="text-[#cbd5e1] hidden sm:inline">Năm học:</span>
                <select
                  aria-label="Chọn năm học đang làm việc"
                  value={selectedYearId}
                  onChange={(e) => setSelectedYearId(e.target.value)}
                  className="bg-transparent text-white font-semibold focus:outline-none cursor-pointer max-w-[96px] sm:max-w-none pr-0.5 text-[11px] md:text-xs"
                >
                  {years.map((y) => (
                    <option key={y.id} value={y.id} className="text-[#0f172a]">
                      {y.name}{y.isCurrent ? ' (Hiện hành)' : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {/* Chuông thông báo */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setAccountOpen(false);
                  setNotiOpen((v) => !v);
                  void loadNotifications();
                }}
                aria-label="Thông báo"
                className="relative min-h-[38px] min-w-[38px] md:min-h-[44px] md:min-w-[44px] px-2 rounded bg-[#1e293b] hover:bg-[#334155] border border-[#475569] inline-flex items-center justify-center"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 rounded-full bg-[#e11d48] text-white text-[10px] font-bold flex items-center justify-center">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>

              {notiOpen && (
                <div className="fixed md:absolute right-2 md:right-0 left-2 md:left-auto top-14 md:top-auto md:mt-2 md:w-96 bg-white text-[#0f172a] rounded-lg shadow-xl border border-[#94a3b8] z-50 overflow-hidden">
                  <div className="bg-[#1e293b] text-white px-3.5 py-2.5 flex items-center justify-between text-xs font-bold">
                    <span>Thông báo ({unreadCount} chưa đọc)</span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleMarkAllRead()}
                        className="inline-flex items-center gap-1 text-[#93c5fd] hover:underline"
                      >
                        <CheckCheck className="w-3.5 h-3.5" />
                        <span>Đánh dấu đã đọc</span>
                      </button>
                    )}
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-[#e2e8f0]">
                    {notifications.length === 0 ? (
                      <div className="p-5 text-center text-xs text-[#64748b]">Chưa có thông báo nào.</div>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => void handleOpenNotification(n)}
                          className={`w-full text-left px-3.5 py-2.5 hover:bg-[#f1f5f9] ${
                            !n.isRead ? 'bg-[#eff6ff]' : 'bg-white'
                          }`}
                        >
                          <div className="text-xs font-bold text-[#0f172a]">{n.title}</div>
                          <div className="text-xs text-[#334155] mt-0.5">{n.message}</div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Menu tài khoản gọn trên Mobile */}
            <div className="relative md:hidden" ref={accountMenuRef}>
              <button
                type="button"
                onClick={() => {
                  setNotiOpen(false);
                  setAccountOpen((v) => !v);
                }}
                aria-label="Tài khoản"
                className="min-h-[38px] min-w-[38px] px-2 rounded bg-[#1e293b] hover:bg-[#334155] border border-[#475569] inline-flex items-center justify-center"
              >
                <UserCircle className="w-5 h-5" />
              </button>
              {accountOpen && (
                <div className="absolute right-0 mt-2 w-56 bg-white text-[#0f172a] rounded-lg shadow-xl border border-[#94a3b8] z-50 overflow-hidden text-sm">
                  <div className="px-3.5 py-2.5 bg-[#f8fafc] border-b border-[#e2e8f0]">
                    <div className="font-bold text-xs text-[#0f172a] truncate">{user.fullName}</div>
                    <div className="text-[11px] text-[#64748b]">{ROLE_LABELS[user.role]}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate('/doi-mat-khau-lan-dau')}
                    className="w-full px-3.5 py-2.5 text-left text-xs font-semibold hover:bg-[#f1f5f9] flex items-center gap-2 border-b border-[#e2e8f0]"
                  >
                    <KeyRound className="w-4 h-4 text-[#475569]" />
                    <span>Đổi mật khẩu</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="w-full px-3.5 py-2.5 text-left text-xs font-semibold text-[#9f1239] hover:bg-[#fff1f2] flex items-center gap-2"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>Đăng xuất</span>
                  </button>
                </div>
              )}
            </div>

            {/* Khu vực tài khoản Desktop (giữ nguyên) */}
            <div className="text-right hidden md:block pl-1">
              <div className="text-sm font-semibold leading-tight">{user.fullName}</div>
              <div className="text-xs text-[#94a3b8]">{ROLE_LABELS[user.role]}</div>
            </div>

            <button
              type="button"
              onClick={() => navigate('/doi-mat-khau-lan-dau')}
              title="Đổi mật khẩu"
              className="hidden md:inline-flex min-h-[44px] px-3 rounded bg-[#1e293b] hover:bg-[#334155] border border-[#475569] text-xs font-medium items-center gap-1.5"
            >
              <KeyRound className="w-4 h-4" />
              <span className="hidden lg:inline">Đổi mật khẩu</span>
            </button>

            <button
              type="button"
              onClick={handleLogout}
              className="hidden md:inline-flex min-h-[44px] px-3 rounded bg-[#9f1239] hover:bg-[#881337] text-white text-xs font-semibold items-center gap-1.5"
            >
              <LogOut className="w-4 h-4" />
              <span>Đăng xuất</span>
            </button>
          </div>
        </div>

        {/* Thanh Tab Desktop (ẩn trên Mobile vì đã có Bottom Nav) */}
        <nav aria-label="Điều hướng chính" className="hidden md:block bg-[#1e293b] border-t border-[#334155]">
          <div className="max-w-7xl mx-auto px-4 flex items-center gap-1 overflow-x-auto">
            {tabs.map((tab) => (
              <NavLink
                key={tab.to}
                to={tab.to}
                className={({ isActive }) =>
                  [
                    'min-h-[44px] px-4 py-2.5 text-sm font-semibold whitespace-nowrap border-b-4 transition-colors inline-flex items-center',
                    isActive
                      ? 'border-[#3b82f6] text-white bg-[#0f172a]'
                      : 'border-transparent text-[#cbd5e1] hover:text-white hover:bg-[#334155]',
                  ].join(' ')
                }
              >
                {tab.label}
              </NavLink>
            ))}
          </div>
        </nav>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-3 md:px-4 py-3 md:py-5 pb-20 md:pb-6">
        <Outlet />
      </main>

      {/* Bottom Navigation Bar cố định đáy trên Mobile (< 768px) */}
      <nav
        aria-label="Điều hướng di động"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white border-t border-[#cbd5e1] shadow-[0_-2px_8px_rgba(15,23,42,0.08)] pb-[env(safe-area-inset-bottom)] print:hidden"
      >
        <div className="grid grid-cols-4 h-16">
          <NavLink
            to="/lich-day"
            className={({ isActive }) =>
              `flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${
                isActive ? 'text-[#1e3a8a]' : 'text-[#64748b]'
              }`
            }
          >
            <BookOpen className="w-5 h-5" />
            <span>Báo giảng</span>
          </NavLink>
          <NavLink
            to={changeRoute}
            className={({ isActive }) =>
              `flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${
                isActive ? 'text-[#1e3a8a]' : 'text-[#64748b]'
              }`
            }
          >
            <CalendarPlus className="w-5 h-5" />
            <span>Dạy bù/Nghỉ</span>
          </NavLink>
          <NavLink
            to="/bang-ke"
            className={({ isActive }) =>
              `flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${
                isActive ? 'text-[#1e3a8a]' : 'text-[#64748b]'
              }`
            }
          >
            <FileSpreadsheet className="w-5 h-5" />
            <span>Bảng kê</span>
          </NavLink>
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${
              isMoreActive || moreOpen ? 'text-[#1e3a8a]' : 'text-[#64748b]'
            }`}
          >
            <LayoutGrid className="w-5 h-5" />
            <span>Thêm</span>
          </button>
        </div>
      </nav>

      {/* Bottom Sheet / Drawer "Thêm / Quản lý" trên Mobile */}
      {moreOpen && (
        <div className="md:hidden fixed inset-0 z-50 flex flex-col justify-end print:hidden">
          <div
            className="absolute inset-0 bg-black/45"
            onClick={() => setMoreOpen(false)}
          />
          <div className="relative bg-white rounded-t-2xl shadow-2xl border-t border-[#cbd5e1] pb-[env(safe-area-inset-bottom)] max-h-[75vh] overflow-y-auto">
            <div className="px-4 py-3 border-b border-[#e2e8f0] flex items-center justify-between sticky top-0 bg-white">
              <div>
                <div className="font-bold text-sm text-[#0f172a]">Chức năng &amp; Quản lý</div>
                <div className="text-[11px] text-[#64748b]">
                  {user.fullName} · {ROLE_LABELS[user.role]}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="Đóng menu"
                className="p-2 rounded-full hover:bg-[#f1f5f9] text-[#334155]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-3 grid grid-cols-1 gap-1.5">
              {moreTabs.length === 0 ? (
                <div className="p-4 text-center text-xs text-[#64748b]">
                  Tất cả chức năng chính đã hiển thị ở thanh dưới.
                </div>
              ) : (
                moreTabs.map((tab) => (
                  <NavLink
                    key={tab.to}
                    to={tab.to}
                    onClick={() => setMoreOpen(false)}
                    className={({ isActive }) =>
                      `min-h-[44px] px-4 py-2.5 rounded-lg text-sm font-semibold flex items-center border ${
                        isActive
                          ? 'bg-[#eff6ff] text-[#1e3a8a] border-[#93c5fd]'
                          : 'bg-[#f8fafc] text-[#0f172a] border-[#e2e8f0] hover:bg-[#f1f5f9]'
                      }`
                    }
                  >
                    {tab.label}
                  </NavLink>
                ))
              )}
              <div className="pt-2 mt-1 border-t border-[#e2e8f0] grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    navigate('/doi-mat-khau-lan-dau');
                  }}
                  className="ds-btn-secondary text-xs"
                >
                  <KeyRound className="w-4 h-4" />
                  <span>Đổi mật khẩu</span>
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="min-h-[44px] px-3 rounded bg-[#9f1239] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Đăng xuất</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
