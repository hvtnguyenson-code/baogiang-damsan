import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth/auth-context';
import { canReadPersonalReporting, canReviewReportingStatements, hasSchoolCapability } from '../lib/capabilities';
import { getAccessibleNavigationFamilies, type NavigationFamilyId } from '../lib/navigation-registry';
import { reportingStatementsApi } from '../lib/reporting-statements-api';
import { dataReadinessApi } from '../lib/data-readiness-api';
import { Button } from '../components/ui/button';
import { SelectField } from '../components/ui/management';
import { academicYearsApi } from '../lib/academic-structure-api';
import { pickWorkingYear, useWorkingYear } from '../lib/working-year';

export function HomePage() {
  const { auth } = useAuth();
  const capabilities = auth?.capabilities ?? [];
  const userId = auth?.user.id;
  const deputy = hasSchoolCapability(capabilities, 'APPROVAL_VICE_PRINCIPAL');
  const working = useWorkingYear();
  const canSetYear = deputy && hasSchoolCapability(capabilities, 'ACADEMIC_STRUCTURE_MANAGE');
  const years = useQuery({ queryKey: ['academic-years', 'working-year', userId], queryFn: async () => {
    const result = await academicYearsApi.list({ page: 1, pageSize: 100 });
    const items = [...result.items];
    for (let page = 2; items.length < result.total; page++) {
      const next = await academicYearsApi.list({ page, pageSize: 100 });
      if (!next.items.length) break;
      items.push(...next.items);
    }
    return items;
  }, enabled: Boolean(userId && canSetYear), retry: false });
  const yearOptions = years.data ?? [];
  const yearId = pickWorkingYear(yearOptions, working);
  const canReview = canReviewReportingStatements(capabilities);
  const canReadPersonal = canReadPersonalReporting(capabilities);
  const pending = useQuery({
    queryKey: ['home-pending-reports-count', userId],
    queryFn: () => reportingStatementsApi.listPendingDecision({ page: 1, pageSize: 1 }),
    enabled: Boolean(userId && canReview), staleTime: 30_000, refetchOnWindowFocus: false,
  });
  const mine = useQuery({
    queryKey: ['home-mine-reports-count', userId],
    queryFn: () => reportingStatementsApi.listMine({ page: 1, pageSize: 1 }),
    enabled: Boolean(userId && canReadPersonal), staleTime: 30_000, refetchOnWindowFocus: false,
  });
  const readiness = useQuery({
    queryKey: ['home-setup-readiness', userId, yearId],
    queryFn: () => dataReadinessApi.getSummary(yearId || undefined),
    enabled: Boolean(userId && deputy && (!canSetYear || (years.isSuccess && (yearId || !yearOptions.length)))),  retry: false, staleTime: 30_000, refetchOnWindowFocus: false,
  });
  const order: NavigationFamilyId[] = deputy
    ? ['academic-data', 'assignments', 'teaching-operations', 'reporting-approval', 'my-work', 'administration']
    : ['administration', 'my-work', 'academic-data', 'assignments', 'teaching-operations', 'reporting-approval'];
  const families = [...getAccessibleNavigationFamilies(capabilities)].sort((a,b) => order.indexOf(a.id)-order.indexOf(b.id));
  return <div className="workspace-page">
    <header className="page-heading page-heading--rail">
      <div className="margin-rail" aria-hidden="true" />
      <div><p className="utility-label">Bàn làm việc</p><h1>Chào {auth?.user.displayName}</h1><p>Chọn công việc cần thực hiện.</p></div>
    </header>
    {canSetYear && <section className="form-card form-card-body mb-4" aria-labelledby="working-year-heading">
      <h2 id="working-year-heading" className="text-base font-semibold">Năm học đang làm việc</h2>
      {years.isPending ? <p role="status">Đang tải năm học…</p> : years.isError ? <><p role="alert">Chưa tải được danh sách năm học.</p><Button type="button" variant="secondary" onClick={() => void years.refetch()}>Thử lại</Button></> : yearOptions.length ? <SelectField id="working-year-select" label="Chọn năm học làm việc" value={yearId} onChange={e => working.selectYear(e.target.value)}>
        <option value="">Chọn năm học</option>{yearOptions.map(year => <option key={year.id} value={year.id}>{year.name}</option>)}
      </SelectField> : <p>Chưa có năm học. Tạo năm học trong nhóm Thiết lập năm học bên dưới.</p>}
    </section>}
    <section aria-labelledby="work-queue-heading">
      <h2 id="work-queue-heading" className="text-xl font-bold mb-3">Việc cần xử lý</h2>
      {!families.length && <div className="form-card form-card-body">
        <p className="font-semibold">Tài khoản chưa được phân công nhiệm vụ chuyên môn</p>
        <p>Tài khoản của bạn hiện chưa được phân công công việc giảng dạy hoặc quản trị cụ thể. Hãy kiểm tra hồ sơ hoặc liên hệ Admin.</p>
        <Link to="/ho-so" className="button button--secondary">Xem hồ sơ cá nhân</Link>
      </div>}
      <div className={families.length > 1 ? 'grid grid-cols-1 lg:grid-cols-2 gap-4 items-start' : 'space-y-4'}>
        {families.map(family => <section className="form-card" key={family.id} data-testid={'family-card-'+family.id} aria-labelledby={'home-family-'+family.id}>
          <div className="form-card-header"><h3 id={'home-family-'+family.id} className="text-base font-bold text-white m-0">{family.title}</h3></div>
          <div className="form-card-body">
            <ul className="m-0 p-0 list-none divide-y divide-slate-200">
              {family.items.filter(item => item.to !== '/quan-tri/quyen').map(item => {
                const approval = item.to === '/phe-duyet-bao-cao';
                const reporting = item.to === '/bao-cao-ke-khai';
                const testId = approval ? 'queue-item-approval' : reporting ? 'queue-item-reporting'
                  : item.to === '/lich-day' ? 'queue-item-schedule'
                  : item.to === '/bao-cao-ke-khai/duoc-xem' ? 'queue-item-accessible-reports'
                  : item.to === '/quan-tri/kiem-nhiem/phan-cong' ? 'queue-item-duty-assignment' : undefined;
                return <li key={item.to} data-testid={testId}>
                  <Link to={item.to} className="flex items-center justify-between gap-3 py-2 min-h-[44px] font-semibold text-blue-800 hover:underline">{item.label}<span aria-hidden="true">→</span></Link>
                  {item.to === '/quan-tri/phan-cong-to' && deputy && <p className="text-sm mb-2">Phân công thành viên, bổ nhiệm và miễn nhiệm tổ trưởng.</p>}
                  {approval && <p className="text-sm mb-2">{pending.isError ? 'Chưa thể tải số lượng báo cáo chờ phê duyệt.'
                    : pending.isSuccess ? pending.data.total > 0 ? 'Có '+pending.data.total+' báo cáo chờ phê duyệt chuyên môn.' : 'Không có báo cáo chờ phê duyệt.'
                    : 'Đang kiểm tra số lượng báo cáo…'}</p>}
                  {reporting && <p className="text-sm mb-2">{!canReadPersonal ? 'Lập và gửi báo cáo kê khai tiết dạy mới theo phân công chuyên môn.'
                    : mine.isError ? 'Chưa thể tải số lượng báo cáo cá nhân.' : mine.isSuccess ? 'Số báo cáo của tôi: '+mine.data.total+' bản ghi' : 'Đang kiểm tra số liệu báo cáo cá nhân…'}</p>}
                  {item.to === '/quan-tri/san-sang-du-lieu' && deputy && <div className="text-sm mb-2">
                    <p role="status">{canSetYear && years.isError ? 'Chưa xác minh được năm học.' : canSetYear && years.isSuccess && yearOptions.length > 0 && !yearId ? 'Chọn năm học để kiểm tra dữ liệu.' : readiness.isError ? 'Chưa xác minh được dữ liệu.' : readiness.isSuccess ? readiness.data?.overallStatusLabel ?? 'Chưa có kết quả kiểm tra.' : 'Đang kiểm tra…'}</p>
                    {readiness.isError && <Button type="button" variant="secondary" onClick={() => void readiness.refetch()}>Thử lại kiểm tra dữ liệu</Button>}
                  </div>}
                </li>;
              })}
            </ul>
            {family.items.some(item => item.to === '/quan-tri/quyen') && <details>
              <summary className="min-h-[44px] py-2 cursor-pointer">Quản trị nâng cao</summary>
              <Link to="/quan-tri/quyen" className="button button--secondary">Cấp quyền</Link>
            </details>}
          </div>
        </section>)}
      </div>
    </section>
    <section className="account-status-section mt-4 pt-4 border-t border-slate-300">
      <h2 className="text-lg font-bold mb-3">Tài khoản & Hệ thống</h2>
      <div className="flex flex-wrap gap-4 items-center">
        <Link to="/ho-so" className="button button--secondary">Hồ sơ cá nhân</Link>
        <Link to="/trang-thai-he-thong" id="link-system-status" className="button button--quiet">Kiểm tra trạng thái hệ thống <span aria-hidden="true">→</span></Link>
      </div>
    </section>
  </div>;
}
