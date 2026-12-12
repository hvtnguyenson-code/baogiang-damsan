import { useEffect, useState } from 'react';
import { pickWorkingYear, useWorkingYear } from '../lib/working-year';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../auth/auth-context';
import { Button } from '../components/ui/button';
import { DataTable, EmptyState, PageHeader, PageLoading, QueryFailure, SelectField } from '../components/ui/management';
import { reportingStatementsApi } from '../lib/reporting-statements-api';
import type { TeachingStatisticsResponse } from '@baogiang/contracts';

const fmt = (value: number | null) => value === null ? '—' : value.toLocaleString('vi-VN', { maximumFractionDigits: 4 });
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const columns = ['Giáo viên', 'Tiết thực tế đã ghi', 'Tiết quy đổi hoạt động', 'Tổng tiết được tính', 'Định mức', 'Chênh lệch', 'Ghi chú'];
function exportCsv(data: TeachingStatisticsResponse) {
  const cell = (v: string | number | null) => '"' + String(v ?? '').replace(/^[=+@\-\t\r]/, (m) => typeof v === 'string' ? "'" + m : m).replaceAll('"', '""') + '"';
  const rows = data.items.map(row => [row.displayName, row.recordedPeriods, row.specialProgrammeCredit,
    row.earnedCredit, row.requiredCredit, row.varianceCredit, row.status === 'BLOCKED' ? ['Chưa đủ dữ liệu', ...row.notes].join('; ') : '']);
  const total = data.totals;
  const text = [columns, ...rows, ['Tổng cộng', total.recordedPeriods, total.specialProgrammeCredit, total.earnedCredit,
    total.requiredCredit, total.varianceCredit, total.blockedTeachers ? 'Còn giáo viên thiếu dữ liệu' : '']]
    .map(row => row.map(cell).join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF', text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url; link.download = 'Thong-ke-tiet-day-' + data.fromCivilDate + '_' + data.toCivilDate + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function TeachingStatisticsPage() {
  const auth = useAuth();
  const working = useWorkingYear();
  const [yearId, setYearId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [submitted, setSubmitted] = useState<{ academicYearId: string; fromCivilDate: string; toCivilDate: string } | null>(null);
  const context = useQuery({ queryKey: ['teaching-statistics-years', auth.auth?.user.id], queryFn: () => reportingStatementsApi.workspaceContext() });
  const years = context.data?.academicYears ?? [];
  const selected = years.find(y => y.id === yearId);
  useEffect(() => {
    if (yearId || !working.enabled || !context.data) return;
    const id = pickWorkingYear(context.data.academicYears, working);
    const year = context.data.academicYears.find(y => y.id === id);
    if (!year) return;
    const active = year.activeCalendar;
    const end = active ? [today(), active.endDate].sort()[0] : today();
    const start = active ? [end.slice(0, 7) + '-01', active.startDate].sort()[1] : end.slice(0, 7) + '-01';
    setYearId(id); setFrom(start); setTo(end);
  }, [yearId, working, context.data]);
  const calendar = selected?.activeCalendar;
  const valid = Boolean(yearId && from && to && from <= to && to <= today() &&
    (!calendar || (from >= calendar.startDate && to <= calendar.endDate)));
  const query = useQuery({
    queryKey: ['teaching-statistics', auth.auth?.user.id, submitted],
    enabled: submitted !== null, retry: false, refetchOnWindowFocus: false, staleTime: 0,
    queryFn: () => reportingStatementsApi.teachingStatistics(submitted!),
  });
  const data = query.data;
  const reset = () => setSubmitted(null);
  return <div className="reporting-page">
    <PageHeader eyebrow="Báo cáo chuyên môn" title="Thống kê tiết dạy">Số liệu từ các tiết thực tế đã ghi nhận và bộ tính định mức hiện hành. Không cộng dồn các bản báo cáo tuần có khoảng ngày trùng nhau.</PageHeader>
    {context.isLoading && <PageLoading />}
    {context.isError && <QueryFailure error={context.error} retry={() => void context.refetch()} />}
    <form className="form-card form-card-body" onSubmit={event => {
      event.preventDefault();
      if (!valid || query.isFetching) return;
      const next = { academicYearId: yearId, fromCivilDate: from, toCivilDate: to };
      if (submitted && JSON.stringify(submitted) === JSON.stringify(next)) void query.refetch();
      else setSubmitted(next);
    }}>
      <div className="form-grid">
        <SelectField id="statistics-year" label="Năm học" value={yearId} onChange={event => {
          const year = years.find(y => y.id === event.target.value);
          const active = year?.activeCalendar;
          const end = active ? [today(), active.endDate].sort()[0] : today();
          const start = active ? [end.slice(0, 7) + '-01', active.startDate].sort()[1] : end.slice(0, 7) + '-01';
          working.selectYear(event.target.value); setYearId(event.target.value); setFrom(start); setTo(end); reset();
        }}>
          <option value="">Chọn năm học</option>
          {years.map(year => <option key={year.id} value={year.id}>{year.name}</option>)}
        </SelectField>
        <div className="form-field"><label htmlFor="statistics-from">Từ ngày</label><input className="form-field__input" id="statistics-from" type="date" value={from} min={calendar?.startDate} max={to || today()} onChange={e => { setFrom(e.target.value); reset(); }} required /></div>
        <div className="form-field"><label htmlFor="statistics-to">Đến ngày</label><input className="form-field__input" id="statistics-to" type="date" value={to} min={from || calendar?.startDate} max={calendar ? [calendar.endDate, today()].sort()[0] : today()} onChange={e => { setTo(e.target.value); reset(); }} required /></div>
      </div>
      <div className="form-actions"><Button type="submit" disabled={!valid || query.isFetching}>Thống kê</Button></div>
    </form>
    {submitted && query.isFetching && <PageLoading />}
    {submitted && query.isError && <QueryFailure error={query.error} retry={() => void query.refetch()} />}
    {submitted && data && !query.isFetching && !query.isError && <>
      {data.items.length === 0 ? <EmptyState title="Chưa có dữ liệu giáo viên" message="Chưa có nhân sự giảng dạy hoặc tiết dạy trong phạm vi đã chọn." /> : <>
        <section className="form-card form-card-body">
          <h2>Tổng hợp toàn trường</h2>
          <p>{data.items.length} người · {data.totals.recordedPeriods} tiết thực tế đã ghi nhận · {data.totals.blockedTeachers} người chưa đủ dữ liệu tính định mức.</p>
          <p>Thống kê đến {new Date(data.asOfInstant).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}. Dấu — là chưa có kết quả tính, không phải 0.</p>
          {data.totals.blockedTeachers > 0 && <p role="status">Chưa đủ dữ liệu để chốt tổng tiết quy đổi và chênh lệch toàn trường. Kiểm tra ghi chú từng giáo viên.</p>}
          <Button type="button" variant="secondary" onClick={() => exportCsv(data)}>Tải CSV (mở bằng Excel)</Button>
        </section>
        <DataTable label="Bảng thống kê tiết dạy" headings={columns}>
          {data.items.map(row => <tr key={row.userId}><td>{row.displayName}</td><td>{fmt(row.recordedPeriods)}</td><td>{fmt(row.specialProgrammeCredit)}</td><td>{fmt(row.earnedCredit)}</td><td>{fmt(row.requiredCredit)}</td><td>{fmt(row.varianceCredit)}</td><td>{row.status === 'BLOCKED' ? row.notes.join('; ') || 'Chưa đủ dữ liệu' : ''}</td></tr>)}
          <tr><th scope="row">Tổng cộng</th><td>{fmt(data.totals.recordedPeriods)}</td><td>{fmt(data.totals.specialProgrammeCredit)}</td><td>{fmt(data.totals.earnedCredit)}</td><td>{fmt(data.totals.requiredCredit)}</td><td>{fmt(data.totals.varianceCredit)}</td><td>{data.totals.blockedTeachers ? 'Chưa đầy đủ' : ''}</td></tr>
        </DataTable>
      </>}
    </>}
  </div>;
}
