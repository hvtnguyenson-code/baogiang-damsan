import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import {
  UserPlus,
  Search,
  Lock,
  Unlock,
  KeyRound,
  CheckCircle2,
  AlertCircle,
  Save,
  Upload,
  Download,
  Trash2,
} from 'lucide-react';
import { apiRequest, apiUpload, ApiError } from '../lib/api';
import { ROLE_BADGE_CLASS, ROLE_LABELS, ROLE_OPTIONS } from '../lib/roles';
import { matchesVi } from '../lib/search';
import { useAuth } from '../context/AuthContext';
import type { AdminUserItem, SubjectGroupOption, UserRole } from '../types';

export function AdminUsersPage() {
  const { user: currentUser } = useAuth();
  const excelInputRef = useRef<HTMLInputElement | null>(null);

  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [subjectGroups, setSubjectGroups] = useState<SubjectGroupOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mode, setMode] = useState<'create' | 'edit'>('create');

  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('DamSan@2026');
  const [role, setRole] = useState<UserRole>('TEACHER');
  const [isTeaching, setIsTeaching] = useState(true);
  const [subjectGroupId, setSubjectGroupId] = useState<string>('');

  const [resetPasswordValue, setResetPasswordValue] = useState('');
  const [showResetBox, setShowResetBox] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadUsers = useCallback(async (isInitial = false) => {
    if (isInitial) setLoading(true);
    try {
      const data = await apiRequest<{
        users: AdminUserItem[];
        subjectGroups: SubjectGroupOption[];
      }>('/api/admin/users');
      setUsers(data.users);
      setSubjectGroups(data.subjectGroups);
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không tải được danh sách tài khoản.',
      });
    } finally {
      if (isInitial) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsers(true);
  }, [loadUsers]);

  const filteredUsers = useMemo(() => {
    return users.filter((u) => {
      if (roleFilter && u.role !== roleFilter) return false;
      return matchesVi(search, u.fullName, u.username, u.subjectGroup?.name, ROLE_LABELS[u.role]);
    });
  }, [users, search, roleFilter]);

  const selectedUser = users.find((u) => u.id === selectedId) ?? null;

  const startCreate = () => {
    setMode('create');
    setSelectedId(null);
    setFullName('');
    setUsername('');
    setPassword('DamSan@2026');
    setRole('TEACHER');
    setIsTeaching(true);
    setSubjectGroupId('');
    setShowResetBox(false);
    setNotice(null);
  };

  const selectUser = (item: AdminUserItem) => {
    setMode('edit');
    setSelectedId(item.id);
    setFullName(item.fullName);
    setUsername(item.username);
    setRole(item.role);
    setIsTeaching(item.isTeaching);
    setSubjectGroupId(item.subjectGroupId ?? '');
    setShowResetBox(false);
    setResetPasswordValue('');
    setNotice(null);
  };

  const handleRoleChange = (nextRole: UserRole) => {
    setRole(nextRole);
    if (mode === 'create') {
      setIsTeaching(nextRole !== 'ADMIN' && nextRole !== 'STAFF');
    }
  };

  const handleImportExcel = async (file: File | null) => {
    if (!file) return;
    setNotice(null);
    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiUpload<{ createdCount: number; skipped: string[] }>(
        '/api/admin/users/import-excel',
        fd,
      );
      const skipNote = res.skipped.length > 0 ? ` (Bỏ qua ${res.skipped.length} dòng trùng/lỗi)` : '';
      setNotice({
        type: 'success',
        text: `Đã nhập thành công ${res.createdCount} tài khoản mới từ Excel${skipNote}.`,
      });
      await loadUsers();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Nhập danh sách Excel thất bại.',
      });
    } finally {
      setSubmitting(false);
      if (excelInputRef.current) excelInputRef.current.value = '';
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ user: AdminUserItem }>('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          fullName,
          username,
          password,
          role,
          isTeaching,
          subjectGroupId: subjectGroupId || null,
        }),
      });
      setNotice({
        type: 'success',
        text: `Đã tạo tài khoản ${res.user.fullName} (${res.user.username}) — kích hoạt sẵn sàng.`,
      });
      setFullName('');
      setUsername('');
      await loadUsers();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không thể tạo tài khoản.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser) return;
    setNotice(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ user: AdminUserItem }>(`/api/admin/users/${selectedUser.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          fullName,
          role,
          isTeaching,
          subjectGroupId: subjectGroupId || null,
        }),
      });
      setNotice({
        type: 'success',
        text: `Đã cập nhật tài khoản ${res.user.fullName} (${ROLE_LABELS[res.user.role]}).`,
      });
      await loadUsers();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không thể cập nhật tài khoản.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleActive = async () => {
    if (!selectedUser) return;
    const actionLabel = selectedUser.isActive ? 'khóa' : 'mở khóa';
    if (!window.confirm(`Xác nhận ${actionLabel} tài khoản "${selectedUser.fullName}" (${selectedUser.username})?`)) {
      return;
    }
    setNotice(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ user: AdminUserItem }>(
        `/api/admin/users/${selectedUser.id}/toggle-active`,
        { method: 'POST' },
      );
      setNotice({
        type: 'success',
        text: `Đã ${res.user.isActive ? 'mở khóa' : 'khóa'} tài khoản ${res.user.fullName}.`,
      });
      await loadUsers();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Thao tác không thành công.',
      });
    } finally {
      setSubmitting(false);
    }
  };


  const handleDeleteUser = async (targetUser?: typeof users[number]) => {
    const target = targetUser ?? selectedUser;
    if (!target) return;
    if (
      !window.confirm(
        `Bạn có chắc muốn xóa tài khoản "${target.fullName}" (${target.username})?\n\nLưu ý: Nếu giáo viên đã giảng dạy trong năm học, nên dùng "Khóa tài khoản" để giữ lại lịch sử.`,
      )
    ) {
      return;
    }

    setSubmitting(true);
    setNotice(null);
    try {
      await apiRequest(`/api/admin/users/${target.id}`, { method: 'DELETE' });
      setNotice({ type: 'success', text: `Đã xóa vĩnh viễn tài khoản ${target.fullName}.` });
      if (selectedId === target.id) startCreate();
      await loadUsers();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const confirmForce = window.confirm(
          `${err.message}\n\nBấm OK để XÓA VĨNH VIỄN tài khoản này kèm dữ liệu liên quan, hoặc bấm Hủy để giữ lại.`,
        );
        if (confirmForce) {
          try {
            await apiRequest(`/api/admin/users/${target.id}?force=true`, { method: 'DELETE' });
            setNotice({
              type: 'success',
              text: `Đã xóa vĩnh viễn tài khoản ${target.fullName} cùng dữ liệu gắn kèm.`,
            });
            if (selectedId === target.id) startCreate();
            await loadUsers();
            return;
          } catch (forceErr) {
            setNotice({
              type: 'error',
              text: forceErr instanceof ApiError ? forceErr.message : 'Không thể xóa tài khoản.',
            });
            return;
          }
        }
      } else {
        setNotice({
          type: 'error',
          text: err instanceof ApiError ? err.message : 'Không thể xóa tài khoản.',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const sampleUserCount = users.filter(
    (u) =>
      u.id !== currentUser?.id &&
      u.role !== 'ADMIN' &&
      (u.fullName.toLowerCase().includes('(mẫu)') ||
        ['hieutruong', 'phohieutruong', 'totruong.khxh', 'gv.diali'].includes(u.username)),
  ).length;

  const handleCleanupSampleData = async () => {
    if (
      !window.confirm(
        'Xóa vĩnh viễn toàn bộ tài khoản mẫu "(Mẫu)" và tổ chuyên môn mẫu (Tổ KHTN, Tổ KHXH) khỏi hệ thống?\n\nTài khoản Quản trị (admin) và toàn bộ giáo viên/tổ thật của trường sẽ được giữ nguyên.',
      )
    ) {
      return;
    }
    setSubmitting(true);
    setNotice(null);
    try {
      const res = await apiRequest<{ deletedUsers: number; deletedGroups: number }>(
        '/api/admin/cleanup-sample-data',
        { method: 'POST' },
      );
      setNotice({
        type: 'success',
        text: `Đã dọn sạch ${res.deletedUsers} tài khoản mẫu và ${res.deletedGroups} tổ mẫu đồng bộ trên toàn hệ thống.`,
      });
      startCreate();
      await loadUsers();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không thể dọn dữ liệu mẫu.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser) return;
    setNotice(null);
    setSubmitting(true);
    try {
      await apiRequest(`/api/admin/users/${selectedUser.id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ newPassword: resetPasswordValue }),
      });
      setNotice({
        type: 'success',
        text: `Đã đặt lại mật khẩu cho ${selectedUser.fullName}. Người dùng sẽ cần đổi mật khẩu khi đăng nhập lại.`,
      });
      setResetPasswordValue('');
      setShowResetBox(false);
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không thể đặt lại mật khẩu.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0f172a]">Quản lý tài khoản &amp; vai trò</h1>
          <p className="text-sm text-[#334155]">
            Tạo tài khoản nhanh chỉ với 4 thông tin cơ bản hoặc nhập hàng loạt từ tệp Excel.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a href="/api/admin/users/template" className="ds-btn-secondary text-sm">
            <Download className="w-4 h-4" />
            <span>File mẫu Excel</span>
          </a>
          <button
            type="button"
            disabled={submitting}
            onClick={() => excelInputRef.current?.click()}
            className="ds-btn-secondary text-sm"
          >
            <Upload className="w-4 h-4" />
            <span>Nhập từ Excel</span>
          </button>
          <input
            ref={excelInputRef}
            type="file"
            accept=".xlsx"
            className="hidden"
            onChange={(e) => void handleImportExcel(e.target.files?.[0] ?? null)}
          />
          <button type="button" onClick={startCreate} className="ds-btn-primary">
            <UserPlus className="w-4 h-4" />
            <span>Thêm tài khoản mới</span>
          </button>
        </div>
      </div>

      {notice && (
        <div
          role="status"
          className={[
            'flex items-start gap-2.5 p-3.5 rounded border text-sm font-medium',
            notice.type === 'success'
              ? 'bg-[#ecfdf5] border-[#065f46] text-[#065f46]'
              : 'bg-[#fff1f2] border-[#9f1239] text-[#9f1239]',
          ].join(' ')}
        >
          {notice.type === 'success' ? (
            <CheckCircle2 className="w-5 h-5 shrink-0" />
          ) : (
            <AlertCircle className="w-5 h-5 shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Cột trái (5/12): Danh sách & tìm kiếm */}
        <section className="lg:col-span-5 ds-card overflow-hidden">
          <div className="bg-[#1e293b] text-white px-4 py-3 flex items-center justify-between gap-2">
            <h2 className="font-bold text-sm">Danh sách tài khoản ({filteredUsers.length}{filteredUsers.length !== users.length ? ` / ${users.length}` : ''})</h2>
            {sampleUserCount > 0 && (
              <button
                type="button"
                onClick={() => void handleCleanupSampleData()}
                disabled={submitting}
                className="text-xs font-semibold px-2.5 py-1 rounded bg-[#9f1239] text-white hover:bg-[#881337] inline-flex items-center gap-1"
                title="Xóa sạch tất cả tài khoản mẫu và tổ mẫu"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Dọn {sampleUserCount} TK mẫu</span>
              </button>
            )}
          </div>

          <div className="p-3 border-b border-[#cbd5e1] space-y-2.5 bg-[#f8fafc]">
            <div className="relative">
              <Search className="w-4 h-4 text-[#475569] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm nhanh theo họ tên, tài khoản, tổ chuyên môn..."
                style={{ paddingLeft: '2.5rem' }}
                className="ds-input"
              />
            </div>
            <select
              aria-label="Lọc theo vai trò"
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="ds-input"
            >
              <option value="">Tất cả vai trò</option>
              {ROLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="divide-y divide-[#cbd5e1] h-[540px] overflow-y-scroll">
            {loading && users.length === 0 ? (
              <div className="p-6 text-center text-sm text-[#475569]">Đang tải danh sách...</div>
            ) : filteredUsers.length === 0 ? (
              <div className="p-6 text-center text-sm text-[#475569]">Không có tài khoản nào phù hợp.</div>
            ) : (
              filteredUsers.map((item) => {
                const isSelected = mode === 'edit' && selectedId === item.id;
                return (
                  <div
                    key={item.id}
                    className={[
                      'w-full px-4 py-3 flex items-center justify-between gap-2 transition-colors',
                      isSelected ? 'bg-[#eff6ff] border-l-4 border-l-[#2563eb]' : 'hover:bg-[#f8fafc]',
                    ].join(' ')}
                  >
                    <button
                      type="button"
                      onClick={() => selectUser(item)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="font-semibold text-sm text-[#0f172a] truncate">
                        {item.fullName}
                        {!item.isActive && (
                          <span className="ml-2 text-xs font-semibold text-[#9f1239]">(Đã khóa)</span>
                        )}
                      </div>
                      <div className="text-xs font-mono text-[#475569] truncate">
                        {item.username}
                        {item.subjectGroup ? ` · ${item.subjectGroup.name}` : ''}
                      </div>
                    </button>
                    <span
                      className={`text-xs font-semibold px-2 py-0.5 rounded shrink-0 ${ROLE_BADGE_CLASS[item.role]}`}
                    >
                      {ROLE_LABELS[item.role]}
                    </span>
                    {item.id !== currentUser?.id && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteUser(item)}
                        disabled={submitting}
                        title={`Xóa tài khoản ${item.fullName}`}
                        className="p-1.5 rounded text-[#9f1239] hover:bg-[#fff1f2] shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Cột phải (7/12): Tạo mới hoặc Chỉnh sửa nhanh */}
        <section className="lg:col-span-7 ds-card overflow-hidden">
          <div
            className={`px-5 py-3.5 text-white font-bold text-sm ${
              mode === 'create' ? 'bg-[#1e3a8a]' : 'bg-[#0f766e]'
            }`}
          >
            {mode === 'create'
              ? 'Tạo tài khoản mới'
              : `Chỉnh sửa tài khoản: ${selectedUser?.fullName ?? ''}`}
          </div>

          <form
            onSubmit={mode === 'create' ? handleCreateSubmit : handleUpdateSubmit}
            className="p-5 space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="fullName" className="block text-sm font-semibold text-[#1e293b] mb-1">
                  Họ và tên <span className="text-[#9f1239]">*</span>
                </label>
                <input
                  id="fullName"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Nguyễn Văn A"
                  className="ds-input"
                />
              </div>

              <div>
                <label htmlFor="usernameInput" className="block text-sm font-semibold text-[#1e293b] mb-1">
                  Tên đăng nhập <span className="text-[#9f1239]">*</span>
                </label>
                <input
                  id="usernameInput"
                  type="text"
                  required
                  disabled={mode === 'edit'}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="nguyenvana"
                  className="ds-input font-mono disabled:opacity-70"
                />
              </div>
            </div>

            {mode === 'create' && (
              <div>
                <label htmlFor="initPassword" className="block text-sm font-semibold text-[#1e293b] mb-1">
                  Mật khẩu khởi tạo <span className="text-[#9f1239]">*</span>
                </label>
                <input
                  id="initPassword"
                  type="text"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="ds-input font-mono"
                />
                <p className="text-xs text-[#475569] mt-1">
                  Người dùng sẽ được yêu cầu tự đổi mật khẩu ngay lần đăng nhập đầu tiên.
                </p>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="roleSelect" className="block text-sm font-semibold text-[#1e293b] mb-1">
                  Vai trò <span className="text-[#9f1239]">*</span>
                </label>
                <select
                  id="roleSelect"
                  value={role}
                  onChange={(e) => handleRoleChange(e.target.value as UserRole)}
                  className="ds-input"
                >
                  {ROLE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-[#475569] mt-1">
                  {ROLE_OPTIONS.find((r) => r.value === role)?.hint}
                </p>
              </div>

              <div>
                <label htmlFor="groupSelect" className="block text-sm font-semibold text-[#1e293b] mb-1">
                  Tổ chuyên môn (tùy chọn)
                </label>
                <select
                  id="groupSelect"
                  value={subjectGroupId}
                  onChange={(e) => setSubjectGroupId(e.target.value)}
                  className="ds-input"
                >
                  <option value="">-- Chưa chọn tổ --</option>
                  {subjectGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <label className="flex items-center gap-2.5 p-3 rounded bg-[#f8fafc] border border-[#cbd5e1] cursor-pointer">
              <input
                type="checkbox"
                checked={isTeaching}
                onChange={(e) => setIsTeaching(e.target.checked)}
                className="w-5 h-5 accent-[#2563eb]"
              />
              <span className="text-sm font-medium text-[#0f172a]">
                Có trực tiếp tham gia giảng dạy (hiển thị lịch dạy &amp; bảng kê cá nhân)
              </span>
            </label>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button type="submit" disabled={submitting} className="ds-btn-primary">
                <Save className="w-4 h-4" />
                <span>
                  {submitting
                    ? 'Đang lưu...'
                    : mode === 'create'
                      ? 'Lưu & Kích hoạt ngay'
                      : 'Lưu thay đổi'}
                </span>
              </button>

              {mode === 'edit' && selectedUser && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowResetBox((v) => !v)}
                    className="ds-btn-secondary"
                  >
                    <KeyRound className="w-4 h-4" />
                    <span>Đặt lại mật khẩu</span>
                  </button>

                  {selectedUser.id !== currentUser?.id && (
                    <>
                      <button
                        type="button"
                        onClick={handleToggleActive}
                        disabled={submitting}
                        className={`min-h-[44px] px-4 py-2 rounded font-semibold text-sm inline-flex items-center gap-1.5 ${
                          selectedUser.isActive
                            ? 'bg-[#9f1239] text-white hover:bg-[#881337]'
                            : 'bg-[#065f46] text-white hover:bg-[#064e3b]'
                        }`}
                      >
                        {selectedUser.isActive ? (
                          <>
                            <Lock className="w-4 h-4" />
                            <span>Khóa tài khoản</span>
                          </>
                        ) : (
                          <>
                            <Unlock className="w-4 h-4" />
                            <span>Mở khóa</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleDeleteUser()}
                        disabled={submitting}
                        className="min-h-[44px] px-4 py-2 rounded font-semibold text-sm inline-flex items-center gap-1.5 border border-[#9f1239] text-[#9f1239] bg-white hover:bg-[#fff1f2]"
                      >
                        <Trash2 className="w-4 h-4" />
                        <span>Xóa tài khoản</span>
                      </button>
                    </>
                  )}
                </>
              )}
            </div>
          </form>

          {mode === 'edit' && selectedUser && showResetBox && (
            <form
              onSubmit={handleResetPassword}
              className="mx-5 mb-5 p-4 rounded bg-[#fffbeb] border border-[#78350f] space-y-3"
            >
              <div className="text-sm font-bold text-[#78350f]">
                Đặt lại mật khẩu cho {selectedUser.fullName}
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  required
                  minLength={6}
                  value={resetPasswordValue}
                  onChange={(e) => setResetPasswordValue(e.target.value)}
                  placeholder="Nhập mật khẩu mới (tối thiểu 6 ký tự)"
                  className="ds-input font-mono flex-1"
                />
                <button type="submit" disabled={submitting} className="ds-btn-primary shrink-0">
                  Xác nhận đặt lại
                </button>
              </div>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
