import { expect } from '@playwright/test';
import { test } from './fixtures';
import { category, installTicketUxFixture } from './helpers/ticketUxFixture';

test('previews the published ticket without creating one and submits the same version', async ({ page }) => {
  await installTicketUxFixture(page);
  const writes: unknown[] = [];
  const intake = { id: category.id, name: 'ใบแจ้งปัญหา', version: 4, fields: [{ key: 'request_room', label: 'ห้อง', type: 'text', required: true }] };
  await page.route('**/tickets/intake-template', route => route.fulfill({ json: { success: true, data: intake } }));
  await page.route('**/tickets/intake-preview', route => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({ json: { success: true, data: { contentHtml: '<p>ห้องทดสอบ 201</p>', pageSettings: {} } } });
  });
  page.on('request', request => {
    if (request.url().endsWith('/api/v1/tickets') && request.method() === 'POST') writes.push(request.postDataJSON());
  });
  await page.goto('/tickets');
  await page.getByRole('button', { name: 'แจ้งซ่อมใหม่', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'เปิด Ticket แจ้งซ่อม' });
  await modal.getByLabel(/หัวข้อปัญหา/).fill('เครื่องพิมพ์');
  await modal.getByLabel(/ประเภทงานที่ขอรับบริการ/).selectOption(category.id);
  await modal.getByLabel(/รายละเอียดปัญหา/).fill('พิมพ์ไม่ได้');
  await modal.getByLabel(/^ห้อง/).fill('201');
  await modal.getByRole('button', { name: 'ดูตัวอย่างก่อนส่ง' }).click();
  await expect(page.getByTestId('ticket-form-sheet')).toContainText('ห้องทดสอบ 201');
  expect(writes).toHaveLength(1);
  await page.keyboard.press('Escape');
  await modal.getByRole('button', { name: 'เปิด Ticket', exact: true }).click();
  await expect(modal).toHaveCount(0);
  expect(writes).toHaveLength(2);
  expect(writes[1]).toEqual(writes[0]);
  expect(writes[1]).toMatchObject({ intake: { id: category.id, version: 4, values: { request_room: '201' } } });
});
