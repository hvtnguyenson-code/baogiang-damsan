/**
 * Local-only browser continuation of the existing isolated B1 HTTP fixture.
 * No separate credential provisioning, production URL or bootstrap authority.
 * The real Nest server and Vite proxy are bound to the standard test loopback ports.
 */
import { mkdirSync } from 'node:fs';
import { SCHOOL_ROLE_RECORD } from '../../src/users/school-account-role';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import type { PrismaClient, User } from '@prisma/client';
import { chromium, type Browser, type Page } from 'playwright';
import { expect as browserExpect } from '@playwright/test';
import { materializeTemplateGrants, type MaterializeTemplateOptions } from '../../src/capabilities/responsibility-template-catalog';
import { testOrigin, testPassword } from './phase01-test-harness';
import { resolveSafeTestDatabaseUrl } from './test-database-safety';

type Person = Pick<User, 'id' | 'username'>;
type Fixture = {
  app: INestApplication;
  db: PrismaClient;
  schema: string;
  admin: Person;
  issuer: Person;
  principal: Person;
  pht: Person;
  person: (label: string) => Promise<Person>;
};

async function capture(page: Page, folder: string, label: string) {
  for (const width of [1366, 375]) {
    await page.setViewportSize({ width, height: width === 1366 ? 768 : 812 });
    await page.evaluate(() => document.fonts.ready);
    browserExpect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.screenshot({ path: resolve(folder, label + '-' + width + '.png') });
  }
  await page.setViewportSize({ width: 1366, height: 768 });
}

