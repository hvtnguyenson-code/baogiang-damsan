import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { WorkingYearProvider } from './context/WorkingYearContext';
import { Layout } from './components/Layout';
import { LoginPage } from './pages/LoginPage';
import { FirstPasswordPage } from './pages/FirstPasswordPage';
import { AdminUsersPage } from './pages/AdminUsersPage';
import { AdminAuditPage } from './pages/AdminAuditPage';
import { SystemStatusPage } from './pages/SystemStatusPage';
import { PhtSetupPage } from './pages/PhtSetupPage';
import { PhtAssignmentsPage } from './pages/PhtAssignmentsPage';
import { PhtTkbPpctPage } from './pages/PhtTkbPpctPage';
import { TeacherSchedulePage } from './pages/TeacherSchedulePage';
import { ChangesMakeupPage } from './pages/ChangesMakeupPage';
import { SpecialActivitiesPage } from './pages/SpecialActivitiesPage';
import { TeacherStatementPage } from './pages/TeacherStatementPage';
import { ApprovalStatsPage } from './pages/ApprovalStatsPage';
import { getDefaultRouteForUser } from './lib/roles';
import type { UserRole } from './types';

function FullscreenLoading() {
  return (
    <div className="min-h-screen bg-[#cbd5e1] flex items-center justify-center text-sm font-semibold text-[#1e293b]">
      Đang tải hệ thống Báo giảng Đam San...
    </div>
  );
}

function ProtectedRoute({
  children,
  roles,
}: {
  children: React.ReactNode;
  roles?: UserRole[];
}) {
  const { user, loading } = useAuth();
  if (loading) return <FullscreenLoading />;
  if (!user) return <Navigate to="/dang-nhap" replace />;
  if (user.mustChangePassword) return <Navigate to="/doi-mat-khau-lan-dau" replace />;
  if (roles && !roles.includes(user.role)) {
    return <Navigate to={getDefaultRouteForUser(user)} replace />;
  }
  return <>{children}</>;
}

function HomeRedirect() {
  const { user, loading } = useAuth();
  if (loading) return <FullscreenLoading />;
  if (!user) return <Navigate to="/dang-nhap" replace />;
  return <Navigate to={getDefaultRouteForUser(user)} replace />;
}

function LoginGuard() {
  const { user, loading } = useAuth();
  if (loading) return <FullscreenLoading />;
  if (user) return <Navigate to={getDefaultRouteForUser(user)} replace />;
  return <LoginPage />;
}

function PasswordChangeGuard() {
  const { user, loading } = useAuth();
  if (loading) return <FullscreenLoading />;
  if (!user) return <Navigate to="/dang-nhap" replace />;
  return <FirstPasswordPage />;
}

export function App() {
  return (
    <AuthProvider>
      <WorkingYearProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/dang-nhap" element={<LoginGuard />} />
            <Route path="/doi-mat-khau-lan-dau" element={<PasswordChangeGuard />} />

            <Route
              element={
                <ProtectedRoute>
                  <Layout />
                </ProtectedRoute>
              }
            >
              {/* Quản trị viên (Admin) */}
              <Route
                path="/quan-tri/tai-khoan"
                element={
                  <ProtectedRoute roles={['ADMIN']}>
                    <AdminUsersPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/quan-tri/nhat-ky"
                element={
                  <ProtectedRoute roles={['ADMIN']}>
                    <AdminAuditPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/quan-tri/he-thong"
                element={
                  <ProtectedRoute roles={['ADMIN']}>
                    <SystemStatusPage />
                  </ProtectedRoute>
                }
              />

              {/* PHT chuyên môn & Admin (hỗ trợ PHT) */}
              <Route
                path="/pht/thiet-lap"
                element={
                  <ProtectedRoute roles={['DEPUTY_PRINCIPAL', 'ADMIN']}>
                    <PhtSetupPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/pht/phan-cong"
                element={
                  <ProtectedRoute roles={['DEPUTY_PRINCIPAL', 'ADMIN']}>
                    <PhtAssignmentsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/pht/tkb-ppct"
                element={
                  <ProtectedRoute roles={['DEPUTY_PRINCIPAL', 'ADMIN']}>
                    <PhtTkbPpctPage />
                  </ProtectedRoute>
                }
              />

              {/* Báo giảng tự động, Biến động & Hoạt động đặc thù */}
              <Route path="/lich-day" element={<TeacherSchedulePage />} />
              <Route path="/day-bu-thay" element={<ChangesMakeupPage mode="personal" />} />
              <Route path="/hoat-dong" element={<SpecialActivitiesPage />} />
              <Route
                path="/ttcm/day-thay"
                element={
                  <ProtectedRoute roles={['SUBJECT_HEAD', 'DEPUTY_PRINCIPAL', 'PRINCIPAL', 'ADMIN']}>
                    <ChangesMakeupPage mode="coordinator" />
                  </ProtectedRoute>
                }
              />

              {/* Bảng kê chốt Snapshot & Tuyến duyệt TTCM / PHT / HT & Thống kê */}
              <Route path="/bang-ke" element={<TeacherStatementPage />} />
              <Route
                path="/duyet-thong-ke"
                element={
                  <ProtectedRoute roles={['SUBJECT_HEAD', 'DEPUTY_PRINCIPAL', 'PRINCIPAL', 'ADMIN']}>
                    <ApprovalStatsPage />
                  </ProtectedRoute>
                }
              />
            </Route>

            <Route path="/" element={<HomeRedirect />} />
            <Route path="*" element={<HomeRedirect />} />
          </Routes>
        </BrowserRouter>
      </WorkingYearProvider>
    </AuthProvider>
  );
}
