import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';
import type { MyWorkItem, MyWorkResponse } from '../src/types/dashboard';
import { installTicketUxFixture } from './helpers/ticketUxFixture';

const generatedAt = '2026-11-25T03:00:00Z';
const work: MyWorkItem = { id: 'task-1', kind: 'task', source: 'งานส่วนตัว', title: 'ตรวจทบทวนสิทธิ์ผู้ใช้งานประจำเดือน', status: 'ต้องทำ', priority: 'ปกติ', dueAt: '2026-11-25T16:59:59.999Z', dueDateOnly: true, riskScore: null, slaState: 'on_track', slaRemainingSeconds: 50399, isOverdue: false, snoozedUntil: null, path: '/tasks?record=task-1', action: 'เปิดงาน' };

async function installWorkFixture(page: Page) {
  await installTicketUxFixture(page);
  await page.clock.install({ time: new Date(generatedAt) });
  await page.route('**/api/v1/auth/me', route => route.fulfill({ json: { success: true, data: {
    profile: { id: 'staff-1', full_name: 'เจ้าหน้าที่ IT', status: 'active', onboarding_completed_at: generatedAt }, roles: [], permissions: ['dashboard.view', 'task.view', 'ticket.view'],
  } } }));
  let snoozed = false;
  const requests: string[] = [];
  await page.route('**/api/v1/dashboard/my-work/page?*', route => {
    const url = new URL(route.request().url()); requests.push(url.search);
    const pageNumber = Number(url.searchParams.get('page') ?? 1);
    const summary: MyWorkResponse = {
      items: snoozed ? [] : [work], todayItems: snoozed ? [] : [work], delegatedItems: [], sourceOptions: ['งานส่วนตัว'],
      teamQueue: [{ id: 'ticket-team', kind: 'ticket', source: 'Ticket Queue', title: 'คิวตรวจสอบระบบเครือข่าย', status: 'เปิด', priority: 'สูง', dueAt: null, riskScore: 16, path: '/tickets/ticket-team' }],
      snoozedItems: snoozed ? [{ id: work.id, kind: work.kind, title: work.title, snoozedUntil: '2026-11-25T04:00:00Z' }] : [],
      savedViews: [{ id: 'view-today', name: 'งานส่วนตัวของฉัน', scope: 'personal', sourceKind: 'งานส่วนตัว', sortBy: 'due_date', updatedAt: generatedAt }],
      summary: { total: snoozed ? 0 : 41, overdue: 0, approvals: 0, assigned: 0, snoozed: snoozed ? 1 : 0, teamQueue: 1, today: snoozed ? 0 : 1, overdueSnoozed: 0 },
      pagination: { page: pageNumber, pageSize: 20, total: snoozed ? 0 : 41, teamPage: 1, teamPageSize: 6, snoozedPage: 1, snoozedPageSize: 25 }, generatedAt,
    };
    return route.fulfill({ json: { success: true, data: summary } });
  });
  await page.route('**/api/v1/dashboard/my-work/task/task-1/snooze', route => {
    snoozed = route.request().method() !== 'DELETE';
    return route.fulfill({ json: { success: true, data: { snoozedUntil: snoozed ? '2026-11-25T04:00:00Z' : null } } });
  });
  await page.route('**/api/v1/tasks', route => route.fulfill({ json: { success: true, data: [] } }));
  await page.route('**/api/v1/tasks/dashboard', route => route.fulfill({ json: { success: true, data: null } }));
  await page.route('**/api/v1/tasks/task-1', route => route.fulfill({ json: { success: true, data: {
    id: 'task-1', task_no: 'TSK-0001', title: work.title, priority: 'ปกติ', task_type: 'general', status: 'ต้องทำ', category: 'งานทั่วไป', progress: 0,
    recurrence: 'ไม่ทำซ้ำ', due_date: '2026-11-25', due_days: 0, subtasks: [], dependencies: [], relations: [],
  } } }));
  return { requests };
}

