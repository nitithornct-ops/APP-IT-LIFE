import { expect, test, type Page, type Response } from '@playwright/test';
import { appendFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { seedSupabaseSession, totpCode } from '../e2e/helpers/liveAuth';
import { apiOrigin, hostedFixture, requestAs, protect, type Account, type Role } from './fixture';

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
async function passwordLogin(page: Page, account: Account) {
  await page.goto('/login');
  await page.getByLabel('อีเมล หรือ ชื่อผู้ใช้', { exact: true }).fill(account.email);
  await page.getByLabel('รหัสผ่าน', { exact: true }).fill(account.password);
  const submit = page.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true });
  await expect(submit).toBeEnabled({ timeout: 45000 });
  const resolved = page.waitForResponse(r => r.url() === `${apiOrigin}/api/v1/auth/resolve-login` && r.request().method() === 'POST');
  const loggedIn = page.waitForResponse(r => r.url() === `${apiOrigin}/api/v1/auth/login` && r.request().method() === 'POST', { timeout: 30000 }).catch(() => null);
  await submit.click();
  const resolution = await resolved;
  expect(resolution.status(), await diagnostic(resolution)).toBe(200);
  const login = await loggedIn;
  expect(login, 'Hosted password flow did not call the login broker.').not.toBeNull();
  expect(login!.status(), await diagnostic(login!)).toBe(200);
}

test('anonymous visitors are directed to login before protected settings', async ({ page }) => {
  await page.goto('/admin/settings');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByLabel('รหัสผ่าน', { exact: true })).toBeVisible();
});

test('requester signs in through the hosted password and Turnstile flow', async ({ page }) => {
  await passwordLogin(page, fixture.accounts.requester);
  await expect(page).toHaveURL(/\.pages\.dev\/$/, { timeout: 45000 });
  await page.goto('/tickets');
  await expect(page.getByRole('heading', { name: 'แจ้งซ่อม / Help Desk', exact: true })).toBeVisible();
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

test('requester creates a ticket and technician accepts it through hosted screens', async ({ browser }, info) => {
  const requester = await browser.newContext({ baseURL: process.env.HOSTED_UAT_WEB_URL, viewport: { width: 390, height: 844 } });
  const technician = await browser.newContext({ baseURL: process.env.HOSTED_UAT_WEB_URL, viewport: { width: 1440, height: 1000 } });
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
    const panel = staffPage.getByTestId('ticket-work-panel');
    await expect(panel).toBeVisible();
    await panel.locator('#upd-assignee').selectOption(fixture.accounts.technician.id);
    await panel.locator('#upd-status').selectOption('รับเรื่องแล้ว');
    await panel.locator('#upd-note').fill(`${fixture.tag} accepted by technician`);
    const update = staffPage.waitForResponse(r => r.url().startsWith(`${apiOrigin}/api/v1/tickets/${ticket.id}`) && r.request().method() === 'PATCH');
    await panel.getByRole('button', { name: 'บันทึก', exact: true }).click();
    const updated = await update;
    expect(updated.status(), await diagnostic(updated)).toBe(200);
    await expect.poll(async () => {
      const result = await fixture.service.from('tickets').select('status,assignee_id').eq('id', ticket.id).single();
      return result.data;
    }).toEqual({ status: 'รับเรื่องแล้ว', assignee_id: fixture.accounts.technician.id });
    await userPage.goto(`/tickets/${ticket.id}`);
    await expect(userPage.getByText(title, { exact: true }).first()).toBeVisible();
    await expect(userPage.getByText('รับเรื่องแล้ว', { exact: true }).first()).toBeVisible();
    await userPage.screenshot({ path: info.outputPath('ticket-accepted.png'), fullPage: true });
  } finally { await requester.close(); await technician.close(); }
});

test('administrator completes a real hosted password login and MFA challenge', async ({ page }) => {
  const account = fixture.accounts.admin;
  await passwordLogin(page, account);
  await expect(page).toHaveURL(/\/mfa(?:\?|$)/, { timeout: 45000 });
  const code = totpCode(account.totpSecret!);
  await protect([code]);
  await page.getByLabel('รหัส MFA', { exact: true }).fill(code);
  await page.getByRole('button', { name: 'ยืนยันและเข้าสู่ระบบ', exact: true }).click();
  await expect(page).toHaveURL(/\.pages\.dev\/$/, { timeout: 30000 });
  await page.goto('/admin/settings');
  await expect(page.getByTestId('access-denied')).toHaveCount(0);
  await expect(page.locator('h1').first()).toBeVisible();
});
