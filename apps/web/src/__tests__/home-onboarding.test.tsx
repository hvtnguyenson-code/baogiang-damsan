import type { ScopedCapability } from '@baogiang/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NAVIGATION_REGISTRY } from '../lib/navigation-registry';
import { jsonResponse, normalAuth, renderApp } from './test-utils';

const manager: ScopedCapability = { key: 'USER_MANAGE', scope: 'SCHOOL_WIDE' };
const headings = [
  'Nhân sự và vai trò', 'Năm học, lịch và lớp', 'Tổ chuyên môn, môn học và phân công',
  'TKB, PPCT và sẵn sàng dữ liệu', 'Giảng dạy, báo cáo tuần và phê duyệt', 'Thống kê',
];

function setup(capabilities: ScopedCapability[], summary = {
  academicYear: null as { id: string; code: string; name: string } | null,
  overallStatus: 'NO_DATA', overallStatusLabel: 'Chưa có dữ liệu năm học',
}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/auth/me')) return jsonResponse({ ...normalAuth, capabilities });
    if (url.includes('/data-readiness/summary')) return jsonResponse(summary);
    return jsonResponse({ items: [], total: 0, page: 1, pageSize: 20 });
  });
  vi.stubGlobal('fetch', fetchMock);
  renderApp('/');
  return fetchMock;
}

