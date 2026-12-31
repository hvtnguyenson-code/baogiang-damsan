import { useEffect, useState, useCallback } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { LogOut, KeyRound, ShieldCheck, Calendar, Bell, CheckCheck } from 'lucide-react';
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

  const [notiOpen, setNotiOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);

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

  if (!user) return null;

  const tabs = getNavTabsForUser(user);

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

  return (
    <div className="min-h-screen flex flex-col bg-[#cbd5e1]">
      <header className="bg-[#0f172a] text-[#f8fafc] border-b-2 border-[#2563eb]">
        <div className="max-w-7xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded bg-[#2563eb] flex items-center justify-center font-bold text-white shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <div className="font-bold text-base leading-tight tracking-tight">
                Báo giảng Đam San
              </div>
              <div className="text-xs text-[#94a3b8]">
                Trường PTDTNT THPT Đam San · Phiên bản tinh gọn V2
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {years.length > 0 && (
              <label className="inline-flex items-center gap-1.5 bg-[#1e293b] border border-[#475569] rounded px-2.5 min-h-[40px] text-xs">
                <Calendar className="w-4 h-4 text-[#60a5fa] shrink-0" />
                <span className="text-[#cbd5e1] hidden sm:inline">Năm học:</span>
                <select
                  aria-label="Chọn năm học đang làm việc"
                  value={selectedYearId}
                  onChange={(e) => setSelectedYearId(e.target.value)}
                  className="bg-transparent text-white font-semibold focus:outline-none cursor-pointer pr-1"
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
                  setNotiOpen((v) => !v);
                  void loadNotifications();
                }}
                aria-label="Thông báo"
                className="relative min-h-[44px] min-w-[44px] px-2.5 rounded bg-[#1e293b] hover:bg-[#334155] border border-[#475569] inline-flex items-center justify-center"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#e11d48] text-white text-[10px] font-bold flex items-center justify-center">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>

              {notiOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white text-[#0f172a] rounded-lg shadow-xl border border-[#94a3b8] z-50 overflow-hidden">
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

            <div className="text-right hidden md:block pl-1">
              <div className="text-sm font-semibold leading-tight">{user.fullName}</div>
              <div className="text-xs text-[#94a3b8]">{ROLE_LABELS[user.role]}</div>
            </div>

            <button
              type="button"
              onClick={() => navigate('/doi-mat-khau-lan-dau')}
              title="Đổi mật khẩu"
              className="min-h-[44px] px-3 rounded bg-[#1e293b] hover:bg-[#334155] border border-[#475569] text-xs font-medium inline-flex items-center gap-1.5"
            >
              <KeyRound className="w-4 h-4" />
              <span className="hidden lg:inline">Đổi mật khẩu</span>
            </button>

            <button
              type="button"
              onClick={handleLogout}
              className="min-h-[44px] px-3 rounded bg-[#9f1239] hover:bg-[#881337] text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <LogOut className="w-4 h-4" />
              <span>Đăng xuất</span>
            </button>
          </div>
        </div>

        <nav aria-label="Điều hướng chính" className="bg-[#1e293b] border-t border-[#334155]">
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

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 py-5">
        <Outlet />
      </main>
    </div>
  );
}
