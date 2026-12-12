import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { programmePlanningApi } from '../lib/programme-planning-api';
import { Button } from './ui/button';
import { MutationNotice, PageLoading, QueryFailure, SelectField } from './ui/management';

export function ProgrammeCoordinatorPanel({ masterId }: { masterId: string }) {
  const client = useQueryClient();
  const [userId, setUserId] = useState('');
  const [success, setSuccess] = useState('');
  const [removeId, setRemoveId] = useState('');
  const queryKey = ['programme-coordinators', masterId];
  const query = useQuery({ queryKey, queryFn: () => programmePlanningApi.coordinatorOptions(masterId), retry: false });
  const change = useMutation({
    mutationFn: (input: { userId: string; removeGrantId?: string }) => programmePlanningApi.changeCoordinator(masterId, input),
    retry: false,
    onMutate: () => setSuccess(''),
    onSuccess: async (_result, input) => {
      setUserId(''); setRemoveId('');
      setSuccess(input.removeGrantId ? 'Đã kết thúc phân công điều phối.' : 'Đã lưu phân công điều phối.');
      await client.invalidateQueries({ queryKey });
    },
    onError: async () => { await client.invalidateQueries({ queryKey }); },
  });
  if (query.isPending) return <PageLoading />;
  if (query.isError) return <QueryFailure error={query.error} retry={() => void query.refetch()} />;
  const assignments = query.data.assignments;
  const candidates = query.data.candidates.filter(person => !assignments.some(assignment => assignment.userId === person.id));
  return <div className="form-card form-card-body">
    <h3>Giáo viên điều phối</h3>
    <p>Phân công chỉ áp dụng cho chương trình đã chọn, không thay đổi quyền giảng dạy hoặc nhiệm vụ khác.</p>
    <MutationNotice error={change.error} success={success} />
    {assignments.length ? <ul className="m-0 p-0 list-none divide-y divide-slate-200">
      {assignments.map(assignment => <li className="py-2" key={assignment.id}>
        <strong>{assignment.displayName}</strong> ({assignment.username})
        {assignment.validUntil && <p>Đến ngày {new Date(assignment.validUntil).toLocaleDateString('vi-VN')}</p>}
        {new Date(assignment.validFrom) > new Date() && <p>Từ ngày {new Date(assignment.validFrom).toLocaleDateString('vi-VN')}</p>}
        {assignment.removable ? removeId === assignment.id ? <div className="row-actions">
          <span>Kết thúc phân công này?</span>
          <Button type="button" loading={change.isPending} onClick={() => change.mutate({ userId: assignment.userId, removeGrantId: assignment.id })}>Xác nhận</Button>
          <Button type="button" variant="quiet" disabled={change.isPending} onClick={() => setRemoveId('')}>Hủy</Button>
        </div> : <Button type="button" variant="secondary" disabled={change.isPending} onClick={() => { setRemoveId(assignment.id); change.reset(); setSuccess(''); }}>Kết thúc phân công</Button>
          : <p className="muted-copy">Phân công thuộc nguồn quyền cũ hoặc của chính bạn; giữ nguyên.</p>}
      </li>)}
    </ul> : <p>Chưa phân công giáo viên điều phối.</p>}
    <form className="long-form" onSubmit={event => {
      event.preventDefault();
      if (candidates.some(person => person.id === userId) && !change.isPending && !query.isFetching) change.mutate({ userId });
    }}>
      <SelectField label="Chọn giáo viên điều phối" id="programme-coordinator-person" value={userId} disabled={change.isPending} onChange={event => { setUserId(event.target.value); setRemoveId(''); change.reset(); setSuccess(''); }}>
        <option value="">Chọn giáo viên</option>
        {candidates.map(person => <option key={person.id} value={person.id}>{person.displayName} ({person.username})</option>)}
      </SelectField>
      <Button type="submit" loading={change.isPending} disabled={!candidates.some(person => person.id === userId) || query.isFetching}>Lưu phân công</Button>
    </form>
  </div>;
}
