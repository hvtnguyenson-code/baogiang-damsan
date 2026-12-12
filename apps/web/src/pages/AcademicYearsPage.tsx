import type { AcademicYearRecord } from '@baogiang/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useWorkingYear } from '../lib/working-year';
import { Button } from '../components/ui/button';
import { FormField } from '../components/ui/form-field';
import { DataTable, EmptyState, MutationNotice, PageHeader, PageLoading, Pagination, QueryFailure } from '../components/ui/management';
import { academicYearPatch, academicYearsApi, normalizeCode, type AcademicYearInput } from '../lib/academic-structure-api';
import { formatDateTime } from '../lib/display';

type Draft = AcademicYearInput & { id?: string; original?: AcademicYearRecord };
type FieldErrors = Partial<Record<'code' | 'name', string>>;
export function AcademicYearsPage() {
  const working = useWorkingYear();
  const client = useQueryClient(); const [page, setPage] = useState(1); const [draft, setDraft] = useState<Draft>(); const [success, setSuccess] = useState(''); const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const query = useQuery({ queryKey: ['academic-years', page], queryFn: () => academicYearsApi.list({ page, pageSize: 20 }) });
  const save = useMutation({ mutationFn: ({ id, input }: { id?: string; input: Partial<AcademicYearInput> }) => id ? academicYearsApi.update(id, input) : academicYearsApi.create(input as AcademicYearInput), onMutate: () => setSuccess(''), onSuccess: async (year, submitted) => { if (!submitted.id) working.selectYear(year.id); setDraft(undefined); setSuccess('Đã lưu năm học.'); await client.invalidateQueries({ queryKey: ['academic-years'] }); } });
  function submit(event: FormEvent) { event.preventDefault(); if (!draft) return; const values = { code: normalizeCode(draft.code), name: draft.name.trim() || (!draft.id && /^\d{4}-\d{4}$/.test(normalizeCode(draft.code)) ? `Năm học ${normalizeCode(draft.code)}` : '') }; const errors = validateAcademicYear(values); setFieldErrors(errors); if (Object.keys(errors).length) return; const input = draft.original ? academicYearPatch(values, draft.original) : values; if (draft.original && Object.keys(input).length === 0) { setDraft(undefined); return; } save.mutate({ id: draft.id, input }); }
  function beginCreate() { save.reset(); setSuccess(''); setFieldErrors({}); setDraft({ code: '', name: '' }); }
  function edit(row: AcademicYearRecord) { save.reset(); setSuccess(''); setFieldErrors({}); setDraft({ id: row.id, code: row.code, name: row.name, original: row }); }
  return <div className="management-page academic-register">
    <PageHeader eyebrow="Sổ quản trị học vụ" title="Cấu trúc năm học" action={<Button type="button" onClick={beginCreate}>Tạo năm học</Button>}>Mở năm học để quản lý lịch, học kỳ, tuần học và danh sách lớp. Năm học đã tạo được giữ lại, không có thao tác xóa.</PageHeader>
    <MutationNotice error={save.error} success={success} />
    {draft && <form className="long-form" onSubmit={submit} noValidate><h2>{draft.id ? 'Chỉnh sửa năm học' : 'Tạo năm học'}</h2><div className="form-grid"><FormField label="Mã năm học" name="academic-year-code" maxLength={20} hint="Ví dụ: 2026-2027. Mã được chuyển thành chữ in hoa khi lưu." value={draft.code} onChange={(e) => { setDraft({ ...draft, code: e.target.value }); setFieldErrors((errors) => ({ ...errors, code: undefined })); }} error={fieldErrors.code} required /><FormField label="Tên năm học" name="academic-year-name" maxLength={150} hint="Bỏ trống để tự đặt tên theo mã năm học (ví dụ: 2026-2027)." value={draft.name} onChange={(e) => { setDraft({ ...draft, name: e.target.value }); setFieldErrors((errors) => ({ ...errors, name: undefined })); }} error={fieldErrors.name} required={Boolean(draft.id)} /></div><div className="form-actions"><Button type="submit" loading={save.isPending}>Lưu năm học</Button><Button type="button" variant="quiet" onClick={() => { setFieldErrors({}); setDraft(undefined); }}>Hủy</Button></div></form>}
    {query.isPending ? <PageLoading /> : query.isError ? <QueryFailure error={query.error} retry={() => void query.refetch()} /> : query.data.items.length === 0 ? <EmptyState title="Chưa có năm học" message="Chọn Tạo năm học để thiết lập lịch và danh sách lớp đầu tiên." /> : <><DataTable label="Sổ năm học" headings={['Mã / tên năm học', 'Cập nhật', 'Thao tác']}>{query.data.items.map((row) => <tr key={row.id}><td><strong>{row.name}</strong><small className="technical-value table-secondary">{row.code}</small></td><td>{formatDateTime(row.updatedAt)}</td><td><div className="row-actions"><Link className="button button--secondary" to={`/quan-tri/cau-truc-nam-hoc/${row.id}/lich`} onClick={() => working.selectYear(row.id)}>Mở năm học</Link><Button type="button" variant="quiet" onClick={() => edit(row)}>Sửa {row.code}</Button></div></td></tr>)}</DataTable><Pagination page={query.data.page} pageSize={query.data.pageSize} total={query.data.total} onPage={setPage} /></>}
  </div>;
}

function validateAcademicYear(values: AcademicYearInput): FieldErrors {
  return {
    ...(values.code ? values.code.length > 20 ? { code: 'Mã năm học không được quá 20 ký tự.' } : {} : { code: 'Nhập mã năm học.' }),
    ...(values.name ? values.name.length > 150 ? { name: 'Tên năm học không được quá 150 ký tự.' } : {} : { name: 'Nhập tên năm học.' }),
  };
}
