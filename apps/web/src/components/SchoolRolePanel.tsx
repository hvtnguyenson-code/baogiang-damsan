import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { SchoolAccountRole, UserManagementRecord } from '@baogiang/contracts';
import { usersApi } from '../lib/management-api';
import { Button } from './ui/button';
import { MutationNotice, SelectField } from './ui/management';

export const SCHOOL_ROLE_LABELS: Record<SchoolAccountRole, string> = {
  TECHNICAL_ACCOUNT_ADMIN: 'Quản trị tài khoản & kỹ thuật',
  PRINCIPAL: 'Hiệu trưởng',
  VICE_PRINCIPAL_ACADEMIC: 'Phó Hiệu trưởng phụ trách chuyên môn',
  VICE_PRINCIPAL_OTHER: 'Phó Hiệu trưởng khác',
  TEACHER: 'Giáo viên',
  STAFF: 'Nhân viên',
};
export function roleFromTitle(title: string): SchoolAccountRole | undefined {
  return (Object.keys(SCHOOL_ROLE_LABELS) as SchoolAccountRole[]).find(role => SCHOOL_ROLE_LABELS[role] === title);
}

export function SchoolRolePanel({ user, actorId }: { user: UserManagementRecord; actorId: string }) {
  const client = useQueryClient();
  const [role, setRole] = useState<SchoolAccountRole | ''>(user.schoolRole ?? '');
  const [teaches, setTeaches] = useState(user.profile?.isTeachingStaff ?? false);
  const save = useMutation({
    mutationFn: (input: { role: SchoolAccountRole; teaches: boolean }) => usersApi.setSchoolRole(user.id, input.role, input.teaches),
    onSuccess: async (result) => {
      client.setQueryData(['users', 'detail', result.id], result);
      await client.invalidateQueries({ queryKey: ['users'] });
    },
  });
  const canSave = user.id !== actorId && Boolean(user.profile) && ['ACTIVE', 'PENDING'].includes(user.status);
  return <section className="form-card-body" aria-labelledby="school-role-heading">
    <h2 id="school-role-heading">Gán vai trò người dùng</h2>
    <p>Chọn vai trò thực tế của tài khoản. Khi lưu, tài khoản nhận quyền nghiệp vụ tương ứng và có thể đăng nhập. Phân công tổ, môn và kiêm nhiệm do PHT thiết lập.</p>
    <p><strong>Vai trò đã gán:</strong> {user.schoolRole ? SCHOOL_ROLE_LABELS[user.schoolRole] : 'Chưa thiết lập theo luồng mới'}</p>
    {!canSave ? <p>Không thể tự đổi vai trò hoặc gán vai trò cho tài khoản đã khóa/vô hiệu hóa.</p> : <>
      <SelectField label="Vai trò" id="school-account-role" value={role} disabled={save.isPending} onChange={e => {
        const next = e.target.value as SchoolAccountRole | '';
        setRole(next); if (next === 'TEACHER') setTeaches(true); save.reset();
      }}>
        <option value="">Chọn vai trò</option>
        {Object.entries(SCHOOL_ROLE_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </SelectField>
      <label className="check-field"><input type="checkbox" checked={teaches} disabled={save.isPending || role === 'TEACHER'} onChange={e => setTeaches(e.target.checked)} /> Có tham gia giảng dạy</label>
      <p className="text-sm">Các quyền đã cấp độc lập trước đây được giữ nguyên. Không cấp quyền quản trị kỹ thuật cho chức trách chuyên môn.</p>
      <MutationNotice error={save.error} success={save.isSuccess ? 'Đã lưu vai trò và cập nhật quyền.' : ''} />
      <Button type="button" disabled={!role || save.isPending} loading={save.isPending} onClick={() => {
        if (role) save.mutate({ role, teaches });
      }}>Lưu vai trò</Button>
    </>}
  </section>;
}
