import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';
import type { SettingsResponse, SystemSetting } from '../src/types/settings';
import { installProfileFixture } from './helpers/profileFixture';

async function installSettingsFixture(page: Page) {
  const { me } = await installProfileFixture(page);
  me.permissions.push('setting.view', 'setting.manage', 'setting.approve');
  const makeSetting = (key: string, value: string): SystemSetting => ({
    key, value, description: `การตั้งค่า ${key}`, group_key: 'ทั่วไป', value_type: 'text',
    min_value: null, max_value: null, options: [], is_editable: true, support_status: 'active',
    sort_order: 1, updated_by: null, updated_at: '2026-11-26T02:00:00Z', config_version: 1,
  });
  const settings: SettingsResponse = {
    settings: [makeSetting('ORG_NAME', 'ชื่อเดิม'), makeSetting('HELP_TEXT', 'คำแนะนำเดิม'), makeSetting('CONTACT_NAME', 'ผู้ติดต่อเดิม')],
    groups: ['ทั่วไป'], summary: { total: 3, editable: 3, deferred: 0, externallyManaged: 0 },
    environment: { key: 'dev', label: 'ทดสอบ' }, pendingChanges: [],
    notices: { secretsStoredHere: false, designerDeferred: true, integrationMessage: '' },
  };
  await page.route('**/api/v1/settings', route => route.fulfill({ json: { success: true, data: settings } }));
  await page.route('**/api/v1/settings/*', async route => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    const key = new URL(route.request().url()).pathname.split('/').at(-1);
    const setting = settings.settings.find(item => item.key === key)!;
    setting.value = route.request().postDataJSON().value;
    await route.fulfill({ json: { success: true, data: { ...setting } } });
  });
  await page.route('**/api/v1/ticket-rating-criteria?*', route => route.fulfill({ json: { success: true, data: [] } }));
  return settings;
}

