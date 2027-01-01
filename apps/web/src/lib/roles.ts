import type { AuthUser, UserRole } from '../types';

export const ROLE_LABELS: Record<UserRole, string> = {
  ADMIN: 'Quản trị viên',
  PRINCIPAL: 'Hiệu trưởng',
  DEPUTY_PRINCIPAL: 'Phó Hiệu trưởng chuyên môn',
  SUBJECT_HEAD: 'Tổ trưởng chuyên môn',
  TEACHER: 'Giáo viên',
  STAFF: 'Nhân viên',
};

export const ROLE_OPTIONS: { value: UserRole; label: string; hint: string }[] = [
  { value: 'TEACHER', label: 'Giáo viên', hint: 'Lịch dạy, báo giảng, dạy bù, bảng kê cá nhân' },
  { value: 'SUBJECT_HEAD', label: 'Tổ trưởng chuyên môn', hint: 'Điều phối dạy thay nội bộ tổ, kiểm tra và duyệt bảng kê của tổ' },
  { value: 'DEPUTY_PRINCIPAL', label: 'Phó Hiệu trưởng chuyên môn', hint: 'Thiết lập năm học, phân công, TKB/PPCT, điều phối dạy thay toàn trường và thống kê' },
  { value: 'PRINCIPAL', label: 'Hiệu trưởng', hint: 'Giám sát toàn trường, phê duyệt và báo cáo thống kê' },
  { value: 'STAFF', label: 'Nhân viên', hint: 'Quyền truy cập hạn chế theo nhiệm vụ' },
  { value: 'ADMIN', label: 'Quản trị viên', hint: 'Tài khoản, nhật ký, hệ thống và hỗ trợ PHT thiết lập chuyên môn' },
];

export const ROLE_BADGE_CLASS: Record<UserRole, string> = {
  ADMIN: 'bg-[#1e293b] text-white',
  PRINCIPAL: 'bg-[#78350f] text-white',
  DEPUTY_PRINCIPAL: 'bg-[#1e3a8a] text-white',
  SUBJECT_HEAD: 'bg-[#0f766e] text-white',
  TEACHER: 'bg-[#e2e8f0] text-[#0f172a] border border-[#94a3b8]',
  STAFF: 'bg-[#f1f5f9] text-[#334155] border border-[#94a3b8]',
};

export interface NavTab {
  to: string;
  label: string;
}

export function getNavTabsForUser(user: AuthUser): NavTab[] {
  if (user.role === 'ADMIN') {
    return [
      { to: '/lich-day', label: 'Báo giảng' },
      { to: '/quan-tri/tai-khoan', label: 'Tài khoản' },
      { to: '/pht/thiet-lap', label: 'Thiết lập' },
      { to: '/pht/phan-cong', label: 'Phân công' },
      { to: '/pht/tkb-ppct', label: 'TKB & PPCT' },
      { to: '/ttcm/day-thay', label: 'Dạy thay/bù' },
      { to: '/hoat-dong', label: 'GDĐP/HĐTN' },
      { to: '/duyet-thong-ke', label: 'Thống kê' },
      { to: '/quan-tri/nhat-ky', label: 'Nhật ký' },
      { to: '/quan-tri/he-thong', label: 'Hệ thống' },
    ];
  }

  const tabs: NavTab[] = [];

  // Với mọi tài khoản có giảng dạy (GV, TTCM, PHT, HT), "Lịch báo giảng" luôn ở vị trí đầu tiên
  if (user.isTeaching || user.role === 'TEACHER') {
    tabs.push({ to: '/lich-day', label: 'Lịch báo giảng' });
  }

  if (user.role === 'DEPUTY_PRINCIPAL') {
    tabs.push(
      { to: '/pht/thiet-lap', label: 'Thiết lập năm học' },
      { to: '/pht/phan-cong', label: 'Phân công chuyên môn' },
      { to: '/pht/tkb-ppct', label: 'TKB & PPCT' },
      { to: '/ttcm/day-thay', label: 'Dạy thay / Dạy bù' },
      { to: '/duyet-thong-ke', label: 'Duyệt & Thống kê' },
    );
  } else if (user.role === 'PRINCIPAL') {
    tabs.push(
      { to: '/duyet-thong-ke', label: 'Giám sát & Thống kê toàn trường' },
      { to: '/ttcm/day-thay', label: 'Dạy thay / Dạy bù' },
    );
    if (!tabs.some((t) => t.to === '/lich-day')) {
      tabs.unshift({ to: '/lich-day', label: 'Lịch báo giảng' });
    }
  } else if (user.role === 'SUBJECT_HEAD') {
    tabs.push(
      { to: '/ttcm/day-thay', label: 'Dạy thay / Dạy bù' },
      { to: '/duyet-thong-ke', label: 'Duyệt bảng kê tổ' },
    );
  }

  if (user.isTeaching || user.role === 'TEACHER') {
    if (!tabs.some((t) => t.to === '/ttcm/day-thay')) {
      tabs.push({ to: '/day-bu-thay', label: 'Dạy bù / Nghỉ dạy' });
    }
    tabs.push(
      { to: '/hoat-dong', label: 'GDĐP / HĐTN-HN' },
      { to: '/bang-ke', label: 'Bảng kê cá nhân' },
    );
  }

  if (tabs.length === 0) {
    tabs.push({ to: '/lich-day', label: 'Lịch báo giảng' });
  }

  return tabs;
}

export function getDefaultRouteForUser(user: AuthUser): string {
  if (user.mustChangePassword) return '/doi-mat-khau-lan-dau';
  if (user.isTeaching || user.role === 'TEACHER' || user.role === 'SUBJECT_HEAD' || user.role === 'DEPUTY_PRINCIPAL' || user.role === 'PRINCIPAL') {
    return '/lich-day';
  }
  const tabs = getNavTabsForUser(user);
  return tabs[0]?.to ?? '/lich-day';
}
