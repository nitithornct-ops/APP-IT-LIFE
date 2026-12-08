import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

for (const width of [320, 1440]) test(`checks visitors before showing the requested page at ${width}px`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width, height: 900 });
  let verificationRequests = 0;
  await page.route('https://challenges.cloudflare.com/turnstile/**', (route) => route.fulfill({
    contentType: 'application/javascript',
    body: `
      window.turnstile = {
        render: function (element, options) {
          const id = options.action;
          if (id === 'site_entry') {
            const size = options.size === 'compact' ? 'width:150px;height:140px' : 'width:300px;height:65px';
            element.innerHTML = '<div style="' + size + ';border:1px solid #bbb;display:flex;align-items:center;justify-content:center">Cloudflare verification</div>';
            window.completeSiteCheck = () => options.callback('test-entry-token');
          } else {
            queueMicrotask(() => options.callback('test-login-token'));
          }
          return id;
        },
        reset: function (id) { if (id === 'site_entry') window.completeSiteCheck(); },
        remove: function () {}
      };
    `,
  }));
  await page.route('**/api/v1/auth/verify-site-entry', async (route) => {
    verificationRequests += 1;
    expect(route.request().postDataJSON()).toEqual({ turnstileToken: 'test-entry-token' });
    if (verificationRequests === 1) {
      await route.fulfill({ status: 400, json: { success: false, error: { code: 'SITE_VERIFICATION_FAILED', message: 'verification failed' } } });
    } else {
      await route.fulfill({ json: { success: true, data: { verified: true } } });
    }
  });

  await page.goto('/login?mode=status');
  await expect(page.getByRole('heading', { name: 'ตรวจสอบความปลอดภัย' })).toBeVisible();
  await expect(page.getByLabel('อีเมล หรือ ชื่อผู้ใช้')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => typeof (window as Window & { completeSiteCheck?: () => void }).completeSiteCheck)).toBe('function');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  if (width === 320) {
    const accessibility = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    expect(accessibility.violations, JSON.stringify(accessibility.violations, null, 2)).toEqual([]);
  }
  await page.screenshot({ path: testInfo.outputPath('site-verification.png'), fullPage: true });
  await page.evaluate(() => (window as Window & { completeSiteCheck?: () => void }).completeSiteCheck?.());
  await expect(page.getByRole('alert')).toContainText('ยืนยันความปลอดภัยไม่สำเร็จ');
  await page.getByRole('button', { name: 'ลองอีกครั้ง' }).click();
  await expect(page.getByLabel('อีเมล หรือ ชื่อผู้ใช้')).toBeVisible();
  await expect(page).toHaveURL(/\/login\?mode=status$/);
  expect(verificationRequests).toBe(2);
});
