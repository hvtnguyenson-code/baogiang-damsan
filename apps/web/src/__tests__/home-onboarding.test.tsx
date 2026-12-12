import type { CapabilityKey, ScopedCapability } from '@baogiang/contracts';
import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NAVIGATION_REGISTRY } from '../lib/navigation-registry';
import { pickWorkingYear } from '../lib/working-year';
import { jsonResponse, normalAuth, renderApp } from './test-utils';

const school = (key: CapabilityKey): ScopedCapability => ({ key, scope: 'SCHOOL_WIDE' });
const admin = [school('USER_MANAGE'), school('CAPABILITY_GRANT'), school('AUDIT_VIEW')];
const pht = [
  ...(['ACADEMIC_STRUCTURE_MANAGE','ADDITIONAL_DUTY_ASSIGNMENT_MANAGE','ADDITIONAL_DUTY_CATALOG_MANAGE',
    'APPROVAL_VICE_PRINCIPAL','BUSINESS_CONFIGURATION_MANAGE','CALENDAR_EXCEPTION_MANAGE',
    'HOMEROOM_ASSIGNMENT_MANAGE','PPCT_MANAGE','REPORTING_READ','REPORTING_STATEMENT_READ',
    'SPECIAL_ACTIVITY_MANAGE','SUBJECT_GROUP_MANAGE','SUBJECT_MANAGE','TEACHING_EXECUTION_MANAGE',
    'TEACHING_OPERATION_MANAGE','TIMETABLE_MANAGE'] as const).map(school),
  ...(['REPORTING_STATEMENT_READ','REPORTING_STATEMENT_SUBMIT','TEACHER_BASE','TEACHING_EXECUTION_RECORD'] as const)
    .map(key => ({key, scope:'PERSONAL' as const})),
];
const options = [{ id: 'year-a', code: '2025-2026', name: '2025-2026' }, { id: 'year-b', code: '2026-2027', name: '2026-2027' }];
const result = (items: unknown[]) => ({ items, page:1, pageSize:100, total:items.length });
function setup(capabilities: ScopedCapability[], years = options, readiness = 'READY') {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/auth/me')) return jsonResponse({ ...normalAuth, capabilities });
    if (url.includes('/data-readiness/summary')) return jsonResponse({ overallStatusLabel: readiness, academicYear: years[0] ?? null, academicYears: years });
    if (/\/academic-years\?/.test(url)) return jsonResponse(result(years));
    return jsonResponse(result([]));
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, view: renderApp('/') };
}
describe('Internal-school home and shared year', () => {
  afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); });

  it('Admin sees account management, audit and advanced permissions without PHT setup or readiness requests', async () => {
    const { fetchMock } = setup(admin);
    const group = await screen.findByRole('region', { name: 'Quản trị' });
    expect(within(group).getByRole('link', { name: 'Người dùng' })).toBeInTheDocument();
    expect(within(group).getByRole('link', { name: 'Nhật ký' })).toBeInTheDocument();
    expect(group.querySelector('details')).not.toHaveAttribute('open');
    expect(screen.queryByRole('region', { name: 'Thiết lập năm học' })).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([i]) => String(i).includes('/data-readiness/summary'))).toBe(false);
  });

  it('PHT has the four academic groups and personal work, one link for every authorized route and no technical links', async () => {
    setup(pht);
    const work = await screen.findByRole('region', { name: 'Việc cần xử lý' });
    expect(within(work).getAllByRole('heading',{level:3}).map(h => h.textContent)).toEqual([
      'Thiết lập năm học','Phân công chuyên môn','Điều hành chuyên môn','Báo cáo và phê duyệt','Công việc của tôi',
    ]);
    const routes = within(work).getAllByRole('link').map(link => link.getAttribute('href'));
    expect(routes.sort()).toEqual(NAVIGATION_REGISTRY.filter(item => item.isVisible(pht)).map(item => item.to).sort());
    expect(new Set(routes).size).toBe(routes.length);
    expect(within(work).queryByRole('link',{name:'Người dùng'})).not.toBeInTheDocument();
    expect(within(work).queryByRole('link',{name:'Cấp quyền'})).not.toBeInTheDocument();
    expect(await screen.findByLabelText('Chọn năm học làm việc')).toHaveValue('');
  });

  it('remembers an explicit year, scopes readiness, and carries it to the timetable page', async () => {
    const { fetchMock } = setup(pht);
    const user = userEvent.setup();
    await user.selectOptions(await screen.findByLabelText('Chọn năm học làm việc'), 'year-b');
    await waitFor(() => expect(fetchMock.mock.calls.some(([i]) => String(i).includes('summary?academicYearId=year-b'))).toBe(true));
    expect(localStorage.getItem('baogiang:working-year:user-1')).toBe('year-b');
    const work = screen.getByRole('region',{name:'Việc cần xử lý'});
    await user.click(within(work).getByRole('link',{name:'Thời khóa biểu và khung tiết'}));
    expect(await screen.findByLabelText('Chuyển năm học')).toHaveValue('year-b');
    expect(fetchMock.mock.calls.some(([i])=>String(i).includes('/academic-years/year-a/timetable-versions'))).toBe(false);
  });

  it('does not accept a deleted or other-account saved year', async () => {
    localStorage.setItem('baogiang:working-year:user-1','missing');
    localStorage.setItem('baogiang:working-year:other','year-b');
    setup(pht);
    expect(await screen.findByLabelText('Chọn năm học làm việc')).toHaveValue('');
  });

  it('reports no-year state and allows creating a year, without a global blocking workflow', async () => {
    setup(pht, [], 'NO_DATA');
    expect(await screen.findByText(/Chưa có năm học. Tạo năm học/)).toBeInTheDocument();
    expect(await screen.findByText('NO_DATA')).toBeInTheDocument();
    await userEvent.setup().click(within(screen.getByRole('region',{name:'Việc cần xử lý'})).getByRole('link',{name:'Cấu trúc năm học'}));
    expect(await screen.findByRole('button',{name:'Tạo năm học'})).toBeInTheDocument();
  });

  it.each(([[], [school('SYSTEM_ADMIN')], [{key:'USER_MANAGE',scope:'PERSONAL'}], [{key:'TEACHER_BASE',scope:'PERSONAL'}]] as ScopedCapability[][]).map(caps=>[caps]))('does not infer PHT authority from unrelated grants (%j)', async capabilities => {
    const {fetchMock}=setup(capabilities);
    await screen.findByRole('heading',{name:/Chào/});
    expect(screen.queryByLabelText('Chọn năm học làm việc')).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([i])=>String(i).includes('/data-readiness/summary'))).toBe(false);
  });

  it('uses only permitted years, never silently chooses one of many for PHT', () => {
    const working = {enabled:true,yearId:'year-b',selectYear:()=>undefined};
    expect(pickWorkingYear(options,working)).toBe('year-b');
    expect(pickWorkingYear(options,{...working,yearId:'missing'})).toBe('');
    expect(pickWorkingYear(options.slice(0,1),{...working,yearId:''})).toBe('year-a');
    expect(pickWorkingYear(options,{...working,enabled:false},'year-a')).toBe('year-a');
  });
});
