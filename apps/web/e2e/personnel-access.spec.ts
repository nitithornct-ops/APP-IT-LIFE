import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';
import { installTicketUxFixture } from './helpers/ticketUxFixture';

const userId = '45000000-0000-4000-8000-000000000001';
const employeeId = '45000000-0000-4000-8000-000000000002';
const groupId = '45000000-0000-4000-8000-000000000003';
const eventId = '45000000-0000-4000-8000-000000000004';
const employee = { id: employeeId, employee_code: 'EMP-126', prefix_th: '', first_name_th: 'สมชาย', last_name_th: 'ทดสอบ', status: 'active', employment_status: 'active', department_id: null, position_id: null, manager_employee_id: null };
const user = { id: userId, full_name: 'สมชาย ทดสอบ', username: 'somchai', email: 'somchai@example.test', status: 'active', employment_status: 'active', created_at: '2026-10-01T00:00:00Z', mfa_enabled: false, mfa_status: 'disabled', account_source: 'local' };
const targets = ['user', 'access', 'asset', 'license', 'approval_group'];
function lifecycleResult(status: 'PENDING' | 'FAILED' | 'COMPLETED') {
  return {
    event: { id: eventId, employee_id: employeeId, event_type: 'LEAVER', effective_date: '2099-01-15', status, execution_error: null, execution_applied_at: status === 'PENDING' ? null : '2026-11-26T03:00:00Z', reason: 'ครบกำหนดสัญญา', command_payload: { eventType: 'LEAVER' } },
    actions: targets.map((target_type, index) => ({ id: `action-${index}`, lifecycle_event_id: eventId, target_type, status: status === 'PENDING' ? 'PENDING' : status === 'FAILED' && target_type === 'user' ? 'FAILED' : 'COMPLETED', affected_count: status === 'PENDING' ? 0 : 1, error_message: status === 'FAILED' && target_type === 'user' ? 'ACCOUNT_AUTH_SYNC_PENDING' : null, detail: {} })),
    scheduled: status === 'PENDING',
  };
}
function paginated(items: unknown[], page = 1, total = items.length, pageSize = 25) {
  return { items, pagination: { page, pageSize, totalItems: total, totalPages: Math.max(1, Math.ceil(total / pageSize)) } };
}
async function authenticate(page: Page, permissions: string[]) {
  await installTicketUxFixture(page);
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: { success: true, data: {
    profile: { id: 'staff-1', full_name: 'ผู้ดูแลทดสอบ', email: 'admin@example.test', status: 'active', onboarding_completed_at: '2026-10-29T00:00:00Z' },
    roles: [{ role_key: 'custom', role_name_th: 'บทบาททดสอบ' }], permissions,
  } } }));
}

async function employeeFixture(page: Page, initialStatus: 'PENDING' | 'FAILED') {
  let submissions = 0;
  let retries = 0;
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path.includes('/auth/') || path.endsWith('/notifications') || path.includes('/settings/')) return route.fallback();
    let data: unknown = [];
    let status = 200;
    if (path.endsWith('/lifecycle') && route.request().method() === 'POST') {
      submissions += 1;
      expect(route.request().postDataJSON()).toMatchObject({ eventType: 'LEAVER', effectiveDate: '2099-01-15', reason: 'ครบกำหนดสัญญา' });
      data = lifecycleResult(initialStatus); status = initialStatus === 'FAILED' ? 207 : 201;
    } else if (path.endsWith('/retry')) { retries += 1; data = lifecycleResult('COMPLETED'); }
    else if (path.endsWith('/employees/overview')) data = { total: 1, active: 1, employeesWithAssignments: 0, assignmentTotal: 0, pendingLifecycle: 0, assignmentCounts: {} };
    else if (path.endsWith('/employees/options')) data = [employee];
    else if (path.endsWith('/employees')) data = paginated([employee]);
    else if (path.endsWith('/departments') || path.endsWith('/positions')) data = [];
    await route.fulfill({ status, json: { success: true, data } });
  });
  return { submissions: () => submissions, retries: () => retries };
}

async function submitLeaver(page: Page) {
  await page.goto('/admin/employees');
  await page.getByRole('button', { name: 'เพิ่มเติม สมชาย ทดสอบ', exact: true }).click();
  await page.getByRole('button', { name: 'Lifecycle สมชาย ทดสอบ', exact: true }).click();
  const dialog = page.getByTestId('employee-lifecycle-dialog');
  await dialog.getByLabel(/^การดำเนินการ/).selectOption('LEAVER');
  await dialog.getByLabel(/^วันที่มีผล/).fill('2099-01-15');
  await dialog.getByLabel(/^เหตุผล/).fill('ครบกำหนดสัญญา');
  await dialog.getByRole('button', { name: 'ยืนยันดำเนินการ', exact: true }).click();
  return dialog;
}

