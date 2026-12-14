import { expect } from '@playwright/test';
import { test } from './fixtures';
import { installCompactPagesFixture } from './helpers/compactPagesFixture';

test.beforeEach(async ({ page }) => {
  await installCompactPagesFixture(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

const sectionedPages = [
  ['/admin/master-data', 'หมวดข้อมูลกลาง'], ['/admin/integrations', 'หมวดการเชื่อมต่อ'],
  ['/admin/audit-logs', 'หมวด Audit Log'], ['/inventory-items', 'หมวด Inventory'],
  ['/admin/access-registry', 'หมวดทะเบียนสิทธิ์'], ['/admin/settings', 'หมวดการตั้งค่าระบบ'],
] as const;

for (const width of [390, 1440]) {
  test(`long pages expose every section without stacking them at ${width}px`, async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 900 });
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    for (const [path, label] of sectionedPages) {
      await page.goto(path);
      const tabs = page.getByRole('tablist', { name: label, exact: true });
      await expect(tabs).toBeVisible();
      const names = await tabs.getByRole('tab').allTextContents();
      for (const name of names) {
        await tabs.getByRole('tab', { name, exact: true }).click();
        await expect(page.getByRole('tabpanel', { name, exact: true })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth), `${path}: ${name}`).toBeLessThanOrEqual(width);
      }
      await tabs.getByRole('tab').first().click();
      await page.screenshot({ path: testInfo.outputPath(`${path.replaceAll('/', '-')}-${width}.png`), fullPage: true });
    }
    expect(errors).toEqual([]);
  });

  test(`inventory and settings keep unfinished input at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/inventory-items');
    await page.getByRole('tab', { name: 'รับสินค้า', exact: true }).click();
    const receipt = page.getByRole('tabpanel', { name: 'รับสินค้า', exact: true });
    await receipt.getByRole('textbox').first().fill('RECEIPT-DRAFT');
    await page.getByRole('tab', { name: 'รายการคลัง', exact: true }).click();
    await page.getByRole('tab', { name: 'รับสินค้า', exact: true }).click();
    await expect(receipt.getByRole('textbox').first()).toHaveValue('RECEIPT-DRAFT');

    await page.goto('/admin/settings');
    await page.getByRole('textbox', { name: 'GENERAL_TEST', exact: true }).fill('ค่าที่ยังไม่บันทึก');
    await page.getByRole('tab', { name: 'SLA', exact: true }).click();
    await page.getByRole('tab', { name: 'ค่าระบบ', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'GENERAL_TEST', exact: true })).toHaveValue('ค่าที่ยังไม่บันทึก');
    if (width === 390) await page.getByRole('combobox', { name: 'หมวดการตั้งค่า', exact: true }).selectOption('บริการ');
    else {
      await expect(page.getByRole('combobox', { name: 'หมวดการตั้งค่า', exact: true })).toHaveCount(0);
      await page.getByRole('navigation', { name: 'หมวดการตั้งค่า', exact: true }).getByRole('button', { name: /^บริการ/ }).click();
    }
    await expect(page.getByRole('textbox', { name: 'SERVICE_TEST', exact: true })).toBeVisible();
  });
}

test('mobile filters retain active criteria when folded and a long page offers a return to top', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/tickets?scope=all&status=ใหม่');
  const filters = page.getByRole('button', { name: /^ตัวกรองเพิ่มเติม/ });
  await expect(filters).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByLabel('กรองตามสถานะ')).toBeHidden();
  await filters.click();
  await page.getByLabel('กรองตามสถานะ').selectOption('กำลังดำเนินการ');
  await filters.click();
  expect(new URL(page.url()).searchParams.get('status')).toBe('กำลังดำเนินการ');
  await filters.click();
  await expect(page.getByLabel('กรองตามสถานะ')).toHaveValue('กำลังดำเนินการ');
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const top = page.getByRole('button', { name: 'กลับขึ้นด้านบน', exact: true });
  await expect(top).toBeVisible();
  await page.getByRole('button', { name: 'เปิดเมนู', exact: true }).click();
  await expect(top).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(top).toBeVisible();
  await top.click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
});

test('report filters and monthly executive controls can be opened when needed', async ({ page }) => {
  await page.goto('/reports');
  const filterPanel = page.getByTestId('report-filter-panel');
  await expect(filterPanel).toBeHidden();
  await page.locator('summary').filter({ hasText: 'ตัวกรองรายงาน' }).click();
  await expect(filterPanel).toBeVisible();
  await page.locator('summary').filter({ hasText: 'ตัวกรองรายงาน' }).click();
  await expect(filterPanel).toBeHidden();
  await page.locator('summary').filter({ hasText: 'รายงานผู้บริหารรายเดือน' }).click();
  await expect(page.getByRole('button', { name: 'Generate', exact: true })).toBeVisible();
});

test('sections stay usable with larger text in dark mode', async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    localStorage.setItem('itlife-theme', 'dark');
    localStorage.setItem('itlife-font-scale', '1.2');
  });
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/admin/settings');
    await expect(page.getByRole('textbox', { name: 'GENERAL_TEST', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: testInfo.outputPath(`settings-${width}-dark-large.png`), fullPage: true });
    await page.goto('/admin/integrations');
    await page.getByRole('tab', { name: 'คิวและประวัติ', exact: true }).click();
    await expect(page.getByText('INT-TEST-001', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: testInfo.outputPath(`integrations-${width}-dark-large.png`), fullPage: true });
  }
});
