import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, normalAuth, renderApp } from './test-utils';

const profile = {
  displayName: 'Nhân sự kiểm thử', staffCode: 'TEST01', email: 'fixture@example.test',
  phone: '0000000000', positionTitle: 'Chức danh hiện có', isTeachingStaff: false,
};
const existingUser = { id: 'existing', username: 'fixture.existing', status: 'ACTIVE', profile };

function setup(canGrant = false, offPage = false, failures = { detail: 0, activation: 0 }) {
  let items = [existingUser];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/auth/me')) return jsonResponse({
      ...normalAuth,
      capabilities: [{ key: 'USER_MANAGE', scope: 'SCHOOL_WIDE' },
        ...(canGrant ? [{ key: 'CAPABILITY_GRANT', scope: 'SCHOOL_WIDE' }] : [])],
    });
    if (url === '/api/users' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body));
      const created = { id: 'new', username: body.username, status: body.schoolRole ? 'ACTIVE' : 'PENDING', schoolRole: body.schoolRole, profile: body.profile };
      items = [...items, created];
      return jsonResponse(created);
    }
    if (url === '/api/users/existing' && init?.method === 'PATCH') return jsonResponse(existingUser);
    if (['/api/users/new/activate', '/api/users/new/activate-teacher'].includes(url) && init?.method === 'POST') {
      if (failures.activation > 0) { failures.activation -= 1; return jsonResponse({ message: 'Trạng thái vừa thay đổi' }, 409); }
      items = items.map((item) => item.id === 'new' ? { ...item, status: 'ACTIVE' } : item);
      return jsonResponse(items.find((item) => item.id === 'new'));
    }
    if (url === '/api/users/new') {
      if (failures.detail > 0) { failures.detail -= 1; return jsonResponse({ message: 'Không thể tải hồ sơ' }, 503); }
      return jsonResponse(items.find((item) => item.id === 'new'));
    }
    if (url.includes('/api/users')) return jsonResponse({ items: offPage ? items.filter((item) => item.id !== 'new') : items, total: items.length, page: 1, pageSize: 20 });
    if (url.includes('responsibility-templates')) return jsonResponse({ items: [] });
    return jsonResponse({});
  });
  vi.stubGlobal('fetch', fetchMock);
  renderApp('/quan-tri/nguoi-dung');
  return fetchMock;
}

async function openCreate(title = 'Giáo viên') {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Tạo người dùng' }));
  await user.type(screen.getByLabelText('Họ và tên'), 'Nhân sự mới');
  await user.type(screen.getByLabelText('Tên đăng nhập'), 'fixture.new');
  await user.selectOptions(screen.getByLabelText(/^Vai trò(?: \/ chức danh trong hồ sơ)?$/), title);
  return user;
}

