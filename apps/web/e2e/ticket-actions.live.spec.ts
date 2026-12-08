import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { installLiveSession, liveSupabaseConfig } from './helpers/liveAuth';

test.skip(process.env.LIVE_TICKET_ACTIONS_E2E !== '1', 'Live Ticket action E2E is opt-in');
test.describe.configure({ mode: 'serial' });

const runId = Date.now();
const fixtureTitle = `E2E Ticket actions ${runId}`;
const adminEmail = `codex-ticket-actions-${runId}@example.com`;
const adminPassword = `TicketActions21!${runId}Aa`;
let service: SupabaseClient;
let ticketId = '';
let ticketNo = '';
let adminUserId = '';

test.beforeAll(async () => {
  const { supabaseUrl, serviceRoleKey } = liveSupabaseConfig();
  service = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const { data: adminUser, error: adminError } = await service.auth.admin.createUser({
    email: adminEmail,
    password: adminPassword,
    email_confirm: true,
    user_metadata: { full_name: 'Ticket Actions E2E Admin' },
  });
  if (adminError || !adminUser.user) throw adminError ?? new Error('Could not create Ticket actions admin');
  adminUserId = adminUser.user.id;
  const { data: adminRole, error: adminRoleError } = await service.from('roles').select('id').eq('key', 'it_admin').single();
  if (adminRoleError || !adminRole) throw adminRoleError ?? new Error('Could not find it_admin role');
  const { error: assignmentError } = await service.from('user_roles').insert({ user_id: adminUserId, role_id: adminRole.id });
  if (assignmentError) throw assignmentError;

  const { data: category, error: categoryError } = await service
    .from('ticket_categories')
    .select('id')
    .eq('status', 'active')
    .limit(1)
    .single();
  if (categoryError) throw categoryError;

  const trackingHash = createHash('sha256').update(`ticket-actions-${runId}`).digest('hex');
  const { data: ticket, error: ticketError } = await service
    .from('tickets')
    .insert({
      title: fixtureTitle,
      description: 'ข้อมูลทดสอบสำหรับเปิดแผงดำเนินการ Ticket',
      category_id: category.id,
      priority: 'ปานกลาง',
      status: 'กำลังดำเนินการ',
      source_channel: 'guest',
      guest_name: 'E2E Ticket Actions',
      public_tracking_token_hash: trackingHash,
      privacy_consent_confirmed: true,
      privacy_notice_version: 'e2e-ticket-actions',
      privacy_consent_at: new Date().toISOString(),
      privacy_consent_channel: 'PUBLIC_TICKET_WEB',
      privacy_consent_text: 'E2E consent for Ticket action verification',
    })
    .select('id, ticket_no')
    .single();
  if (ticketError || !ticket) throw ticketError ?? new Error('Could not create Ticket actions fixture');
  ticketId = ticket.id;
  ticketNo = ticket.ticket_no;
});

test.afterAll(async () => {
  if (service && ticketId) await service.from('tickets').delete().eq('id', ticketId);
  if (service && adminUserId) {
    await service.from('profiles').update({ status: 'inactive' }).eq('id', adminUserId);
    await service.from('user_roles').delete().eq('user_id', adminUserId);
    await service.auth.admin.deleteUser(adminUserId);
  }
});

async function login(page: Page) {
  await installLiveSession(page, adminEmail);
  await expect(page).toHaveURL(/\/$/, { timeout: 20_000 });
}

