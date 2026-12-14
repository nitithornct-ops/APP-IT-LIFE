import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';
import { installTicketUxFixture } from './helpers/ticketUxFixture';

const assetId = '43000000-0000-4000-8000-000000000001';
const employeeId = '43000000-0000-4000-8000-000000000011';
const loanId = '43000000-0000-4000-8000-000000000021';
const departmentId = '43000000-0000-4000-8000-000000000031';
const employee = { id: employeeId, employee_code: 'EMP-001', first_name_th: 'สมชาย', last_name_th: 'ผู้ถือครองทดสอบ', status: 'active' };
const department = { id: departmentId, name_th: 'ฝ่ายเทคโนโลยีสารสนเทศและสนับสนุนการปฏิบัติงาน' };

async function fixture(page: Page, options: { loan?: boolean; disposal?: boolean; detailFails?: boolean; optionsFail?: boolean } = {}) {
  await installTicketUxFixture(page);
  const requests: Array<{ path: string; method: string; query: string; body: Record<string, unknown> | null }> = [];
  let optionsFail = Boolean(options.optionsFail);
  let activeLoan = options.loan ? { id: loanId, borrowed_at: '2026-11-01', due_at: '2026-11-30', status: 'active' } : null;
  let asset = {
    id: assetId, asset_code: 'AS-NB-0001', name: 'Notebook สำหรับงานบัญชีและตรวจสอบรายงานประจำเดือน', asset_type: 'Endpoint',
    status: activeLoan ? 'ใช้งานอยู่' : 'พร้อมใช้งาน', lifecycle_status: activeLoan ? 'checked_out' : 'ready',
    category_id: null, category: null, owner_employee_id: activeLoan ? employeeId : null, owner: activeLoan ? employee : null,
    department_id: departmentId, department, brand: 'Dell', model: 'Latitude', serial_number: 'SN-00001', location: 'อาคารสำนักงาน ชั้น 3',
    warranty_expire: '2026-12-25', purchase_date: '2026-01-01', price: 35000, useful_life_years: 5, depreciation_method: 'straight_line',
    depreciation_rate: null, depreciationPct: 10, bookValue: 31500, physical_verification_status: 'pending',
    warrantyDaysLeft: 30, loan_date: activeLoan ? '2026-11-01' : null, loan_due_date: activeLoan ? '2026-11-30' : null,
  };
  await page.route('**/api/v1/**', async route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fallback();
    const url = new URL(request.url());
    const path = url.pathname.replace('/api/v1', '');
    const isAsset = path.startsWith('/assets') || ['/auth/me', '/asset-categories', '/employees/options', '/departments', '/vendors/options', '/contracts/options'].includes(path);
    if (!isAsset) return route.fallback();
    requests.push({ path, query: url.search, method: request.method(), body: request.postDataJSON() });
    let data: unknown;
    if (path === '/auth/me') data = { profile: { id: 'staff-1', full_name: 'เจ้าหน้าที่ IT', email: 'ui-test@example.test', status: 'active', onboarding_completed_at: '2026-11-01T00:00:00Z' }, roles: [{ role_key: 'it_admin', role_name_th: 'ผู้ดูแลระบบ' }], permissions: ['asset.view', 'asset.create', 'asset.update', 'asset.transfer', 'employee.manage', 'maintenance.view', ...(options.disposal === false ? [] : ['asset.dispose'])] };
    else if (path === '/assets/summary') data = { total: 120, available: 60, pending: 0, inUse: 40, maintenance: 10, retired: 5, lost: 5, warrantyExpiring: 31, warrantyExpired: 12, activeLoans: 40, overdueLoans: 7, pendingMaintenance: 4 };
    else if (path === '/assets') data = request.method() === 'POST' ? asset : { items: [asset], pagination: { page: Number(url.searchParams.get('page') ?? 1), pageSize: 10, totalItems: 120, totalPages: 12 } };
    else if (path === `/assets/${assetId}`) {
      if (options.detailFails) return route.fulfill({ status: 503, json: { success: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'บริการไม่พร้อมใช้งาน กรุณาลองใหม่' } } });
      data = { asset, activeLoan, movements: [], maintenance: [], licenses: [], lifecycleEvents: [], children: [], configurationItem: null, attachments: [] };
    } else if (path === `/assets/${assetId}/return`) {
      activeLoan = null; asset = { ...asset, status: 'พร้อมใช้งาน', lifecycle_status: 'returned', owner_employee_id: null, owner: null, loan_date: null, loan_due_date: null };
      data = { ...asset, loanId };
    } else if (path === `/assets/${assetId}/status`) {
      const body = request.postDataJSON();
      asset = { ...asset, status: body.status, lifecycle_status: 'disposed' };
      data = asset;
    } else if (path === '/employees/options') data = [employee];
    else if (path === '/departments') data = [department];
    else if (path === '/assets/options') data = [asset];
    else if (path === '/assets/reference-options' && optionsFail) return route.fulfill({ status: 503, json: { success: false, error: { code: 'OPTIONS_FAILED', message: 'โหลดผู้จำหน่ายไม่สำเร็จ' } } });
    else if (path === '/assets/reference-options') data = { vendors: [], contracts: [] };
    else data = [];
    return route.fulfill({ json: { success: true, data } });
  });
  return { requests, recoverOptions: () => { optionsFail = false; } };
}