describe('P5-057 practical account onboarding', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('creates with minimum fields and required individual initial password, leaving supplementary fields optional', async () => {
    const fetchMock = setup();
    const user = await openCreate();
    const password = screen.getByLabelText('Mật khẩu khởi tạo');
    expect(password).toBeRequired();
    expect(password).toHaveAttribute('minlength', '12');
    expect(password).toHaveAttribute('maxlength', '1024');
    expect(password).toHaveValue('');
    const submit = screen.getAllByRole('button', { name: 'Tạo người dùng' }).at(-1)!;
    await user.click(submit);
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
    const details = screen.getByText('Thông tin bổ sung (không bắt buộc)').closest('details');
    expect(details).not.toHaveAttribute('open');
    for (const label of ['Email', 'Số điện thoại', 'Mã nhân sự']) expect(screen.getByLabelText(label)).not.toBeRequired();
    await user.type(password, 'Fixture-Unique-123');
    await user.click(submit);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/users', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ username: 'fixture.new', password: 'Fixture-Unique-123', profile: {
        staffCode: null, displayName: 'Nhân sự mới', email: null, phone: null,
        positionTitle: 'Giáo viên', isTeachingStaff: true,
      } }),
    })));
    expect(await screen.findByRole('heading', { name: 'Bước tiếp theo cho fixture.new' })).toBeInTheDocument();
    expect(screen.queryByDisplayValue('Fixture-Unique-123')).not.toBeInTheDocument();
    expect(screen.getByText(/Bạn chưa có quyền áp dụng mẫu phân quyền/)).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Mở hồ sơ tài khoản vừa tạo' }));
    expect(screen.getByRole('button', { name: 'Kích hoạt tài khoản' })).toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  });

  it.each([['Hiệu trưởng','PRINCIPAL'], ['Phó Hiệu trưởng phụ trách chuyên môn','VICE_PRINCIPAL_ACADEMIC'], ['Phó Hiệu trưởng khác','VICE_PRINCIPAL_OTHER'], ['Giáo viên','TEACHER'], ['Nhân viên','STAFF']])(
    'creates %s with its actual role and no second activation request', async (title, role) => {
      const fetchMock = setup(true);
      const user = await openCreate(title);
      await user.type(screen.getByLabelText('Mật khẩu khởi tạo'), 'Fixture-Unique-123');
      await user.click(screen.getAllByRole('button', { name: 'Tạo người dùng' }).at(-1)!);
      await screen.findByRole('heading', { name: 'Bước tiếp theo cho fixture.new' });
      const writes = fetchMock.mock.calls.filter(([, init]) => init?.method && init.method !== 'GET');
      expect(writes).toHaveLength(1);
      expect(writes[0]![0]).toBe('/api/users');
      expect(JSON.parse(String(writes[0]![1]!.body))).toMatchObject({ schoolRole: role, profile: { positionTitle: title } });
      expect(screen.getByText(/Đã cấp vai trò/)).toBeInTheDocument();
    },
  );

  it('opens and activates the newly created account even when it is absent from the directory page', async () => {
    const fetchMock = setup(true, true);
    const user = await openCreate('Hiệu trưởng');
    await user.type(screen.getByLabelText('Mật khẩu khởi tạo'), 'Fixture-Unique-123');
    await user.click(screen.getAllByRole('button', { name: 'Tạo người dùng' }).at(-1)!);
    await user.click(await screen.findByRole('button', { name: 'Mở hồ sơ tài khoản vừa tạo' }));
    expect(await screen.findByRole('button', { name: 'Vô hiệu hóa tài khoản' })).toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  });

  it.each(['Nhân viên', 'Quản trị tài khoản & kỹ thuật'])('defaults %s to non-teaching personnel without granting the selected title', async (title) => {
    const fetchMock = setup();
    const user = await openCreate(title);
    expect(screen.getByRole('checkbox', { name: 'Là nhân sự giảng dạy' })).not.toBeChecked();
    await user.type(screen.getByLabelText('Mật khẩu khởi tạo'), 'Fixture-Unique-123');
    await user.click(screen.getAllByRole('button', { name: 'Tạo người dùng' }).at(-1)!);
    await screen.findByRole('heading', { name: 'Bước tiếp theo cho fixture.new' });
    const writes = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST');
    expect(writes).toHaveLength(1);
    expect(JSON.parse(String(writes[0]![1]!.body)).profile).toMatchObject({ positionTitle: title, isTeachingStaff: false });
  });

  it.each([false])('uses ordinary activation for a user manager without grant authority (%s)', async (canGrant) => {
    const fetchMock = setup(canGrant, true);
    const user = await openCreate(canGrant ? 'Nhân viên' : 'Giáo viên');
    await user.type(screen.getByLabelText('Mật khẩu khởi tạo'), 'Fixture-Unique-123');
    await user.click(screen.getAllByRole('button', { name: 'Tạo người dùng' }).at(-1)!);
    await user.click(await screen.findByRole('button', { name: 'Mở hồ sơ tài khoản vừa tạo' }));
    await user.click(await screen.findByRole('button', { name: 'Kích hoạt tài khoản' }));
    expect(screen.queryByText(/Quyền cá nhân: xem lịch dạy, ghi nhận tiết dạy/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Xác nhận thay đổi' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Vô hiệu hóa tài khoản' })).toBeInTheDocument());
    expect(fetchMock.mock.calls.filter(([url, init]) => url === '/api/users/new/activate' && init?.method === 'POST')).toHaveLength(1);
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/users/new/activate-teacher')).toBe(false);
  });

  it('can retry a failed off-page detail read without posting another create or activation', async () => {
    const fetchMock = setup(false, true, { detail: 1, activation: 0 });
    const user = await openCreate();
    await user.type(screen.getByLabelText('Mật khẩu khởi tạo'), 'Fixture-Unique-123');
    await user.click(screen.getAllByRole('button', { name: 'Tạo người dùng' }).at(-1)!);
    await user.click(await screen.findByRole('button', { name: 'Mở hồ sơ tài khoản vừa tạo' }));
    await user.click(await screen.findByRole('button', { name: 'Tải lại hồ sơ' }));
    expect(await screen.findByRole('button', { name: 'Kích hoạt tài khoản' })).toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/users/new')).toHaveLength(2);
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  });

  it('refreshes after activation conflict and requires an explicit new confirmation', async () => {
    const fetchMock = setup(false, true, { detail: 0, activation: 1 });
    const user = await openCreate();
    await user.type(screen.getByLabelText('Mật khẩu khởi tạo'), 'Fixture-Unique-123');
    await user.click(screen.getAllByRole('button', { name: 'Tạo người dùng' }).at(-1)!);
    await user.click(await screen.findByRole('button', { name: 'Mở hồ sơ tài khoản vừa tạo' }));
    await user.click(await screen.findByRole('button', { name: 'Kích hoạt tài khoản' }));
    await user.click(screen.getByRole('button', { name: 'Xác nhận thay đổi' }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Xác nhận thay đổi' })).not.toBeInTheDocument();
      expect(fetchMock.mock.calls.filter(([url]) => url === '/api/users/new').length).toBeGreaterThanOrEqual(2);
    });
    expect(fetchMock.mock.calls.filter(([url, init]) => url === '/api/users/new/activate' && init?.method === 'POST')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Kích hoạt tài khoản' }));
    await user.click(screen.getByRole('button', { name: 'Xác nhận thay đổi' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Vô hiệu hóa tài khoản' })).toBeInTheDocument());
    expect(fetchMock.mock.calls.filter(([url, init]) => url === '/api/users/new/activate' && init?.method === 'POST')).toHaveLength(2);
  });

  it('requires a profile title selection before creating an account', async () => {
    const fetchMock = setup();
    const user = await openCreate();
    await user.selectOptions(screen.getByLabelText('Vai trò / chức danh trong hồ sơ'), '');
    await user.type(screen.getByLabelText('Mật khẩu khởi tạo'), 'Fixture-Unique-123');
    await user.click(screen.getAllByRole('button', { name: 'Tạo người dùng' }).at(-1)!);
    expect(screen.getByLabelText('Vai trò / chức danh trong hồ sơ')).toBeInvalid();
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
  });

  it('keeps supplementary values when collapsed before submission, including import matching codes', async () => {
    const fetchMock = setup();
    const user = await openCreate();
    await user.type(screen.getByLabelText('Mật khẩu khởi tạo'), 'Fixture-Unique-123');
    const summary = screen.getByText('Thông tin bổ sung (không bắt buộc)');
    await user.click(summary);
    await user.type(screen.getByLabelText('Mã nhân sự'), 'IMPORT01');
    await user.type(screen.getByLabelText('Email'), 'fixture.new@example.test');
    await user.type(screen.getByLabelText('Số điện thoại'), '0000000000');
    await user.click(screen.getByRole('checkbox', { name: 'Là nhân sự giảng dạy' }));
    await user.click(summary);
    await user.click(screen.getAllByRole('button', { name: 'Tạo người dùng' }).at(-1)!);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/users', expect.objectContaining({
      method: 'POST', body: expect.stringContaining('"staffCode":"IMPORT01"'),
    })));
    const body = JSON.parse(String(fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')![1]!.body));
    expect(body.profile).toMatchObject({ email: 'fixture.new@example.test', phone: '0000000000', isTeachingStaff: false });
  });

  it('edits a managed account profile without sending role or teaching changes', async () => {
    const fetchMock = setup(true);
    const user = await openCreate('Phó Hiệu trưởng phụ trách chuyên môn');
    await user.type(screen.getByLabelText('Mật khẩu khởi tạo'), 'Fixture-Unique-123');
    await user.click(screen.getAllByRole('button', { name: 'Tạo người dùng' }).at(-1)!);
    await user.click(await screen.findByRole('button', { name: 'Mở hồ sơ tài khoản vừa tạo' }));
    await user.click(screen.getByRole('button', { name: /Chỉnh sửa hồ sơ/ }));
    expect(screen.getByLabelText('Chức danh')).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: 'Là nhân sự giảng dạy' })).toBeDisabled();
    const form = screen.getByLabelText('Tên hiển thị').closest('form')!;
    await user.click(within(form).getByRole('button', { name: 'Lưu thay đổi' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => url === '/api/users/new' && init?.method === 'PATCH')).toBe(true));
    const body = JSON.parse(String(fetchMock.mock.calls.find(([url, init]) => url === '/api/users/new' && init?.method === 'PATCH')![1]!.body));
    expect(body.profile).not.toHaveProperty('positionTitle');
    expect(body.profile).not.toHaveProperty('isTeachingStaff');
  });

  it('preserves custom existing titles and all profile data when editing with supplementary fields collapsed', async () => {
    const fetchMock = setup();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Chọn fixture.existing' }));
    await user.click(screen.getByRole('button', { name: 'Hồ sơ & Trạng thái' }));
    await user.click(screen.getByRole('button', { name: /Chỉnh sửa hồ sơ/ }));
    expect(screen.getByLabelText('Chức danh')).toHaveValue(profile.positionTitle);
    expect(screen.getByText('Thông tin bổ sung (không bắt buộc)').closest('details')).toHaveAttribute('open');
    expect(screen.queryByLabelText('Mật khẩu khởi tạo')).not.toBeInTheDocument();
    await user.click(screen.getByText('Thông tin bổ sung (không bắt buộc)'));
    const form = screen.getByLabelText('Tên hiển thị').closest('form')!;
    await user.click(within(form).getByRole('button', { name: 'Lưu thay đổi' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/users/existing', expect.objectContaining({
      method: 'PATCH', body: JSON.stringify({ username: existingUser.username, profile: {
        staffCode: profile.staffCode, displayName: profile.displayName, email: profile.email,
        phone: profile.phone, positionTitle: profile.positionTitle, isTeachingStaff: false,
      } }),
    })));
  });
});
