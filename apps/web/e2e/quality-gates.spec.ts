import AxeBuilder from '@axe-core/playwright';
import { expect } from '@playwright/test';
import { test } from './fixtures';

async function expectNoHorizontalOverflow(page: import('@playwright/test').Page) {
  const dimensions = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }));
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth);
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // The external Turnstile iframe animates and can arrive after the screenshot.
  // Keep this UI/accessibility gate deterministic; live login tests exercise
  // Cloudflare's actual test widget and server-side verification separately.
  await page.route('https://challenges.cloudflare.com/turnstile/**', (route) => route.fulfill({
    contentType: 'application/javascript',
    body: 'window.turnstile = { render: function () { return "quality-gate"; }, reset: function () {}, remove: function () {} };',
  }));
});
test('login passes the accessibility and responsive layout gate', async ({ page }, testInfo) => {
  await page.goto('/login');
  await expect(page.locator('main')).toBeVisible();
  await expectNoHorizontalOverflow(page);

  const accessibility = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  expect(accessibility.violations, JSON.stringify(accessibility.violations, null, 2)).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('login-actual.png'), fullPage: true });

  // WebKit is the cross-engine functional/accessibility gate. Chromium's three
  // fixed viewports additionally provide committed visual-regression baselines.
  if (testInfo.project.name.startsWith('quality-')) {
    await expect(page).toHaveScreenshot('login.png', { fullPage: true });
  }
});
