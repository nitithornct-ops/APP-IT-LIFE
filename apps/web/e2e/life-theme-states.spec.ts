import AxeBuilder from '@axe-core/playwright';
import { expect } from '@playwright/test';
import { test } from './fixtures';
import { installTicketUxFixture, ticket } from './helpers/ticketUxFixture';

for (const width of [390, 1440]) {
  test(`ticket surfaces preserve loading, dense data, empty and recovery states at ${width}px`, async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await installTicketUxFixture(page);
    let state: 'loading' | 'normal' | 'empty' | 'error' = 'loading';
    let releaseLoading!: () => void;
    const loading = new Promise<void>(resolve => { releaseLoading = resolve; });
    const rows = Array.from({ length: 25 }, (_, index) => ({
      ...ticket, id: `theme-ticket-${index}`, ticket_no: `TCK-TEST-${String(index + 1).padStart(4, '0')}`,
      title: `${ticket.title} · ตัวอย่าง ${index + 1}`,
    }));
    await page.route(/\/api\/v1\/tickets(?:\?.*)?$/, async route => {
      // The independent KPI count stays available while the list changes state.
      const isSummary = new URL(route.request().url()).searchParams.get('status') === 'ใหม่';
      if (state === 'loading' && !isSummary) await loading;
      if (state === 'error' && !isSummary) return route.fulfill({ status: 503, json: { success: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'บริการไม่พร้อมใช้งาน กรุณาลองใหม่' } } });
      const items = state === 'empty' && !isSummary ? [] : rows;
      return route.fulfill({ json: { success: true, data: { items, pagination: { page: 1, pageSize: 25, totalItems: items.length, totalPages: 1 } } } });
    });

    await page.goto('/tickets', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('status', { name: 'กำลังโหลดรายการ Ticket...' })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`loading-${width}.png`), fullPage: true });
    state = 'normal';
    releaseLoading();
    const first = page.getByRole('link', { name: rows[0].title, exact: true });
    await expect(first).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    for (const theme of ['light', 'dark']) {
      if (theme === 'dark') await page.getByRole('button', { name: /ธีม:/ }).click();
      await first.scrollIntoViewIfNeeded();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.screenshot({ path: testInfo.outputPath(`dense-tickets-${width}-${theme}.png`), fullPage: width === 1440 });
      if (width === 1440) {
        const result = await new AxeBuilder({ page }).include('#main-content').withTags(['wcag2a', 'wcag2aa']).analyze();
        expect(result.violations, JSON.stringify(result.violations, null, 2)).toEqual([]);
      }
    }
    state = 'empty';
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByText('ไม่พบรายการแจ้งซ่อม', { exact: true })).toBeVisible();
    await expect(page.getByText('โหลดรายการ Ticket ไม่สำเร็จ', { exact: true })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath(`empty-${width}.png`), fullPage: true });
    state = 'error';
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('alert').getByText('โหลดรายการ Ticket ไม่สำเร็จ', { exact: true })).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath(`error-${width}.png`), fullPage: true });
    state = 'normal';
    await page.getByRole('button', { name: 'ลองใหม่', exact: true }).click();
    await expect(first).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
  });
}