async function login(browser: Browser, user: Person, firstLogin = false) {
  const context = await browser.newContext({
    viewport: { width: 1366, height: 768 }, serviceWorkers: 'block',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  try {
    await page.goto(testOrigin + '/', { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await browserExpect(page).toHaveURL(/\/dang-nhap$/);
    await page.getByLabel('Tên đăng nhập', { exact: true }).fill(user.username);
    await page.getByLabel('Mật khẩu', { exact: true }).fill(testPassword);
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
    if (firstLogin) {
      await browserExpect(page).toHaveURL(/\/doi-mat-khau-lan-dau$/);
      const renewed = testPassword + 'A1';
      await page.getByLabel('Mật khẩu hiện tại').fill(testPassword);
      await page.getByLabel('Mật khẩu mới', { exact: true }).fill(renewed);
      await page.getByLabel('Xác nhận mật khẩu mới').fill(renewed);
      await page.getByRole('button', { name: 'Đổi mật khẩu', exact: true }).click();
    }
    await browserExpect(page).toHaveURL(testOrigin + '/');
    await browserExpect(page.locator('main h1').first()).toBeVisible();
    const identity = await page.request.get(testOrigin + '/api/auth/me');
    browserExpect(identity.status()).toBe(200);
    const auth = await identity.json();
    browserExpect(auth.user.id).toBe(user.id);
    browserExpect(auth.user.mustChangePassword).toBe(false);
    return { context, page };
  } catch (error) {
    await context.close();
    throw error;
  }
}

export async function runB1LocalBrowserAcceptance(fixture: Fixture) {
  const url = new URL(resolveSafeTestDatabaseUrl(process.env) ?? 'http://invalid.local');
  if (process.env.B1_LOCAL_BROWSER_ACCEPTANCE !== '1' || process.env.CI === 'true'
      || process.env.NODE_ENV !== 'test' || process.env.BAOGIANG_ALLOW_DESTRUCTIVE_TEST_DB !== '1'
      || url.hostname !== '127.0.0.1' || url.pathname !== '/baogiang_test'
      || !/^b1http_[0-9a-f]{32}$/.test(fixture.schema)) {
    throw new Error('B1_BROWSER_LOCAL_CERTIFIED_FIXTURE_REQUIRED');
  }
  const { app, db, admin, issuer, principal, pht, person } = fixture;
  const root = resolve(__dirname, '../../../..');
  const folder = resolve(root, 'tests/e2e/test-results/p5-057-b1-live', fixture.schema);
  mkdirSync(folder, { recursive: true });
  // The existing HTTP test ended with both seats empty and intact personal rights.
  const teacher = await person('browser-teacher');
  const leader = await person('browser-leader');
  const gddp = await person('browser-gddp');
  const hdtn = await person('browser-hdtn');
  for (const [user, displayName] of [
    [teacher, 'Giáo viên kiểm thử'], [leader, 'Tổ trưởng kiểm thử'],
    [gddp, 'Điều phối GDĐP kiểm thử'], [hdtn, 'Điều phối HĐTN kiểm thử'],
  ] as const) {
    await db.staffProfile.create({ data: { userId: user.id, displayName, isTeachingStaff: true } });
  }
  const group = await db.subjectGroup.create({ data: { code: 'B1-UAT-TO', name: 'Tổ kiểm thử' } });
  const subject = await db.subject.create({ data: { code: 'B1-UAT-MON', name: 'Môn kiểm thử' } });
  const year = await db.academicYear.create({ data: { code: 'B1-UAT', name: 'Năm học kiểm thử' } });
  const appointmentGroup = await db.subjectGroup.create({ data: { code: 'B1-UAT-NEW-TO', name: 'Tổ thực hành kiểm thử' } });
  await db.academicCalendarVersion.create({ data: {
    academicYearId: year.id, versionNumber: 1, startDate: new Date('2026-08-01Z'), endDate: new Date('2027-05-31Z'),
    officialWeekCount: 35, reserveWeekCount: 1, teachingWeekdays: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'],
    isActive: true, activatedAt: new Date('2026-08-01Z'),
  } });
  const gddpMaster = await db.programmeMaster.create({ data: {
    academicYearId: year.id, kind: 'GDDP', gradeLevel: 10, createdByUserId: admin.id,
  } });
  const hdtnMaster = await db.programmeMaster.create({ data: {
    academicYearId: year.id, kind: 'HDTN_HN', gradeLevel: null, createdByUserId: admin.id,
  } });
  const seed = async (user: Person, template: MaterializeTemplateOptions) => {
    for (const spec of materializeTemplateGrants(template)) {
      const existing = await db.capabilityDefinition.findUnique({ where: { key: spec.capabilityKey } });
      const allowedScopeTypes = [...new Set([...(existing?.allowedScopeTypes ?? []), spec.scopeType])];
      await db.capabilityDefinition.upsert({ where: { key: spec.capabilityKey },
        update: { allowedScopeTypes },
        create: { key: spec.capabilityKey, description: spec.description,
          allowedScopeTypes, isSystem: true, isActive: true },
      });
      await db.capabilityGrant.create({ data: {
        userId: user.id, capabilityKey: spec.capabilityKey, scopeType: spec.scopeType,
        scopeResourceId: spec.scopeResourceId ?? null,
        validFrom: new Date(Date.now() - 60_000), grantedByUserId: issuer.id,
      } });
    }
  };
  await seed(teacher, { templateKey: 'TEACHER' });
  await seed(leader, { templateKey: 'SUBJECT_LEADER', subjectGroupId: group.id, resolvedSubjectIds: [subject.id] });
  await seed(gddp, { templateKey: 'GDDP_COORDINATOR', programmeMasterId: gddpMaster.id });
  await seed(hdtn, { templateKey: 'HDTN_COORDINATOR', programmeMasterId: hdtnMaster.id });
  await db.user.update({ where: { id: pht.id }, data: { mustChangePassword: true } });

  // Reuse the real API module, fixture users and actual transactional writer.
  // No route interception or fake API responses.
  if (app.getHttpServer().listening) throw new Error('B1_BROWSER_FIXTURE_ALREADY_LISTENING');
  await app.listen(3100, '127.0.0.1');
  const browser = await chromium.launch({ headless: true });
  try {
    let createdTeacher: Person | undefined;
    const adminSession = await login(browser, admin);
    try {
      const page = adminSession.page;
      await capture(page, folder, 'admin-workspace');
      await page.locator('main a[href="/quan-tri/nguoi-dung"]').first().click();
      for (const [user, role, label] of [
        [pht, 'VICE_PRINCIPAL_ACADEMIC', 'pht'], [principal, 'PRINCIPAL', 'principal'],
      ] as const) {
        await page.getByRole('button', { name: 'Chọn ' + user.username, exact: true }).click();
        await page.getByRole('button', { name: 'Gán vai trò', exact: true }).click();
        await page.getByLabel('Vai trò', { exact: true }).selectOption(role);
        await capture(page, folder, label + '-appointment');
        const result = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/users/' + user.id + '/school-role'
          && r.request().method() === 'POST');
        await page.getByRole('button', { name: 'Lưu vai trò', exact: true }).click();
        browserExpect((await result).status()).toBe(200);
        await browserExpect(page.getByText('Đã lưu vai trò và cập nhật quyền.')).toBeVisible();
      }
      browserExpect(await db.roleAppointment.count({ where: {
        templateKey: SCHOOL_ROLE_RECORD, userId: { in: [pht.id, principal.id] },
        validUntil: null, cancelledAt: null,
      } })).toBe(2);
      browserExpect(await db.capabilityGrant.count({ where: {
        userId: pht.id, capabilityKey: 'ADDITIONAL_DUTY_CATALOG_MANAGE', revokedAt: null,
      } })).toBe(1);
      console.info('B1_LIVE_BROWSER_ADMIN_APPOINTMENTS_PASS');
      await page.getByRole('button', { name: 'Tạo người dùng', exact: true }).first().click();
      const form = page.locator('form.long-form');
      await form.getByLabel('Họ và tên', { exact: true }).fill('Giáo viên tạo trực tiếp');
      await form.getByLabel('Tên đăng nhập', { exact: true }).fill('browser-created-teacher');
      await form.getByLabel('Vai trò', { exact: true }).selectOption({ label: 'Giáo viên' });
      await form.getByLabel('Mật khẩu khởi tạo', { exact: true }).fill(testPassword);
      const createResponse = page.waitForResponse(r => new URL(r.url()).pathname === '/api/users' && r.request().method() === 'POST');
      await form.getByRole('button', { name: 'Tạo người dùng', exact: true }).click();
      const response = await createResponse;
      browserExpect(response.status()).toBe(201);
      const created = await response.json();
      browserExpect(created).toMatchObject({ status: 'ACTIVE', schoolRole: 'TEACHER', mustChangePassword: true });
      createdTeacher = { id: created.id, username: created.username };
      console.info('LIVE_BROWSER_DIRECT_ACCOUNT_CREATION_PASS');
    } finally { await adminSession.context.close(); }

    if (!createdTeacher) throw new Error('BROWSER_ACCOUNT_CREATION_MISSING');
    const newTeacherSession = await login(browser, createdTeacher, true);
    await newTeacherSession.context.close();
    await db.subjectGroupMembership.create({ data: { userId: createdTeacher.id, subjectGroupId: appointmentGroup.id,
      validFrom: new Date(Date.now() - 60_000) } });
    console.info('LIVE_BROWSER_DIRECT_ACCOUNT_FIRST_LOGIN_PASS');

    const personas: Array<{ label: string; user: Person; first?: boolean; routes: string[] }> = [
      { label: 'teacher', user: teacher, routes: ['/lich-day', '/bao-cao-ke-khai'] },
      { label: 'subject-leader', user: leader, routes: ['/lich-day', '/quan-tri/ppct/nhap',
        '/quan-tri/kiem-nhiem/phan-cong', '/bao-cao-ke-khai/duoc-xem'] },
      { label: 'pht', user: pht, first: true, routes: ['/lich-day', '/quan-tri/thoi-khoa-bieu',
        '/quan-tri/ppct/nhap', '/quan-tri/san-sang-du-lieu', '/quan-tri/dieu-hanh-chuyen-mon',
        '/phe-duyet-bao-cao', '/quan-tri/chuong-trinh-dac-thu', '/quan-tri/kiem-nhiem/danh-muc', '/quan-tri/chinh-sach-nghiep-vu'] },
      { label: 'principal', user: principal, routes: ['/phe-duyet-bao-cao', '/quan-tri/nhat-ky'] },
      { label: 'gddp', user: gddp, routes: ['/quan-tri/chuong-trinh-dac-thu'] },
      { label: 'hdtn', user: hdtn, routes: ['/quan-tri/chuong-trinh-dac-thu'] },
    ];
    for (const persona of personas) {
      const session = await login(browser, persona.user, persona.first);
      try {
        const page = session.page;
        const authResponse = await page.request.get(testOrigin + '/api/auth/me');
        const auth = await authResponse.json();
        for (const key of ['USER_MANAGE', 'CAPABILITY_GRANT', 'SYSTEM_ADMIN',
          'AI_CONFIGURE_POLICY', 'AI_VIEW_USAGE', 'AI_VIEW_COST', 'AI_VIEW_AUDIT', 'AI_DISABLE_SYSTEM']) {
          browserExpect(auth.capabilities.some((c: { key: string }) => c.key === key)).toBe(false);
        }
        await browserExpect(page.locator('main a[href="/quan-tri/nguoi-dung"]')).toHaveCount(0);
        await browserExpect(page.locator('main a[href="/quan-tri/quyen"]')).toHaveCount(0);
        await capture(page, folder, persona.label + '-workspace');
        for (const route of persona.routes) {
          await page.locator('main a[href="' + route + '"]').first().click();
          await browserExpect(page).toHaveURL(testOrigin + route);
          await browserExpect(page.locator('main h1').first()).toBeVisible();
          await page.goBack();
          await browserExpect(page).toHaveURL(testOrigin + '/');
        }
        if (persona.label === 'pht') {
          // PHT sets up an empty year through the real browser, HTTP API and database.
          await page.goto(testOrigin + '/quan-tri/cau-truc-nam-hoc');
          await page.getByRole('button', { name: 'Tạo năm học', exact: true }).click();
          await page.getByLabel('Mã năm học', { exact: true }).fill('2030-2031');
          const yearSaved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/academic-years' && r.request().method() === 'POST');
          await page.getByRole('button', { name: 'Lưu năm học', exact: true }).click();
          const yearResponse = await yearSaved;
          browserExpect(yearResponse.status()).toBe(201);
          const newYear = await yearResponse.json();
          browserExpect(newYear).toMatchObject({ code: '2030-2031', name: 'Năm học 2030-2031' });
          await page.getByRole('row').filter({ hasText: 'Năm học 2030-2031' }).getByRole('link', { name: 'Mở năm học' }).click();
          await page.getByRole('button', { name: 'Tạo lịch nhanh' }).click();
          await page.getByLabel('Ngày dạy học đầu tiên').fill('2030-09-02');
          await page.getByLabel('Số tuần học kỳ 1').fill('2');
          await page.getByLabel('Số tuần học kỳ 2').fill('2');
          await page.getByRole('button', { name: 'Thêm đợt nghỉ', exact: true }).click();
          await page.getByLabel('Tên đợt nghỉ 1').fill('Nghỉ kiểm thử');
          await page.getByLabel('Nghỉ từ ngày').fill('2030-09-04');
          await page.getByLabel('Nghỉ đến ngày').fill('2030-09-04');
          await page.getByRole('button', { name: 'Xem trước lịch' }).click();
          await browserExpect(page.getByRole('region', { name: 'Lịch tuần dự kiến' })).toBeVisible();
          await capture(page, folder, 'pht-quick-calendar');
          const calSaved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/academic-years/' + newYear.id + '/calendar-versions' && r.request().method() === 'POST');
          await page.getByRole('button', { name: 'Lưu lịch năm học' }).click();
          const calResponse = await calSaved;
          browserExpect(calResponse.status()).toBe(201);
          const newCalendar = await calResponse.json();
          browserExpect(newCalendar.weeks).toHaveLength(4);
          browserExpect(newCalendar.weeks[0].segments).toHaveLength(2);
          browserExpect(newCalendar.interruptions).toHaveLength(1);
          const applied = page.waitForResponse(r => new URL(r.url()).pathname === '/api/academic-calendar-versions/' + newCalendar.id + '/activate' && r.request().method() === 'POST');
          await page.getByRole('button', { name: 'Áp dụng lịch này' }).click();
          if (await page.getByRole('button', { name: 'Xác nhận áp dụng' }).isVisible()) await page.getByRole('button', { name: 'Xác nhận áp dụng' }).click();
          browserExpect((await applied).status()).toBe(200);
          browserExpect((await db.academicCalendarVersion.findUniqueOrThrow({ where: { id: newCalendar.id } })).isActive).toBe(true);
          await page.goto(testOrigin + '/quan-tri/cau-truc-nam-hoc/' + newYear.id + '/lop');
          await page.getByRole('button', { name: 'Tạo danh sách lớp' }).click();
          await page.getByLabel('Danh sách tên lớp').fill('10A1, 11A1, 12A1');
          const classSaved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/academic-years/' + newYear.id + '/classes/batch' && r.request().method() === 'POST');
          await page.getByRole('button', { name: 'Lưu danh sách lớp' }).click();
          browserExpect((await classSaved).status()).toBe(201);
          browserExpect(await db.schoolClass.count({ where: { academicYearId: newYear.id } })).toBe(3);
          await page.goto(testOrigin + '/quan-tri/thoi-khoa-bieu?tab=time-slots');
          await page.getByLabel('Chuyển năm học').selectOption(newYear.id);
          await page.getByRole('button', { name: 'Tạo tiết học mới' }).click();
          await page.getByRole('checkbox', { name: 'Thứ Ba', exact: true }).check();
          await page.getByRole('checkbox', { name: 'Thứ Tư', exact: true }).check();
          const slotSaved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/academic-years/' + newYear.id + '/time-slots/batch' && r.request().method() === 'POST');
          await page.getByRole('button', { name: 'Lưu khung tiết mới' }).click();
          const slotResponse = await slotSaved;
          browserExpect(slotResponse.status(), await slotResponse.text()).toBe(201);
          browserExpect(await db.timeSlotDefinition.count({ where: { academicYearId: newYear.id } })).toBe(3);
          await page.goto(testOrigin + '/quan-tri/thoi-khoa-bieu?tab=import');
          await browserExpect(page.getByLabel('Lịch năm học', { exact: true })).toHaveValue(newCalendar.id);
          const prepare = page.waitForResponse(r => new URL(r.url()).pathname === '/api/timetable-import/profiles/damsan-default' && r.request().method() === 'POST');
          await page.getByRole('button', { name: 'Chuẩn bị mẫu nhập Đam San' }).click();
          browserExpect((await prepare).status()).toBe(200);
          await browserExpect(page.getByLabel('Tuần học bắt đầu áp dụng')).toHaveValue(newCalendar.weeks[0].id);
          await capture(page, folder, 'pht-native-import-ready');
          await page.goto(testOrigin + '/quan-tri/kiem-nhiem/danh-muc');
          await page.getByRole('button', { name: 'Thêm loại kiêm nhiệm', exact: true }).click();
          await page.locator('form.long-form').getByLabel('Tên', { exact: true }).fill('Kiêm nhiệm kiểm thử');
          const dutySaved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/additional-duty-definitions' && r.request().method() === 'POST');
          await page.getByRole('button', { name: 'Lưu loại kiêm nhiệm' }).click();
          const dutyResponse = await dutySaved;
          browserExpect(dutyResponse.status()).toBe(201);
          const duty = await dutyResponse.json();
          await page.getByRole('link', { name: 'Thiết lập số tiết giảm và định mức theo loại kiêm nhiệm' }).click();
          const setupConfig = page.locator('section[aria-labelledby="school-workload-config-heading"]');
          await setupConfig.getByLabel('Năm học áp dụng').selectOption(newYear.id);
          await setupConfig.getByLabel('Ngày áp dụng cấu hình').fill('2030-09-02');
          await setupConfig.getByLabel('Định mức cơ bản (tiết/tuần)').fill('18');
          await setupConfig.getByRole('button', { name: '+ Thêm quy tắc', exact: true }).click();
          await setupConfig.getByLabel('Nguồn áp dụng').selectOption('ADDITIONAL_DUTY');
          await setupConfig.getByLabel('Nhiệm vụ kiêm nhiệm').selectOption(duty.id);
          await setupConfig.getByLabel('Giá trị điều chỉnh (tiết)').fill('3');
          const setupSaved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/business-configuration/workload-configuration' && r.request().method() === 'POST');
          await setupConfig.getByRole('button', { name: 'Lưu cấu hình định mức' }).click();
          const setupResponse = await setupSaved;
          browserExpect(setupResponse.status()).toBe(200);
          const setupReceipt = await setupResponse.json();
          browserExpect(await db.businessPolicyVersion.findUniqueOrThrow({ where: { id: setupReceipt.versionId } })).toMatchObject({ status: 'PUBLISHED', payload: { baseWeeklyNorm: 18, rules: [{ source: { kind: 'ADDITIONAL_DUTY', dutyDefinitionId: duty.id }, calculation: 'TRU_TIET', value: 3 }] } });
          await capture(page, folder, 'pht-setup-workload');
          console.info('LIVE_BROWSER_PHT_EMPTY_YEAR_SETUP_PASS');
          await page.goto(testOrigin + '/quan-tri/chinh-sach-nghiep-vu');
          const config = page.locator('section[aria-labelledby="school-workload-config-heading"]');
          await config.getByLabel('Năm học áp dụng', { exact: true }).selectOption(year.id);
          await config.getByLabel('Ngày áp dụng cấu hình', { exact: true }).fill('2026-09-01');
          await config.getByLabel('Định mức cơ bản (tiết/tuần)', { exact: true }).fill('18');
          const saved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/business-configuration/workload-configuration' && r.request().method() === 'POST');
          await config.getByRole('button', { name: 'Lưu cấu hình định mức', exact: true }).click();
          const saveResponse = await saved;
          browserExpect(saveResponse.status()).toBe(200);
          const receipt = await saveResponse.json();
          const version = await db.businessPolicyVersion.findUniqueOrThrow({ where: { id: receipt.versionId } });
          browserExpect(version).toMatchObject({ status: 'PUBLISHED', payload: { baseWeeklyNorm: 18, rules: [] } });
          await capture(page, folder, 'pht-workload-saved');
          console.info('LIVE_BROWSER_PHT_WORKLOAD_SAVE_PASS');
          await page.goto(testOrigin + '/quan-tri/phan-cong-to');
          const panel = page.locator('section[aria-labelledby="subject-leader-heading"]');
          await panel.getByLabel('Tổ cần giao chức trách', { exact: true }).selectOption(appointmentGroup.id);
          await panel.getByLabel('Chọn tổ trưởng', { exact: true }).selectOption(createdTeacher.id);
          await panel.getByRole('checkbox', { name: subject.name, exact: true }).check();
          const appoint = page.waitForResponse(r => new URL(r.url()).pathname === '/api/role-appointments/subject-leader-commands' && r.request().method() === 'POST');
          await panel.getByRole('button', { name: 'Bổ nhiệm tổ trưởng', exact: true }).click();
          browserExpect((await appoint).status()).toBe(200);
          await browserExpect(panel.getByText('Tổ trưởng hiện tại:')).toBeVisible({ timeout: 15_000 });
          await capture(page, folder, 'pht-subject-leader');
          await panel.getByLabel(/Xác nhận miễn nhiệm tổ trưởng hiện tại/).check();
          const dismiss = page.waitForResponse(r => new URL(r.url()).pathname === '/api/role-appointments/subject-leader-commands' && r.request().method() === 'POST');
          await panel.getByRole('button', { name: 'Xác nhận miễn nhiệm tổ trưởng', exact: true }).click();
          browserExpect((await dismiss).status()).toBe(200);
          browserExpect(await db.capabilityGrant.count({ where: { userId: createdTeacher.id, capabilityKey: 'SUBJECT_GROUP_LEAD', scopeResourceId: appointmentGroup.id, revokedAt: null } })).toBe(0);
          console.info('LIVE_BROWSER_PHT_APPOINT_DISMISS_TTCM_PASS');
        }
        console.info('B1_LIVE_BROWSER_PERSONA_PASS ' + persona.label + ' ' + persona.routes.length + ' routes');
      } finally { await session.context.close(); }
    }
    console.info('B1_LIVE_BROWSER_7_PERSONAS_PASS (synthetic users; actual HTTP and database; navigation and school-role assignment)');
  } finally { await browser.close(); }
}
