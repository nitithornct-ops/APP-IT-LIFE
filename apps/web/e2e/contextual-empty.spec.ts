import { expect } from '@playwright/test';
import { test } from './fixtures';
import { installTicketUxFixture } from './helpers/ticketUxFixture';

for (const canCreate of [true, false]) {
  test(`empty Ticket action respects create permission (${canCreate}) and recovers filtered results`, async ({ page }) => {
    await installTicketUxFixture(page);
    await page.route('**/api/v1/auth/me', route => route.fulfill({ json: { success: true, data: {
      profile: { id: 'staff-1', full_name: 'ผู้ใช้ทดสอบ', status: 'active', onboarding_completed_at: '2026-11-16T00:00:00Z' },
      roles: [], permissions: ['ticket.view', ...(canCreate ? ['ticket.create'] : [])],
    } } }));
    await page.route(/\/api\/v1\/tickets(?:\?.*)?$/, route => route.fulfill({ json: { success: true, data: {
      items: [], pagination: { page: 1, pageSize: 20, totalItems: 0, totalPages: 1 },
    } } }));
    await page.goto('/tickets?scope=all&search=printer');
    const empty = page.getByRole('status').filter({ hasText: 'ไม่พบรายการแจ้งซ่อม' });
    await expect(empty.getByRole('button', { name: 'ล้างตัวกรองทั้งหมด', exact: true })).toBeVisible();
    await empty.getByRole('button', { name: 'ล้างตัวกรองทั้งหมด', exact: true }).click();
    await expect(page.getByPlaceholder('ค้นหาเลขที่ เรื่อง ผู้แจ้ง...')).toHaveValue('');
    await expect.poll(() => new URL(page.url()).searchParams.get('search')).toBeNull();
    await expect(empty.getByRole('link', { name: 'กลับไปหน้าหลัก' })).toHaveCount(0);
    const create = empty.getByRole('button', { name: 'แจ้งซ่อมใหม่', exact: true });
    if (canCreate) {
      await expect(create).toBeVisible();
      await create.click();
      await expect(page.getByRole('dialog', { name: 'เปิด Ticket แจ้งซ่อม', exact: true })).toBeVisible();
    } else {
      await expect(create).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'แจ้งซ่อมใหม่', exact: true })).toHaveCount(0);
    }
  });
}
