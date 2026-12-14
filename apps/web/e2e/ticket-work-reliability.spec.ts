import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';
import { installTicketUxFixture, ticket } from './helpers/ticketUxFixture';

const staff = [{ id: 'staff-1', full_name: 'เจ้าหน้าที่หนึ่ง', email: '' }, { id: 'staff-2', full_name: 'เจ้าหน้าที่สอง', email: '' }];
const queueSummary = { unassigned: 3, nearSla: 1, overdue: 2, waitingFollowUp: 0, awaitingAcceptance: 1, paused: 0 };
const success = (data: unknown) => ({ success: true, data });
const failure = { success: false, error: { code: 'TEMPORARY_FAILURE', message: 'การเชื่อมต่อขัดข้องชั่วคราว' } };
async function expectPageFits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
}

test.beforeEach(async ({ page }) => {
  await installTicketUxFixture(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/v1/tickets/assignable-staff', route => route.fulfill({ json: success(staff) }));
});

for (const width of [390, 1440]) {
  test.describe(`Ticket work reliability at ${width}px`, () => {
    // Thai appointment fields must also work on a device configured to another timezone.
    test.use({ viewport: { width, height: 900 }, timezoneId: 'UTC' });

    test('keeps a draft through reassignment and completion by another person', async ({ page }, testInfo) => {
      await page.clock.install();
      let current = { ...ticket };
      await page.route('**/api/v1/tickets/ticket-1', route => route.fulfill({ json: success(current) }));
      await page.goto('/tickets/ticket-1');
      const panel = page.getByTestId('ticket-work-panel');
      await panel.getByLabel('บันทึกเพิ่มเติม').fill('บันทึกที่กำลังตรวจสอบและยังไม่ได้ส่ง');
      await panel.getByLabel('เวลาที่ใช้ (นาที)').fill('30');
      current = { ...current, assignee_id: 'staff-2' };
      await page.clock.fastForward(16_000);
      await expect(panel.getByLabel('ผู้รับผิดชอบ', { exact: true })).toHaveValue('staff-2');
      await expect(panel.getByLabel('บันทึกเพิ่มเติม')).toHaveValue('บันทึกที่กำลังตรวจสอบและยังไม่ได้ส่ง');
      await expect(panel.getByLabel('เวลาที่ใช้ (นาที)')).toHaveValue('30');
      await expect(panel.getByRole('status')).toContainText('มีข้อมูลใหม่จากระบบ');
      current = { ...current, status: 'ปิดงาน' };
      await page.clock.fastForward(16_000);
      await expect(panel.getByRole('button', { name: 'บันทึก', exact: true })).toBeDisabled();
      await expect(panel.getByLabel('บันทึกเพิ่มเติม')).toHaveValue('บันทึกที่กำลังตรวจสอบและยังไม่ได้ส่ง');
      await expectPageFits(page);
      await panel.screenshot({ path: testInfo.outputPath(`ticket-draft-${width}.png`) });
    });

    test('saves an unassignment and the exact Thai follow-up time through a reload', async ({ page }, testInfo) => {
      let body: Record<string, unknown> | undefined;
      let current: Omit<typeof ticket, 'assignee_id'> & { assignee_id: string | null; waiting_reason: string; waiting_owner_id: string; waiting_follow_up_at: string } = { ...ticket, status: 'รออะไหล่', waiting_reason: 'รออะไหล่ใหม่', waiting_owner_id: 'staff-1', waiting_follow_up_at: '2026-11-26T02:00:00Z' };
      await page.route('**/api/v1/tickets/ticket-1', async route => {
        if (route.request().method() === 'PATCH') {
          body = route.request().postDataJSON();
          current = { ...current, assignee_id: typeof body!.assigneeId === 'string' ? body!.assigneeId : null, waiting_follow_up_at: String(body!.waitingFollowUpAt) };
        }
        await route.fulfill({ json: success(current) });
      });
      await page.goto('/tickets/ticket-1');
      const panel = page.getByTestId('ticket-work-panel');
      await expect(panel.getByLabel(/วันติดตาม \(เวลาไทย\)/)).toHaveValue('2026-11-26T09:00');
      await panel.getByLabel(/วันติดตาม \(เวลาไทย\)/).fill('2026-11-27T10:00');
      await panel.getByLabel('ผู้รับผิดชอบ', { exact: true }).selectOption('');
      await panel.getByRole('button', { name: 'บันทึก', exact: true }).click();
      await expect.poll(() => body).toMatchObject({ assigneeId: null, waitingFollowUpAt: '2026-11-27T03:00:00.000Z' });
      await page.reload();
      await expect(panel.getByLabel(/วันติดตาม \(เวลาไทย\)/)).toHaveValue('2026-11-27T10:00');
      await expect(panel.getByLabel('ผู้รับผิดชอบ', { exact: true })).toHaveValue('');
      await expectPageFits(page);
      await panel.screenshot({ path: testInfo.outputPath(`ticket-follow-up-${width}.png`) });
    });

    test('requires an explicit person or return-to-team action for bulk assignment', async ({ page }, testInfo) => {
      let releaseStaff!: () => void;
      const staffReady = new Promise<void>(resolve => { releaseStaff = resolve; });
      const bodies: Array<Record<string, unknown>> = [];
      await page.route('**/api/v1/tickets/assignable-staff', async route => {
        await staffReady;
        await route.fulfill({ json: success(staff) });
      });
      await page.route('**/api/v1/tickets/bulk', async route => {
        bodies.push(route.request().postDataJSON());
        await route.fulfill({ json: success({ succeeded: [{ id: ticket.id }], failed: [] }) });
      });
      await page.goto('/tickets');
      await page.getByRole('checkbox', { name: `เลือกรายการ ${ticket.id}`, exact: true }).check();
      await page.getByRole('button', { name: 'ดำเนินการกับที่เลือก', exact: true }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('button', { name: 'ดำเนินการ', exact: true })).toBeDisabled();
      await expect(dialog.getByLabel('ผู้รับผิดชอบ', { exact: true })).toBeDisabled();
      releaseStaff();
      await expect(dialog.getByLabel('ผู้รับผิดชอบ', { exact: true })).toBeEnabled();
      await expect(dialog.getByRole('button', { name: 'ดำเนินการ', exact: true })).toBeDisabled();
      await dialog.getByLabel('ผู้รับผิดชอบ', { exact: true }).selectOption('staff-2');
      await dialog.getByRole('button', { name: 'ดำเนินการ', exact: true }).click();
      await expect.poll(() => bodies[0]).toMatchObject({ assigneeId: 'staff-2' });
      await expect(dialog).toBeHidden();
      await page.getByRole('checkbox', { name: `เลือกรายการ ${ticket.id}`, exact: true }).check();
      await page.getByRole('button', { name: 'ดำเนินการกับที่เลือก', exact: true }).click();
      await dialog.getByRole('button', { name: 'นำกลับเข้าคิวทีม', exact: true }).click();
      expect((await dialog.getByRole('button', { name: 'นำกลับเข้าคิวทีม', exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expect(dialog.getByText(/นำผู้รับผิดชอบออกจาก 1 ใบงาน/)).toBeVisible();
      await expectPageFits(page);
      await dialog.screenshot({ path: testInfo.outputPath(`ticket-bulk-${width}.png`) });
      await dialog.getByRole('button', { name: 'ดำเนินการ', exact: true }).click();
      await expect.poll(() => bodies[1]).toMatchObject({ assigneeId: null });
    });

    test('corrects an expired page while preserving the filters and sort', async ({ page }) => {
      await page.route(/\/api\/v1\/tickets(?:\?.*)?$/, route => {
        const params = new URL(route.request().url()).searchParams;
        const requestedPage = Number(params.get('page') || 1);
        return route.fulfill({ json: success({ items: requestedPage > 1 ? [] : [ticket], pagination: { page: requestedPage, pageSize: 10, totalItems: 10, totalPages: 1 } }) });
      });
      await page.goto('/tickets?scope=all&page=2&status=ใหม่&sort=due_at&order=asc');
      await expect(page.getByRole('link', { name: ticket.title, exact: true })).toBeVisible();
      const params = new URL(page.url()).searchParams;
      expect(params.has('page')).toBe(false);
      expect(params.get('status')).toBe('ใหม่');
      expect(params.get('sort')).toBe('due_at');
      expect(params.get('order')).toBe('asc');
      await expect(page.getByText('หน้า 1 / 1', { exact: true })).toBeVisible();
      await expect(page.getByText('ไม่พบรายการแจ้งซ่อม', { exact: true })).toBeHidden();
    });
  });
}

test('refreshes queue totals and SLA warnings while open and supports manual refresh', async ({ page }) => {
  const now = new Date('2026-11-25T02:00:00Z');
  await page.clock.install({ time: now });
  let reads = 0;
  await page.route('**/api/v1/tickets/queue-summary', route => {
    reads++;
    return route.fulfill({ json: success({ ...queueSummary, overdue: reads === 1 ? 0 : 1 }) });
  });
  await page.route(/\/api\/v1\/tickets(?:\?.*)?$/, route => route.fulfill({ json: success({ items: [{ ...ticket, due_at: new Date(now.getTime() + 45_000).toISOString() }], pagination: { page: 1, pageSize: 10, totalItems: 1, totalPages: 1 } }) }));
  await page.goto('/tickets?scope=all&status=กำลังดำเนินการ');
  const card = page.getByLabel('เลือกคิวงาน').getByRole('button', { name: /^เกิน SLA:/ });
  await expect(card).toContainText('0');
  await expect(page.getByText('เหลือ 1 นาที', { exact: true })).toBeVisible();
  await page.clock.fastForward(60_100);
  await expect.poll(() => reads).toBeGreaterThan(1);
  await expect(card).toContainText('1');
  await expect(page.getByText('เกินกำหนด 1 นาที', { exact: true })).toBeVisible();
  await expect(page.getByText(/อัปเดตล่าสุด.*เวลาไทย/)).toBeVisible();
  const beforeManual = reads;
  await page.getByRole('button', { name: 'รีเฟรช Ticket', exact: true }).click();
  await expect.poll(() => reads).toBeGreaterThan(beforeManual);
  expect(new URL(page.url()).searchParams.get('status')).toBe('กำลังดำเนินการ');
});

test('shows summary errors and recovers with retry without losing list filters', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 900 });
  let failing = true;
  await page.route('**/api/v1/tickets/queue-summary', route => route.fulfill(failing ? { status: 503, json: failure } : { json: success(queueSummary) }));
  await page.goto('/tickets?scope=all&priority=สูง');
  const error = page.getByRole('alert').filter({ hasText: 'โหลดสรุปคิวงานไม่สำเร็จ' });
  await expect(error).toBeVisible({ timeout: 15_000 });
  await expectPageFits(page);
  await page.screenshot({ path: testInfo.outputPath('ticket-summary-error-390.png') });
  failing = false;
  await page.getByRole('button', { name: 'ลองใหม่', exact: true }).click();
  await expect(error).toBeHidden();
  await expect(page.getByLabel('เลือกคิวงาน').getByRole('button', { name: /^เกิน SLA:/ })).toContainText('2');
  expect(new URL(page.url()).searchParams.get('priority')).toBe('สูง');
});

test('retains the detail draft when a background refresh fails and recovers', async ({ page }) => {
  await page.clock.install();
  let failing = false; let reads = 0;
  await page.route('**/api/v1/tickets/ticket-1', route => {
    reads++;
    return route.fulfill(failing ? { status: 503, json: failure } : { json: success(ticket) });
  });
  await page.goto('/tickets/ticket-1');
  const note = page.getByTestId('ticket-work-panel').getByLabel('บันทึกเพิ่มเติม');
  await note.fill('ข้อความก่อนเครือข่ายขัดข้อง');
  failing = true;
  await page.clock.fastForward(16_000);
  for (let retry = 0; retry < 3; retry++) {
    await expect.poll(() => reads).toBeGreaterThanOrEqual(retry + 2);
    await page.clock.fastForward(2 ** retry * 1000 + 50);
  }
  await expect(page.getByRole('alert').filter({ hasText: 'อัปเดตข้อมูล Ticket ไม่สำเร็จ แสดงข้อมูลล่าสุดที่โหลดได้' })).toBeVisible();
  await expect(note).toHaveValue('ข้อความก่อนเครือข่ายขัดข้อง');
  failing = false;
  await page.getByRole('button', { name: 'ลองใหม่', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'อัปเดตข้อมูล Ticket ไม่สำเร็จ แสดงข้อมูลล่าสุดที่โหลดได้' })).toBeHidden();
  await expect(note).toHaveValue('ข้อความก่อนเครือข่ายขัดข้อง');
});
