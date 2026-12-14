import { expect } from '@playwright/test';
import { test } from './fixtures';
import { installTicketUxFixture } from './helpers/ticketUxFixture';
import { serviceCatalog, serviceDetail } from './helpers/serviceRequestData';

for (const width of [390, 1440]) {
  test(`service requests retain answers, page old work and enforce controls at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await installTicketUxFixture(page);
    const submissions: Record<string, unknown>[] = [];
    const rows = Array.from({ length: 145 }, (_, index) => ({
      ...serviceDetail, id: `service-${index + 1}`, summary: `คำขอหมายเลข ${index + 1}`,
      requester_id: index < 120 ? 'staff-1' : 'requester-1',
      status: index < 105 ? 'กำลังดำเนินการ' : 'ปิดงาน',
      priority: index % 2 ? 'สูง' : 'ปานกลาง', due_at: '2030-01-01T00:00:00Z',
    }));
    await page.route('**/api/v1/**', async route => {
      const url = new URL(route.request().url());
      const path = url.pathname.replace('/api/v1', '');
      let data: unknown;
      if (path === '/auth/me') data = {
        profile: { id: 'staff-1', full_name: 'เจ้าหน้าที่ IT', status: 'active', onboarding_completed_at: '2026-11-25T00:00:00Z' },
        roles: [], permissions: ['service_request.view', 'service_request.create', 'service_request.update', 'service_request.assign', 'service_request.close', 'service_catalog.manage'],
      };
      else if (path === '/service-requests/summary') data = { visibleTotal: 145, mineTotal: 120, openMine: 105, pendingApproval: 0, actionTotal: 105, overdue: 0, availableCatalog: 125 };
      else if (path === '/service-catalog/categories') data = ['ระบบงาน'];
      else if (path === '/service-catalog') {
        const pageNumber = Number(url.searchParams.get('page') ?? 1);
        const pageSize = Number(url.searchParams.get('pageSize') ?? 20);
        data = { items: Array.from({ length: Math.min(pageSize, 125 - (pageNumber - 1) * pageSize) }, (_, index) => ({
          ...serviceCatalog, id: index === 0 ? serviceCatalog.id : `catalog-${pageNumber}-${index}`,
          service_code: index === 0 ? 'SR-ERP' : `SR-${pageNumber}-${index}`,
        })), pagination: { page: pageNumber, pageSize, totalItems: 125, totalPages: Math.ceil(125 / pageSize) } };
      } else if (path === '/service-requests/assignable-staff') data = [{ id: 'staff-1', full_name: 'เจ้าหน้าที่ IT' }];
      else if (path === '/service-requests' && route.request().method() === 'POST') {
        submissions.push(route.request().postDataJSON());
        data = { id: serviceDetail.id };
      } else if (path === '/service-requests') {
        const pageNumber = Number(url.searchParams.get('page') ?? 1);
        const pageSize = Number(url.searchParams.get('pageSize') ?? 20);
        const filtered = rows.filter((row) => (!url.searchParams.get('priority') || row.priority === url.searchParams.get('priority'))
          && (!url.searchParams.get('status') || row.status === url.searchParams.get('status'))
          && (url.searchParams.get('scope') !== 'mine' || row.requester_id === 'staff-1')
          && (url.searchParams.get('scope') !== 'action' || row.status !== 'ปิดงาน'));
        data = { items: filtered.slice((pageNumber - 1) * pageSize, pageNumber * pageSize), pagination: { page: pageNumber, pageSize, totalItems: filtered.length, totalPages: Math.ceil(filtered.length / pageSize) } };
      } else if (path === `/service-requests/${serviceDetail.id}`) data = {
        ...serviceDetail, status: 'ปิดงาน', completed_at: '2026-11-25T02:00:00Z', fulfillment_notes: 'เปิดสิทธิ์ใช้งานเรียบร้อย',
      };
      else return route.fallback();
      await route.fulfill({ json: { success: true, data } });
    });

    await page.goto('/service-requests?tab=all&page=6');
    await expect(page.getByText('คำขอหมายเลข 101', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'คำขอทั้งหมด (145)' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'คิวดำเนินการ (105)' })).toBeVisible();
    await page.getByRole('button', { name: 'หน้าถัดไป', exact: true }).click();
    await expect(page.getByText('คำขอหมายเลข 121', { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`requests-page-${width}.png`), fullPage: true });
    await page.getByRole('combobox', { name: 'กรองความเร่งด่วน' }).selectOption('สูง');
    await expect(page).not.toHaveURL(/page=7/);
    await expect(page.getByText('คำขอหมายเลข 2', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'รายการบริการ (125)' }).click();
    await page.getByRole('article').filter({ hasText: 'SR-ERP' }).getByRole('button', { name: 'ขอรับบริการ', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'ขอรับบริการ: ขอใช้ระบบ ERP' });
    await dialog.getByRole('button', { name: 'ยื่นคำขอ', exact: true }).click();
    await expect(dialog.getByText('จำนวนที่ขอ: กรุณากรอกข้อมูล', { exact: true })).toBeVisible();
    await expect(dialog.getByLabel('จำนวนที่ขอ')).toBeFocused();
    expect(submissions).toHaveLength(0);
    await dialog.getByLabel('จำนวนที่ขอ').fill('0');
    await dialog.getByLabel('ระบบที่ขอ').selectOption('ERP');
    await dialog.getByLabel('รับทราบเงื่อนไข').check();
    await page.screenshot({ path: testInfo.outputPath(`request-form-${width}.png`), fullPage: true });
    await dialog.getByRole('button', { name: 'ยื่นคำขอ', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    expect(submissions[0]).toMatchObject({ answers: { quantity: 0, system: 'ERP', consent: true } });

    await page.goto(`/service-requests/${serviceDetail.id}`);
    await expect(page.getByText('ข้อมูลจากแบบฟอร์มคำขอ', { exact: true })).toBeVisible();
    await expect(page.getByText('จำนวนที่ขอ', { exact: true })).toBeVisible();
    await expect(page.getByText('หยุดนับ SLA แล้ว', { exact: true })).toBeVisible();
    await expect(page.getByRole('combobox', { name: /สถานะ Checklist/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'อัปโหลด', exact: true })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath(`request-detail-${width}.png`), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
