import { screen, within, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, normalAuth, renderApp } from './test-utils';

describe('Thống kê tiết dạy', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const year = { id: 'year1', name: 'Năm học 2026–2027', code: '2026-2027', activeCalendar: { startDate: '2026-08-01', endDate: '2027-05-31' } };
  it('shows actual periods and missing workload separately, and filters by selected dates', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) return jsonResponse({ ...normalAuth, capabilities: [{ key: 'REPORTING_STATEMENT_READ', scope: 'SCHOOL_WIDE' }] });
      if (url.includes('/workspace-context')) return jsonResponse({ academicYears: [year], selectedAcademicYear: null });
      if (url.includes('/teaching-statistics?')) return jsonResponse({
        academicYearId: 'year1', fromCivilDate: '2026-09-01', toCivilDate: '2026-09-07', asOfInstant: '2026-12-09T01:00:00Z',
        items: [
          { userId: 'a', displayName: 'Giáo viên A', recordedPeriods: 3, specialProgrammeCredit: 2, earnedCredit: 5, requiredCredit: 4, varianceCredit: 1, status: 'PASS', notes: [] },
          { userId: 'b', displayName: 'Giáo viên B', recordedPeriods: 2, specialProgrammeCredit: null, earnedCredit: null, requiredCredit: null, varianceCredit: null, status: 'BLOCKED', notes: ['Thiếu cấu hình định mức'] },
        ],
        totals: { recordedPeriods: 5, specialProgrammeCredit: null, earnedCredit: null, requiredCredit: null, varianceCredit: null, blockedTeachers: 1 },
      });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    renderApp('/thong-ke-tiet-day');
    await screen.findByRole('option', { name: 'Năm học 2026–2027' });
    await user.selectOptions(screen.getByLabelText('Năm học'), 'year1');
    fireEvent.change(screen.getByLabelText('Từ ngày'), { target: { value: '2026-09-01' } });
    fireEvent.change(screen.getByLabelText('Đến ngày'), { target: { value: '2026-09-07' } });
    await user.click(screen.getByRole('button', { name: 'Thống kê' }));
    const table = await screen.findByRole('table');
    const row = within(table).getByRole('row', { name: /Giáo viên B/ });
    expect(within(row).getAllByRole('cell').map(c => c.textContent)).toEqual(['Giáo viên B', '2', '—', '—', '—', '—', 'Thiếu cấu hình định mức']);
    expect(within(table).getByRole('row', { name: /Tổng cộng/ })).toHaveTextContent('5');
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('academicYearId=year1&fromCivilDate=2026-09-01&toCivilDate=2026-09-07'))).toBe(true);
    fireEvent.change(screen.getByLabelText('Từ ngày'), { target: { value: '2026-09-02' } });
    await waitFor(() => expect(screen.queryByRole('table')).not.toBeInTheDocument());
  });
  it('does not expose school statistics to an ordinary teacher', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('/auth/me')
      ? jsonResponse({ ...normalAuth, capabilities: [{ key: 'REPORTING_STATEMENT_READ', scope: 'PERSONAL' }] }) : jsonResponse({}));
    vi.stubGlobal('fetch', fetchMock);
    renderApp('/thong-ke-tiet-day');
    await waitFor(() => expect(screen.getByRole('heading', { name: /không có quyền/i })).toBeInTheDocument());
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/teaching-statistics'))).toBe(false);
  });
});
