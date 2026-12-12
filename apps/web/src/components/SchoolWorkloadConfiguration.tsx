import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BusinessPolicyVersionRecord } from '@baogiang/contracts';
import { businessConfigurationApi } from '../lib/business-configuration-api';
import { WorkloadAdjustmentEditorV2, validateWorkloadAdjustmentPayloadV2 } from '../lib/business-policy-ui-registry';
import { Button } from './ui/button';
import { FormField } from './ui/form-field';
import { MutationNotice, PageLoading, QueryFailure, SelectField } from './ui/management';
import { pickWorkingYear, useWorkingYear } from '../lib/working-year';

function ConfigurationForm({ academicYearId, businessDate, version }: {
  academicYearId: string; businessDate: string; version: BusinessPolicyVersionRecord | null;
}) {
  const client = useQueryClient();
  const [value, setValue] = useState<Record<string, unknown>>(() => version?.payload ?? { baseWeeklyNorm: '', rules: [], roleWeeklyNorms: {} });
  const [date, setDate] = useState(version ? '' : businessDate);
  const [error, setError] = useState('');
  const save = useMutation({
    mutationFn: (payload: Record<string, unknown>) => businessConfigurationApi.saveWorkloadConfiguration({
      academicYearId, effectiveFrom: date, expectedVersionId: version?.id ?? null, payload,
    }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['school-workload-configuration', academicYearId] });
      await client.invalidateQueries({ queryKey: ['business-policy-streams'] });
      await client.invalidateQueries({ queryKey: ['business-policy-stream-detail'] });
    },
  });
  return <form className="long-form" onSubmit={event => {
    event.preventDefault();
    const checked = validateWorkloadAdjustmentPayloadV2(value);
    if (!checked.valid) { setError(checked.error); return; }
    setError(''); save.mutate(checked.payload);
  }}>
    {version && <p>Phiên cấu hình mới nhất: áp dụng từ <strong>{version.effectiveFrom}</strong>{version.effectiveUntil ? ' đến ' + version.effectiveUntil : ''}.</p>}
    <FormField id="school-workload-effective-date" label="Ngày áp dụng cấu hình" type="date" value={date} required onChange={e => setDate(e.target.value)} disabled={save.isPending}
      hint={version ? 'Chọn ngày áp dụng mới sau ngày hiện tại. Dữ liệu trước đó giữ nguyên.' : 'Chọn ngày bắt đầu áp dụng trong năm học.'} />
    <WorkloadAdjustmentEditorV2 value={value} onChange={setValue} disabled={save.isPending} />
    {error && <p role="alert">{error}</p>}
    <MutationNotice error={save.error} success={save.isSuccess ? 'Đã lưu cấu hình định mức.' : ''} />
    {save.isError && <Button type="button" variant="secondary" onClick={() => { save.reset(); void client.invalidateQueries({ queryKey: ['school-workload-configuration', academicYearId] }); }}>Tải lại cấu hình</Button>}
    <Button type="submit" loading={save.isPending}>Lưu cấu hình định mức</Button>
  </form>;
}

export function SchoolWorkloadConfiguration({ canManageDuties = false }: { canManageDuties?: boolean }) {
  const working = useWorkingYear();
  const [yearId, setYearId] = useState('');
  const years = useQuery({ queryKey: ['school-workload-year-options'], queryFn: async () => {
    const first = await businessConfigurationApi.getAcademicYearOptions(1, 100);
    const items = [...first.items];
    for (let page = 2; items.length < first.total; page++) {
      const next = await businessConfigurationApi.getAcademicYearOptions(page, 100);
      if (!next.items.length) break;
      items.push(...next.items);
    }
    return items;
  }});
  const options = years.data ?? [];
  const id = options.some(year => year.id === yearId) ? yearId : pickWorkingYear(options, working);
  const config = useQuery({
    queryKey: ['school-workload-configuration', id],
    queryFn: () => businessConfigurationApi.getWorkloadConfiguration(id),
    enabled: Boolean(id), retry: false,
  });
  return <section className="form-card form-card-body" aria-labelledby="school-workload-config-heading">
    <h2 id="school-workload-config-heading">Cấu hình định mức và kiêm nhiệm</h2>
    <p>Chọn năm học, nhập định mức và số tiết giảm theo nhiệm vụ, rồi lưu. Hệ thống dùng danh mục kiêm nhiệm đã tạo, không phải khai báo lại tên nhiệm vụ. {canManageDuties && <Link to="/quan-tri/kiem-nhiem/danh-muc">Bổ sung loại kiêm nhiệm</Link>}</p>
    {years.isPending ? <PageLoading /> : years.isError ? <QueryFailure error={years.error} retry={() => void years.refetch()} /> : <SelectField id="school-workload-year" label="Năm học áp dụng" value={id} onChange={e => { working.selectYear(e.target.value); setYearId(e.target.value); }}>
      <option value="">Chọn năm học</option>{options.map(year => <option key={year.id} value={year.id}>{year.name} ({year.code})</option>)}
    </SelectField>}
    {id && (config.isPending ? <PageLoading /> : config.isError ? <QueryFailure error={config.error} retry={() => void config.refetch()} /> :
      <ConfigurationForm key={id + ':' + (config.data.version?.id ?? 'initial')} academicYearId={id} businessDate={config.data.businessDate} version={config.data.version} />)}
  </section>;
}