for (const width of [390, 768, 1440]) {
  for (const theme of ['light', 'dark']) {
    test(`register and form fit ${width}px in ${theme} at 120% text`, async ({ page }, testInfo) => {
      await fixture(page);
      await page.addInitScript(() => { localStorage.setItem('itlife-font-scale', '1.2'); });
      await page.setViewportSize({ width, height: 1000 });
      await page.goto('/assets');
      if (theme === 'dark') await page.getByRole('button', { name: /^ธีม:/ }).click();
      await expect(page.getByTestId(`asset-row-${assetId}`)).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.screenshot({ path: testInfo.outputPath(`assets-${width}-${theme}.png`), fullPage: true });
      await page.getByTestId('asset-create-toggle').click();
      const dialog = page.getByTestId('asset-create-dialog');
      await expect(dialog).toHaveCSS('opacity', '1');
      await expect(dialog.getByLabel('ชื่อทรัพย์สิน *')).toBeVisible();
      await dialog.getByLabel('ชื่อทรัพย์สิน *').fill('อุปกรณ์ทดสอบ');
      await expect(dialog.getByTestId('asset-create-submit')).toBeVisible();
      const box = await dialog.boundingBox();
      expect(box!.width).toBeLessThan(width);
      expect(box!.height).toBeLessThan(1000);
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      expect(box!.y + box!.height).toBeLessThanOrEqual(1000);
      expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`asset-form-${width}-${theme}.png`), animations: 'disabled' });
      await page.keyboard.press('Escape');
      await expect(dialog).not.toBeVisible();
      await expect(page.getByTestId('asset-create-toggle')).toBeFocused();
    });
  }
}