test('opens the shared work panel from the Ticket list and explains final statuses', async ({ page }) => {
  await login(page);

  await page.goto('/tickets?scope=all');
  await expect(page.getByRole('heading', { name: 'แจ้งซ่อม / Help Desk', exact: true })).toBeVisible({ timeout: 20_000 });

  const row = page.locator('tr', { hasText: ticketNo });
  await row.getByRole('button', { name: `เพิ่มเติม ${ticketNo}`, exact: true }).click();
  const actions = page.getByRole('group', { name: `เพิ่มเติมสำหรับ ${ticketNo}`, exact: true });
  await expect(actions).toBeVisible();
  const workAction = actions.getByRole('link', { name: `ดำเนินการ ${ticketNo}`, exact: true });
  await expect(workAction).toBeVisible();
  await workAction.click();

  await expect(page).toHaveURL(/\/tickets\/[^/?#]+\?action=edit#ticket-work-panel$/);
  const panel = page.getByTestId('ticket-work-panel');
  await expect(panel).toBeVisible();
  await expect(panel.getByText('ดำเนินการ / แก้ไข Ticket', { exact: true })).toBeVisible();

  const status = panel.getByLabel('สถานะ', { exact: true });
  await expect(status.locator('option', { hasText: 'ซ่อมเสร็จ (รอยืนยัน)' })).toHaveCount(1);
  await expect(status.locator('option', { hasText: 'ปิดงานแล้ว' })).toHaveCount(0);
  await status.selectOption('เสร็จสิ้น');
  await expect(panel.getByText(/ผู้แจ้งประเมิน ตรวจรับ และลงลายเซ็นเพื่อปิดงาน/)).toBeVisible();
  await page.screenshot({ path: resolve(process.cwd(), '../../test-results/ticket-actions-fixed.png'), fullPage: true });
});

test('sorts the Ticket list by SLA due date and keeps the sort across pages', async ({ page }) => {
  await login(page);

  await page.goto('/tickets?scope=all');
  await expect(page.getByRole('heading', { name: 'แจ้งซ่อม / Help Desk', exact: true })).toBeVisible({ timeout: 20_000 });

  const slaHeader = page.getByRole('columnheader', { name: /สถานะ\/SLA/ });
  await expect(slaHeader).toHaveAttribute('aria-sort', 'none');

  const sortButton = page.getByRole('button', { name: /เรียงตามวันครบกำหนด SLA/ });
  const ascendingRequest = page.waitForResponse((response) =>
    response.url().includes('/api/v1/tickets?') && response.url().includes('sort=due_at') && response.url().includes('order=asc'));
  await sortButton.click();
  await ascendingRequest;
  await expect(slaHeader).toHaveAttribute('aria-sort', 'ascending');

  // ข้ามไปหน้าถัดไปแล้วการเรียงต้องยังอยู่ ทั้งใน request และใน aria-sort
  const nextPage = page.getByRole('button', { name: 'หน้าถัดไป', exact: true });
  if (await nextPage.isEnabled()) {
    const pagedRequest = page.waitForResponse((response) =>
      response.url().includes('/api/v1/tickets?') && response.url().includes('sort=due_at') && response.url().includes('page=2'));
    await nextPage.click();
    await pagedRequest;
    await expect(slaHeader).toHaveAttribute('aria-sort', 'ascending');
  }

  const descendingRequest = page.waitForResponse((response) =>
    response.url().includes('/api/v1/tickets?') && response.url().includes('order=desc'));
  await sortButton.click();
  await descendingRequest;
  await expect(slaHeader).toHaveAttribute('aria-sort', 'descending');

  await page.screenshot({ path: resolve(process.cwd(), '../../test-results/ticket-sort-sla.png'), fullPage: true });
});

test('keeps the Ticket list filter and sort in the URL across reload and browser back', async ({ page }) => {
  await login(page);

  await page.goto('/tickets?scope=all');
  await expect(page.getByRole('heading', { name: 'แจ้งซ่อม / Help Desk', exact: true })).toBeVisible({ timeout: 20_000 });

  // เรียงก่อนกรอง เพราะเมื่อกรองแคบลงแล้วอาจไม่เหลือแถวในสภาพแวดล้อมจริง และหัวตารางจะหายไปพร้อมกับปุ่มเรียง
  await page.getByRole('button', { name: /เรียงตามวันครบกำหนด SLA/ }).click();
  await expect(page).toHaveURL(/[?&]sort=due_at/);
  await expect(page).toHaveURL(/[?&]order=asc/);
  // ตรวจว่าหน้าจอสะท้อนการเรียงแล้วจริง ไม่ใช่แค่ URL เปลี่ยน
  await expect(page.getByRole('columnheader', { name: /สถานะ\/SLA/ })).toHaveAttribute('aria-sort', 'ascending');

  const priorityFilter = page.getByLabel('กรองตามความเร่งด่วน', { exact: true });
  await priorityFilter.selectOption('วิกฤต');
  await expect(page).toHaveURL(/[?&]priority=/);
  await expect(page).toHaveURL(/[?&]sort=due_at/);

  // refresh แล้วค่าต้องคงเดิม — สถานะอยู่ใน URL ไม่ใช่ใน memory
  const sharedUrl = page.url();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'แจ้งซ่อม / Help Desk', exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(priorityFilter).toHaveValue('วิกฤต');
  expect(page.url()).toBe(sharedUrl);

  // ปุ่ม Back ต้องย้อนตัวกรองออกก่อน แล้วค่อยย้อนการเรียง
  await page.goBack();
  await expect(priorityFilter).toHaveValue('');
  await expect(page).toHaveURL(/[?&]sort=due_at/);
  // พอตัวกรองหลุดออก ตารางกลับมามีแถว การเรียงที่อ่านจาก URL ต้องยังอยู่
  await expect(page.getByRole('columnheader', { name: /สถานะ\/SLA/ })).toHaveAttribute('aria-sort', 'ascending');

  await page.goBack();
  await expect(page).not.toHaveURL(/[?&]sort=due_at/);

  await page.screenshot({ path: resolve(process.cwd(), '../../test-results/ticket-url-state.png'), fullPage: true });
});

test('selects tickets and reports bulk results per ticket', async ({ page }) => {
  await login(page);

  await page.goto('/tickets?scope=all');
  await expect(page.getByRole('heading', { name: 'แจ้งซ่อม / Help Desk', exact: true })).toBeVisible({ timeout: 20_000 });

  const selectAll = page.getByRole('checkbox', { name: 'เลือกทุกรายการในหน้านี้', exact: true });
  await expect(selectAll).toBeVisible();
  await selectAll.check();

  const summary = page.getByRole('status').filter({ hasText: 'เลือก' }).first();
  await expect(summary).toBeVisible();

  await page.getByRole('button', { name: 'ดำเนินการกับที่เลือก', exact: true }).click();
  await expect(page.getByRole('heading', { name: /ดำเนินการ \d+ ใบงาน/ })).toBeVisible();

  // เปลี่ยนสถานะทีละหลายใบต้องเลือกได้เฉพาะสถานะระหว่างทำงานเท่านั้น
  await page.getByRole('button', { name: 'เปลี่ยนสถานะ', exact: true }).click();
  const statusSelect = page.getByLabel('สถานะใหม่', { exact: true });
  await expect(statusSelect.locator('option')).not.toHaveCount(0);
  await expect(statusSelect.locator('option', { hasText: 'ปิดงานแล้ว' })).toHaveCount(0);

  const bulkResponse = page.waitForResponse((response) =>
    response.url().includes('/api/v1/tickets/bulk') && response.request().method() === 'PATCH');
  await page.getByRole('button', { name: 'ดำเนินการ', exact: true }).click();
  const result = await bulkResponse;
  const payload = await result.json();
  expect(Array.isArray(payload.data.succeeded)).toBe(true);
  expect(Array.isArray(payload.data.failed)).toBe(true);

  await page.screenshot({ path: resolve(process.cwd(), '../../test-results/ticket-bulk-result.png'), fullPage: true });
});
