import { expect } from '@playwright/test';
import { test } from './fixtures';
import { installTicketUxFixture } from './helpers/ticketUxFixture';

for (const width of [390, 768, 1440]) {
  test(`shows table ordinals through paging in both themes at ${width}px`, async ({ page }, testInfo) => {
    await installTicketUxFixture(page);
    await page.setViewportSize({ width, height: 1000 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => localStorage.setItem('itlife-theme', 'light'));
    await page.goto('/tickets');
    const numbers = page.locator('td[data-label="ลำดับ"]');
    await expect(numbers).toHaveText(['1', '2']);
    await expect(numbers.first()).toBeVisible();
    await page.getByRole('button', { name: 'หน้าถัดไป', exact: true }).click();
    await expect(numbers).toHaveText(['11', '12']);

    for (const theme of ['light', 'dark']) {
      if (theme === 'dark') await page.getByRole('button', { name: /ธีม:/ }).click();
      await expect(numbers.first()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); window.scrollTo(0, 0); });
      await page.screenshot({ path: testInfo.outputPath(`table-${width}-${theme}.png`), fullPage: true });
    }
  });
}

test('numbers grouped permission rows and keeps their columns aligned when scrolling', async ({ page }, testInfo) => {
  await installTicketUxFixture(page);
  await page.setViewportSize({ width: 390, height: 1000 });
  await page.route('**/api/v1/auth/me', route => route.fulfill({ json: { success: true, data: {
    profile: { id: 'staff-1', full_name: 'IT', status: 'active' }, roles: [], permissions: ['role.view'],
  } } }));
  await page.route('**/api/v1/roles', route => route.fulfill({ json: { success: true, data: [
    { id: 'role-1', name_th: 'เจ้าหน้าที่ IT', is_system: false },
    { id: 'role-2', name_th: 'หัวหน้างาน', is_system: false },
  ] } }));
  await page.route('**/api/v1/permissions', route => route.fulfill({ json: { success: true, data: [
    { id: 'p-1', key: 'ticket.view', module_key: 'ticket', description: 'ดูรายการแจ้งซ่อม', is_privileged: false },
    { id: 'p-2', key: 'asset.view', module_key: 'asset', description: 'ดูรายการทรัพย์สิน', is_privileged: false },
  ] } }));
  await page.route('**/api/v1/roles/*/permissions', route => route.fulfill({ json: { success: true, data: [] } }));
  await page.route('**/api/v1/users/options', route => route.fulfill({ json: { success: true, data: [] } }));
  await page.goto('/admin/permission-matrix');
  await expect(page.locator('td[data-label="ลำดับ"]')).toHaveText(['1', '2']);
  await expect(page.locator('td[colspan]').first()).toHaveAttribute('colspan', '4');
  const viewport = page.locator('[data-ui="table-viewport"]');
  await viewport.evaluate(element => { element.scrollLeft = element.scrollWidth; });
  await expect(page.locator('td[data-label="ลำดับ"]').first()).toBeVisible();
  const lastRole = await page.getByRole('columnheader', { name: 'หัวหน้างาน' }).boundingBox();
  const bounds = await viewport.boundingBox();
  expect(lastRole!.x + lastRole!.width).toBeLessThanOrEqual(bounds!.x + bounds!.width + 1);
  const ordinalHeader = await page.getByRole('columnheader', { name: 'ลำดับ' }).boundingBox();
  const ordinalCell = await page.locator('td[data-label="ลำดับ"]').first().boundingBox();
  expect(ordinalHeader!.x).toBeCloseTo(ordinalCell!.x, 0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: testInfo.outputPath('permission-matrix-390.png'), fullPage: true });
});
