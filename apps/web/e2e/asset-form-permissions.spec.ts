import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';
import { installTicketUxFixture } from './helpers/ticketUxFixture';

async function viewer(page: Page) {
  await installTicketUxFixture(page);
  const permissions = ['asset.view', 'form.view'];
  await page.route('**/api/v1/auth/me', route => route.fulfill({ json: { success: true, data: {
    profile: { id: 'staff-1', full_name: 'ผู้ทดสอบ', status: 'active' },
    roles: [{ role_key: 'user' }, { role_key: 'uat_module_viewer' }], permissions,
  } } }));
  return permissions;
}

test('a viewer can register an asset after receiving just create permission', async ({ page }) => {
  const permissions = await viewer(page);
  const writes: unknown[] = [];
  await page.route('**/api/v1/assets**', route => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === 'POST') writes.push(route.request().postDataJSON());
    const data = path.endsWith('/reference-options') ? { vendors: [], contracts: [] }
      : path.endsWith('/assets') ? { items: [], pagination: { page: 1, pageSize: 10, totalItems: 0, totalPages: 1 } } : [];
    return route.fulfill({ json: { success: true, data } });
  });
  await page.goto('/assets');
  await expect(page.getByRole('heading', { name: 'ทะเบียนทรัพย์สิน IT' })).toBeVisible();
  await expect(page.getByTestId('asset-create-toggle')).toHaveCount(0);
  await expect(page.getByText(/ไม่มีสิทธิ์เพิ่มทรัพย์สิน/)).toBeVisible();
  expect(writes).toHaveLength(0);
  permissions.push('asset.create');
  await page.getByRole('button', { name: 'ตรวจสอบสิทธิ์อีกครั้ง' }).click();
  await page.getByTestId('asset-create-toggle').click();
  await page.getByTestId('asset-create-name').fill('เครื่องทดสอบ');
  await page.getByTestId('asset-create-submit').click();
  await expect(page.getByTestId('asset-create-dialog')).toHaveCount(0);
  expect(writes).toEqual([expect.objectContaining({ name: 'เครื่องทดสอบ', lifecycleStatus: 'ready' })]);
  await expect(page.getByRole('button', { name: 'Model Catalog' })).toHaveCount(0);
});

test('the original ticket layout stays readable and becomes editable after a permission refresh', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  const permissions = await viewer(page);
  const migration = await readFile('../../supabase/migrations/20261121100000_ticket_form_two_page_reference.sql', 'utf8');
  const template = {
    id: 'template-1', template_code: 'IT-ERP-ISSUE', name: 'แบบฟอร์มแจ้งซ่อม', category: 'IT Support',
    status: 'Published', current_version: 4, field_schema: [], content_html: migration.split('$form$')[1],
    page_settings: { marginMm: 20 }, updated_at: '2026-11-21T03:00:00Z',
  };
  const patches: Array<{ pageSettings: { pdfmeTemplate: { schemas: Array<Array<{ content: string }>> } } }> = [];
  await page.route('**/api/v1/forms/**', route => {
    if (route.request().method() === 'PATCH') patches.push(route.request().postDataJSON());
    const data = route.request().url().endsWith('/templates') ? [template] : [];
    return route.fulfill({ json: { success: true, data } });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/forms?template=template-1');
  await page.getByRole('button', { name: 'รูปแบบพิมพ์' }).click();
  const designer = page.getByTestId('pdfme-designer');
  await expect(designer.getByText('ประเภทงานที่ขอรับบริการ (โปรดเลือก):', { exact: true }).first()).toBeVisible({ timeout: 45_000 });
  await expect(designer).toHaveAttribute('inert', '');
  await expect(page.getByRole('button', { name: 'แก้ไขข้อความ', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'บันทึกรูปแบบ PDF' })).toHaveCount(0);
  await designer.screenshot({ path: testInfo.outputPath('ticket-layout.png') });
  await expect(page.getByText(/ไม่มีสิทธิ์แก้ไขแบบฟอร์ม/)).toBeVisible();
  expect(patches).toHaveLength(0);
  permissions.push('form.manage');
  await page.getByRole('button', { name: 'ตรวจสอบสิทธิ์อีกครั้ง' }).click();
  await page.getByRole('button', { name: 'แก้ไขข้อความ', exact: true }).click();
  await page.getByRole('button', { name: /แก้ไข แบบฟอร์มการแจ้งปัญหา IT Support/ }).click();
  await page.getByRole('textbox', { name: 'เนื้อหาข้อความ PDF' }).fill('แบบฟอร์มแจ้งซ่อมฉบับแก้ไข');
  await page.getByRole('button', { name: 'นำข้อความไปใช้' }).click();
  await expect(designer.getByText('แบบฟอร์มแจ้งซ่อมฉบับแก้ไข', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'บันทึกรูปแบบ PDF' }).click();
  await expect(page.getByText('บันทึกรูปแบบ PDF แล้ว')).toBeVisible();
  expect(patches).toHaveLength(1);
  expect(errors).toEqual([]);
  expect(patches[0].pageSettings.pdfmeTemplate.schemas[0][1].content).toContain('แบบฟอร์มแจ้งซ่อมฉบับแก้ไข');
});
