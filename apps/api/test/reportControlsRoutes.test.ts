import { Hono } from 'hono';
import { beforeEach, expect, it, vi } from 'vitest';
import type { AppEnv, Bindings } from '../src/types';

const actor = '00000000-0000-4000-8000-000000009741';
const id = '00000000-0000-4000-8000-000000009742';
const state = vi.hoisted(() => ({ permissions: [] as string[], calls: [] as Array<[string, unknown]>, snapshot: {} as Record<string, unknown>, schedule: {} as Record<string, unknown> }));
vi.mock('../src/middleware/auth', () => ({ requireAuth: async (_c: unknown, next: () => Promise<void>) => next() }));
vi.mock('../src/services/auditService', () => ({ writeAuditLog: vi.fn() }));
const client = {
  rpc: async (name: string, args?: Record<string, unknown>) => ({ data: name === 'has_permission' ? state.permissions.includes(String(args?.permission_key_input)) : state.permissions.map((permission_key) => ({ permission_key })), error: null }),
  from(table: string) {
    state.calls.push(['from', table]);
    const q = {
      select: () => q, order: () => q, limit: () => q,
      eq(field: string, value: unknown) { state.calls.push(['eq', { table, field, value }]); return q; },
      update(row: Record<string, unknown>) { state.calls.push(['update', { table, row }]); return q; },
      insert(row: Record<string, unknown>) { state.calls.push(['insert', { table, row }]); return q; },
      maybeSingle: async () => ({ data: table === 'report_snapshots' ? state.snapshot : state.schedule, error: null }),
      single: async () => ({ data: state.schedule, error: null }),
      then: (resolve: (value: unknown) => unknown) => resolve({ data: [], error: null }),
    };
    return q;
  },
};
vi.mock('../src/lib/supabase', () => ({ createAdminClient: () => client }));
import { reportsRoute } from '../src/routes/reports';
import { writeAuditLog } from '../src/services/auditService';

function request(path: string, method = 'GET', body?: unknown) {
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => { c.set('requestId', 'report-control-test'); c.set('userId', actor); c.set('userEmail', 'report-actor@example.test'); c.set('supabase', client as never); await next(); });
  app.route('/reports', reportsRoute);
  return app.request('/reports' + path, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }, {} as Bindings);
}
beforeEach(() => {
  state.permissions = ['report.view', 'report.schedule', 'report.export', 'ticket.view']; state.calls = [];
  state.schedule = { id, report_key: 'service-desk', name: 'Synthetic schedule', frequency: 'monthly', day_of_month: 1, run_hour: 8, timezone: 'Asia/Bangkok', format: 'PDF', save_to_drive: false, filters: { rangeDays: 90 }, enabled: true, next_run_at: '2026-12-01T01:00:00Z', created_by: actor };
  state.snapshot = { id, report_key: 'service-desk', title: 'Saved report', generated_at: '2026-11-01T01:00:00Z', created_by: actor, dataset: { definition: { label: 'Saved report' }, columns: [{ key: 'title', label: 'รายการ' }], rows: [{ title: 'Original saved value' }] } };
});

it('rejects scheduling a report whose sources the actor cannot view', async () => {
  const response = await request('/schedules', 'POST', { reportKey: 'governance-compliance', name: 'Denied sources', frequency: 'monthly', dayOfMonth: 1 });
  expect(response.status).toBe(403);
  expect(state.calls.some(([action]) => action === 'insert')).toBe(false);
});

it('requires export permission before scheduling an external copy', async () => {
  state.permissions = ['report.view','report.schedule','ticket.view'];
  expect((await request('/schedules', 'POST', { reportKey: 'service-desk', name: 'External denied', frequency: 'monthly', dayOfMonth: 1, saveToDrive: true })).status).toBe(403);
});

it('validates a changed report key and preserves existing filters when pausing', async () => {
  expect((await request(`/schedules/${id}`, 'PATCH', { reportKey: 'unknown-report' })).status).toBe(404);
  const paused = await request(`/schedules/${id}`, 'PATCH', { enabled: false });
  expect(paused.status).toBe(200);
  expect(state.calls).toContainEqual(['update', { table: 'report_schedules', row: expect.objectContaining({ enabled: false, filters: { rangeDays: 90 } }) }]);
});

it('cancels by archiving the owned schedule instead of deleting its history', async () => {
  const response = await request(`/schedules/${id}`, 'DELETE');
  expect(response.status).toBe(200);
  expect(state.calls).toContainEqual(['update', { table: 'report_schedules', row: expect.objectContaining({ enabled: false, archived_at: expect.any(String) }) }]);
  expect(state.calls).toContainEqual(['eq', { table: 'report_schedules', field: 'created_by', value: actor }]);
});

it('allows pausing a schedule after source revocation but denies enabling it again', async () => {
  state.permissions = ['report.view','report.schedule'];
  state.schedule.save_to_drive = true;
  expect((await request(`/schedules/${id}`, 'PATCH', { enabled: false })).status).toBe(200);
  expect((await request(`/schedules/${id}`, 'PATCH', { enabled: true })).status).toBe(403);
});

it('loads and exports the owned saved dataset without regenerating a report', async () => {
  expect((await request(`/snapshots/${id}`)).status).toBe(200);
  const exported = await request(`/snapshots/${id}/exports/csv`, 'POST');
  expect(exported.status).toBe(200);
  expect(await exported.json()).toMatchObject({ data: { csv: expect.stringContaining('Original saved value') } });
  expect(state.calls).toContainEqual(['eq', { table: 'report_snapshots', field: 'created_by', value: actor }]);
  expect(state.calls.every(([action, table]) => action !== 'from' || ['report_snapshots'].includes(String(table)))).toBe(true);
  expect(writeAuditLog).toHaveBeenCalledWith({}, expect.objectContaining({ action: 'REPORT_SNAPSHOT_EXPORT_CSV', targetTable: 'report_snapshots', targetId: id }));
});
