import { expect } from '@playwright/test';
import { test } from './fixtures';
import { installTicketUxFixture } from './helpers/ticketUxFixture';

for (const width of [390, 1440]) {
  test(`requests a new server page for personal work at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await installTicketUxFixture(page);
    await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: { success: true, data: {
      profile: { id: 'staff-1', full_name: 'IT', status: 'active' }, roles: [], permissions: ['dashboard.view'],
    } } }));
    await page.route('**/api/v1/dashboard/my-work/page?*', (route) => {
      const pageNumber = Number(new URL(route.request().url()).searchParams.get('page'));
      return route.fulfill({ json: { success: true, data: {
        items: [{ id: `work-${pageNumber}`, kind: 'ticket', source: 'Ticket', title: `Server work page ${pageNumber}`, status: 'ใหม่', priority: 'ต่ำ', dueAt: null,
          riskScore: 4, slaState: 'none', slaRemainingSeconds: null, isOverdue: false, snoozedUntil: null, path: '/tickets', action: 'ดำเนินการ' }],
        snoozedItems: [], teamQueue: [], savedViews: [], sourceOptions: ['Ticket'], todayItems: [], delegatedItems: [],
        summary: { total: 5001, overdue: 0, approvals: 0, assigned: 5001, snoozed: 0, teamQueue: 0 },
        pagination: { page: pageNumber, pageSize: 20, total: 5001, teamPage: 1, teamPageSize: 6, snoozedPage: 1, snoozedPageSize: 25 },
      } } });
    });
    await page.goto('/my-work');
    await expect(page.getByText('Server work page 1', { exact: true }).filter({ visible: true })).toBeVisible();
    await page.getByRole('button', { name: 'หน้าถัดไป', exact: true }).first().click();
    await expect(page.getByText('Server work page 2', { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(page.locator('tbody tr')).toHaveCount(1);
    await expect(page.locator('td[data-label="ลำดับ"]')).toHaveText('21');
  });
  test(`pages reports and governance using complete server totals at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await installTicketUxFixture(page);
    await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: { success: true, data: {
      profile: { id: 'staff-1', full_name: 'IT', status: 'active' }, roles: [], permissions: ['report.view','ticket.view','governance_document.view'],
    } } }));
    const definition = { key: 'service-desk', label: 'Service Desk', description: 'Server-paged report', sourcePermissions: ['ticket.view'], sortOrder: 1 };
    await page.route('**/api/v1/reports/options', (route) => route.fulfill({ json: { success: true, data: { departments: [], owners: [] } } }));
    await page.route('**/api/v1/reports?*', (route) => route.fulfill({ json: { success: true, data: { definitions: [definition], metrics: [], alerts: [] } } }));
    await page.route('**/api/v1/reports/service-desk/page?*', (route) => {
      const url = new URL(route.request().url());
      const pageNumber = Number(url.searchParams.get('page'));
      const search = url.searchParams.get('search');
      const title = search ? 'Old searchable ticket' : `Report page ${pageNumber}`;
      return route.fulfill({ json: { success: true, data: {
        definition, metrics: [{ label: 'Ticket ทั้งหมด', value: 5001, tone: 'primary' }], alerts: [], breakdowns: [], trend: [], columns: [{ key: 'title', label: 'รายการ' }],
        rows: [{ id: 'ticket-page', title }], totalRows: 5001, generatedAt: '2026-11-02T00:00:00Z', pagination: { page: pageNumber, pageSize: 25, total: search ? 1 : 5001 },
      } } });
    });
    await page.goto('/reports');
    await expect(page.getByText('Report page 1', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'หน้าถัดไป', exact: true }).click();
    await expect(page.getByText('Report page 2', { exact: true })).toBeVisible();
    await page.getByPlaceholder('ค้นหาในรายงาน...').fill('Old');
    await expect(page.getByText('Old searchable ticket', { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`report-paging-${width}.png`), fullPage: true });
    await page.route('**/api/v1/governance/documents?*', (route) => {
      const pageNumber = Number(new URL(route.request().url()).searchParams.get('page'));
      return route.fulfill({ json: { success: true, data: {
        domain: 'documents', metrics: [{ label: 'รายการทั้งหมด', value: 5001 }], records: [{ id: `doc-${pageNumber}`, entity: 'documents', code: `DOC-${pageNumber}`, title: `Document page ${pageNumber}`, status: 'ใช้งาน', details: [], actions: [] }],
        pagination: { page: pageNumber, pageSize: 25, total: 5001 }, canManage: false, canAct: false,
      } } });
    });
    await page.goto('/governance');
    await expect(page.getByText('Document page 1', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'หน้าถัดไป', exact: true }).click();
    await expect(page.getByText('Document page 2', { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`governance-paging-${width}.png`), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
