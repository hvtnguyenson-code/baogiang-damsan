import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

test.describe.configure({ retries: 0 });
test.use({ serviceWorkers: 'block' });
const fixtures = 'P5-057 mock browser evidence';
const selected = {
  id: '11111111-1111-4111-8111-111111111111', username: 'fixture-staff',
  status: 'ACTIVE', profile: { displayName: 'Nhân sự kiểm thử', isTeachingStaff: true },
};
type Capability = { key: string; scope: string; resourceId?: string };
const rights = (keys: string[], scope = 'SCHOOL_WIDE'): Capability[] => keys.map((key) => ({ key, scope }));
const teacher = rights(['TEACHER_BASE', 'REPORTING_STATEMENT_SUBMIT', 'REPORTING_STATEMENT_READ'], 'PERSONAL');
const admin = rights(['USER_MANAGE', 'CAPABILITY_GRANT', 'AUDIT_VIEW', 'ADDITIONAL_DUTY_CATALOG_MANAGE']);
const screenshots = path.resolve('test-results/p5-057-b1-ui');

async function viewport(page: Page, label: string, width: number) {
  await page.setViewportSize({ width, height: width >= 1366 ? 768 : 896 });
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    'Horizontal overflow at ' + width).toBe(true);
  await page.screenshot({ path: path.join(screenshots, label + '-' + width + '.png') });
}

test(fixtures + ': direct Admin role assignment at laptop and mobile widths', async ({ page }) => {
  let current = { ...selected, schoolRole: undefined as string | undefined };
  const writes: unknown[] = [];
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/auth/me')) return route.fulfill({ json: {
      user: { id: '22222222-2222-4222-8222-222222222222', username: 'fixture-admin',
        displayName: 'Quản trị kiểm thử', status: 'ACTIVE', mustChangePassword: false },
      capabilities: admin,
    } });
    if (url.pathname.endsWith('/users')) return route.fulfill({ json: {
      items: [current], page: 1, pageSize: 20, total: 1,
    } });
    if (url.pathname.endsWith('/school-role') && route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      writes.push(body);
      current = { ...current, schoolRole: body.schoolRole, profile: { ...current.profile, isTeachingStaff: body.isTeachingStaff } };
      return route.fulfill({ json: current });
    }
    if (url.pathname.endsWith('/users/' + selected.id)) return route.fulfill({ json: current });
    if (url.pathname.endsWith('/responsibility-templates')) return route.fulfill({ json: { items: [
      { key: 'TEACHER', name: 'Giáo viên', version: 'v1', description: 'Cơ sở giáo viên',
        requiresTeachingStaff: true, requiredResourceKind: 'NONE', notes: [] },
    ] } });
    return route.fulfill({ json: { items: [], page: 1, pageSize: 20, total: 0 } });
  });
  await page.goto('/');
  await page.locator('main a[href="/quan-tri/nguoi-dung"]').first().click();
  await page.getByRole('button', { name: 'Chọn fixture-staff', exact: true }).click();
  await page.getByRole('button', { name: 'Gán vai trò', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Lưu vai trò', exact: true })).toBeDisabled();
  await page.getByLabel('Vai trò', { exact: true }).selectOption('VICE_PRINCIPAL_ACADEMIC');
  for (const width of [320, 375, 414, 1366]) await viewport(page, 'pht-role', width);
  const teaching = page.getByRole('checkbox', { name: 'Có tham gia giảng dạy' });
  await teaching.focus();
  await expect(teaching).toBeFocused();
  await page.keyboard.press('Space');
  await expect(teaching).not.toBeChecked();
  await page.getByRole('button', { name: 'Lưu vai trò', exact: true }).click();
  await expect(page.getByText('Đã lưu vai trò và cập nhật quyền.')).toBeVisible();
  await expect(page.getByText('Vai trò đã gán:')).toBeVisible();
  expect(writes).toEqual([{ schoolRole: 'VICE_PRINCIPAL_ACADEMIC', isTeachingStaff: false }]);
});

