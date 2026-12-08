import { expect } from '@playwright/test';
import { test } from './fixtures';
import { installTicketUxFixture } from './helpers/ticketUxFixture';

for (const width of [390, 1440]) {
  test(`finds a deactivation candidate at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await installTicketUxFixture(page);
    await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: { success: true, data: {
      profile: { id: 'staff-1', full_name: 'IT', email: 'test@example.test', status: 'active' },
      roles: [], permissions: ['access_registry.manage'],
    } } }));
    await page.route('**/api/v1/access-registry/deactivation-candidates?*', (route) => route.fulfill({ json: { success: true, data: [
      { id: 'candidate-101', full_name: 'User 101', email: 'user101@test.local' },
    ] } }));
    await page.goto('/admin/access-registry');
    await page.getByRole('tab', { name: 'ระงับสิทธิ์', exact: true }).click();
    await page.getByLabel('ค้นหาชื่อ อีเมล ชื่อบัญชี หรือรหัสพนักงาน').fill('user101');
    await expect(page.getByRole('option', { name: 'User 101 (user101@test.local)' })).toHaveCount(1);
    await page.getByLabel('ผู้ใช้ที่พ้นสภาพ').selectOption('candidate-101');
    await expect(page.getByLabel('ผู้ใช้ที่พ้นสภาพ')).toHaveValue('candidate-101');
    await page.getByLabel('ค้นหาชื่อ อีเมล ชื่อบัญชี หรือรหัสพนักงาน').locator('xpath=ancestor::form').screenshot({ path: testInfo.outputPath(`access-registry-${width}.png`) });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });

  test(`retries campaign loading without showing a false empty state at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await installTicketUxFixture(page);
    await page.route('**/api/v1/auth/me', route => route.fulfill({ json: { success: true, data: {
      profile: { id: 'staff-1', full_name: 'IT', email: 'test@example.test', status: 'active' },
      roles: [], permissions: ['access_registry.manage'],
    } } }));
    let available = false;
    let requests = 0;
    await page.route('**/api/v1/access-registry/campaigns', route => {
      requests++;
      if (!available) return route.fulfill({ status: 400, json: { success: false, error: { code: 'VALIDATION_ERROR', message: 'ข้อมูลที่ส่งมาไม่ถูกต้อง' }, meta: { requestId: 'campaign-test' } } });
      return route.fulfill({ json: { success: true, data: [{
        id: '11111111-1111-4111-8111-111111111111', campaign_code: 'ACL-Q4', name: 'รอบทบทวนสิทธิ์ประจำไตรมาส',
        reviewer: { full_name: 'ผู้ทบทวนสิทธิ์', email: 'reviewer@example.test' }, system: null,
        due_date: '2026-12-31', status: 'open', is_overdue: false, escalation_count: 0,
        stats: { totalUsers: 2, totalEntitlements: 3, approved: 1, revoked: 0, pending: 2, completionPercentage: 33 },
      }] } });
    });
    await page.route('**/api/v1/access-registry/campaigns/options', route => route.fulfill({ json: { success: true, data: { systems: [], reviewers: [] } } }));
    await page.goto('/admin/access-registry');
    await page.getByRole('tab', { name: 'ทบทวนสิทธิ์', exact: true }).click();
    const panel = page.getByRole('tabpanel', { name: 'ทบทวนสิทธิ์', exact: true });
    const error = panel.getByRole('alert');
    await expect(error).toContainText('โหลด Campaign ไม่สำเร็จ', { timeout: 15_000 });
    await expect(panel.getByText('ยังไม่มี Access Certification Campaign', { exact: true })).toHaveCount(0);
    const failedRequests = requests;
    available = true;
    await error.getByRole('button', { name: 'ลองใหม่', exact: true }).click();
    await expect(panel.getByText('รอบทบทวนสิทธิ์ประจำไตรมาส', { exact: true })).toBeVisible();
    await expect(error).toHaveCount(0);
    expect(requests).toBeGreaterThan(failedRequests);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: testInfo.outputPath(`campaign-loaded-${width}.png`), fullPage: true });
  });
}