for (const width of [390, 1440]) {
  test(`My Work remembers its view through reload and returning from a specific task at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    const fixture = await installWorkFixture(page);
    await page.goto('/my-work?scope=personal&source=งานส่วนตัว&sort=due_date&page=2&view=view-today');
    const list = page.getByTestId('my-work-list');
    await expect(list.getByText('ครบกำหนดวันนี้', { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(page.getByTestId('my-work-filters')).not.toHaveAttribute('open');
    await page.reload();
    await expect(list.getByText(work.title, { exact: true }).filter({ visible: true })).toBeVisible();
    const filters = page.getByTestId('my-work-filters');
    await filters.locator('summary').click();
    await expect(filters.getByRole('combobox', { name: 'มุมมองที่บันทึกไว้' })).toHaveValue('view-today');
    await expect(filters.getByRole('combobox', { name: 'ลำดับงาน' })).toHaveValue('due_date');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await filters.locator('summary').click();
    expect(new URL(page.url()).searchParams.get('page')).toBe('2');
    expect(fixture.requests.at(-1)).toContain('scope=personal');
    await list.getByRole('link', { name: `เปิดงาน ${work.title}`, exact: true }).filter({ visible: true }).click();
    await expect(page.getByRole('dialog', { name: 'รายละเอียดงานจากหน้าหลัก' })).toBeVisible();
    expect(new URL(page.url()).searchParams.get('record')).toBe(work.id);
    await page.goBack();
    await expect(list.getByText(work.title, { exact: true }).filter({ visible: true })).toBeVisible();
    expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject({ scope: 'personal', source: 'งานส่วนตัว', sort: 'due_date', page: '2', view: 'view-today' });
    await expect(list.getByText('เกิน SLA', { exact: false }).filter({ visible: true })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: testInfo.outputPath(`my-work-${width}.png`), fullPage: true });
  });

  test(`My Work offers reachable team work and explicit snooze return times at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await installWorkFixture(page);
    await page.goto('/my-work');
    const list = page.getByTestId('my-work-list');
    await list.getByRole('button', { name: `พักรายการ ${work.title}`, exact: true }).filter({ visible: true }).click();
    const dialog = page.getByRole('dialog', { name: 'พักรายการ', exact: true });
    await dialog.getByRole('combobox', { name: 'ระยะเวลาพักรายการ' }).selectOption('60');
    await expect(dialog).toContainText('25 พฤศจิกายน 2569 11:00');
    await dialog.getByRole('button', { name: 'พักรายการ', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    if (width < 1280) await page.getByRole('navigation', { name: 'ส่วนศูนย์งาน' }).getByRole('button', { name: /พักไว้/ }).click();
    const snoozed = page.getByTestId('my-work-snoozed');
    await expect(snoozed.getByText(work.title)).toBeVisible();
    await expect(snoozed).toContainText('กลับมาแสดง 25 พฤศจิกายน 2569 11:00');
    await snoozed.getByRole('button', { name: 'นำกลับ', exact: true }).click();
    await expect(snoozed.getByText('ไม่มีรายการที่พักไว้')).toBeVisible();
    await expect(page.getByText('นำรายการกลับมาแสดงแล้ว', { exact: true })).toBeVisible();
    await expect(page.getByText('ลบข้อมูลเรียบร้อยแล้ว', { exact: true })).toHaveCount(0);
    if (width < 1280) await page.getByRole('navigation', { name: 'ส่วนศูนย์งาน' }).getByRole('button', { name: /คิวทีม/ }).click();
    await expect(page.getByTestId('my-work-team').getByRole('button', { name: 'รับงาน คิวตรวจสอบระบบเครือข่าย' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: testInfo.outputPath(`my-work-panels-${width}.png`), fullPage: true });
  });
}

test('an assigned workflow approver can decide from My Work without broad workflow view access', async ({ page }) => {
  const id = '00000000-0000-4000-8000-000000000011';
  let decided = false;
  await page.setViewportSize({ width: 390, height: 900 });
  await installWorkFixture(page);
  await page.route('**/api/v1/auth/me', route => route.fulfill({ json: { success: true, data: { profile: { id: 'staff-1', full_name: 'ผู้อนุมัติ', status: 'active', onboarding_completed_at: generatedAt }, roles: [], permissions: ['dashboard.view', 'workflow.approve'] } } }));
  await page.route('**/api/v1/dashboard/my-work/page?*', route => route.fulfill({ json: { success: true, data: {
    items: decided ? [] : [{ ...work, id, kind: 'workflow_approval', source: 'Workflow', title: 'คำขอที่รอพิจารณา', dueDateOnly: false, path: `/my-work?approval=${id}`, action: 'พิจารณา' }],
    snoozedItems: [], teamQueue: [], savedViews: [], todayItems: [], delegatedItems: [],
    summary: { total: decided ? 0 : 1, overdue: 0, approvals: decided ? 0 : 1, assigned: 0, snoozed: 0, teamQueue: 0 },
    pagination: { page: 1, pageSize: 20, total: decided ? 0 : 1, teamPage: 1, teamPageSize: 6, snoozedPage: 1, snoozedPageSize: 25 }, generatedAt,
  } } }));
  await page.route(`**/api/v1/dashboard/my-work/workflow-approvals/${id}`, route => route.fulfill({ json: { success: true, data: {
    approval: { id, instance_id: 'instance-1', step_order: 1, status: decided ? 'อนุมัติ' : 'รอพิจารณา', due_at: null, can_act: !decided },
    instance: { instance_code: 'WF-TEST', record_label: 'คำขอที่รอพิจารณา', record_id: 'record-1', module_key: 'service_request' },
  } } }));
  await page.route(`**/api/v1/workflows/approvals/${id}/decision`, route => { decided = true; return route.fulfill({ json: { success: true, data: { id, status: 'อนุมัติ' } } }); });
  await page.goto('/my-work?scope=approval&sort=due_date');
  await page.getByTestId('my-work-cards').getByRole('link', { name: 'พิจารณา คำขอที่รอพิจารณา' }).click();
  const detail = page.getByRole('dialog', { name: 'รายละเอียดงานอนุมัติ', exact: true });
  await expect(detail).toBeVisible();
  expect(new URL(page.url()).searchParams.get('scope')).toBe('approval');
  await detail.getByRole('button', { name: 'อนุมัติ', exact: true }).click();
  await page.getByRole('dialog', { name: 'อนุมัติรายการ', exact: true }).getByRole('button', { name: 'ยืนยัน', exact: true }).click();
  await expect(detail.getByRole('button', { name: 'อนุมัติ', exact: true })).toHaveCount(0);
  await expect(detail.getByText('อนุมัติ', { exact: true })).toBeVisible();
  await detail.getByRole('button', { name: 'ปิดหน้าต่าง', exact: true }).click();
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject({ scope: 'approval', sort: 'due_date' });
  expect(new URL(page.url()).searchParams.has('approval')).toBe(false);
});