const personas: { label: string; capabilities: Capability[]; routes: string[]; admin?: boolean }[] = [
  { label: 'teacher', capabilities: teacher, routes: ['/lich-day', '/bao-cao-ke-khai'] },
  { label: 'subject-leader', capabilities: [...teacher,
    { key: 'PPCT_MANAGE', scope: 'SUBJECT', resourceId: 'fixture-subject' },
    { key: 'REPORTING_STATEMENT_READ', scope: 'SUBJECT', resourceId: 'fixture-subject' }],
    routes: ['/lich-day', '/quan-tri/ppct/nhap', '/bao-cao-ke-khai/duoc-xem'] },
  { label: 'pht', capabilities: [...teacher, ...rights(['APPROVAL_VICE_PRINCIPAL', 'REPORTING_STATEMENT_READ',
    'TIMETABLE_MANAGE', 'PPCT_MANAGE', 'TEACHING_OPERATION_MANAGE', 'ADDITIONAL_DUTY_CATALOG_MANAGE'])],
    routes: ['/lich-day', '/quan-tri/thoi-khoa-bieu', '/quan-tri/ppct/nhap', '/quan-tri/kiem-nhiem/danh-muc',
      '/quan-tri/san-sang-du-lieu', '/phe-duyet-bao-cao', '/quan-tri/chuong-trinh-dac-thu'] },
  { label: 'principal', capabilities: [...teacher, ...rights(['APPROVAL_PRINCIPAL', 'REPORTING_STATEMENT_READ', 'AUDIT_VIEW'])],
    routes: ['/phe-duyet-bao-cao', '/quan-tri/nhat-ky'] },
  { label: 'admin', capabilities: admin, admin: true, routes: ['/quan-tri/nguoi-dung', '/quan-tri/quyen', '/quan-tri/nhat-ky'] },
  { label: 'gddp', capabilities: [...teacher, { key: 'GDDP_COORDINATOR', scope: 'ACTIVITY', resourceId: 'fixture-gddp' }],
    routes: ['/quan-tri/chuong-trinh-dac-thu'] },
  { label: 'hdtn', capabilities: [...teacher, { key: 'HĐTN_COORDINATOR', scope: 'ACTIVITY', resourceId: 'fixture-hdtn' }],
    routes: ['/quan-tri/chuong-trinh-dac-thu'] },
];
for (const persona of personas) test(fixtures + ': navigation ' + persona.label, async ({ page }) => {
  await page.route('**/api/**', (route) => route.fulfill({ json: route.request().url().endsWith('/auth/me') ? {
    user: { id: 'fixture-' + persona.label, username: 'fixture-' + persona.label, displayName: 'Vai trò kiểm thử',
      status: 'ACTIVE', mustChangePassword: false }, capabilities: persona.capabilities,
  } : { items: [], page: 1, pageSize: 20, total: 0 } }));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Vai trò kiểm thử/i })).toBeVisible();
  if (persona.admin) {
    const advanced = page.locator('main details').filter({ has: page.getByText('Quản trị nâng cao', { exact: true }) });
    const permissions = advanced.locator('a[href="/quan-tri/quyen"]');
    await expect(advanced).toBeVisible();
    await expect(permissions).toHaveCount(1);
    await expect(permissions).toBeHidden();
    await advanced.locator('summary').click();
    await expect(permissions).toBeVisible();
  }
  for (const target of persona.routes) await expect(page.locator('main a[href="' + target + '"]').first()).toBeVisible();
  if (!persona.admin) {
    await expect(page.locator('main a[href="/quan-tri/nguoi-dung"]')).toHaveCount(0);
    await expect(page.locator('main a[href="/quan-tri/quyen"]')).toHaveCount(0);
  }
  await viewport(page, persona.label + '-workspace', 1366);
  await viewport(page, persona.label + '-workspace', 375);
});
