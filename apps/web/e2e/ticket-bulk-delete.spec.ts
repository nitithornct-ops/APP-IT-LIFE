import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';
import { installTicketUxFixture, ticket } from './helpers/ticketUxFixture';

const rows = [1, 2, 3].map(index => ({
  ...ticket,
  id: `11111111-1111-4111-8111-${String(index).padStart(12, '0')}`,
  ticket_no: `BULK-00${index}`,
  title: `ใบงานทดสอบลบหลายรายการ ${index}`,
}));
const reason = 'ใบงานทดสอบที่แจ้งซ้ำ';

async function installBulkFixture(page: Page, canDelete: boolean, partial = false) {
  await installTicketUxFixture(page);
  const deleted = new Set<string>();
  const requests: Array<{ id: string; body: unknown }> = [];
  let rejectOne = partial;
  await page.route('**/api/v1/auth/me', route => route.fulfill({ json: { success: true, data: {
    profile: { id: 'staff-1', full_name: 'ผู้ทดสอบระบบ', status: 'active', onboarding_completed_at: '2026-11-01T00:00:00Z' },
    roles: [], permissions: ['ticket.view', 'ticket.view_all', 'ticket.assign', ...(canDelete ? ['ticket.close'] : [])],
  } } }));
  await page.route(/\/api\/v1\/tickets(?:\?.*)?$/, route => {
    const items = rows.filter(row => !deleted.has(row.id));
    return route.fulfill({ json: { success: true, data: { items, pagination: { page: 1, pageSize: 10, totalItems: items.length, totalPages: 1 } } } });
  });
  await page.route('**/api/v1/record-deletions/tickets/*', route => {
    const id = new URL(route.request().url()).pathname.split('/').at(-1)!;
    expect(route.request().method()).toBe('DELETE');
    requests.push({ id, body: route.request().postDataJSON() });
    if (rejectOne && id === rows[1].id) {
      rejectOne = false;
      return route.fulfill({ status: 409, json: { success: false, error: { code: 'RECORD_DELETE_FAILED', message: 'ใบงานนี้มีข้อมูลอ้างอิงอยู่' } } });
    }
    deleted.add(id);
    return route.fulfill({ json: { success: true, data: { id, resource: 'tickets', mode: 'soft' } } });
  });
  return requests;
}

async function requestDeletion(page: Page, count: number) {
  await page.getByRole('button', { name: 'ดำเนินการกับที่เลือก', exact: true }).click();
  await page.getByRole('button', { name: 'ลบรายการที่เลือก', exact: true }).click();
  const submit = page.getByRole('button', { name: `ลบ ${count} ใบงาน`, exact: true });
  await expect(submit).toBeDisabled();
  await page.getByRole('textbox', { name: 'เหตุผลการลบ', exact: true }).fill(reason);
  await page.getByRole('dialog', { name: `ดำเนินการ ${count} ใบงาน`, exact: true }).screenshot({ path: test.info().outputPath(`bulk-delete-form-${count}.png`) });
  await submit.click();
  return page.getByRole('dialog', { name: `ยืนยันลบ ${count} ใบงานที่เลือก`, exact: true });
}

for (const width of [390, 1440]) {
  for (const partial of [false, true]) {
    test(`bulk ticket deletion ${partial ? 'retains failed selections for retry' : 'requires confirmation and refreshes the list'} at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const requests = await installBulkFixture(page, true, partial);
      await page.goto('/tickets?scope=all');
      for (const row of rows) await page.getByRole('checkbox', { name: `เลือกรายการ ${row.id}`, exact: true }).check();
      const confirmation = await requestDeletion(page, 3);
      await expect(confirmation).toBeVisible();
      expect(requests).toHaveLength(0);
      await page.screenshot({ path: testInfo.outputPath(`confirm-delete-${width}.png`), fullPage: true });
      if (!partial) {
        await confirmation.getByRole('button', { name: 'ยกเลิก', exact: true }).click();
        expect(requests).toHaveLength(0);
        await expect(page.getByRole('textbox', { name: 'เหตุผลการลบ', exact: true })).toHaveValue(reason);
        await page.getByRole('button', { name: 'ลบ 3 ใบงาน', exact: true }).click();
      }
      await page.getByRole('button', { name: 'ยืนยันลบ 3 ใบงาน', exact: true }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page.getByText(partial ? /สำเร็จ 2 ใบงาน.*ไม่สำเร็จ 1 ใบงาน/ : 'สำเร็จ 3 ใบงาน', { exact: !partial })).toBeVisible();
      expect(requests.map(request => request.id)).toEqual(rows.map(row => row.id));
      for (const request of requests) expect(request.body).toEqual({ reason });
      if (partial) {
        await expect(page.getByText(/BULK-002: ใบงานนี้มีข้อมูลอ้างอิงอยู่/)).toBeVisible();
        await expect(page.locator('tr[data-row-id]')).toHaveCount(1);
        await expect(page.getByRole('checkbox', { name: `เลือกรายการ ${rows[1].id}`, exact: true })).toBeChecked();
        const retry = await requestDeletion(page, 1);
        await retry.getByRole('button', { name: 'ยืนยันลบ 1 ใบงาน', exact: true }).click();
        await expect(page.getByText('สำเร็จ 1 ใบงาน', { exact: true })).toBeVisible();
        expect(requests.map(request => request.id)).toEqual([...rows.map(row => row.id), rows[1].id]);
      }
      await expect(page.locator('tr[data-row-id]')).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    });
  }

  test(`bulk ticket deletion stays unavailable without deletion permission at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const requests = await installBulkFixture(page, false);
    await page.goto('/tickets?scope=all');
    await page.getByRole('checkbox', { name: `เลือกรายการ ${rows[0].id}`, exact: true }).check();
    await page.getByRole('button', { name: 'ดำเนินการกับที่เลือก', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'ดำเนินการ 1 ใบงาน', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'ลบรายการที่เลือก', exact: true })).toHaveCount(0);
    expect(requests).toHaveLength(0);
  });
}
