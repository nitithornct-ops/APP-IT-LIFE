import AxeBuilder from '@axe-core/playwright';
import { expect } from '@playwright/test';
import { test } from './fixtures';
import { installProfileFixture } from './helpers/profileFixture';

test.beforeEach(async ({ page }) => {
  await installProfileFixture(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

for (const width of [390, 1440]) {
  test(`profile shows one compact section and preserves drafts at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/profile');
    await expect(page.getByRole('tab')).toHaveCount(4);
    await expect(page.getByRole('tabpanel')).toHaveCount(1);
    await expect(page.getByRole('tab', { name: 'ข้อมูลส่วนตัว', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByLabel('ชื่อ-สกุล', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThan(width === 390 ? 1600 : 1100);
    await page.getByLabel('ชื่อ-สกุล', { exact: true }).fill('ชื่อที่กำลังแก้ไข');

    await page.getByRole('tab', { name: 'การแจ้งเตือน', exact: true }).click();
    await page.getByRole('switch', { name: /แสดงการแจ้งเตือนในระบบ/ }).uncheck();
    await page.getByRole('tab', { name: 'ความปลอดภัย', exact: true }).click();
    const security = page.getByRole('tabpanel', { name: 'ความปลอดภัย', exact: true });
    await expect(security.getByText('เข้าสู่ระบบครั้งที่ 5', { exact: true })).toBeVisible();
    await expect(security.getByText('เข้าสู่ระบบครั้งที่ 6', { exact: true })).toHaveCount(0);
    await security.getByRole('button', { name: 'ดูประวัติทั้งหมด (12)', exact: true }).click();
    await expect(security.getByText('เข้าสู่ระบบครั้งที่ 12', { exact: true })).toBeVisible();
    await security.getByRole('button', { name: 'แสดงน้อยลง', exact: true }).click();
    await expect(security.getByText('เข้าสู่ระบบครั้งที่ 6', { exact: true })).toHaveCount(0);

    await page.getByRole('tab', { name: 'ทักษะและผลงาน', exact: true }).click();
    const skills = page.getByRole('tabpanel', { name: 'ทักษะและผลงาน', exact: true });
    await expect(skills.getByText('Computer', { exact: true })).toBeVisible();
    await expect(skills.getByText('Security', { exact: true })).toBeVisible();
    await expect(skills.getByRole('link', { name: 'เปิดตารางทักษะช่าง', exact: true })).toBeVisible();
    await page.getByRole('tab', { name: 'ข้อมูลส่วนตัว', exact: true }).click();
    await expect(page.getByLabel('ชื่อ-สกุล', { exact: true })).toHaveValue('ชื่อที่กำลังแก้ไข');
    await page.getByRole('tab', { name: 'การแจ้งเตือน', exact: true }).click();
    await expect(page.getByRole('switch', { name: /แสดงการแจ้งเตือนในระบบ/ })).not.toBeChecked();
    await expect(page.getByRole('tabpanel')).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: test.info().outputPath(`profile-notifications-${width}.png`), fullPage: true });
  });
}

test('profile tabs support keyboard navigation, browser back, and direct links', async ({ page }) => {
  await page.goto('/profile');
  await page.getByRole('tab', { name: 'ข้อมูลส่วนตัว', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'การแจ้งเตือน', exact: true })).toBeFocused();
  await expect(page).toHaveURL(/tab=notifications/);
  await page.keyboard.press('End');
  await expect(page.getByRole('tab', { name: 'ทักษะและผลงาน', exact: true })).toBeFocused();
  await page.keyboard.press('Home');
  await expect(page.getByRole('tab', { name: 'ข้อมูลส่วนตัว', exact: true })).toBeFocused();
  await page.goBack();
  await expect(page.getByRole('tabpanel', { name: 'ทักษะและผลงาน', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('tabpanel', { name: 'ทักษะและผลงาน', exact: true })).toBeVisible();
  await page.goto('/profile?tab=unknown');
  await expect(page.getByRole('tabpanel', { name: 'ข้อมูลส่วนตัว', exact: true })).toBeVisible();
});

test('LINE callback opens notifications and keeps that tab after dismissing the result', async ({ page }) => {
  await page.goto('/profile?line=linked');
  const notifications = page.getByRole('tabpanel', { name: 'การแจ้งเตือน', exact: true });
  await expect(notifications).toBeVisible();
  await expect(notifications.getByText(/เชื่อมบัญชี LINE เรียบร้อยแล้ว/)).toBeVisible();
  await notifications.getByRole('button', { name: 'ปิด', exact: true }).click();
  await expect(notifications).toBeVisible();
  await expect(page).toHaveURL(/tab=notifications/);
  expect(new URL(page.url()).searchParams.has('line')).toBe(false);
});

test('profile and notification forms still save to their existing endpoints', async ({ page }) => {
  await page.goto('/profile');
  await page.getByLabel('ชื่อ-สกุล', { exact: true }).fill('เจ้าหน้าที่ เปลี่ยนชื่อ');
  const profileSave = page.waitForRequest(request => request.method() === 'PATCH' && request.url().endsWith('/api/v1/auth/profile'));
  await page.getByRole('button', { name: 'บันทึก', exact: true }).click();
  expect((await profileSave).postDataJSON()).toEqual({ fullName: 'เจ้าหน้าที่ เปลี่ยนชื่อ', phone: '0812345678' });
  await expect(page.getByText('บันทึกแล้ว', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'การแจ้งเตือน', exact: true }).click();
  await page.getByRole('switch', { name: /แสดงการแจ้งเตือนในระบบ/ }).uncheck();
  const preferenceSave = page.waitForRequest(request => request.method() === 'PATCH' && request.url().endsWith('/api/v1/auth/preferences'));
  await page.getByRole('button', { name: 'บันทึกการตั้งค่า', exact: true }).click();
  expect((await preferenceSave).postDataJSON()).toMatchObject({ preferredLanguage: 'th', timezone: 'Asia/Bangkok', inAppNotifications: false });
  await expect(page.getByRole('tabpanel').getByText('บันทึกแล้ว', { exact: true })).toBeVisible();
});

test('profile blocks duplicate submissions and keeps edits after a failed save', async ({ page }) => {
  let finishSave!: () => void;
  const saveGate = new Promise<void>(resolve => { finishSave = resolve; });
  let submissions = 0;
  let failSave = true;
  await page.route('**/api/v1/auth/profile', async route => {
    submissions += 1;
    if (!failSave) return route.fallback();
    await saveGate;
    await route.fulfill({ status: 503, json: { success: false, error: { code: 'PROFILE_UNAVAILABLE', message: 'บริการบันทึกข้อมูลไม่พร้อม กรุณาลองใหม่' } } });
  });
  await page.goto('/profile');
  await page.getByLabel('ชื่อ-สกุล', { exact: true }).fill('ชื่อที่ต้องเก็บเมื่อบันทึกไม่ผ่าน');
  await page.getByRole('button', { name: 'บันทึก', exact: true }).click();
  await expect(page.getByRole('button', { name: 'กำลังบันทึก', exact: true })).toBeDisabled();
  await expect(page.getByLabel('ชื่อ-สกุล', { exact: true })).toBeDisabled();
  await expect.poll(() => submissions).toBe(1);
  await page.locator('form[data-ui="form-grid"]').evaluate((form: HTMLFormElement) => form.requestSubmit());
  expect(submissions).toBe(1);
  finishSave();
  await expect(page.getByRole('tabpanel').getByRole('alert')).toHaveText('บริการบันทึกข้อมูลไม่พร้อม กรุณาลองใหม่');
  await expect(page.getByLabel('ชื่อ-สกุล', { exact: true })).toHaveValue('ชื่อที่ต้องเก็บเมื่อบันทึกไม่ผ่าน');
  failSave = false;
  await page.getByRole('button', { name: 'บันทึก', exact: true }).click();
  await expect(page.getByRole('tabpanel').getByText('บันทึกแล้ว', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'บันทึก', exact: true })).toBeDisabled();
  expect(submissions).toBe(2);
});

test('saving notification preferences preserves an unsaved profile and existing locale values', async ({ page }) => {
  const { me } = await installProfileFixture(page);
  me.profile.timezone = 'Europe/London';
  me.profile.preferred_language = 'en';
  await page.goto('/profile');
  await page.getByLabel('ชื่อ-สกุล', { exact: true }).fill('ชื่อที่กำลังแก้ไขอยู่');
  await page.getByRole('tab', { name: 'การแจ้งเตือน', exact: true }).click();
  await expect(page.getByText('กรุงเทพฯ (UTC+07:00)', { exact: true })).toBeVisible();
  await expect(page.getByRole('tabpanel', { name: 'การแจ้งเตือน', exact: true }).getByRole('combobox')).toHaveCount(0);
  await page.getByRole('switch', { name: /แสดงการแจ้งเตือนในระบบ/ }).uncheck();
  const savedRequest = page.waitForRequest(request => request.method() === 'PATCH' && request.url().endsWith('/api/v1/auth/preferences'));
  await page.getByRole('button', { name: 'บันทึกการตั้งค่า', exact: true }).click();
  expect((await savedRequest).postDataJSON()).toEqual({ preferredLanguage: 'en', timezone: 'Europe/London', inAppNotifications: false });
  await expect(page.getByRole('tabpanel').getByText('บันทึกแล้ว', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'ข้อมูลส่วนตัว', exact: true }).click();
  await expect(page.getByLabel('ชื่อ-สกุล', { exact: true })).toHaveValue('ชื่อที่กำลังแก้ไขอยู่');
  await expect(page.getByRole('button', { name: 'บันทึก', exact: true })).toBeEnabled();
});

test('MFA lookup failure offers a retry without claiming setup is needed', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  let failLookup = true;
  await page.route('**/auth/v1/user', route => route.fulfill(failLookup ? {
    status: 503,
    json: { message: 'MFA service unavailable' },
  } : {
    json: { id: 'staff-1', email: 'profile@example.test', aud: 'authenticated', role: 'authenticated', factors: [{ id: 'totp-1', factor_type: 'totp', status: 'verified' }], app_metadata: {}, user_metadata: {} },
  }));
  await page.goto('/profile?tab=security');
  const security = page.getByRole('tabpanel', { name: 'ความปลอดภัย', exact: true });
  await expect(security.getByRole('alert')).toHaveText(/ตรวจสอบสถานะ MFA ไม่สำเร็จ/);
  await expect(security.getByRole('link', { name: 'ตั้งค่า MFA', exact: true })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('profile-mfa-error-390.png'), fullPage: true });
  failLookup = false;
  await security.getByRole('button', { name: 'ตรวจสอบ MFA อีกครั้ง', exact: true }).click();
  await expect(security.getByText('เปิดใช้งานแล้ว', { exact: true })).toBeVisible();
  await expect(security.getByRole('alert')).toHaveCount(0);
});

test('profile sections remain readable in both themes', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const theme of ['light', 'dark']) {
    await page.addInitScript(theme => localStorage.setItem('itlife-theme', theme), theme);
    await page.goto('/profile');
    await expect(page.getByLabel('ชื่อ-สกุล', { exact: true })).toBeVisible();
    for (const tab of ['ข้อมูลส่วนตัว', 'การแจ้งเตือน', 'ความปลอดภัย']) {
      await page.getByRole('tab', { name: tab, exact: true }).click();
      const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
      expect(result.violations, JSON.stringify(result.violations, null, 2)).toEqual([]);
    }
    await page.screenshot({ path: test.info().outputPath(`profile-security-${theme}.png`), fullPage: true });
  }
});
