import { expect } from '@playwright/test';
import { test } from './fixtures';
import type { IntegrationChannel } from '../src/types/integrations';
import { installTicketUxFixture } from './helpers/ticketUxFixture';

const channels: IntegrationChannel[] = [
  { id: 'in-app', name: 'In-app Notification', status: 'active', description: 'กระดิ่งแจ้งเตือนภายในระบบ พร้อมคิวส่งซ้ำ', detail: 'พร้อมใช้งาน', delivered24h: 17, latencyMs: 147, rateLimitPerMinute: 600, idempotencyEnabled: true, testable: true },
  { id: 'line-messaging', name: 'LINE Messaging API', status: 'disabled', description: 'แจ้งผู้ใช้ที่เชื่อมบัญชีและแจ้งทีมเมื่อมีเหตุการณ์สำคัญ', detail: 'ปิดจาก deployment environment', delivered24h: 0, latencyMs: 181, rateLimitPerMinute: 30, secretReference: 'env:LINE_CHANNEL_ACCESS_TOKEN', testable: true },
  { id: 'line-login', name: 'LINE Login', status: 'disabled', description: 'ยืนยันตัวตนพอร์ทัลแจ้งงานและผูกกับทะเบียนพนักงาน', detail: 'ปิดจาก deployment environment', delivered24h: null, testable: false },
  { id: 'smtp', name: 'SMTP / Email', status: 'unavailable', description: 'ยังไม่มี email delivery adapter ใน runtime รุ่นนี้', detail: 'ยังไม่รองรับ', delivered24h: null, latencyMs: null, rateLimitPerMinute: 30, secretReference: 'env:SMTP_*', testable: true },
  { id: 'teams', name: 'Microsoft Teams', status: 'unavailable', description: 'ยังไม่มี Teams connector หรือ webhook binding ใน runtime', detail: 'ยังไม่รองรับ', delivered24h: null, latencyMs: null, rateLimitPerMinute: 30, webhookSigningEnabled: true, testable: true },
  { id: 'webhook', name: 'Generic Webhook', status: 'unavailable', description: 'มี Integration Outbox แล้ว แต่ยังไม่มี outbound HTTP adapter', detail: 'เตรียมโครงสร้างคิวแล้ว', delivered24h: null, latencyMs: null, rateLimitPerMinute: 60, secretReference: 'env:WEBHOOK_*', testable: true },
];

for (const width of [390, 1440]) {
  test(`channel cards and scoped connection tests work at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    await installTicketUxFixture(page);
    await page.route('**/api/v1/auth/me', route => route.fulfill({ json: { success: true, data: {
      profile: { id: 'staff-1', full_name: 'ผู้ดูแลระบบ', email: 'test@example.test', status: 'active' },
      roles: [], permissions: ['integration.view', 'integration.manage'],
    } } }));
    await page.route('**/api/v1/integrations/overview', route => route.fulfill({ json: { success: true, data: {
      generatedAt: '2026-11-24T03:00:00Z', canManage: true,
      retention: { days: 90, scope: 'ข้อมูลทดสอบ' },
      summary: { activeChannels: 1, delivered24h: 17, failed24h: 0, outboxWaiting: 0, outboxFailed: 0 },
      outbox: { pending: 0, processing: 0, completed: 0, error: 0, dead: 0, cancelled: 0 },
      channels, rules: [], recentEvents: [],
    } } }));

    const requests: string[] = [];
    const releaseTests = new Map<string, () => void>();
    await page.route('**/api/v1/integrations/channels/*/test', async route => {
      const channel = route.request().url().split('/').at(-2)!;
      requests.push(channel);
      await new Promise<void>(resolve => releaseTests.set(channel, resolve));
      const status = channel === 'in-app' ? 'PASS' : channel === 'line-messaging' ? 'FAIL' : 'UNAVAILABLE';
      await route.fulfill({ json: { success: true, data: {
        channel, status, message: 'Connection checked', error: status === 'PASS' ? null : `${channel} is not configured`,
        latencyMs: status === 'UNAVAILABLE' ? null : 120, testedAt: '2026-11-24T03:01:00Z',
      } } });
    });

    await page.goto('/admin/integrations');
    const panel = page.getByRole('tabpanel', { name: 'ช่องทาง', exact: true });
    await expect(panel.getByRole('article')).toHaveCount(6);
    await expect(panel.getByRole('article', { name: 'LINE Login', exact: true }).getByRole('button')).toHaveCount(0);
    for (const channel of channels.filter(channel => channel.testable)) {
      await expect(panel.getByRole('article', { name: channel.name, exact: true }).getByRole('button', { name: `ทดสอบ ${channel.name}`, exact: true })).toBeEnabled();
    }
    await page.screenshot({ path: testInfo.outputPath(`integration-channels-${width}.png`), fullPage: true });

    const inApp = panel.getByRole('article', { name: 'In-app Notification', exact: true });
    const line = panel.getByRole('article', { name: 'LINE Messaging API', exact: true });
    await inApp.getByRole('button').click();
    await expect(inApp.getByRole('button')).toHaveAttribute('aria-busy', 'true');
    await expect(line.getByRole('button')).toBeEnabled();
    await expect.poll(() => requests).toEqual(['in-app']);
    releaseTests.get('in-app')!();
    await expect(inApp.getByRole('status')).toContainText('ทดสอบผ่าน');
    await expect(panel.getByRole('button', { name: 'ทดสอบทั้งหมด', exact: true })).toBeEnabled();
    await expect(page.getByText('บันทึกข้อมูลเรียบร้อยแล้ว', { exact: true })).toHaveCount(0);

    await panel.getByRole('button', { name: 'ทดสอบทั้งหมด', exact: true }).click();
    await expect.poll(() => requests.length).toBe(6);
    expect(requests.slice(1).sort()).toEqual(channels.filter(channel => channel.testable).map(channel => channel.id).sort());
    for (const channel of channels.filter(channel => channel.testable)) {
      await expect(panel.getByRole('article', { name: channel.name, exact: true }).getByRole('button')).toHaveAttribute('aria-busy', 'true');
      releaseTests.get(channel.id)!();
    }
    await expect(inApp.getByRole('status')).toContainText('ทดสอบผ่าน');
    await expect(line.getByRole('alert')).toContainText('ทดสอบไม่ผ่าน');
    await expect(panel.getByRole('article', { name: 'SMTP / Email', exact: true }).getByRole('status')).toContainText('ยังไม่พร้อมทดสอบ');
    await expect(panel.getByRole('button', { name: 'ทดสอบทั้งหมด', exact: true })).toBeEnabled();

    await line.getByText('รายละเอียดทางเทคนิค', { exact: true }).click();
    await expect(line.getByText('env:LINE_CHANNEL_ACCESS_TOKEN', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: testInfo.outputPath(`integration-channel-results-${width}.png`), fullPage: true });
  });
}
