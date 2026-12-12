import { Navigate, Route, Routes } from 'react-router-dom';
import { CapabilityRoute, FirstLoginRoute, LoginRoute, ProtectedRoute } from './auth/route-guards';
import { AppLayout } from './layouts/AppLayout';
import { useAuth } from './auth/auth-context';
import { AuthLayout } from './layouts/AuthLayout';
import { AccessDeniedPage } from './pages/AccessDeniedPage';
import { FirstPasswordChangePage } from './pages/FirstPasswordChangePage';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { SystemStatusPage } from './pages/SystemStatusPage';
import { ProfilePage } from './pages/ProfilePage';
import { UsersPage } from './pages/UsersPage';
import { CatalogPage } from './pages/CatalogPage';
import { TemporalAssignmentsPage } from './pages/TemporalAssignmentsPage';
import { CapabilitiesPage } from './pages/CapabilitiesPage';
import { AuditPage } from './pages/AuditPage';
import { DutyCatalogPage } from './pages/DutyCatalogPage';
import { DutyAssignmentsPage } from './pages/DutyAssignmentsPage';
import { AcademicYearsPage } from './pages/AcademicYearsPage';
import { AcademicCalendarPage } from './pages/AcademicCalendarPage';
import { SchoolClassesPage } from './pages/SchoolClassesPage';
import { TeachingAssignmentsPage } from './pages/TeachingAssignmentsPage';
import { HomeroomAssignmentsPage } from './pages/HomeroomAssignmentsPage';
import { AccessibleReportingStatementsPage } from './pages/AccessibleReportingStatementsPage';
import { TeachingStatisticsPage } from './pages/TeachingStatisticsPage';
import { PendingReportingStatementsPage } from './pages/PendingReportingStatementsPage';
import { ReportingStatementDetailPage } from './pages/ReportingStatementDetailPage';
import { ReportingStatementsPage } from './pages/ReportingStatementsPage';
import { ProfessionalConfigurationPage } from './pages/BusinessConfigurationPage';
import { PpctImportPage } from './pages/PpctImportPage';
import { PpctSpecializedStudyPage } from './pages/PpctSpecializedStudyPage';
import { SpecialProgrammeWorkspacePage } from './pages/SpecialProgrammeWorkspacePage';
import { EffectiveSchedulePage } from './pages/EffectiveSchedulePage';
import { HistoricalTeachingPage } from './pages/HistoricalTeachingPage';
import { MakeupSchedulingPage } from './pages/MakeupSchedulingPage';
import { TeachingOperationsPage } from './pages/TeachingOperationsPage';
import { TimetableAdminPage } from './pages/TimetableAdminPage';
import { DataReadinessPage } from './pages/DataReadinessPage';
import { NotificationsPage } from './pages/NotificationsPage';
import type { BusinessPolicyUiAdapter } from './lib/business-policy-ui-registry';
import {
  canAccessDataReadinessCenter,
  canManageDutyAssignments,
  canManageHistoricalTeaching,
  canManagePpct,
  canManageSpecialProgrammes,
  canManageTeachingOperation,
  canManageTimetable,
  canOpenReportingDetail,
  canReadAccessibleReporting,
  canReadPersonalReporting,
  canReviewReportingStatements,
  canSubmitPersonalReporting,
  hasCapability,
  hasSchoolCapability,
} from './lib/capabilities';

function SpecialProgrammeRoute() {
  const { auth } = useAuth();
  return <SpecialProgrammeWorkspacePage canAssignCoordinators={hasSchoolCapability(auth?.capabilities ?? [], 'APPROVAL_VICE_PRINCIPAL')} />;
}

