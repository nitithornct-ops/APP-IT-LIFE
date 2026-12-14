import { expect } from '@playwright/test';
import { test } from './fixtures';
import type { Task, TaskTemplate } from '../src/types/tasks';
import { installTicketUxFixture } from './helpers/ticketUxFixture';

for (const width of [390, 1440]) {
  test(`office IT plan and manual backup checklist can be saved and applied at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await installTicketUxFixture(page);
    await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: { success: true, data: {
      profile: { id: 'staff-1', full_name: 'ผู้ใช้ทดสอบ', status: 'active', onboarding_completed_at: '2026-11-17T00:00:00Z' },
      roles: [],
      permissions: ['task.view'],
    } } }));

    let templates: TaskTemplate[] = [];
    let tasks: Task[] = [];
    await page.route('**/api/v1/tasks**', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      let data: unknown = [];
      if (path === '/api/v1/tasks/templates' && request.method() === 'POST') {
        const body = request.postDataJSON();
        const template: TaskTemplate = {
          id: '11111111-1111-4111-8111-111111111111',
          owner_id: 'staff-1',
          name: body.name,
          title: body.title,
          description: body.description,
          task_type: body.taskType,
          category: body.category,
          priority: body.priority,
          recurrence: body.recurrence,
          recurrence_rule: null,
          due_offset_days: body.dueOffsetDays,
          estimate_hours: body.estimateHours ?? null,
          tags: body.tags,
          notes: body.notes,
          checklist: body.checklist,
          created_at: '2026-11-17T02:00:00Z',
          updated_at: '2026-11-17T02:00:00Z',
        };
        templates = [template];
        data = template;
      } else if (path === '/api/v1/tasks/templates') {
        data = templates;
      } else if (path.endsWith('/apply')) {
        const template = templates[0];
        const body = request.postDataJSON();
        const due = new Date(`${body.startDate}T00:00:00Z`);
        due.setUTCDate(due.getUTCDate() + template.due_offset_days);
        const task: Task = {
          id: '22222222-2222-4222-8222-222222222222',
          task_no: 'TSK-TEST-0001',
          task_type: template.task_type,
          owner_id: 'staff-1',
          title: template.title,
          description: template.description,
          category: template.category,
          priority: template.priority,
          status: 'ต้องทำ',
          start_date: body.startDate,
          start_time: null,
          due_date: due.toISOString().slice(0, 10),
          due_time: null,
          due_days: 7,
          completed_at: null,
          progress: 0,
          estimate_hours: template.estimate_hours,
          actual_hours: null,
          blocked_reason: null,
          tags: template.tags,
          notes: template.notes,
          sort_order: 0,
          recurrence: template.recurrence,
          recurrence_rule: null,
          recurrence_end_date: null,
          recurring_parent_id: null,
          created_at: template.created_at,
          updated_at: template.updated_at,
          subtasks: template.checklist.map((title, index) => ({
            id: `subtask-${index}`,
            task_id: '22222222-2222-4222-8222-222222222222',
            title,
            status: 'ต้องทำ',
            due_date: null,
            sort_order: index,
            completed_at: null,
            notes: null,
          })),
          links: [],
          progressLogs: [],
          reminders: [],
          dependencies: [],
          relations: [],
        };
        tasks = [task];
        data = { id: task.id };
      } else if (path === '/api/v1/tasks/overview') {
        data = { total: tasks.length, recurring: 0, summary: {
          open: tasks.length, today: 0, dueSoon: 0, overdue: 0, completed: 0, inProgress: 0, averageProgress: 0,
        } };
      } else if (path === '/api/v1/tasks/page') {
        data = { items: tasks, total: tasks.length, page: 1, pageSize: 25, totalPages: 1 };
      } else if (path === '/api/v1/tasks/dashboard') {
        data = { generatedAt: '2026-11-17T02:00:00Z', timezone: 'Asia/Bangkok', summary: {
          open: tasks.length, today: 0, dueSoon: 0, overdue: 0, completed: 0, inProgress: 0, averageProgress: 0,
        }, todayItems: [], upcoming: tasks };
      } else if (path === '/api/v1/tasks') {
        data = tasks;
      }
      await route.fulfill({ json: { success: true, data } });
    });

    await page.goto('/tasks');
    await page.getByRole('button', { name: 'แผน IT สำนักงาน', exact: true }).click();
    const dialog = page.getByTestId('task-templates-panel');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel('แม่แบบเริ่มต้น IT สำนักงาน')).toHaveValue('office-hardware');
    await dialog.getByLabel('แม่แบบเริ่มต้น IT สำนักงาน').selectOption('office-network');
    await expect(dialog.getByLabel('รอบการทำซ้ำ')).toHaveValue('ไม่ทำซ้ำ');
    await expect(dialog.getByLabel('หมายเหตุและรายการพิจารณาตามการใช้งาน')).toHaveValue(/VPN/);
    await dialog.getByLabel('Checklist (หนึ่งรายการต่อหนึ่งบรรทัด)').fill('ตรวจเครือข่ายพนักงาน\nทดสอบอินเทอร์เน็ตสำรอง');
    await dialog.getByLabel('ครบกำหนดหลังเริ่ม (วัน)').fill('7');
    await dialog.getByLabel('ชื่อ Task ที่จะสร้าง').fill('เตรียมเครือข่ายสำนักงานตามผลสำรวจ');

    const dimensions = await dialog.evaluate((element) => ({
      width: element.getBoundingClientRect().width,
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    }));
    expect(dimensions.width).toBeLessThanOrEqual(width);
    expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth + 1);
    await page.screenshot({ path: `test-results/office-it-plan-${width}.png`, fullPage: true });

    await dialog.getByRole('button', { name: 'บันทึก Template', exact: true }).click();
    await expect(dialog.getByRole('status')).toContainText('บันทึกแล้ว');
    const savedList = dialog.getByRole('list', { name: 'Template ของฉัน' });
    await expect(savedList.getByText('แผน IT สำนักงาน — เครือข่ายและการสื่อสาร', { exact: true })).toBeVisible();
    await savedList.getByText('ดู Checklist 2 รายการ').click();
    await expect(savedList.getByText('ทดสอบอินเทอร์เน็ตสำรอง', { exact: true })).toBeVisible();
    await dialog.getByLabel('วันที่เริ่ม', { exact: true }).fill('2026-11-17');
    await savedList.getByRole('button', { name: 'สร้าง Task', exact: true }).click();

    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'แก้ไข เตรียมเครือข่ายสำนักงานตามผลสำรวจ', exact: true })).toBeVisible();
    expect(tasks[0]).toMatchObject({
      start_date: '2026-11-17',
      due_date: '2026-11-24',
      recurrence: 'ไม่ทำซ้ำ',
      tags: 'office-it office-network',
      subtasks: [{ title: 'ตรวจเครือข่ายพนักงาน', status: 'ต้องทำ' }, { title: 'ทดสอบอินเทอร์เน็ตสำรอง', status: 'ต้องทำ' }],
    });

    await page.getByRole('button', { name: 'แผน IT สำนักงาน', exact: true }).click();
    await dialog.getByLabel('แม่แบบเริ่มต้น IT สำนักงาน').selectOption('manual-system-backup');
    await expect(dialog.getByLabel('รอบการทำซ้ำ')).toHaveValue('ไม่ทำซ้ำ');
    await expect(dialog.getByLabel('ครบกำหนดหลังเริ่ม (วัน)')).toHaveValue('0');
    await expect(dialog.getByLabel('หมายเหตุและรายการพิจารณาตามการใช้งาน')).toHaveValue(/ไม่เรียก workflow/);
    await page.screenshot({ path: `test-results/manual-backup-${width}.png`, fullPage: true });
    await dialog.getByRole('button', { name: 'บันทึก Template', exact: true }).click();
    await expect(savedList.getByText('สำรองข้อมูลระบบแบบกดเอง', { exact: true })).toBeVisible();
    await dialog.getByLabel('วันที่เริ่ม', { exact: true }).fill('2026-11-23');
    await savedList.getByRole('button', { name: 'สร้าง Task', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'แก้ไข สำรองข้อมูลแบบกดเองและตรวจหลักฐานผลสำรอง', exact: true })).toBeVisible();
    expect(tasks[0]).toMatchObject({
      start_date: '2026-11-23', due_date: '2026-11-23', recurrence: 'ไม่ทำซ้ำ', tags: 'office-it manual-system-backup',
    });
    expect(tasks[0].subtasks?.length).toBeGreaterThan(0);
  });
}