for (const width of [390, 1440]) {
  test(`settings preserves other drafts and edits made during a save at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const settings = await installSettingsFixture(page);
    let finishSave!: () => void;
    const saveGate = new Promise<void>(resolve => { finishSave = resolve; });
    await page.route('**/api/v1/settings/ORG_NAME', async route => {
      await saveGate;
      settings.settings[2].value = 'ผู้ติดต่อจากข้อมูลล่าสุด';
      await route.fallback();
    });
    await page.goto('/admin/settings');
    await expect(page.getByRole('heading', { name: 'ตั้งค่าระบบ', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'บันทึก ORG_NAME', exact: true })).toBeDisabled();
    await page.getByLabel('ORG_NAME', { exact: true }).fill('ชื่อที่ส่งบันทึก');
    await page.getByLabel('HELP_TEXT', { exact: true }).fill('ร่างคำแนะนำที่ยังไม่บันทึก');
    await page.getByRole('button', { name: 'บันทึก ORG_NAME', exact: true }).click();
    await expect(page.getByRole('button', { name: 'บันทึก ORG_NAME', exact: true })).toBeDisabled();
    await page.getByLabel('ORG_NAME', { exact: true }).fill('ชื่อที่แก้ต่อระหว่างรอ');
    finishSave();
    await expect(page.getByLabel('CONTACT_NAME', { exact: true })).toHaveValue('ผู้ติดต่อจากข้อมูลล่าสุด');
    await expect(page.getByLabel('HELP_TEXT', { exact: true })).toHaveValue('ร่างคำแนะนำที่ยังไม่บันทึก');
    await expect(page.getByLabel('ORG_NAME', { exact: true })).toHaveValue('ชื่อที่แก้ต่อระหว่างรอ');
    await expect(page.getByRole('button', { name: 'บันทึก HELP_TEXT', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: 'บันทึก ORG_NAME', exact: true }).click();
    await expect(page.getByRole('button', { name: 'บันทึก ORG_NAME', exact: true })).toBeDisabled();
    await expect.poll(() => settings.settings[0].value).toBe('ชื่อที่แก้ต่อระหว่างรอ');
    await expect(page.getByRole('button', { name: 'ดู Preview ORG_NAME', exact: true })).toHaveCount(0);
    await expect(page.getByLabel('HELP_TEXT', { exact: true })).toHaveValue('ร่างคำแนะนำที่ยังไม่บันทึก');
    await page.getByRole('tab', { name: 'หน่วยงาน', exact: true }).click();
    await page.getByRole('tab', { name: 'ค่าระบบ', exact: true }).click();
    await expect(page.getByLabel('HELP_TEXT', { exact: true })).toHaveValue('ร่างคำแนะนำที่ยังไม่บันทึก');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: test.info().outputPath(`account-settings-${width}.png`), fullPage: true });
  });
}

test('a failed setting save preserves its draft for retry', async ({ page }) => {
  await installSettingsFixture(page);
  let failSave = true;
  await page.route('**/api/v1/settings/ORG_NAME', route => failSave ? route.fulfill({
    status: 503,
    json: { success: false, error: { code: 'SETTINGS_UNAVAILABLE', message: 'บันทึกการตั้งค่าไม่สำเร็จ กรุณาลองใหม่' } },
  }) : route.fallback());
  await page.goto('/admin/settings');
  await page.getByLabel('ORG_NAME', { exact: true }).fill('ชื่อที่ต้องเก็บไว้');
  await page.getByRole('button', { name: 'บันทึก ORG_NAME', exact: true }).click();
  await expect(page.getByRole('tabpanel').getByRole('alert')).toHaveText('บันทึกการตั้งค่าไม่สำเร็จ กรุณาลองใหม่');
  await expect(page.getByLabel('ORG_NAME', { exact: true })).toHaveValue('ชื่อที่ต้องเก็บไว้');
  failSave = false;
  await page.getByRole('button', { name: 'บันทึก ORG_NAME', exact: true }).click();
  await expect(page.getByRole('tabpanel').getByRole('status')).toHaveText('บันทึก ORG_NAME เรียบร้อย');
  await expect(page.getByRole('button', { name: 'บันทึก ORG_NAME', exact: true })).toBeDisabled();
});

test('submitting a setting for approval keeps its active value and other drafts', async ({ page }) => {
  const settings = await installSettingsFixture(page);
  settings.settings[0].criticality = 'critical';
  await page.route('**/api/v1/settings/ORG_NAME', async route => {
    const request = {
      id: 'change-1', setting_key: 'ORG_NAME', requested_value: route.request().postDataJSON().value,
      base_version: 1, change_type: 'update' as const, source_version: null, requested_by: 'staff-1',
      status: 'pending' as const, approved_by: null, approved_at: null, approval_comment: null,
      created_at: '2026-11-26T03:00:00Z', updated_at: '2026-11-26T03:00:00Z',
    };
    settings.pendingChanges = [request];
    await route.fulfill({ json: { success: true, data: { status: 'pending', setting: settings.settings[0], request } } });
  });
  await page.goto('/admin/settings');
  await page.getByLabel('ORG_NAME', { exact: true }).fill('ชื่อรออนุมัติ');
  await page.getByLabel('HELP_TEXT', { exact: true }).fill('ร่างอื่น');
  await page.getByRole('button', { name: 'บันทึก ORG_NAME', exact: true }).click();
  await expect(page.getByText('มีคำขอเปลี่ยนค่ารออนุมัติ', { exact: true })).toBeVisible();
  await expect(page.getByLabel('ORG_NAME', { exact: true })).toHaveValue('ชื่อเดิม');
  await expect(page.getByLabel('HELP_TEXT', { exact: true })).toHaveValue('ร่างอื่น');
  await page.getByRole('tab', { name: 'คำขออนุมัติ', exact: true }).click();
  await expect(page.getByText('ชื่อรออนุมัติ', { exact: true })).toBeVisible();
});
