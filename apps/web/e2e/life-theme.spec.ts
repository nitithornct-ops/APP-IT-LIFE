import AxeBuilder from '@axe-core/playwright';
import { expect } from '@playwright/test';
import { test } from './fixtures';
import { installTicketUxFixture } from './helpers/ticketUxFixture';

// Isolated UI fixtures; no requests reach a production account or database.
for (const width of [390, 768, 1440, 1920]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`LIFE theme dashboard at ${width}px in ${theme}`, async ({ page }, testInfo) => {
      await installTicketUxFixture(page);
      await page.setViewportSize({ width, height: width === 1920 ? 1080 : 900 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.addInitScript(theme => localStorage.setItem('itlife-theme', theme), theme);
      await page.route('**/api/v1/auth/me', route => route.fulfill({ json: { success: true, data: {
        profile: { id: 'staff-1', full_name: 'เจ้าหน้าที่เทคโนโลยีสารสนเทศ ชื่อสำหรับทดสอบข้อความยาวในระบบ', email: 'theme@example.test', status: 'active', onboarding_completed_at: '2026-11-16T00:00:00Z' },
        roles: [{ role_key: 'it_admin', role_name_th: 'ผู้ดูแลระบบเทคโนโลยีสารสนเทศ' }],
        permissions: ['dashboard.view', 'ticket.view', 'ticket.create', 'ticket.update', 'asset.view'],
      } } }));
      await page.route('**/api/v1/dashboard/summary?*', route => route.fulfill({ json: { success: true, data: {
        mode: 'operations', alertCount: 3, leadDays: 30, generatedAt: '2026-11-16T02:00:00Z',
        metrics: [
          { key: 'tickets', label: 'Ticket ที่เปิดอยู่', value: 24, note: 'งานในคิวบริการ', tone: 'primary', path: '/tickets' },
          { key: 'done', label: 'ปิดงานแล้ว', value: 18, note: 'ดำเนินการเรียบร้อย', tone: 'teal', path: '/tickets' },
          { key: 'near', label: 'ใกล้ครบกำหนด', value: 5, note: 'ติดตามภายในวันนี้', tone: 'amber', path: '/tickets' },
          { key: 'overdue', label: 'เกินกำหนด', value: 3, note: 'ควรดำเนินการก่อน', tone: 'danger', path: '/tickets' },
        ],
        cards: [{ key: 'tickets', label: 'Ticket', path: '/tickets', total: 24, warning: 5, overdue: 3, truncated: false, scanned: 24, tone: 'primary' }],
        upcoming: [], decisions: [], breakdowns: [], executiveAnalytics: null,
      } } }));
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto('/');
      await expect(page.getByRole('heading', { name: /วันนี้มี 3 เรื่อง/ })).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await expect(page.locator('.life-app')).toHaveCSS('background-color', theme === 'light' ? 'rgb(223, 237, 255)' : 'rgb(12, 23, 43)');
      await expect(page.locator('[data-ui="kpi-strip"] > *').first()).toHaveCSS('background-color', theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(21, 37, 63)');
      if (width >= 1024) {
        const active = page.locator('#app-sidebar a[aria-current="page"]');
        await expect(active).toHaveCSS('background-color', 'rgb(84, 95, 209)');
        await expect(active).toHaveCSS('color', 'rgb(255, 255, 255)');
        await expect(active.locator('svg')).toHaveCSS('color', 'rgb(255, 255, 255)');
        await expect(page.locator('.life-global-search')).toHaveCSS('background-color', theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(21, 37, 63)');
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      expect(errors).toEqual([]);
      await page.screenshot({ path: testInfo.outputPath(`dashboard-${width}-${theme}.png`), fullPage: true });
      if (width === 1440) {
        const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
        expect(result.violations, JSON.stringify(result.violations, null, 2)).toEqual([]);
      }
    });
  }
}

test('collapsed sidebar labels support focus and Escape; system theme follows the OS', async ({ page }) => {
  await installTicketUxFixture(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => localStorage.setItem('itlife-theme', 'system'));
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/tickets');
  await page.getByRole('button', { name: 'ย่อเมนู', exact: true }).click();
  const tickets = page.locator('#app-sidebar nav a[href="/tickets"]');
  await tickets.focus();
  await expect(page.getByRole('tooltip', { name: 'Ticket' })).toBeVisible();
  await expect(tickets).toHaveAttribute('aria-describedby', /.+/);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await expect(tickets).toBeFocused();
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(page.locator('.life-app')).toHaveCSS('background-color', 'rgb(12, 23, 43)');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).not.toHaveClass(/dark/);
});
