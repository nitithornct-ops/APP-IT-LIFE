import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';
import type { BackupDashboardSummary } from '../src/types/backupMonitoring';
import type { DashboardSummary } from '../src/types/dashboard';
import { installTicketUxFixture, ticket } from './helpers/ticketUxFixture';

const generatedAt = '2026-11-24T03:00:00Z';
const urgentTicket = {
  id: ticket.id, source: 'Ticket', title: ticket.title, status: ticket.status,
  dueAt: '2026-11-24T02:00:00Z', daysRemaining: 0, isOverdue: true,
  tone: 'danger' as const, path: `/tickets/${ticket.id}`, reason: 'เกิน SLA วันนี้',
};
const urgentTask = {
  id: 'task-1', source: 'งานของฉัน', title: 'ตรวจทานบัญชีผู้ใช้งานประจำเดือน', status: 'กำลังทำ',
  dueAt: '2026-11-22', daysRemaining: -2, isOverdue: true,
  tone: 'danger' as const, path: '/tasks?record=task-1', reason: 'งานส่วนตัวเกินกำหนด',
};

function dashboardSummary(leadDays: number): DashboardSummary {
  return {
    mode: 'operations',
    metrics: [
      { key: 'zero-count', label: 'เหตุการณ์วิกฤต', value: 0, note: 'รายการที่เปิดอยู่', tone: 'teal', path: '/incidents' },
      { key: 'open-tickets', label: 'Ticket ที่เปิดอยู่', value: 12, note: 'รวมทุกคิว', tone: 'primary', path: '/tickets' },
      { key: 'health-percent', label: 'สุขภาพมาตรการควบคุม', value: '86%', note: 'มาตรการที่ปกติ', tone: 'amber' },
      { key: 'zero-percent', label: 'ความคืบหน้าทบทวน', value: '0%', note: 'ยังไม่ได้เริ่ม', tone: 'gray' },
    ],
    cards: [{ key: 'tickets', label: 'Ticket', path: '/tickets', total: 12, warning: 1, overdue: 1, truncated: false, scanned: 12, tone: 'danger' }],
    upcoming: [urgentTask, urgentTicket],
    urgentItems: [urgentTicket, urgentTask],
    decisions: [],
    breakdowns: [{ key: 'priority', label: 'Ticket ตามความสำคัญ', items: [{ label: 'สูง', value: 2 }, { label: 'ปกติ', value: 10 }] }],
    trend: { label: 'Ticket ที่สร้าง', current: 12, previous: 10, delta: 2, percent: 20, sampled: false },
    executiveAnalytics: {
      periodDays: leadDays, sampled: false,
      kpis: { received: 12, slaClosedPercent: 90, averageResponseMinutes: 15, averageResolutionHours: 3, csatAverage: 4.5, csatResponses: 4 },
      heatmap: {
        hours: Array.from({ length: 12 }, (_, index) => index + 8),
        days: [{ key: '2026-11-24', label: 'อ.', total: 12, values: Array.from({ length: 12 }, () => 1) }],
        maximum: 1, peak: { dayLabel: 'อังคาร', hour: 8, count: 1 },
      },
      openByStatus: [{ label: 'กำลังดำเนินการ', value: 12 }],
      backlogAge: [{ key: 'under1', label: 'ไม่เกิน 1 วัน', value: 10 }, { key: 'over7', label: 'เกิน 7 วัน', value: 2 }],
      categories: [{ label: 'อุปกรณ์สำนักงาน', value: 12 }],
      technicians: [{ name: 'เจ้าหน้าที่ IT', closed: 10, slaPercent: 90, averageRating: 4.5 }],
    },
    alertCount: 2, leadDays, generatedAt,
  };
}

const backupSummary: BackupDashboardSummary = {
  total_systems: 2, successful_systems: 1, success_label: '1/2', failure_count: 1,
  failure_items: [{ system_name: 'ระบบบัญชี', count: 1, latest_date: '2026-11-24', result: 'ล้มเหลว' }],
  recovery_due_items: [], dr_due_items: [],
  storage: { systems_over_threshold: 0, total_capacity_bytes: 1000, total_used_bytes: 400, usage_percent: 40 },
  open_alert_count: 1, generated_at: generatedAt,
};

async function installDashboardFixture(page: Page, options: { backup?: boolean; backupFails?: boolean } = {}) {
  await installTicketUxFixture(page);
  let summaryRequests = 0;
  let backupRequests = 0;
  let backupFails = options.backupFails ?? false;
  await page.route('**/api/v1/auth/me', route => route.fulfill({ json: { success: true, data: {
    profile: { id: 'staff-1', full_name: 'เจ้าหน้าที่ IT', email: 'ui-test@example.test', status: 'active', onboarding_completed_at: generatedAt },
    roles: [{ role_key: 'it_admin', role_name_th: 'ผู้ดูแลระบบ' }],
    permissions: ['dashboard.view', 'ticket.view', 'ticket.create', 'ticket.update', 'ticket.comment', ...(options.backup ? ['backup.view'] : [])],
  } } }));
  await page.route('**/api/v1/dashboard/summary?*', route => {
    summaryRequests += 1;
    const leadDays = Number(new URL(route.request().url()).searchParams.get('leadDays'));
    return route.fulfill({ json: { success: true, data: dashboardSummary(leadDays) } });
  });
  await page.route('**/api/v1/backup-monitoring/dashboard', route => {
    backupRequests += 1;
    return backupFails
      ? route.fulfill({ status: 503, json: { success: false, error: { code: 'BACKUP_UNAVAILABLE', message: 'ระบบสำรองข้อมูลไม่พร้อมใช้งาน กรุณาลองใหม่' } } })
      : route.fulfill({ json: { success: true, data: backupSummary } });
  });
  return {
    requests: () => ({ summary: summaryRequests, backup: backupRequests }),
    recoverBackup: () => { backupFails = false; },
  };
}

