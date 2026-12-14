import { expect } from '@playwright/test';
import { test } from './fixtures';
import type { Task } from '../src/types/tasks';
import { installTicketUxFixture } from './helpers/ticketUxFixture';

function task(index: number, title: string, dueDate = '2026-11-25'): Task {
  return {
    id: `task-${index}`, task_no: `TASK-${index}`, owner_id: 'staff-1', title, description: 'งานตรวจสอบระบบและบันทึกผล',
    task_type: 'general', category: 'งานทั่วไป', priority: 'ปกติ', status: 'ต้องทำ',
    start_date: null, start_time: null, due_date: dueDate, due_time: null, due_days: 0,
    completed_at: null, progress: 0, estimate_hours: null, actual_hours: null, blocked_reason: null,
    tags: null, notes: null, sort_order: index, recurrence: 'ไม่ทำซ้ำ', recurrence_rule: null,
    recurrence_end_date: null, recurring_parent_id: null, created_at: '2026-11-25T00:00:00Z', updated_at: '2026-11-25T00:00:00Z',
    subtasks: [], links: [], progressLogs: [], reminders: [], dependencies: [], relations: [],
  };
}

for (const width of [390, 1440]) {
  test(`personal tasks use server pages, complete export and the selected calendar range at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.clock.setFixedTime(new Date('2026-11-25T05:00:00Z'));
    await installTicketUxFixture(page);
    await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: { success: true, data: {
      profile: { id: 'staff-1', full_name: 'ผู้ใช้ทดสอบ', status: 'active', onboarding_completed_at: '2026-11-01T00:00:00Z' },
      roles: [], permissions: ['task.view'],
    } } }));
    const tasks = [...Array.from({ length: 110 }, (_, index) => task(index + 1, `ตรวจระบบ ${String(index + 1).padStart(3, '0')}`)),
      task(111, 'ทบทวนงานเดือนธันวาคม', '2026-12-12')];
    const requests: URL[] = [];
    await page.route('**/api/v1/tasks**', async (route) => {
      const url = new URL(route.request().url());
      let data: unknown;
      if (url.pathname === '/api/v1/tasks/overview') {
        data = { total: tasks.length, recurring: 0, summary: { open: tasks.length, today: 110, dueSoon: 110, overdue: 0, completed: 0, inProgress: 0, averageProgress: 0 } };
      } else if (url.pathname === '/api/v1/tasks/page') {
        requests.push(url);
        const search = url.searchParams.get('search') ?? '';
        const from = url.searchParams.get('calendarFrom');
        const to = url.searchParams.get('calendarTo');
        const filtered = tasks.filter((item) => item.title.includes(search) && (!from || item.due_date! >= from) && (!to || item.due_date! <= to));
        const pageNumber = Number(url.searchParams.get('page'));
        const size = Number(url.searchParams.get('pageSize'));
        data = { items: filtered.slice((pageNumber - 1) * size, pageNumber * size), total: filtered.length,
          page: pageNumber, pageSize: size, totalPages: Math.max(1, Math.ceil(filtered.length / size)) };
      } else {
        data = tasks.find((item) => url.pathname.endsWith(`/${item.id}`));
      }
      await route.fulfill({ json: { success: true, data } });
    });
    await page.goto('/tasks?view=list&pageSize=25');
    await expect(page.getByRole('button', { name: 'แก้ไข ตรวจระบบ 001', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'แก้ไข ตรวจระบบ 026', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'หน้าถัดไป', exact: true }).click();
    await expect(page.getByRole('button', { name: 'แก้ไข ตรวจระบบ 026', exact: true })).toBeVisible();
    expect(requests.some((url) => url.searchParams.get('page') === '2' && url.searchParams.get('pageSize') === '25')).toBe(true);
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'CSV', exact: true }).click();
    const download = await downloadPromise;
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream!) chunks.push(chunk);
    const csv = Buffer.concat(chunks).toString('utf8');
    expect(csv).toContain('ตรวจระบบ 001');
    expect(csv).toContain('ตรวจระบบ 110');
    expect(csv).toContain('ทบทวนงานเดือนธันวาคม');
    expect(requests.some((url) => url.searchParams.get('page') === '2' && url.searchParams.get('pageSize') === '100')).toBe(true);

    await page.getByLabel('ค้นหางาน', { exact: true }).fill('ธันวาคม');
    await expect(page.getByRole('button', { name: 'แก้ไข ทบทวนงานเดือนธันวาคม', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'แก้ไข ตรวจระบบ 001', exact: true })).toHaveCount(0);
    expect(requests.some((url) => url.searchParams.get('page') === '1' && url.searchParams.get('search') === 'ธันวาคม')).toBe(true);
    await page.getByLabel('ค้นหางาน', { exact: true }).fill('');
    await page.getByRole('button', { name: 'ปฏิทิน', exact: true }).click();
    const calendar = page.getByTestId('task-calendar-view');
    await expect(calendar.getByRole('button', { name: /ตรวจระบบ 001/ })).toBeVisible();
    await calendar.getByRole('button', { name: 'ถัดไป', exact: true }).click();
    await expect(calendar.getByRole('button', { name: /ทบทวนงานเดือนธันวาคม/ })).toBeVisible();
    await expect(calendar.getByRole('button', { name: /ตรวจระบบ 001/ })).toHaveCount(0);
    expect(requests.at(-1)?.searchParams.get('calendarFrom')).toBe('2026-11-29');
    expect(requests.at(-1)?.searchParams.get('calendarTo')).toBe('2027-01-02');
    await expect(calendar.getByRole('button', { name: 'เดือน', exact: true })).toBeVisible();
    const dimensions = await page.evaluate(() => ({ width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
    expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.width + 1);
    await page.screenshot({ path: `test-results/tasks-workspace-${width}.png`, fullPage: true });
  });
}