export default function App({ businessPolicyAdapters }: { businessPolicyAdapters?: readonly BusinessPolicyUiAdapter[] } = {}) {
  return (
    <Routes>
      <Route element={<LoginRoute />}>
        <Route element={<AuthLayout />}><Route path="/dang-nhap" element={<LoginPage />} /></Route>
      </Route>
      <Route element={<FirstLoginRoute />}>
        <Route element={<AuthLayout />}><Route path="/doi-mat-khau-lan-dau" element={<FirstPasswordChangePage />} /></Route>
      </Route>
      <Route element={<ProtectedRoute />}>
        <Route element={<AppLayout />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/thong-bao" element={<NotificationsPage />} />
          <Route path="/ho-so" element={<ProfilePage />} />
          <Route element={<CapabilityRoute allow={(c) => hasCapability(c, 'TEACHER_BASE', 'PERSONAL')} />}><Route path="/lich-day" element={<EffectiveSchedulePage />} /></Route>
          <Route element={<CapabilityRoute allow={(c) => canSubmitPersonalReporting(c) || canReadPersonalReporting(c)} />}><Route path="/bao-cao-ke-khai" element={<ReportingStatementsPage />} /></Route>
          <Route element={<CapabilityRoute allow={canReadAccessibleReporting} />}><Route path="/bao-cao-ke-khai/duoc-xem" element={<AccessibleReportingStatementsPage />} /></Route>
          <Route element={<CapabilityRoute allow={(c) => hasSchoolCapability(c, 'REPORTING_STATEMENT_READ')} />}><Route path="/thong-ke-tiet-day" element={<TeachingStatisticsPage />} /></Route>
          <Route element={<CapabilityRoute allow={canOpenReportingDetail} />}><Route path="/bao-cao-ke-khai/:revisionId" element={<ReportingStatementDetailPage />} /></Route>
          <Route element={<CapabilityRoute allow={canReviewReportingStatements} />}><Route path="/phe-duyet-bao-cao" element={<PendingReportingStatementsPage />} /></Route>
          <Route element={<CapabilityRoute allow={(c) => hasSchoolCapability(c, 'USER_MANAGE')} />}><Route path="/quan-tri/nguoi-dung" element={<UsersPage />} /></Route>
          <Route element={<CapabilityRoute allow={(c) => hasSchoolCapability(c, 'SUBJECT_GROUP_MANAGE')} />}>
            <Route path="/quan-tri/to-chuyen-mon" element={<CatalogPage kind="subject-groups" />} />
            <Route path="/quan-tri/phan-cong-to" element={<TemporalAssignmentsPage kind="subject-group-memberships" />} />
          </Route>
          <Route element={<CapabilityRoute allow={(c) => hasSchoolCapability(c, 'SUBJECT_MANAGE')} />}>
            <Route path="/quan-tri/mon-hoc" element={<CatalogPage kind="subjects" />} />
            <Route path="/quan-tri/phan-cong-mon" element={<TemporalAssignmentsPage kind="staff-subjects" />} />
            <Route path="/quan-tri/phan-cong-giang-day" element={<TeachingAssignmentsPage />} />
          </Route>
          <Route element={<CapabilityRoute allow={(c) => hasSchoolCapability(c, 'HOMEROOM_ASSIGNMENT_MANAGE')} />}><Route path="/quan-tri/phan-cong-chu-nhiem" element={<HomeroomAssignmentsPage />} /></Route>
          <Route element={<CapabilityRoute allow={(c) => hasSchoolCapability(c, 'CAPABILITY_GRANT')} />}><Route path="/quan-tri/quyen" element={<CapabilitiesPage />} /></Route>
          <Route element={<CapabilityRoute allow={(c) => hasSchoolCapability(c, 'AUDIT_VIEW')} />}><Route path="/quan-tri/nhat-ky" element={<AuditPage />} /></Route>
          <Route element={<CapabilityRoute allow={(c) => hasSchoolCapability(c, 'ADDITIONAL_DUTY_CATALOG_MANAGE')} />}><Route path="/quan-tri/kiem-nhiem/danh-muc" element={<DutyCatalogPage />} /></Route>
          <Route element={<CapabilityRoute allow={canManageDutyAssignments} />}><Route path="/quan-tri/kiem-nhiem/phan-cong" element={<DutyAssignmentsPage />} /></Route>
          <Route element={<CapabilityRoute allow={canAccessDataReadinessCenter} />}>
            <Route path="/quan-tri/san-sang-du-lieu" element={<DataReadinessPage />} />
          </Route>
          <Route element={<CapabilityRoute allow={(c) => hasSchoolCapability(c, 'ACADEMIC_STRUCTURE_MANAGE')} />}>
            <Route path="/quan-tri/cau-truc-nam-hoc" element={<AcademicYearsPage />} />
            <Route path="/quan-tri/cau-truc-nam-hoc/:academicYearId" element={<Navigate to="lich" replace />} />
            <Route path="/quan-tri/cau-truc-nam-hoc/:academicYearId/lich" element={<AcademicCalendarPage />} />
            <Route path="/quan-tri/cau-truc-nam-hoc/:academicYearId/lop" element={<SchoolClassesPage />} />
          </Route>
          <Route element={<CapabilityRoute allow={canManageTimetable} />}>
            <Route path="/quan-tri/thoi-khoa-bieu" element={<TimetableAdminPage />} />
          </Route>
          <Route element={<CapabilityRoute allow={(c) => hasSchoolCapability(c, 'BUSINESS_CONFIGURATION_MANAGE')} />}>
            <Route path="/quan-tri/chinh-sach-nghiep-vu" element={<ProfessionalConfigurationPage adapters={businessPolicyAdapters} />} />
          </Route>
          <Route element={<CapabilityRoute allow={canManagePpct} />}>
            <Route path="/quan-tri/ppct/nhap" element={<PpctImportPage />} />
            <Route path="/quan-tri/ppct/ap-dung-chuyen-de" element={<PpctSpecializedStudyPage />} />
          </Route>
          <Route element={<CapabilityRoute allow={canManageSpecialProgrammes} />}>
            <Route path="/quan-tri/chuong-trinh-dac-thu" element={<SpecialProgrammeRoute />} />
          </Route>
          <Route element={<CapabilityRoute allow={canManageHistoricalTeaching} />}>
            <Route path="/quan-tri/lich-su-giang-day" element={<HistoricalTeachingPage />} />
          </Route>
          <Route element={<CapabilityRoute allow={(c) => canManageTeachingOperation(c) || hasSchoolCapability(c, 'CALENDAR_EXCEPTION_MANAGE')} />}><Route path="/quan-tri/dieu-hanh-chuyen-mon" element={<TeachingOperationsPage />} /></Route>
          <Route element={<CapabilityRoute allow={canManageTeachingOperation} />}>
            <Route path="/quan-tri/lich-day-bu" element={<MakeupSchedulingPage />} />
          </Route>
        </Route>
      </Route>
      <Route path="/trang-thai-he-thong" element={<SystemStatusPage />} />
      <Route path="/khong-co-quyen" element={<AccessDeniedPage />} />
      <Route path="/login" element={<Navigate to="/dang-nhap" replace />} />
      <Route path="/system-status" element={<Navigate to="/trang-thai-he-thong" replace />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
