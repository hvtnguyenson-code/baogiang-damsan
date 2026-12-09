import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { subjectLeaderApi, type SubjectLeaderCommand } from '../lib/b1-leadership-api';
import { Button } from './ui/button';
import { MutationNotice, PageLoading, QueryFailure, SelectField } from './ui/management';

export function SubjectLeaderPanel({ groups, actorId }: {
  groups: { id: string; name: string; status: string }[];
  actorId: string;
}) {
  const client = useQueryClient();
  const [groupId, setGroupId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [subjects, setSubjects] = useState<string[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [success, setSuccess] = useState('');
  const lock = useRef(false);
  const context = useQuery({
    queryKey: ['subject-leader-context', actorId, groupId],
    queryFn: () => subjectLeaderApi.inspect(groupId),
    enabled: Boolean(groupId && groups.some((group) => group.id === groupId)),
    retry: false,
  });
  const command = useMutation({
    mutationFn: subjectLeaderApi.execute,
    retry: false,
    onSuccess: async (_receipt, submitted) => {
      setSuccess(submitted.operation === 'APPOINT' ? 'Đã ghi nhận bổ nhiệm tổ trưởng.' : 'Đã ghi nhận miễn nhiệm; quyền giáo viên cá nhân vẫn được giữ.');
      setTargetId(''); setSubjects([]); setConfirmed(false);
      await client.invalidateQueries({ queryKey: ['subject-leader-context'] });
    },
    onError: async () => {
      setConfirmed(false);
      await client.invalidateQueries({ queryKey: ['subject-leader-context'] });
    },
  });
  const data = context.data;
  const holder = data?.holder;
  const selected = data?.members.find((member) => member.id === targetId && member.id !== actorId);
  const valid = Boolean(data?.ready && !data.truncated && !context.isFetching && (
    holder ? holder.userId !== actorId : data.group.status === 'ACTIVE' && selected &&
      subjects.length <= 20 && subjects.every((id) => data.subjects.some((subject) => subject.id === id))
  ));
  const submit = async () => {
    if (!data || !valid || !confirmed || lock.current || command.isPending) return;
    lock.current = true;
    const payload: SubjectLeaderCommand = {
      operation: holder ? 'DISMISS' : 'APPOINT', subjectGroupId: data.group.id,
      targetUserId: holder?.userId ?? targetId,
      requestKey: 'b1-ttcm-' + crypto.randomUUID(),
      ...(holder ? { expectedAppointmentId: holder.appointmentId } : { subjectIds: subjects }),
    };
    try { await command.mutateAsync(payload); } catch { /* shown by MutationNotice */ }
    finally { lock.current = false; }
  };
  return <section className="form-card form-card-body" aria-labelledby="subject-leader-heading">
    <h2 id="subject-leader-heading">Giao chức trách tổ trưởng chuyên môn</h2>
    <p>PHT chọn tổ, thành viên và các môn được giao phụ trách. Chức trách có hiệu lực ngay khi xác nhận; quyền giáo viên cá nhân không bị thu hồi khi miễn nhiệm.</p>
    <SelectField label="Tổ cần giao chức trách" id="leader-group" value={groupId} disabled={command.isPending}
      onChange={(event) => {
        setGroupId(event.target.value); setTargetId(''); setSubjects([]); setConfirmed(false);
        setSuccess(''); command.reset();
      }}>
      <option value="">Chọn tổ chuyên môn</option>
      {groups.map((group) => <option key={group.id} value={group.id}>{group.name}{group.status !== 'ACTIVE' ? ' (ngừng hoạt động)' : ''}</option>)}
    </SelectField>
    {groups.length === 0 && <p>Chưa có tổ chuyên môn. Tạo danh mục tổ và phân công thành viên trước.</p>}
    {groupId && context.isPending && <PageLoading />}
    {groupId && context.isError && <QueryFailure error={context.error} retry={() => void context.refetch()} />}
    {data && <>
      {!data.ready && <div className="limitation-note">
        {data.truncated ? 'Danh sách hoặc chức trách cần đối soát trước khi thao tác.' :
          !data.cutoverReady ? 'Chưa kích hoạt quy trình ghi nhận chức trách trên hệ thống.' :
          'Chưa xác minh được chức trách PHT đang hiệu lực.'}
      </div>}
      {holder ? <p><strong>Tổ trưởng hiện tại:</strong> {holder.displayName}</p> : <>
        <SelectField label="Chọn tổ trưởng" id="leader-person" value={targetId} disabled={command.isPending || !data.ready || data.group.status !== 'ACTIVE'}
          onChange={(event) => { setTargetId(event.target.value); setConfirmed(false); }}>
          <option value="">Chọn thành viên</option>
          {data.members.filter((member) => member.id !== actorId).map((member) => <option key={member.id} value={member.id}>{member.displayName}</option>)}
        </SelectField>
        {data.members.length === 0 && <p>Chưa có thành viên giảng dạy đang hoạt động trong tổ.</p>}
        <fieldset disabled={command.isPending || !data.ready || data.group.status !== 'ACTIVE'}>
          <legend>Môn học được giao phụ trách (chọn nếu cần)</legend>
          <div className="form-grid">
            {data.subjects.map((subject) => <label className="check-field" key={subject.id}>
              <input type="checkbox" checked={subjects.includes(subject.id)}
                disabled={!subjects.includes(subject.id) && subjects.length >= 20}
                onChange={(event) => {
                  setSubjects((previous) => event.target.checked ? [...previous, subject.id] : previous.filter((id) => id !== subject.id));
                  setConfirmed(false);
                }} /> {subject.name}
            </label>)}
          </div>
        </fieldset>
      </>}
      {valid && <label className="check-field">
        <input type="checkbox" checked={confirmed} disabled={command.isPending} onChange={(event) => setConfirmed(event.target.checked)} />
        {holder ? 'Xác nhận miễn nhiệm theo quyết định nhân sự.' : 'Xác nhận bổ nhiệm theo quyết định nhân sự và phạm vi tổ, môn đã chọn.'}
      </label>}
      <MutationNotice error={command.error} success={success} />
      <div className="form-actions">
        <Button type="button" disabled={!valid || !confirmed} loading={command.isPending} onClick={() => void submit()}>
          {holder ? 'Xác nhận miễn nhiệm tổ trưởng' : 'Xác nhận bổ nhiệm tổ trưởng'}
        </Button>
      </div>
    </>}
  </section>;
}