async function expectPageFits(page: Page) {
  const size = await page.evaluate(() => ({ width: document.documentElement.clientWidth, content: document.documentElement.scrollWidth }));
  expect(size.content).toBeLessThanOrEqual(size.width);
}

for (const width of [390, 1440]) {
  test(`dashboard puts actionable work first and returns from the selected Ticket at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await installDashboardFixture(page);
    await page.goto('/');

    const urgent = page.getByTestId('dashboard-urgent-items');
    const kpis = page.getByTestId('dashboard-kpis');
    const analytics = page.getByTestId('dashboard-analytics');
    await expect(urgent).toBeVisible();
    await expect(urgent).toContainText(urgentTask.title);
    await expect(urgent).toContainText('เกินกำหนดวันนี้');
    expect((await urgent.boundingBox())!.y).toBeLessThan((await kpis.boundingBox())!.y);
    expect((await kpis.boundingBox())!.y).toBeLessThan((await analytics.boundingBox())!.y);

    // Counts have no implied percentage denominator. Explicit percentages retain their true value, including zero.
    await expect(kpis.getByRole('link', { name: 'เหตุการณ์วิกฤต: 0', exact: true }).locator('[data-ui="metric-progress"]')).toHaveCount(0);
    const progress = kpis.locator('[data-ui="metric-progress"]');
    await expect(progress).toHaveCount(2);
    const widths = await progress.evaluateAll(elements => elements.map(element => {
      const bar = element.querySelector<HTMLElement>('[style*="width"]');
      return bar?.style.width ?? (element as HTMLElement).style.width;
    }));
    expect(widths).toEqual(['86%', '0%']);

    const analyticsSummary = analytics.locator('summary');
    if (width < 640) {
      await expect(analytics).not.toHaveAttribute('open', '');
      await analyticsSummary.focus();
      await page.keyboard.press('Enter');
    }
    await expect(analytics).toHaveAttribute('open', '');
    await expect(analytics.getByText('สัดส่วนงานสำคัญ', { exact: true })).toBeVisible();
    await expectPageFits(page);
    await page.screenshot({ path: testInfo.outputPath(`dashboard-${width}-analysis.png`), fullPage: true });
    if (width < 640) await analyticsSummary.click();

    await page.getByRole('button', { name: '7 วัน', exact: true }).click();
    const openTicket = urgent.getByRole('link', { name: `เปิดงาน ${ticket.title}`, exact: true });
    await expect(openTicket).toHaveAttribute('href', `/tickets/${ticket.id}?fromDashboard=1&dashboardRange=7`);
    await openTicket.click();
    const dialog = page.getByRole('dialog', { name: 'รายละเอียดแจ้งซ่อม', exact: true });
    await expect(dialog.getByRole('heading', { name: ticket.title, exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/tickets\/ticket-1\?/);
    await dialog.getByRole('button', { name: 'ปิดหน้าต่าง', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe('/');
    expect(new URL(page.url()).searchParams.get('dashboardRange')).toBe('7');
    await expect(page.getByRole('button', { name: '7 วัน', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(urgent).toBeVisible();
    await expectPageFits(page);
    await page.screenshot({ path: testInfo.outputPath(`dashboard-${width}.png`), fullPage: true });
  });
}

test('dashboard keeps Backup errors visible, retries them and refreshes both data sources', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const fixture = await installDashboardFixture(page, { backup: true, backupFails: true });
  await page.goto('/');
  await expect(page.getByTestId('dashboard-urgent-items')).toBeVisible();
  const backupError = page.getByRole('alert').filter({ hasText: /โหลด.*Backup.*ไม่สำเร็จ/ });
  await expect(backupError).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('dashboard-backup-health')).toHaveCount(0);

  fixture.recoverBackup();
  await backupError.getByRole('button', { name: 'ลองใหม่', exact: true }).click();
  const backup = page.getByTestId('dashboard-backup-health');
  await expect(backup).toBeVisible();
  await expect(backup).toContainText('ระบบบัญชี');
  await expect(backup).toContainText('1/2');
  await expect(backupError).toHaveCount(0);

  const beforeRefresh = fixture.requests();
  await page.getByRole('button', { name: 'รีเฟรช', exact: true }).click();
  await expect.poll(() => fixture.requests().summary).toBeGreaterThan(beforeRefresh.summary);
  await expect.poll(() => fixture.requests().backup).toBeGreaterThan(beforeRefresh.backup);
  await expect(page.getByRole('button', { name: 'รีเฟรช', exact: true })).toBeEnabled();
  await expectPageFits(page);
  await page.screenshot({ path: testInfo.outputPath('dashboard-backup-recovered.png'), fullPage: true });
});
