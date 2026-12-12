import type { AuthMeResponse, ScopedCapability } from '@baogiang/contracts';
import {
  canAccessDataReadinessCenter,
  canManageDutyAssignments,
  canManageHistoricalTeaching,
  canManagePpct,
  canManageSpecialProgrammes,
  canManageTeachingOperation,
  canReadAccessibleReporting,
  canReadEffectiveSchedule,
  canReadPersonalReporting,
  canReviewReportingStatements,
  canSubmitPersonalReporting,
  hasSchoolCapability,
} from './capabilities';

export type NavigationFamilyId =
  | 'my-work'
  | 'academic-data'
  | 'assignments'
  | 'teaching-operations'
  | 'reporting-approval'
  | 'administration';

export interface NavigationItem {
  readonly to: string;
  readonly label: string;
  readonly familyId: NavigationFamilyId;
  readonly exactEnd?: boolean;
  readonly actionHint?: string;
  readonly isVisible: (capabilities: ScopedCapability[]) => boolean;
  readonly isMatchActive?: (pathname: string) => boolean;
}

export interface NavigationFamily {
  readonly id: NavigationFamilyId;
  readonly title: string;
  readonly shortTitle: string;
  readonly description: string;
  readonly items: readonly NavigationItem[];
}

export const NAVIGATION_REGISTRY: readonly NavigationItem[] = [
  // 1. Công việc của tôi
  {
    to: '/lich-day',
    label: 'Lịch dạy',
    familyId: 'my-work',
    actionHint: 'Xem lịch dạy cá nhân, toàn trường và so sánh với đồng nghiệp',
    isVisible: canReadEffectiveSchedule,
  },
  {
    to: '/bao-cao-ke-khai',
    label: 'Báo cáo kê khai',
    familyId: 'my-work',
    exactEnd: true,
    actionHint: 'Xem trước, gửi và theo dõi báo cáo kê khai cá nhân',
    isVisible: (c) => canSubmitPersonalReporting(c) || canReadPersonalReporting(c),
  },

  // 2. Dữ liệu năm học
  {
    to: '/quan-tri/san-sang-du-lieu',
    label: 'Trung tâm sẵn sàng dữ liệu',
    familyId: 'teaching-operations',
    actionHint: 'Kiểm tra mức độ sẵn sàng và hướng dẫn nhập dữ liệu tập trung (TKB, PPCT, Lịch sử, GDĐP, HĐTN-HN)',
    isVisible: canAccessDataReadinessCenter,
    isMatchActive: (pathname) => pathname.startsWith('/quan-tri/san-sang-du-lieu'),
  },
  {
    to: '/quan-tri/cau-truc-nam-hoc',
    label: 'Cấu trúc năm học',
    familyId: 'academic-data',
    actionHint: 'Quản lý niên khóa, học kỳ, tuần lễ và danh sách lớp học',
    isVisible: (c) => hasSchoolCapability(c, 'ACADEMIC_STRUCTURE_MANAGE'),
    isMatchActive: (pathname) => pathname.startsWith('/quan-tri/cau-truc-nam-hoc'),
  },
  {
    to: '/quan-tri/thoi-khoa-bieu',
    label: 'Thời khóa biểu và khung tiết',
    familyId: 'teaching-operations',
    actionHint: 'Quản lý khung tiết, nhập thời khóa biểu Đam San và phê duyệt phiên bản',
    isVisible: (c) => hasSchoolCapability(c, 'TIMETABLE_MANAGE'),
    isMatchActive: (pathname) => pathname.startsWith('/quan-tri/thoi-khoa-bieu'),
  },
  {
    to: '/quan-tri/to-chuyen-mon',
    label: 'Tổ chuyên môn',
    familyId: 'academic-data',
    actionHint: 'Quản lý danh mục các tổ bộ môn trong nhà trường',
    isVisible: (c) => hasSchoolCapability(c, 'SUBJECT_GROUP_MANAGE'),
  },
  {
    to: '/quan-tri/mon-hoc',
    label: 'Môn học',
    familyId: 'academic-data',
    actionHint: 'Quản lý danh mục môn học giảng dạy chính thức',
    isVisible: (c) => hasSchoolCapability(c, 'SUBJECT_MANAGE'),
  },
  {
    to: '/quan-tri/phan-cong-to',
    label: 'Phân công tổ chuyên môn',
    familyId: 'assignments',
    actionHint: 'Phân công thành viên và bổ nhiệm tổ trưởng',
    isVisible: (c) => hasSchoolCapability(c, 'SUBJECT_GROUP_MANAGE'),
  },
  {
    to: '/quan-tri/phan-cong-mon',
    label: 'Phân công môn học',
    familyId: 'assignments',
    actionHint: 'Phân công nhân sự giảng dạy các môn học',
    isVisible: (c) => hasSchoolCapability(c, 'SUBJECT_MANAGE'),
  },
  {
    to: '/quan-tri/phan-cong-giang-day',
    label: 'Phân công giảng dạy',
    familyId: 'assignments',
    actionHint: 'Phân công cụ thể giáo viên phụ trách lớp và môn',
    isVisible: (c) => hasSchoolCapability(c, 'SUBJECT_MANAGE'),
  },
  {
    to: '/quan-tri/phan-cong-chu-nhiem',
    label: 'Phân công chủ nhiệm',
    familyId: 'assignments',
    actionHint: 'Phân công giáo viên chủ nhiệm từng lớp trong năm học',
    isVisible: (c) => hasSchoolCapability(c, 'HOMEROOM_ASSIGNMENT_MANAGE'),
  },
  {
    to: '/quan-tri/kiem-nhiem/danh-muc',
    label: 'Danh mục kiêm nhiệm',
    familyId: 'academic-data',
    actionHint: 'Quản lý danh mục các chức danh, nhiệm vụ kiêm nhiệm',
    isVisible: (c) => hasSchoolCapability(c, 'ADDITIONAL_DUTY_CATALOG_MANAGE'),
  },
  {
    to: '/quan-tri/kiem-nhiem/phan-cong',
    label: 'Phân công kiêm nhiệm',
    familyId: 'assignments',
    actionHint: 'Phân công nhiệm vụ kiêm nhiệm theo trường hoặc theo tổ',
    isVisible: canManageDutyAssignments,
  },
  {
    to: '/quan-tri/ppct/nhap',
    label: 'Nhập phân phối chương trình (PPCT)',
    familyId: 'teaching-operations',
    actionHint: 'Nhập và quản lý phân phối chương trình môn học',
    isVisible: canManagePpct,
  },
  {
    to: '/quan-tri/ppct/ap-dung-chuyen-de',
    label: 'Áp dụng chuyên đề',
    familyId: 'teaching-operations',
    actionHint: 'Áp dụng kế hoạch chuyên đề dạy học cho các lớp',
    isVisible: canManagePpct,
  },

  // 3. Điều hành chuyên môn
  {
    to: '/quan-tri/dieu-hanh-chuyen-mon',
    label: 'Điều hành chuyên môn',
    familyId: 'teaching-operations',
    actionHint: 'Tra cứu và xác minh tiết học trước khi xử lý ngoại lệ, dạy thay, giám sát',
    isVisible: (c) => canManageTeachingOperation(c) || hasSchoolCapability(c, 'CALENDAR_EXCEPTION_MANAGE'),
  },
  {    to: '/quan-tri/lich-day-bu',
    label: 'Lịch dạy bù',
    familyId: 'teaching-operations',
    actionHint: 'Thiết lập và theo dõi kế hoạch dạy bù, thay đổi lịch dạy',
    isVisible: canManageTeachingOperation,
  },
  {
    to: '/quan-tri/lich-su-giang-day',
    label: 'Nạp lịch sử giảng dạy',
    familyId: 'teaching-operations',
    actionHint: 'Nạp bằng chứng và dữ liệu lịch sử tiết dạy đã thực hiện',
    isVisible: canManageHistoricalTeaching,
  },
  {
    to: '/quan-tri/chuong-trinh-dac-thu',
    label: 'Hoạt động trải nghiệm và giáo dục địa phương',
    familyId: 'teaching-operations',
    actionHint: 'Quản lý hoạt động trải nghiệm, hướng nghiệp (HĐTN-HN) và giáo dục địa phương (GDĐP)',
    isVisible: canManageSpecialProgrammes,
  },

  // 4. Báo cáo & phê duyệt
  {
    to: '/thong-ke-tiet-day', label: 'Thống kê tiết dạy', familyId: 'reporting-approval',
    actionHint: 'Tổng hợp tiết dạy thực tế và định mức theo thời gian',
    isVisible: (c) => hasSchoolCapability(c, 'REPORTING_STATEMENT_READ'),
  },
  {
    to: '/bao-cao-ke-khai/duoc-xem',
    label: 'Báo cáo được phép xem',
    familyId: 'reporting-approval',
    actionHint: 'Xem và giám sát báo cáo tiết dạy theo tổ hoặc toàn trường',
    isVisible: canReadAccessibleReporting,
  },
  {
    to: '/phe-duyet-bao-cao',
    label: 'Phê duyệt báo cáo',
    familyId: 'reporting-approval',
    actionHint: 'Hàng đợi xem xét và phê duyệt báo cáo kê khai của giáo viên',
    isVisible: canReviewReportingStatements,
  },

  // 5. Quản trị
  {
    to: '/quan-tri/nguoi-dung',
    label: 'Người dùng',
    familyId: 'administration',
    actionHint: 'Quản lý tài khoản cán bộ, giáo viên và nhân viên',
    isVisible: (c) => hasSchoolCapability(c, 'USER_MANAGE'),
  },
  {
    to: '/quan-tri/quyen',
    label: 'Cấp quyền',
    familyId: 'administration',
    actionHint: 'Cấp và thu hồi quyền theo phạm vi công việc của từng người',
    isVisible: (c) => hasSchoolCapability(c, 'CAPABILITY_GRANT'),
  },
  {
    to: '/quan-tri/chinh-sach-nghiep-vu',
    label: 'Thiết lập chuyên môn',
    familyId: 'academic-data',
    actionHint: 'Thiết lập tham số và chính sách vận hành của nhà trường',
    isVisible: (c) => hasSchoolCapability(c, 'BUSINESS_CONFIGURATION_MANAGE'),
  },
  {
    to: '/quan-tri/nhat-ky',
    label: 'Nhật ký',
    familyId: 'administration',
    actionHint: 'Tra cứu lịch sử thao tác và người thực hiện trên hệ thống',
    isVisible: (c) => hasSchoolCapability(c, 'AUDIT_VIEW'),
  },
];