describe('P5-057 Admin setup flow on Home', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('puts six ordered setup steps before work queues with explicit PHT handoff and real no-year readiness', async () => {
    setup([manager]);
    const setupSection = await screen.findByRole('region', { name: 'Thiết lập vận hành dành cho Admin' });
    const steps = within(setupSection).getByRole('list', { name: 'Thứ tự thiết lập vận hành' });
    expect(steps.tagName).toBe('OL');
    expect(within(steps).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(headings);
    const work = screen.getByRole('region', { name: /Việc cần xử lý/ });
    expect(setupSection.compareDocumentPosition(work) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(setupSection).getByText(/bàn giao cấu hình chuyên môn cho PHT/)).toBeInTheDocument();
    await waitFor(() => expect(within(setupSection).getByRole('status')).toHaveTextContent('Chưa có dữ liệu năm học'));
    expect(within(setupSection).getByText(/Cần hoàn thành thiết lập năm học ở bước 2/)).toBeInTheDocument();
    expect(within(setupSection).queryByRole('progressbar')).not.toBeInTheDocument();
    expect(setupSection.textContent).not.toMatch(/\d+\s*%/);
    const links = within(setupSection).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/quan-tri/nguoi-dung', '/quan-tri/san-sang-du-lieu',
    ]);
    expect(within(steps).getAllByText(/bạn chưa có quyền mở các trang/)).toHaveLength(4);
    expect(within(setupSection).queryByRole('link', { name: 'Thống kê tiết dạy' })).not.toBeInTheDocument();
  });

  it('uses existing permission filters for all setup links, including scoped PPCT and reporting access', async () => {
    const capabilities: ScopedCapability[] = [manager,
      { key: 'ACADEMIC_STRUCTURE_MANAGE', scope: 'SCHOOL_WIDE' },
      { key: 'SUBJECT_MANAGE', scope: 'SCHOOL_WIDE' },
      { key: 'TIMETABLE_MANAGE', scope: 'SCHOOL_WIDE' },
      { key: 'PPCT_MANAGE', scope: 'SUBJECT', resourceId: 'fixture-subject' },
      { key: 'TEACHER_BASE', scope: 'PERSONAL' },
      { key: 'REPORTING_STATEMENT_READ', scope: 'PERSONAL' },
      { key: 'REPORTING_STATEMENT_READ', scope: 'SCHOOL_WIDE' },
      { key: 'REPORTING_STATEMENT_SUBMIT', scope: 'PERSONAL' },
      { key: 'APPROVAL_VICE_PRINCIPAL', scope: 'SCHOOL_WIDE' },
    ];
    setup(capabilities);
    const section = await screen.findByRole('region', { name: 'Thiết lập vận hành dành cho Admin' });
    for (const link of within(section).getAllByRole('link')) {
      const registered = NAVIGATION_REGISTRY.find((item) => item.to === link.getAttribute('href'));
      expect(registered?.isVisible(capabilities)).toBe(true);
    }
    expect(within(section).getByRole('link', { name: 'Cấu trúc năm học' })).toHaveAttribute('href', '/quan-tri/cau-truc-nam-hoc');
    expect(within(section).getByRole('link', { name: 'Nhập phân phối chương trình (PPCT)' })).toBeInTheDocument();
    expect(within(section).getByRole('link', { name: 'Báo cáo kê khai' })).toBeInTheDocument();
    expect(within(section).getByRole('link', { name: 'Phê duyệt báo cáo' })).toBeInTheDocument();
    expect(within(section).getByRole('link', { name: 'Thống kê tiết dạy' })).toHaveAttribute('href', '/thong-ke-tiet-day');
    expect(within(section).queryByRole('link', { name: 'Tổ chuyên môn' })).not.toBeInTheDocument();
    expect(within(section).queryByRole('link', { name: 'Phân công chủ nhiệm' })).not.toBeInTheDocument();
    expect(within(section).queryByRole('link', { name: 'Cấp quyền' })).not.toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(within(section).getByRole('link', { name: 'Cấu trúc năm học' }));
    expect(await screen.findByRole('heading', { name: 'Cấu trúc năm học' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Tạo năm học' })).toBeInTheDocument();
  });

  it('gives the PHT a setup workflow without exposing technical account administration', async () => {
    setup([{ key: 'APPROVAL_VICE_PRINCIPAL', scope: 'SCHOOL_WIDE' },
      { key: 'ACADEMIC_STRUCTURE_MANAGE', scope: 'SCHOOL_WIDE' },
      { key: 'TIMETABLE_MANAGE', scope: 'SCHOOL_WIDE' }]);
    const section = await screen.findByRole('region', { name: 'Thiết lập và vận hành chuyên môn dành cho PHT' });
    expect(within(section).getByRole('link', { name: 'Cấu trúc năm học' })).toBeInTheDocument();
    expect(within(section).queryByRole('link', { name: 'Người dùng' })).not.toBeInTheDocument();
    expect(within(section).getByText(/Tiếp nhận tài khoản từ Admin/)).toBeInTheDocument();
    await waitFor(() => expect(within(section).getByRole('status')).toHaveTextContent('Chưa có dữ liệu năm học'));
  });

  it('does not turn technical or incorrectly scoped capabilities into academic links', async () => {
    setup([manager,
      { key: 'SYSTEM_ADMIN', scope: 'SCHOOL_WIDE' },
      { key: 'CAPABILITY_GRANT', scope: 'SCHOOL_WIDE' },
      { key: 'ACADEMIC_STRUCTURE_MANAGE', scope: 'PERSONAL' },
      { key: 'TIMETABLE_MANAGE', scope: 'SUBJECT', resourceId: 'fixture-subject' },
      { key: 'SUBJECT_MANAGE', scope: 'PERSONAL' },
    ]);
    const section = await screen.findByRole('region', { name: 'Thiết lập vận hành dành cho Admin' });
    expect(within(section).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/quan-tri/nguoi-dung', '/quan-tri/san-sang-du-lieu',
    ]);
  });

  it.each(([
    [], [{ key: 'SYSTEM_ADMIN', scope: 'SCHOOL_WIDE' }],
    [{ key: 'USER_MANAGE', scope: 'PERSONAL' }], [{ key: 'TEACHER_BASE', scope: 'PERSONAL' }],
  ] as ScopedCapability[][]).map((capabilities) => [capabilities]))('hides Admin onboarding and does not request readiness without user-management authority (%j)', async (capabilities) => {
    const fetchMock = setup(capabilities);
    await screen.findByRole('heading', { name: /Chào/ });
    expect(screen.queryByRole('region', { name: 'Thiết lập vận hành dành cho Admin' })).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/data-readiness'))).toBe(false);
  });

  it.each(['NOT_READY', 'NOT_ASSESSED', 'ATTENTION_REQUIRED', 'READY'])(
    'reports the actual %s summary without marking setup steps complete', async (status) => {
      setup([manager], {
        academicYear: { id: 'fixture-year', code: '2026-2027', name: 'Năm kiểm thử' },
        overallStatus: status, overallStatusLabel: `Kết quả kiểm thử ${status}`,
      });
      const section = await screen.findByRole('region', { name: 'Thiết lập vận hành dành cho Admin' });
      await waitFor(() => expect(within(section).getByRole('status')).toHaveTextContent(`Kết quả kiểm thử ${status}`));
      expect(within(section).queryByText(/Chưa có năm học/)).not.toBeInTheDocument();
      expect(within(section).getByText('Đánh giá dữ liệu không xác nhận hoàn tất toàn bộ quy trình vận hành.')).toBeInTheDocument();
    },
  );

  it('keeps data verification errors separate from access and supports retry without hiding legitimate links', async () => {
    let failed = true;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) return jsonResponse({ ...normalAuth, capabilities: [manager] });
      if (url.includes('/data-readiness/summary')) return failed
        ? jsonResponse({ message: 'Không thể tải' }, 503)
        : jsonResponse({ overallStatusLabel: 'Chưa có dữ liệu năm học', academicYear: null });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);
    renderApp('/');
    const section = await screen.findByRole('region', { name: 'Thiết lập vận hành dành cho Admin' });
    await waitFor(() => expect(within(section).getByRole('status')).toHaveTextContent('Chưa xác minh được'));
    expect(within(section).getByRole('link', { name: 'Người dùng' })).toBeInTheDocument();
    failed = false;
    await userEvent.setup().click(within(section).getByRole('button', { name: 'Thử lại kiểm tra dữ liệu' }));
    await waitFor(() => expect(within(section).getByRole('status')).toHaveTextContent('Chưa có dữ liệu năm học'));
  });
});
