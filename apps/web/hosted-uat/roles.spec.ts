import { expect, test, type Page, type Response } from '@playwright/test';
import { appendFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { seedSupabaseSession } from '../e2e/helpers/liveAuth';
import { apiOrigin, hostedFixture, requestAs, type Account, type Role } from './fixture';

let fixture: Awaited<ReturnType<typeof hostedFixture>>;
test.beforeAll(async () => { fixture = await hostedFixture(); });
test.afterAll(async () => { await fixture?.cleanup(); });

async function enter(page: Page, account: Account, path = '/') {
  await seedSupabaseSession(page, account.session);
  await page.goto(path);
  await expect(page.getByTestId('access-denied')).toHaveCount(0);
}
async function diagnostic(response: Response) {
  const body = await response.json().catch(() => ({}));
  const result = { path: new URL(response.url()).pathname, status: response.status(), code: body.error?.code, requestId: body.meta?.requestId };
  await appendFile(resolve('test-results/hosted-uat/diagnostics.jsonl'), JSON.stringify(result) + '\n');
  console.log(`Hosted UAT response: ${JSON.stringify(result)}`);
  return JSON.stringify(result);
}

test('anonymous visitors are directed to login before protected settings', async ({ page }) => {
  await page.goto('/admin/settings');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByLabel('รหัสผ่าน', { exact: true })).toBeVisible();
});


for (const key of ['requester','technician','admin'] as Role[]) {
  test(`${key} uses the hosted UI with its actual API permissions`, async ({ page }, info) => {
    const account = fixture.accounts[key];
    const me = await requestAs('/api/v1/auth/me', account);
    expect(me.status).toBe(200);
    const data = (await me.json()).data;
    expect(data.roles.map((row: { role_key: string }) => row.role_key)).toContain(account.role);
    expect(data.permissions).toContain(key === 'admin' ? 'setting.manage' : key === 'technician' ? 'ticket.update' : 'ticket.view');
    if (key === 'requester') await page.setViewportSize({ width: 390, height: 844 });
    await enter(page, account, key === 'admin' ? '/admin/settings' : `/tickets?search=${encodeURIComponent(fixture.tag)}`);
    await expect(page.locator('h1').first()).toBeVisible();
    if (key === 'admin') await page.locator('h1').first().screenshot({ path: info.outputPath(`${key}.png`) });
    else await page.screenshot({ path: info.outputPath(`${key}.png`), fullPage: true });
    if (key !== 'admin') {
      expect(data.permissions).not.toContain('role.manage');
      await page.goto(key === 'requester' ? '/admin/settings' : '/admin/roles');
      await expect(page.getByTestId('access-denied')).toBeVisible();
      const denied = await requestAs('/api/v1/roles', account);
      expect(denied.status).toBe(403);
    }
  });
}

test('requester creates, administrator triages and technician starts work through hosted screens', async ({ browser }, info) => {
  const requester = await browser.newContext({ baseURL: process.env.HOSTED_UAT_WEB_URL, viewport: { width: 390, height: 844 } });
  const technician = await browser.newContext({ baseURL: process.env.HOSTED_UAT_WEB_URL, viewport: { width: 1440, height: 1000 } });
  const administrator = await browser.newContext({ baseURL: process.env.HOSTED_UAT_WEB_URL, viewport: { width: 1440, height: 1000 } });
  try {
    const userPage = await requester.newPage();
    await enter(userPage, fixture.accounts.requester, '/tickets');
    await userPage.getByRole('button', { name: 'แจ้งซ่อมใหม่', exact: true }).click();
    const dialog = userPage.getByRole('dialog', { name: 'เปิด Ticket แจ้งซ่อม' });
    const title = `${fixture.tag} browser ticket`;
    await dialog.locator('#tk-title').fill(title);
    await dialog.locator('#tk-category').selectOption(fixture.categoryId);
    await dialog.locator('#tk-description').fill('Synthetic staging UAT: requester to technician workflow.');
    const created = userPage.waitForResponse(r => r.url() === `${apiOrigin}/api/v1/tickets` && r.request().method() === 'POST');
    await dialog.getByRole('button', { name: 'เปิด Ticket', exact: true }).click();
    const response = await created; expect(response.status()).toBe(201);
    const ticket = (await response.json()).data;
    await expect(dialog).toHaveCount(0);
    const staffPage = await technician.newPage();
    await enter(staffPage, fixture.accounts.technician, `/tickets/${ticket.id}?action=edit#ticket-work-panel`);
    const newTicketPanel = staffPage.getByTestId('ticket-work-panel');
    await expect(newTicketPanel).toBeVisible();
    for (const status of ['รับเรื่องแล้ว', 'กำลังดำเนินการ']) {
      await expect(newTicketPanel.locator('#upd-status option').filter({ hasText: status })).toHaveCount(0);
      const denied = await requestAs(`/api/v1/tickets/${ticket.id}`, fixture.accounts.technician, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status }) });
      expect(denied.status).toBe(403);
      expect((await denied.json()).error.code).toBe('PERMISSION_DENIED');
    }
    const adminPage = await administrator.newPage();
    await enter(adminPage, fixture.accounts.admin, `/tickets/${ticket.id}?action=edit#ticket-work-panel`);
    const triagePanel = adminPage.getByTestId('ticket-work-panel');
    await expect(triagePanel).toBeVisible();
    await triagePanel.locator('#upd-assignee').selectOption(fixture.accounts.technician.id);
    await triagePanel.locator('#upd-status').selectOption('รับเรื่องแล้ว');
    await triagePanel.locator('#upd-note').fill(`${fixture.tag} triaged and assigned by administrator`);
    const triaged = adminPage.waitForResponse(r => r.url().startsWith(`${apiOrigin}/api/v1/tickets/${ticket.id}`) && r.request().method() === 'PATCH');
    await triagePanel.getByRole('button', { name: 'บันทึก', exact: true }).click();
    const triageResponse = await triaged;
    expect(triageResponse.status(), await diagnostic(triageResponse)).toBe(200);
    await staffPage.reload();
    const panel = staffPage.getByTestId('ticket-work-panel');
    await expect(panel).toBeVisible();
    await panel.locator('#upd-assignee').selectOption(fixture.accounts.technician.id);
    await panel.locator('#upd-status').selectOption('กำลังดำเนินการ');
    await panel.locator('#upd-note').fill(`${fixture.tag} started by technician`);
    const update = staffPage.waitForResponse(r => r.url().startsWith(`${apiOrigin}/api/v1/tickets/${ticket.id}`) && r.request().method() === 'PATCH');
    await panel.getByRole('button', { name: 'บันทึก', exact: true }).click();
    const updated = await update;
    expect(updated.status(), await diagnostic(updated)).toBe(200);
    await expect.poll(async () => {
      const result = await fixture.service.from('tickets').select('status,assignee_id').eq('id', ticket.id).single();
      return result.data;
    }).toEqual({ status: 'กำลังดำเนินการ', assignee_id: fixture.accounts.technician.id });
    await userPage.goto(`/tickets/${ticket.id}`);
    await expect(userPage.getByText(title, { exact: true }).first()).toBeVisible();
    await expect(userPage.getByText('กำลังดำเนินการ', { exact: true }).first()).toBeVisible();
    await userPage.screenshot({ path: info.outputPath('ticket-in-progress.png'), fullPage: true });
  } finally { await requester.close(); await technician.close(); await administrator.close(); }
});

