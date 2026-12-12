import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, normalAuth, renderApp } from './test-utils';

const page = (items: unknown[] = []) => ({ items, page: 1, pageSize: 20, total: items.length });
const auth = (...capabilities: Array<{ key: string; scope: string; resourceId?: string }>) => ({ ...normalAuth, capabilities });

describe('Phase 01 management pages', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('allows PHT to select personnel and appoint a subject leader without account administration', async () => {
    let holder: { appointmentId: string; userId: string; displayName: string } | null = null;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) return jsonResponse(auth({ key: 'APPROVAL_VICE_PRINCIPAL', scope: 'SCHOOL_WIDE' },
        { key: 'SUBJECT_GROUP_MANAGE', scope: 'SCHOOL_WIDE' }));
      if (url.includes('/personnel-options')) return jsonResponse({ items: [
        { id: 'u1', displayName: 'Giáo viên thử', selectable: true },
        { id: 'u2', displayName: 'Nhân sự cũ', selectable: false }], truncated: false });
      if (url.includes('/subject-leader-context')) return jsonResponse({ group: { id: 'g1', name: 'Tổ Toán', status: 'ACTIVE' },
        members: [{ id: 'u1', displayName: 'Giáo viên thử' }], subjects: [{ id: 's1', name: 'Toán', code: 'TOAN' }],
        holder, ready: true, truncated: false, cutoverReady: true, issuerReady: true });
      if (url.includes('/subject-leader-commands')) {
        const body = JSON.parse(String(init?.body));
        holder = body.operation === 'APPOINT' ? { appointmentId: 'a1', userId: 'u1', displayName: 'Giáo viên thử' } : null;
        return jsonResponse({ state: 'APPLIED', role: 'SUBJECT_LEADER', ...body });
      }
      if (url.includes('/subject-group-memberships')) return jsonResponse(page());
      if (url.includes('/subject-groups')) return jsonResponse(page([{ id: 'g1', name: 'Tổ Toán', code: 'T', status: 'ACTIVE' }]));
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    renderApp('/quan-tri/phan-cong-to');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Tạo phân công' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'Tạo phân công' }));
    expect(within(screen.getByLabelText('Người được phân công')).getByRole('option', { name: 'Giáo viên thử' })).toBeInTheDocument();
    expect(within(screen.getByLabelText('Người được phân công')).queryByRole('option', { name: 'Nhân sự cũ' })).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Tổ cần giao chức trách'), 'g1');
    await user.selectOptions(await screen.findByLabelText('Chọn tổ trưởng'), 'u1');
    await user.click(screen.getByLabelText('Toán', { selector: 'input[type="checkbox"]' }));
    expect(screen.getByRole('button', { name: 'Bổ nhiệm tổ trưởng' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Bổ nhiệm tổ trưởng' }));
    expect(await screen.findByText('Tổ trưởng hiện tại:')).toBeInTheDocument();
    await user.click(screen.getByLabelText(/Xác nhận miễn nhiệm tổ trưởng hiện tại/));
    await user.click(screen.getByRole('button', { name: 'Xác nhận miễn nhiệm tổ trưởng' }));
    await waitFor(() => expect(screen.getByLabelText('Chọn tổ trưởng')).toBeInTheDocument());
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/api/users'))).toBe(false);
    const writes = fetchMock.mock.calls.filter(([url, init]) => String(url).includes('/subject-leader-commands') && init?.method === 'POST');
    expect(writes).toHaveLength(2);
    expect(JSON.parse(String(writes[0]![1]?.body))).toMatchObject({ operation: 'APPOINT', targetUserId: 'u1', subjectGroupId: 'g1', subjectIds: ['s1'] });
    expect(JSON.parse(String(writes[1]![1]?.body))).toMatchObject({ operation: 'DISMISS', targetUserId: 'u1', expectedAppointmentId: 'a1' });
  });

  it('creates a user from the long staff-register form and preserves the actual DTO shape', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) return jsonResponse(auth({ key: 'USER_MANAGE', scope: 'SCHOOL_WIDE' }));
      if (url.includes('/api/users') && init?.method === 'POST') return jsonResponse({ id: 'new-user', username: 'gv01', status: 'PENDING', profile: null });
      if (url.includes('/api/users')) return jsonResponse(page());
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock); const user = userEvent.setup(); renderApp('/quan-tri/nguoi-dung');
    await user.click(await screen.findByRole('button', { name: /tạo người dùng/i }));
    await user.type(screen.getByLabelText('Tên đăng nhập'), 'gv01'); await user.type(screen.getByLabelText('Mật khẩu khởi tạo'), 'Secure-Paste-123');
    await user.selectOptions(screen.getByLabelText('Vai trò / chức danh trong hồ sơ'), 'Giáo viên');
    await user.click(screen.getByText('Thông tin bổ sung (không bắt buộc)'));
    await user.type(screen.getByLabelText('Mã nhân sự'), 'GV01'); await user.type(screen.getByLabelText('Họ và tên'), 'Nguyễn Văn Bình');
    const createButtons = screen.getAllByRole('button', { name: 'Tạo người dùng' });
    await user.click(createButtons[createButtons.length - 1]!);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/users', expect.objectContaining({ method: 'POST', body: expect.stringContaining('"displayName":"Nguyễn Văn Bình"') })));
    expect(await screen.findByText(/mật khẩu khởi tạo không được hiển thị lại/i)).toBeInTheDocument();
  });

  it('shows password reset only for dual-capability administrators and validates confirmation', async () => {
    const target = { id: 'target-1', username: 'nguyendinhdiep', status: 'ACTIVE', profile: { displayName: 'Phó Hiệu trưởng' } };
    const capabilityList = [
      { key: 'USER_MANAGE', scope: 'SCHOOL_WIDE' },
      { key: 'SYSTEM_ADMIN', scope: 'SCHOOL_WIDE' },
    ];
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.endsWith('/auth/me')) return jsonResponse(auth(...capabilityList));
      if (url.endsWith('/users/target-1/reset-password') && init?.method === 'POST') {
        return jsonResponse({ ...target, mustChangePassword: true });
      }
      if (url.startsWith('/api/users')) return jsonResponse(page([target]));
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    renderApp('/quan-tri/nguoi-dung');
    const row = (await screen.findByText('nguyendinhdiep')).closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Đặt lại mật khẩu' }));
    await user.type(within(row).getByLabelText('Mật khẩu khởi tạo mới'), 'NewTemporaryPassword92');
    await user.type(within(row).getByLabelText('Nhập lại mật khẩu mới'), 'NonmatchingPassword92');
    await user.click(within(row).getByRole('button', { name: 'Xác nhận đặt lại' }));
    expect(await screen.findByText(/hai lần nhập mật khẩu chưa khớp/i)).toBeInTheDocument();
    expect(calls.filter((x) => x.url.endsWith('/users/target-1/reset-password'))).toHaveLength(0);
    await user.clear(within(row).getByLabelText('Nhập lại mật khẩu mới'));
    await user.type(within(row).getByLabelText('Nhập lại mật khẩu mới'), 'NewTemporaryPassword92');
    await user.click(within(row).getByRole('button', { name: 'Xác nhận đặt lại' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/users/target-1/reset-password',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ newPassword: 'NewTemporaryPassword92' }) }),
    ));
    expect(await screen.findByText(/các phiên đăng nhập cũ đã bị thu hồi/i)).toBeInTheDocument();
    expect(screen.queryByDisplayValue('NewTemporaryPassword92')).not.toBeInTheDocument();
  });

  it('hides password reset from user managers without technical administrator capability', async () => {
    const target = { id: 'target-1', username: 'nguyendinhdiep', status: 'ACTIVE', profile: { displayName: 'Phó Hiệu trưởng' } };
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) =>
      String(input).endsWith('/auth/me')
        ? jsonResponse(auth({ key: 'USER_MANAGE', scope: 'SCHOOL_WIDE' }))
        : jsonResponse(page([target]))));
    renderApp('/quan-tri/nguoi-dung');
    expect(await screen.findByText('nguyendinhdiep')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Đặt lại mật khẩu' })).not.toBeInTheDocument();
  });

  it('creates a compact subject-group catalog entry', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input); if (url.endsWith('/auth/me')) return jsonResponse(auth({ key: 'SUBJECT_GROUP_MANAGE', scope: 'SCHOOL_WIDE' })); if (url.includes('/subject-groups') && init?.method === 'POST') return jsonResponse({ id: 'g1', code: 'TOAN', name: 'Tổ Toán', status: 'ACTIVE' }); if (url.includes('/subject-groups')) return jsonResponse(page()); return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock); const user = userEvent.setup(); renderApp('/quan-tri/to-chuyen-mon');
    await user.click(await screen.findByRole('button', { name: /thêm tổ/i })); await user.type(screen.getByLabelText('Mã'), 'TOAN'); await user.type(screen.getByLabelText('Tên'), 'Tổ Toán'); await user.click(screen.getByRole('button', { name: /thêm vào danh mục/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/subject-groups', expect.objectContaining({ method: 'POST', body: JSON.stringify({ code: 'TOAN', name: 'Tổ Toán' }) })));
  });

  it('keeps assignment history visible but disables creation without user lookup', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => { const url = String(input); if (url.endsWith('/auth/me')) return jsonResponse(auth({ key: 'SUBJECT_GROUP_MANAGE', scope: 'SCHOOL_WIDE' })); if (url.includes('/subject-group-memberships')) return jsonResponse(page()); if (url.includes('/subject-groups')) return jsonResponse(page()); return jsonResponse({}); });
    vi.stubGlobal('fetch', fetchMock); renderApp('/quan-tri/phan-cong-to');
    expect(await screen.findByText(/không có quyền đọc danh sách người dùng/i)).toBeInTheDocument(); expect(screen.getByRole('button', { name: /tạo phân công/i })).toBeDisabled();
  });

  it.each([
    ['/quan-tri/phan-cong-to', 'SUBJECT_GROUP_MANAGE', 'subject-group-memberships', 'subjectGroupId', 'tổ chuyên môn'],
    ['/quan-tri/phan-cong-mon', 'SUBJECT_MANAGE', 'staff-subjects', 'subjectId', 'môn học'],
  ])('uses missing-name copy instead of UUIDs in %s', async (route, capability, endpoint, resourceKey, resourceLabel) => {
    const assignment = { id: 'hidden-assignment-uuid', userId: 'hidden-user-uuid', [resourceKey]: 'hidden-resource-uuid', validFrom: '2026-01-01T00:00:00.000Z', validUntil: null, isPrimary: true };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) return jsonResponse(auth({ key: capability, scope: 'SCHOOL_WIDE' }));
      return jsonResponse(page(url.includes(`/${endpoint}`) ? [assignment] : []));
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    const { container } = renderApp(route);
    expect(await screen.findByText('Chưa tra cứu được tên người được phân công')).toBeInTheDocument();
    expect(screen.getByText(`Chưa tra cứu được tên ${resourceLabel}`)).toBeInTheDocument();
    expect(container).not.toHaveTextContent(/hidden-user-uuid|hidden-resource-uuid/);
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/api/users'))).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Sửa hiệu lực' }));
    expect(screen.getAllByText('Chưa tra cứu được tên người được phân công')).toHaveLength(2);
    expect(container).not.toHaveTextContent(/hidden-user-uuid|hidden-resource-uuid/);
  });

  it('marks ACTIVITY scope unavailable instead of showing a raw resource field', async () => {
    const definitions = page([{ key: 'GDDP_COORDINATOR', description: 'Điều phối', allowedScopeTypes: ['ACTIVITY'], isSystem: false, isActive: true }]);
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => { const url = String(input); if (url.endsWith('/auth/me')) return jsonResponse(auth({ key: 'CAPABILITY_GRANT', scope: 'SCHOOL_WIDE' }, { key: 'USER_MANAGE', scope: 'SCHOOL_WIDE' })); if (url.includes('/capabilities')) return jsonResponse(definitions); if (url.includes('/users')) return jsonResponse(page([{ id: 'u1', username: 'gv01', status: 'ACTIVE', profile: { displayName: 'Nguyễn Bình' } }])); return jsonResponse(page()); });
    vi.stubGlobal('fetch', fetchMock); const user = userEvent.setup(); renderApp('/quan-tri/quyen');
    await user.selectOptions(await screen.findByLabelText('Người nhận'), 'u1'); await user.selectOptions(screen.getByLabelText('Quyền'), 'GDDP_COORDINATOR'); await user.selectOptions(screen.getByLabelText('Phạm vi'), 'ACTIVITY');
    expect(screen.getByText(/chưa có danh mục hoạt động/i)).toBeInTheDocument(); expect(screen.queryByLabelText(/mã tài nguyên/i)).not.toBeInTheDocument(); expect(screen.getByRole('button', { name: 'Cấp quyền' })).toBeDisabled();
  });

  it('renders the backend-sanitized audit metadata without removing safe token-shaped labels', async () => {
    const events = page([{ id: 'e1', action: 'USER_UPDATED', entityType: 'User', result: 'SUCCESS', createdAt: '2026-08-09T08:00:00.000Z', metadata: { changed: 'displayName', tokenizedLabel: 'Nhóm mã hóa', nested: { safe: true } } }]);
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('/auth/me') ? jsonResponse(auth({ key: 'AUDIT_VIEW', scope: 'SCHOOL_WIDE' })) : jsonResponse(events)); vi.stubGlobal('fetch', fetchMock); const user = userEvent.setup(); renderApp('/quan-tri/nhat-ky');
    await user.click(await screen.findByText(/thông tin bổ sung của sự kiện/i)); expect(screen.getByText(/"changed": "displayName"/i)).toBeInTheDocument(); expect(screen.getByText(/"tokenizedLabel": "Nhóm mã hóa"/i)).toBeInTheDocument();
  });

  it('shows exact subject-group duty history but blocks raw staff and group filter workflows without lookup grants', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => { const url = String(input); if (url.endsWith('/auth/me')) return jsonResponse(auth({ key: 'ADDITIONAL_DUTY_ASSIGNMENT_MANAGE', scope: 'SUBJECT_GROUP', resourceId: 'group-1' })); return jsonResponse(page()); }); vi.stubGlobal('fetch', fetchMock); renderApp('/quan-tri/kiem-nhiem/phan-cong');
    expect(await screen.findByText(/cần quyền tra cứu nhân sự/i)).toBeInTheDocument(); expect(screen.getByRole('button', { name: /tạo phân công/i })).toBeDisabled();
    expect(screen.queryByLabelText('Nhân sự')).not.toBeInTheDocument(); expect(screen.queryByLabelText('Tổ chuyên môn')).not.toBeInTheDocument();
    const scopeFilter = screen.getByLabelText('Phạm vi');
    expect(within(scopeFilter).getByRole('option', { name: 'Tất cả' })).toBeInTheDocument(); expect(within(scopeFilter).getByRole('option', { name: 'Tổ chuyên môn' })).toBeInTheDocument(); expect(within(scopeFilter).queryByRole('option', { name: 'Toàn trường' })).not.toBeInTheDocument();
  });

  it('prefers an inactive historical catalog label and keeps it out of the create picker', async () => {
    const assignment = { id: 'a1', userId: 'u1', subjectGroupId: 'g1', validFrom: '2026-01-01T00:00:00.000Z', validUntil: '2026-02-01T00:00:00.000Z', isPrimary: true };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => { const url = String(input); if (url.endsWith('/auth/me')) return jsonResponse(auth({ key: 'SUBJECT_GROUP_MANAGE', scope: 'SCHOOL_WIDE' }, { key: 'USER_MANAGE', scope: 'SCHOOL_WIDE' })); if (url.includes('/subject-group-memberships')) return jsonResponse(page([assignment])); if (url.includes('/subject-groups')) return jsonResponse(page([{ id: 'g1', code: 'CU', name: 'Tổ lịch sử', status: 'INACTIVE' }])); if (url.includes('/users')) return jsonResponse(page([{ id: 'u1', username: 'gv01', status: 'ACTIVE', profile: { displayName: 'Giáo viên cũ' } }])); return jsonResponse({}); });
    vi.stubGlobal('fetch', fetchMock); const user = userEvent.setup(); renderApp('/quan-tri/phan-cong-to');
    expect(within(await screen.findByRole('region', { name: 'Phân công tổ chuyên môn' })).getByText('CU — Tổ lịch sử')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Tạo phân công' }));
    expect(screen.getByLabelText('Tổ chuyên môn', { selector: '#subject-group-memberships-resource' }).querySelector('option[value="g1"]')).toBeNull();
  });

  it('does not PATCH an unchanged temporal assignment edit', async () => {
    const assignment = { id: 'a1', userId: 'u1', subjectGroupId: 'g1', validFrom: '2026-01-01T00:00:45.678Z', validUntil: '2026-12-01T00:00:59.321Z', isPrimary: true };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => { const url = String(input); if (url.endsWith('/auth/me')) return jsonResponse(auth({ key: 'SUBJECT_GROUP_MANAGE', scope: 'SCHOOL_WIDE' }, { key: 'USER_MANAGE', scope: 'SCHOOL_WIDE' })); if (url.includes('/subject-group-memberships')) return jsonResponse(page([assignment])); if (url.includes('/subject-groups')) return jsonResponse(page([{ id: 'g1', code: 'TOAN', name: 'Tổ Toán', status: 'ACTIVE' }])); if (url.includes('/users')) return jsonResponse(page([{ id: 'u1', username: 'gv01', status: 'ACTIVE', profile: { displayName: 'Giáo viên thử' } }])); return jsonResponse({}); });
    vi.stubGlobal('fetch', fetchMock); const user = userEvent.setup(); renderApp('/quan-tri/phan-cong-to');
    await user.click(await screen.findByRole('button', { name: 'Sửa hiệu lực' }));
    await user.click(screen.getByRole('button', { name: 'Lưu phân công' }));
    expect(await screen.findByText('Không có thay đổi cần lưu.')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false);
  });

  it('does not PATCH an unchanged duty-definition edit', async () => {
    const definition = { id: 'duty-1', code: 'DUTY', name: 'Kiêm nhiệm thử', description: 'Mô tả', category: 'Nghiệp vụ', sortOrder: 1, isActive: true, validFrom: '2026-01-01T00:00:45.678Z', validUntil: '2026-12-01T00:00:59.321Z', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => String(input).endsWith('/auth/me') ? jsonResponse(auth({ key: 'ADDITIONAL_DUTY_CATALOG_MANAGE', scope: 'SCHOOL_WIDE' })) : jsonResponse(page([definition])));
    vi.stubGlobal('fetch', fetchMock); const user = userEvent.setup(); renderApp('/quan-tri/kiem-nhiem/danh-muc');
    await user.click(await screen.findByRole('button', { name: 'Sửa DUTY' }));
    await user.click(screen.getByRole('button', { name: 'Lưu loại kiêm nhiệm' }));
    expect(await screen.findByText('Không có thay đổi cần lưu.')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false);
  });

  it('shows a later mutation failure instead of stale success', async () => {
    let activation = 0;
    const record = { id: 'u1', username: 'gv01', status: 'PENDING', profile: { displayName: 'Giáo viên thử' } };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => { const url = String(input); if (url.endsWith('/auth/me')) return jsonResponse(auth({ key: 'USER_MANAGE', scope: 'SCHOOL_WIDE' })); if (url.endsWith('/users/u1/activate') && init?.method === 'POST') { activation += 1; return activation === 1 ? jsonResponse(record) : jsonResponse({ statusCode: 409, message: 'conflict' }, 409); } if (url.includes('/users')) return jsonResponse(page([record])); return jsonResponse({}); });
    vi.stubGlobal('fetch', fetchMock); const user = userEvent.setup(); renderApp('/quan-tri/nguoi-dung');
    const row = (await screen.findByText('gv01')).closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Kích hoạt' })); await user.click(within(row).getByRole('button', { name: 'Xác nhận' }));
    expect(await screen.findByText(/đã cập nhật trạng thái tài khoản/i)).toBeInTheDocument();
    await user.click(within(row).getByRole('button', { name: 'Kích hoạt' })); await user.click(within(row).getByRole('button', { name: 'Xác nhận' }));
    expect(await screen.findByText(/dữ liệu xung đột/i)).toBeInTheDocument(); expect(screen.queryByText(/đã cập nhật trạng thái tài khoản/i)).not.toBeInTheDocument();
  });

  it('creates a duty using only its name, with advanced options closed', async () => {
    const posts: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) return jsonResponse(auth({ key: 'ADDITIONAL_DUTY_CATALOG_MANAGE', scope: 'SCHOOL_WIDE' }));
      if (url.endsWith('/additional-duty-definitions') && init?.method === 'POST') { posts.push(JSON.parse(String(init.body))); return jsonResponse({ id: 'duty-new' }, 201); }
      return jsonResponse(page());
    }));
    const user = userEvent.setup(); renderApp('/quan-tri/kiem-nhiem/danh-muc');
    await user.click(await screen.findByRole('button', { name: 'Thêm loại kiêm nhiệm' }));
    const form = screen.getByRole('heading', { name: 'Thêm loại kiêm nhiệm' }).closest('form')!;
    expect(within(form).getByLabelText('Mã', { exact: true })).not.toBeVisible();
    await user.type(within(form).getByLabelText('Tên', { exact: true }), 'Giáo viên chủ nhiệm');
    await user.click(within(form).getByRole('button', { name: 'Lưu loại kiêm nhiệm' }));
    expect(await screen.findByText('Đã lưu loại kiêm nhiệm.')).toBeInTheDocument();
    expect(posts).toEqual([{ name: 'Giáo viên chủ nhiệm' }]);
  });

  it('PHT assigns duties without USER_MANAGE or an account-list request', async () => {
    const capabilities = auth({ key: 'ADDITIONAL_DUTY_ASSIGNMENT_MANAGE', scope: 'SCHOOL_WIDE' }, { key: 'SUBJECT_GROUP_MANAGE', scope: 'SCHOOL_WIDE' });
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) return jsonResponse(capabilities);
      if (url.endsWith('/staff-additional-duty-assignments/personnel-options')) return jsonResponse({ items: [{ id: 'staff-1', displayName: 'Giáo viên thử', label: 'Giáo viên thử — gv01' }] });
      if (url.includes('/additional-duty-definitions/options')) return jsonResponse(page([{ id: 'duty-1', code: 'DUTY', name: 'Kiêm nhiệm', isActive: true }]));
      if (url.endsWith('/staff-additional-duty-assignments') && init?.method === 'POST') return jsonResponse({ id: 'new' }, 201);
      if (url.includes('/staff-additional-duty-assignments') || url.includes('/subject-groups')) return jsonResponse(page());
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock); const user = userEvent.setup(); renderApp('/quan-tri/kiem-nhiem/phan-cong');
    await user.click(await screen.findByRole('button', { name: 'Tạo phân công' }));
    const form = screen.getByRole('heading', { name: 'Tạo phân công kiêm nhiệm' }).closest('form')!;
    await within(form).findByRole('option', { name: 'Giáo viên thử — gv01' });
    await user.selectOptions(within(form).getByLabelText('Nhân sự'), 'staff-1');
    await user.selectOptions(within(form).getByLabelText('Loại kiêm nhiệm'), 'duty-1');
    await user.click(within(form).getByRole('button', { name: 'Lưu phân công' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/staff-additional-duty-assignments', expect.objectContaining({ method: 'POST', body: JSON.stringify({ staffProfileId: 'staff-1', dutyDefinitionId: 'duty-1', scopeType: 'SCHOOL_WIDE' }) })));
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/api/users'))).toBe(false);
  });

  it('clears an existing duty note with null on update', async () => {
    const assignment = { id: 'a1', staffProfileId: 'staff-1', dutyDefinitionId: 'duty-1', scopeType: 'SCHOOL_WIDE', scopeResourceId: null, validFrom: '2026-01-01T00:00:45.678Z', validUntil: null, note: 'Ghi chú cũ' };
    const capabilities = auth({ key: 'ADDITIONAL_DUTY_ASSIGNMENT_MANAGE', scope: 'SCHOOL_WIDE' }, { key: 'ADDITIONAL_DUTY_CATALOG_MANAGE', scope: 'SCHOOL_WIDE' }, { key: 'SUBJECT_GROUP_MANAGE', scope: 'SCHOOL_WIDE' });
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => { const url = String(input); if (url.endsWith('/auth/me')) return jsonResponse(capabilities); if (url.endsWith('/staff-additional-duty-assignments/a1') && init?.method === 'PATCH') return jsonResponse({ ...assignment, note: null }); if (url.endsWith('/staff-additional-duty-assignments/personnel-options')) return jsonResponse({ items: [{ id: 'staff-1', displayName: 'Giáo viên thử', label: 'Giáo viên thử — gv01' }] }); if (url.includes('/staff-additional-duty-assignments')) return jsonResponse(page([assignment])); if (url.includes('/additional-duty-definitions/options') || url.includes('/additional-duty-definitions')) return jsonResponse(page([{ id: 'duty-1', code: 'DUTY', name: 'Kiêm nhiệm cũ', description: null, category: 'Nghiệp vụ', sortOrder: 0, isActive: false, validFrom: '2026-01-01T00:00:00.000Z', validUntil: null }])); if (url.includes('/users')) return jsonResponse(page([{ id: 'u1', username: 'gv01', status: 'ACTIVE', profile: { id: 'staff-1', displayName: 'Giáo viên thử' } }])); if (url.includes('/subject-groups')) return jsonResponse(page()); return jsonResponse({}); });
    vi.stubGlobal('fetch', fetchMock); const user = userEvent.setup(); renderApp('/quan-tri/kiem-nhiem/phan-cong');
    await user.click(await screen.findByRole('button', { name: 'Sửa hiệu lực' }));
    await user.clear(screen.getByLabelText('Ghi chú'));
    await user.click(screen.getByRole('button', { name: 'Lưu phân công' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/staff-additional-duty-assignments/a1', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ note: null }) })));
    await user.click(await screen.findByRole('button', { name: 'Sửa hiệu lực' }));
    await user.click(screen.getByRole('button', { name: 'Lưu phân công' }));
    expect(await screen.findByText('Không có thay đổi cần lưu.')).toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH')).toHaveLength(1);
  });
});
