import { useState } from 'react';
import type { AcademicWeekday } from '@baogiang/contracts';
import { Button } from '../ui/button';
import { FormField } from '../ui/form-field';
import { DataTable } from '../ui/management';
import { formatCivilDate } from '../../lib/academic-structure-api';
import { generateQuickCalendar, type QuickCalendarInput } from '../../lib/quick-calendar';

type Draft = ReturnType<typeof generateQuickCalendar>;
const days: { value: AcademicWeekday; label: string }[] = [
  { value: 'MONDAY', label: 'Thứ Hai' }, { value: 'TUESDAY', label: 'Thứ Ba' },
  { value: 'WEDNESDAY', label: 'Thứ Tư' }, { value: 'THURSDAY', label: 'Thứ Năm' },
  { value: 'FRIDAY', label: 'Thứ Sáu' }, { value: 'SATURDAY', label: 'Thứ Bảy' }, { value: 'SUNDAY', label: 'Chủ nhật' },
];

export function QuickCalendarForm({ save, edit, cancel, pending }: {
  save(value: Draft): void;
  edit(value: Draft): void;
  cancel(): void;
  pending: boolean;
}) {
  const [input, setInput] = useState<QuickCalendarInput>({
    firstDay: '', semesterOneWeeks: 18, semesterTwoWeeks: 17, reserveWeeks: 0,
    teachingWeekdays: days.slice(0, 5).map(day => day.value), breaks: [],
  });
  const [preview, setPreview] = useState<Draft>();
  const [error, setError] = useState('');
  function change(next: QuickCalendarInput) { setInput(next); setPreview(undefined); setError(''); }
  function generate() {
    try { setPreview(generateQuickCalendar(input)); setError(''); }
    catch (caught) { setPreview(undefined); setError(caught instanceof Error ? caught.message : 'Chưa thể tạo lịch.'); }
  }
  return <section className="long-form" aria-labelledby="quick-calendar-heading">
    <h3 id="quick-calendar-heading">Tạo nhanh lịch năm học</h3>
    <p>Nhập ngày dạy học đầu tiên, số tuần từng học kỳ và ngày nghỉ theo kế hoạch đã được nhà trường xác định. Hệ thống tự xếp ngày cho các tuần; số tuần và ngày dạy mặc định có thể chỉnh lại.</p>
    <fieldset disabled={pending} className="builder-section">
      <legend>Thông tin năm học</legend>
      <div className="form-grid">
        <FormField label="Ngày dạy học đầu tiên" name="quick-first-day" type="date" value={input.firstDay} onChange={e => change({ ...input, firstDay: e.target.value })} required />
        <FormField label="Số tuần học kỳ 1" name="quick-hk1" type="number" min={1} max={60} value={String(input.semesterOneWeeks || '')} onChange={e => change({ ...input, semesterOneWeeks: Number(e.target.value) })} required />
        <FormField label="Số tuần học kỳ 2" name="quick-hk2" type="number" min={1} max={60} value={String(input.semesterTwoWeeks || '')} onChange={e => change({ ...input, semesterTwoWeeks: Number(e.target.value) })} required />
        <FormField label="Số tuần dự phòng cuối năm" name="quick-reserve" type="number" min={0} max={60} value={String(input.reserveWeeks)} onChange={e => change({ ...input, reserveWeeks: Number(e.target.value) })} />
      </div>
      <fieldset className="checkbox-register"><legend>Ngày dạy học trong tuần</legend>{days.map(day => <label key={day.value} className="check-field"><input type="checkbox" checked={input.teachingWeekdays.includes(day.value)} onChange={e => change({ ...input, teachingWeekdays: e.target.checked ? [...input.teachingWeekdays, day.value] : input.teachingWeekdays.filter(d => d !== day.value) })} /> {day.label}</label>)}</fieldset>
      <h4>Ngày nghỉ theo kế hoạch</h4>
      <p>Chỉ khai báo khoảng nghỉ làm gián đoạn ngày dạy học (ví dụ nghỉ Tết). Tuần nghỉ toàn bộ được bỏ qua; tuần nghỉ một phần vẫn được tính một tuần. Có thể chỉnh từng tuần ở bước xem trước.</p>
      {input.breaks.map((item, i) => <div key={i} className="form-grid">
        <FormField label={'Tên đợt nghỉ ' + (i + 1)} name={'quick-break-name-' + i} value={item.name} onChange={e => change({ ...input, breaks: input.breaks.map((b, j) => j === i ? { ...b, name: e.target.value } : b) })} />
        <FormField label="Nghỉ từ ngày" name={'quick-break-start-' + i} type="date" value={item.startDate} onChange={e => change({ ...input, breaks: input.breaks.map((b, j) => j === i ? { ...b, startDate: e.target.value } : b) })} />
        <FormField label="Nghỉ đến ngày" name={'quick-break-end-' + i} type="date" value={item.endDate} onChange={e => change({ ...input, breaks: input.breaks.map((b, j) => j === i ? { ...b, endDate: e.target.value } : b) })} />
        <Button type="button" variant="quiet" onClick={() => change({ ...input, breaks: input.breaks.filter((_, j) => j !== i) })}>Bỏ đợt nghỉ {i + 1}</Button>
      </div>)}
      <div className="row-actions"><Button type="button" variant="secondary" onClick={() => change({ ...input, breaks: [...input.breaks, { name: '', startDate: '', endDate: '' }] })}>Thêm đợt nghỉ</Button><Button type="button" onClick={generate}>Xem trước lịch</Button></div>
    </fieldset>
    {error && <p role="alert">{error}</p>}
    {preview && <section aria-labelledby="quick-preview-heading" className="builder-section">
      <h4 id="quick-preview-heading">Kiểm tra lịch vừa tạo</h4>
      <p role="status">Từ {formatCivilDate(preview.startDate)} đến {formatCivilDate(preview.endDate)} · {preview.officialWeekCount} tuần chính thức · {preview.reserveWeekCount} tuần dự phòng.</p>
      <DataTable label="Lịch tuần dự kiến" headings={['Tuần', 'Thời gian dạy']} >{preview.weeks.map(week => <tr key={week.displayLabel}><td>{week.displayLabel}</td><td>{week.segments.map(segment => <div key={segment.label}>{formatCivilDate(segment.startDate)} – {formatCivilDate(segment.endDate)}</div>)}</td></tr>)}</DataTable>
      <p>Đối chiếu ngày kết thúc học kỳ 1: {formatCivilDate(preview.semesters[0]!.endDate)}. Nếu đúng kế hoạch, lưu lịch; nếu khác, chỉnh chi tiết.</p>
      <div className="form-actions">
        <Button type="button" loading={pending} onClick={() => save(preview)}>Lưu lịch năm học</Button>
        <Button type="button" variant="secondary" disabled={pending} onClick={() => edit(preview)}>Chỉnh sửa chi tiết</Button>
      </div>
    </section>}
    <Button type="button" variant="quiet" disabled={pending} onClick={cancel}>Hủy tạo nhanh</Button>
  </section>;
}