test('pagination keeps complete summary and extended filters reach list and summary', async ({ page }) => {
  const { requests } = await fixture(page);
  await page.goto('/assets');
  const total = page.locator('[data-ui="stat"]').filter({ hasText: 'ทั้งหมด' });
  await expect(total).toContainText('120');
  await page.getByRole('button', { name: 'หน้าถัดไป', exact: true }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect(total).toContainText('120');
  await page.getByLabel('แผนก', { exact: true }).selectOption(departmentId);
  await page.getByLabel('ผู้ถือครอง', { exact: true }).selectOption('unassigned');
  await page.getByLabel('ประกัน', { exact: true }).selectOption('expiring');
  await expect.poll(() => requests.filter((item) => item.path === '/assets/summary' && item.query.includes('warranty=expiring')).length).toBeGreaterThan(0);
  await expect.poll(() => requests.filter((item) => item.path === '/assets' && item.query.includes('ownerEmployeeId=unassigned') && item.query.includes('warranty=expiring')).length).toBeGreaterThan(0);
  await page.getByRole('button', { name: /ล้างตัวกรอง/ }).click();
  await expect(page).toHaveURL(/\/assets$/);
});

test('returns a document-backed loan from detail with all required evidence', async ({ page }) => {
  const { requests } = await fixture(page, { loan: true });
  await page.goto(`/assets/${assetId}`);
  await page.getByTestId('asset-action-return').click();
  const dialog = page.getByTestId('asset-action-dialog-return');
  await dialog.getByLabel('ผู้รับคืน *').selectOption(employeeId);
  await dialog.getByLabel('สภาพหลังคืน *').fill('อุปกรณ์ครบ สภาพปกติ');
  await dialog.getByTestId('asset-return-submit').click();
  await expect(dialog).not.toBeVisible();
  const submitted = requests.find((item) => item.path.endsWith('/return'));
  expect(submitted?.body).toMatchObject({ assetLoanId: loanId, returnReceiverEmployeeId: employeeId, conditionAfter: 'อุปกรณ์ครบ สภาพปกติ', returnOutcome: 'good' });
  await expect(page.getByTestId('asset-lifecycle-panel')).toContainText('รับคืน');
});

test('hides disposal from editors and removes free status changes', async ({ page }) => {
  await fixture(page, { disposal: false });
  await page.goto(`/assets/${assetId}`);
  await expect(page.getByTestId('asset-detail-page')).toBeVisible();
  await expect(page.getByTestId('asset-retire')).toHaveCount(0);
  await expect(page.getByTestId('asset-status-select')).toHaveCount(0);
});

test('requires a disposal reason before committing and refreshes the lifecycle', async ({ page }) => {
  const { requests } = await fixture(page);
  await page.goto(`/assets/${assetId}`);
  await page.getByTestId('asset-retire').click();
  const dialog = page.getByRole('dialog', { name: 'จำหน่ายหรือแจ้งสูญหาย' });
  const submit = dialog.getByRole('button', { name: 'บันทึกจำหน่าย/เลิกใช้' });
  await expect(submit).toBeDisabled();
  await dialog.getByLabel('เหตุผล *').fill('สิ้นสุดอายุใช้งานและได้รับอนุมัติจำหน่าย');
  await submit.click();
  await expect(dialog).not.toBeVisible();
  expect(requests.find((item) => item.path.endsWith('/status'))?.body).toMatchObject({ status: 'จำหน่าย/เลิกใช้', remark: 'สิ้นสุดอายุใช้งานและได้รับอนุมัติจำหน่าย' });
  await expect(page.getByTestId('asset-retire')).toHaveCount(0);
});

test('detail service failure offers a retry instead of a blank page', async ({ page }) => {
  await fixture(page, { detailFails: true });
  await page.goto(`/assets/${assetId}`);
  await expect(page.getByRole('alert').filter({ hasText: 'โหลดรายละเอียดทรัพย์สินไม่สำเร็จ' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'ลองใหม่', exact: true })).toBeVisible();
});

test('failed form options can be retried in the same modal', async ({ page }) => {
  const data = await fixture(page, { optionsFail: true });
  await page.goto('/assets');
  await page.getByTestId('asset-create-toggle').click();
  const dialog = page.getByTestId('asset-create-dialog');
  await expect(dialog.getByRole('alert').filter({ hasText: 'เตรียมแบบฟอร์มไม่สำเร็จ' })).toBeVisible({ timeout: 20_000 });
  data.recoverOptions();
  await dialog.getByRole('button', { name: 'ลองใหม่', exact: true }).click();
  await expect(dialog.getByLabel('ชื่อทรัพย์สิน *')).toBeVisible();
});

test('unspecified model warranty remains unspecified when saving a catalog entry', async ({ page }) => {
  const { requests } = await fixture(page);
  await page.goto('/assets');
  await page.getByRole('button', { name: 'Model Catalog', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Asset Model Catalog' });
  await dialog.getByLabel('Model Code').fill('MODEL-TEST');
  await dialog.getByLabel('ชื่อ Model').fill('รุ่นทดสอบ');
  await dialog.getByRole('button', { name: 'บันทึก Model' }).click();
  await expect(dialog).not.toBeVisible();
  const saved = requests.find((item) => item.path === '/assets/models' && item.method === 'POST');
  expect(saved?.body).not.toHaveProperty('defaultWarrantyMonths');
  expect(saved?.body).not.toHaveProperty('defaultUsefulLifeYears');
});