export const NAVIGATION_FAMILIES: readonly {
  id: NavigationFamilyId;
  title: string;
  shortTitle: string;
  description: string;
}[] = [
  {
    id: 'my-work',
    title: 'Công việc của tôi',
    shortTitle: 'Việc của tôi',
    description: 'Lịch dạy cá nhân và kê khai báo giảng',
  },
  {
    id: 'academic-data',
    title: 'Thiết lập năm học',
    shortTitle: 'Thiết lập',
    description: 'Lịch, lớp, danh mục và định mức tiết dạy',
  },
  {
    id: 'assignments',
    title: 'Phân công chuyên môn',
    shortTitle: 'Phân công',
    description: 'Tổ trưởng, tổ, môn, lớp, chủ nhiệm và kiêm nhiệm',
  },
  {
    id: 'teaching-operations',
    title: 'Điều hành chuyên môn',
    shortTitle: 'Điều hành',
    description: 'Thời khóa biểu, PPCT, chương trình và điều chỉnh lịch dạy',
  },
  {
    id: 'reporting-approval',
    title: 'Báo cáo và phê duyệt',
    shortTitle: 'Báo cáo và duyệt',
    description: 'Báo cáo được phép xem và hàng đợi phê duyệt chuyên môn',
  },
  {
    id: 'administration',
    title: 'Quản trị',
    shortTitle: 'Quản trị',
    description: 'Tài khoản, nhật ký và quyền nâng cao',
  },
];