for (const width of [390, 1440]) {
  test(`employee summary errors stay distinct from zero and recover in place at ${width}px`, async ({ page }, testInfo) => {
    await authenticate(page, ['employee.manage']);
    await page.setViewportSize({ width, height: 900 });
    await employeeFixture(page, 'PENDING');
    let unavailable = true;
    await page.route('**/api/v1/employees/overview', (route) => unavailable
      ? route.fulfill({ status: 500, json: { success: false, error: { code: 'EMPLOYEES_OVERVIEW_FAILED', message: 'ดึงข้อมูลสรุปพนักงานและ Lifecycle ไม่สำเร็จ กรุณาลองใหม่' } } })
      : route.fulfill({ json: { success: true, data: { total: 1207, active: 1207, employeesWithAssignments: 2, assignmentTotal: 10002, pendingLifecycle: 3, assignmentCounts: { [employeeId]: 10001 } } } }));
    await page.goto('/admin/employees');
    const employeePage = page.getByTestId('employees-page');
    await expect(employeePage).toBeVisible();
    // Wait for the existing automatic retries before the recovery panel.
    await expect(employeePage.getByRole('alert')).toContainText('โหลดข้อมูลสรุปพนักงานและ Lifecycle ไม่สำเร็จ', { timeout: 12_000 });
    const stats = page.getByTestId('employees-overview');
    await expect(stats.locator('[data-ui="kpi-value"]')).toHaveText(['—', '—', '—', '—', '—']);
    await expect(page.getByText('ยังไม่มีรายการ', { exact: true })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath(`employee-summary-error-${width}.png`), fullPage: true });
    await page.getByRole('checkbox', { name: `เลือกรายการ ${employeeId}`, exact: true }).check();
    await page.getByRole('button', { name: 'ดำเนินการกับที่เลือก', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: 'ดำเนินการ', exact: true })).toBeDisabled();
    await expect(dialog.getByRole('alert')).toContainText('ยังตรวจสอบทรัพย์สินที่ครอบครองไม่ได้');
    unavailable = false;
    await dialog.getByRole('button', { name: 'ลองโหลดข้อมูลสรุปใหม่', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'ดำเนินการ', exact: true })).toBeEnabled();
    await expect(dialog.getByRole('alert')).toContainText('1 คนที่เลือกไว้ยังมีทรัพย์สินครอบครองอยู่');
    await dialog.getByRole('button', { name: 'ยกเลิก', exact: true }).click();
    await expect(employeePage.getByRole('alert')).toHaveCount(0);
    await expect(stats.locator('[data-ui="kpi-value"]')).toHaveText(['1207', '1207', '2', '3', '10002']);
    await expect(page.getByText('10001 รายการ', { exact: true })).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: testInfo.outputPath(`employee-summary-recovered-${width}.png`), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });

  test(`group manager searches the full directory without user.manage at ${width}px`, async ({ page }, testInfo) => {
    await authenticate(page, ['approval_group.manage']);
    await page.setViewportSize({ width, height: 900 });
    let privateRequests = 0;
    let added = false;
    const directory = Array.from({ length: 126 }, (_, index) => ({ id: index === 125 ? userId : `synthetic-${index}`, full_name: `ผู้ใช้ลำดับ ${index + 1}`, username: `member.${index + 1}`, employee_code: `EMP-${index + 1}` }));
    await page.route('**/api/v1/**', async (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname;
      if (path.includes('/auth/') || path.endsWith('/notifications') || path.includes('/settings/')) return route.fallback();
      let data: unknown = [];
      if (path.endsWith('/users')) { privateRequests += 1; return route.fulfill({ status: 403, json: { success: false, error: { code: 'PERMISSION_DENIED', message: 'ไม่มีสิทธิ์' } } }); }
      if (path.endsWith('/approval-groups/user-options')) {
        const pageNumber = Number(url.searchParams.get('page') ?? 1);
        const search = url.searchParams.get('search') ?? '';
        const filtered = directory.filter((item) => !search || item.employee_code.includes(search));
        data = paginated(filtered.slice((pageNumber - 1) * 25, pageNumber * 25), pageNumber, filtered.length);
      } else if (path.endsWith('/members') && route.request().method() === 'POST') {
        expect(route.request().postDataJSON()).toMatchObject({ userId }); added = true;
        data = { id: 'membership-new' };
      } else if (path.endsWith('/members')) data = added ? [{ id: 'membership-new', user_id: userId, member_role: 'member', priority: 100, status: 'active', profiles: { full_name: 'ผู้ใช้ลำดับ 126' } }] : [];
      else if (path.endsWith('/approval-groups')) data = [{ id: groupId, code: 'FIN', name: 'อนุมัติฝ่ายการเงิน', status: 'active' }];
      await route.fulfill({ json: { success: true, data } });
    });
    await page.goto('/admin/approval-groups');
    await page.getByRole('button', { name: 'จัดการสมาชิก อนุมัติฝ่ายการเงิน', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'เพิ่มสมาชิก', exact: true }).click();
    await dialog.getByLabel('ค้นหาผู้ใช้จากชื่อ ชื่อผู้ใช้ หรือรหัสพนักงาน').fill('EMP-126');
    await expect(dialog.getByRole('option', { name: /ผู้ใช้ลำดับ 126/ })).toHaveCount(1);
    await dialog.getByLabel('ผู้ใช้', { exact: true }).selectOption(userId);
    await page.screenshot({ path: testInfo.outputPath(`approval-group-picker-${width}.png`), fullPage: true });
    await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click();
    await expect(dialog.getByText('ผู้ใช้ลำดับ 126', { exact: true })).toBeVisible();
    expect(privateRequests).toBe(0);
    expect(added).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });

  test(`future leaver stays scheduled and leaves the result visible at ${width}px`, async ({ page }, testInfo) => {
    await authenticate(page, ['employee.manage']);
    await page.setViewportSize({ width, height: 900 });
    const requests = await employeeFixture(page, 'PENDING');
    const dialog = await submitLeaver(page);
    await expect(dialog.getByText('ตั้งเวลาดำเนินการวันที่ 2099-01-15 แล้ว (เวลาไทย)', { exact: true })).toBeVisible();
    await expect(dialog.getByText('รอดำเนินการ', { exact: true })).toHaveCount(5);
    await page.screenshot({ path: testInfo.outputPath(`scheduled-leaver-${width}.png`), fullPage: true });
    expect(requests.submissions()).toBe(1);
    await dialog.getByRole('button', { name: 'ปิด', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByText('Active', { exact: true }).last()).toBeVisible();
  });

  test(`partial offboarding remains visible and retries only the existing event at ${width}px`, async ({ page }, testInfo) => {
    await authenticate(page, ['employee.manage']);
    await page.setViewportSize({ width, height: 900 });
    const requests = await employeeFixture(page, 'FAILED');
    const dialog = await submitLeaver(page);
    await expect(dialog.getByText('สถานะบัญชีถูกบันทึกแล้ว ระบบจะลองซิงก์กับการเข้าสู่ระบบอีกครั้ง', { exact: true })).toBeVisible();
    await expect(dialog.getByText('ต้องดำเนินการต่อ', { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`partial-leaver-${width}.png`), fullPage: true });
    await dialog.getByRole('button', { name: 'ลองดำเนินการใหม่', exact: true }).click();
    await expect(dialog.getByText('ดำเนินการครบแล้ว', { exact: true })).toBeVisible();
    expect(requests.submissions()).toBe(1);
    expect(requests.retries()).toBe(1);
  });

  test(`access review confirms revocation and refreshes effective permissions at ${width}px`, async ({ page }, testInfo) => {
    await authenticate(page, ['user.manage', 'role.view', 'role.manage']);
    await page.setViewportSize({ width, height: 900 });
    let revoked = false;
    let permissionReads = 0;
    await page.route('**/api/v1/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.includes('/auth/') || path.endsWith('/notifications') || path.includes('/settings/')) return route.fallback();
      let data: unknown = [];
      if (path.endsWith('/effective-permissions')) {
        permissionReads += 1;
        data = [{ permission_id: 'permission-1', permission_key: 'dashboard.view', effective_effect: revoked ? 'deny' : 'allow', source: 'role', sources: [], is_privileged: false, expires_at: null }];
      } else if (path.endsWith('/access-review') || path.includes('/access-review/')) {
        if (route.request().method() === 'PATCH') { expect(route.request().postDataJSON()).toMatchObject({ status: 'revoked' }); revoked = true; }
        data = { id: 'review-1', user_id: userId, reviewer_id: 'staff-1', requested_by: 'different-requester', status: revoked ? 'revoked' : 'pending', snapshot: [], due_at: '2099-01-15T00:00:00Z' };
      } else if (path.endsWith('/users')) data = paginated([user]);
      await route.fulfill({ json: { success: true, data } });
    });
    await page.goto('/admin/users');
    await page.getByRole('button', { name: 'จัดการบทบาท somchai', exact: true }).click();
    await expect(page.getByText('ALLOW', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'เพิกถอนสิทธิ์ทั้งหมด', exact: true }).click();
    const confirm = page.getByRole('dialog', { name: 'ยืนยันการเพิกถอนสิทธิ์ทั้งหมด', exact: true });
    await expect(confirm).toBeVisible();
    expect(revoked).toBe(false);
    await page.screenshot({ path: testInfo.outputPath(`review-revocation-${width}.png`), fullPage: true });
    await confirm.getByRole('button', { name: 'เพิกถอนสิทธิ์ทั้งหมด', exact: true }).click();
    await expect(page.getByText('DENY', { exact: true })).toBeVisible();
    expect(revoked).toBe(true);
    expect(permissionReads).toBeGreaterThan(1);
  });
}
