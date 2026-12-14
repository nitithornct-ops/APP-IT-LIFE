import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppEnv, Bindings } from '../src/types';
import { tasksRoute } from '../src/routes/tasks';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('../src/middleware/auth', () => ({ requireAuth: async (_c: unknown, next: () => Promise<void>) => next() }));
vi.mock('../src/services/auditService', () => ({ writeAuditLog: vi.fn(), loadAuditSnapshot: vi.fn() }));
const id = '00000000-0000-4000-8000-000000000001';
const app = new Hono<AppEnv>();
app.use('*', async (c, next) => {
  c.set('supabase', { rpc: mocks.rpc } as never);
  c.set('userId', id); c.set('requestId', 'test-tasks'); c.set('userEmail', 'task@test.local');
  await next();
});
app.route('/tasks', tasksRoute);
beforeEach(() => mocks.rpc.mockReset().mockImplementation((name: string) => Promise.resolve({
  data: name === 'has_permission' ? true : { id, title: 'saved task' }, error: null,
})));

describe('task API atomic contracts', () => {
  it('passes all children and a stable key to one transaction', async () => {
    const response = await app.request('/tasks', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'saved task', requestId: id, dueDate: '2026-12-01', checklist: ['check'],
        reminder: { remindAt: '2026-12-01T02:00:00Z', preset: 'at_time' } }),
    }, {} as Bindings);
    expect(response.status).toBe(201);
    expect(mocks.rpc).toHaveBeenCalledWith('create_personal_task', expect.objectContaining({
      p_request_id: id, p_checklist: ['check'],
      p_reminder: { remind_at: '2026-12-01T02:00:00Z', preset: 'at_time' },
      p_task: expect.objectContaining({ title: 'saved task', due_date: '2026-12-01' }),
    }));
  });

  it('reports a changed replay as a conflict instead of creating another task', async () => {
    mocks.rpc.mockImplementation((name: string) => Promise.resolve(name === 'has_permission'
      ? { data: true, error: null } : { data: null, error: { code: '22023', message: 'TASK_CREATE_REQUEST_CONFLICT' } }));
    const response = await app.request('/tasks', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'changed task', requestId: id }) }, {} as Bindings);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ success: false, error: { code: 'TASK_CREATE_REQUEST_CONFLICT' } });
  });

  it('passes filters and pagination to the database before fetching any rows', async () => {
    const response = await app.request('/tasks/page?scope=all&page=2&pageSize=50&search=backup&calendarFrom=2026-12-01&calendarTo=2026-12-31', {}, {} as Bindings);
    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('personal_tasks_page', { p_page: 2, p_page_size: 50,
      p_filters: { scope: 'all', search: 'backup', calendarFrom: '2026-12-01', calendarTo: '2026-12-31' } });
  });

  it('rejects invalid paging and preserves the module permission check', async () => {
    expect((await app.request('/tasks/page?page=0', {}, {} as Bindings)).status).toBe(400);
    expect((await app.request('/tasks/page?pageSize=101', {}, {} as Bindings)).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalledWith('personal_tasks_page', expect.anything());
    mocks.rpc.mockResolvedValue({ data: false, error: null });
    expect((await app.request('/tasks/page', {}, {} as Bindings)).status).toBe(403);
  });
});