export interface AccessibleFamily {
  readonly id: NavigationFamilyId;
  readonly title: string;
  readonly shortTitle: string;
  readonly description: string;
  readonly items: readonly NavigationItem[];
}

export function getAccessibleNavigationFamilies(capabilities: ScopedCapability[]): readonly AccessibleFamily[] {
  const canAdminister = hasSchoolCapability(capabilities, 'USER_MANAGE');
  const hasAcademicWork = NAVIGATION_REGISTRY.some(item => item.to !== '/quan-tri/san-sang-du-lieu' &&
    ['academic-data', 'assignments', 'teaching-operations', 'reporting-approval'].includes(item.familyId) && item.isVisible(capabilities));
  return NAVIGATION_FAMILIES.map((family) => {
    const familyItems = NAVIGATION_REGISTRY.filter((item) => {
      const familyId = item.to === '/quan-tri/san-sang-du-lieu' && canAdminister && !hasAcademicWork
        ? 'administration' : item.familyId;
      return familyId === family.id && item.isVisible(capabilities);
    });
    return {
      ...family,
      items: familyItems,
    };
  }).filter((family) => family.items.length > 0);
}

export function getAccessibleRoutes(auth: AuthMeResponse | null): readonly NavigationItem[] {
  const capabilities = auth?.capabilities ?? [];
  return NAVIGATION_REGISTRY.filter((item) => item.isVisible(capabilities));
}
