import { createClient } from '@supabase/supabase-js';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAdminClient } from '../src/lib/supabase';
import { employeesRoute } from '../src/routes/employees';
import { writeAuditLog } from '../src/services/auditService';
import type { AppEnv } from '../src/types';

vi.mock('../src/middleware/auth', () => ({ requireAuth: async (_c: unknown, next: () => Promise<void>) => next() }));
vi.mock('../src/lib/supabase', () => ({ createAdminClient: vi.fn() }));
vi.mock('../src/services/auditService', () => ({ writeAuditLog: vi.fn(), loadAuditSnapshot: vi.fn() }));

function harness({ total = 1207, permissions = ['employee.manage'], overviewError = false, missingCount = false, failingOffset = Infinity, changingCount = false } = {}) {
  const calls: Array<{ path: string; query: URLSearchParams; body: Record<string, unknown> }> = [];
  const rows = Array.from({ length: total }, (_, index) => ({
    id: `employee-${index}`, employee_code: `EMP-${index}`, first_name_th: 'ชื่อซ้ำ', last_name_th: `ลำดับ ${index}`,
    status: 'active', email: `employee-${index}@example.test`, username_ad: `private-${index}`, notes: 'private note',
  }));
  const fetcher: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const body = request.method === 'POST' ? await request.json() as Record<string, unknown> : {};
    calls.push({ path: url.pathname, query: url.searchParams, body });
    if (url.pathname.endsWith('/rpc/has_permission')) return Response.json(permissions.includes(String(body.permission_key_input)));
    if (url.pathname.endsWith('/rpc/employee_register_overview')) {
      return overviewError ? Response.json({ code: 'XX000', message: 'lifecycle unavailable' }, { status: 500 })
        : Response.json({ total, active: total, employeesWithAssignments: 2, assignmentTotal: 10002, pendingLifecycle: 3, assignmentCounts: { 'employee-0': 10001, 'employee-1206': 1 } });
    }
    if (overviewError && url.pathname.endsWith('/employee_lifecycle_events')) return Response.json({ code: 'XX000', message: 'lifecycle unavailable' }, { status: 500 });
    const isEmployees = url.pathname.endsWith('/employees') || url.pathname.endsWith('/rpc/employee_register_rows');
    const offset = Number(url.searchParams.get('offset') ?? 0);
    if (isEmployees && offset >= failingOffset) return Response.json({ code: 'XX000', message: 'page unavailable' }, { status: 500 });
    const count = isEmployees ? total + (changingCount && offset > 0 ? 1 : 0) : 0;
    const limit = Math.min(Number(url.searchParams.get('limit') ?? 123), 123);
    const selected = url.searchParams.get('select') ?? '*';
    const data = (isEmployees ? rows.slice(offset, offset + limit) : []).map((row) => selected === '*' ? row
      : Object.fromEntries(Object.entries(row).filter(([key]) => selected.split(',').map((field) => field.trim()).includes(key))));
    const headers = new Headers();
    if (!missingCount) headers.set('content-range', `0-${Math.max(0, data.length - 1)}/${count}`);
    const head = request.method === 'HEAD' || request.headers.get('prefer')?.includes('return=minimal');
    return new Response(head ? null : JSON.stringify(data), { headers });
  };
  const client = createClient('http://127.0.0.1:54321', 'test-anon-key', { auth: { persistSession: false }, global: { fetch: fetcher } });
  vi.mocked(createAdminClient).mockReturnValue(client);
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.set('requestId', 'employee-register-test'); c.set('userId', 'test-operator'); c.set('userEmail', 'operator@example.test'); c.set('supabase', client);
    await next();
  });
  app.route('/employees', employeesRoute);
  return { app, calls };
}

beforeEach(() => vi.clearAllMocks());

describe('complete employee register reads', () => {
  it('uses the same database ownership filters for listing and export', async () => {
    const { app, calls } = harness({ total: 1 });
    const departmentId = '46000000-0000-4000-8000-000000000021';
    const filters = `search=EMP%25&ownership=without&departmentId=${departmentId}&status=active`;
    expect((await app.request(`/employees?${filters}&page=2&pageSize=25`)).status).toBe(200);
    expect((await app.request(`/employees/export?${filters}`)).status).toBe(200);
    const reads = calls.filter((call) => call.path.endsWith('/rpc/employee_register_rows'));
    expect(reads.length).toBeGreaterThanOrEqual(3);
    expect(reads.every((call) => JSON.stringify(call.body.p_filters) === JSON.stringify({ search: 'EMP', status: 'active', departmentId, ownership: 'without' }))).toBe(true);
    expect(reads[0].query.get('offset')).toBe('25');
    expect(reads[0].query.get('order')).toBe('created_at.desc,id.asc');
  });

  it('exports every matching employee when the server caps each response at 123 rows', async () => {
    const { app, calls } = harness();
    const response = await app.request('/employees/export');
    const result = await response.json() as { data: { rowCount: number; csv: string } };
    expect(response.status).toBe(200);
    expect(result.data.rowCount).toBe(1207);
    expect(result.data.csv).toContain('EMP-1206');
    expect(calls.filter((call) => Number(call.query.get('offset')) > 0)).toHaveLength(9);
    expect(vi.mocked(writeAuditLog).mock.calls[0][1]).toMatchObject({ action: 'EXPORT', detail: { rowCount: 1207 } });
  });

  it.each([{ failingOffset: 123 }, { changingCount: true }, { missingCount: true }])('refuses an incomplete export without logging a successful export: %j', async (options) => {
    const { app } = harness(options);
    const response = await app.request('/employees/export');
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(await response.json()).toMatchObject({ success: false });
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it('rejects more than 5000 matching employees before reading their private export fields', async () => {
    const { app, calls } = harness({ total: 5001 });
    const response = await app.request('/employees/export');
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'EXPORT_TOO_LARGE' } });
    expect(calls.some((call) => call.query.get('select')?.includes('username_ad'))).toBe(false);
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it('returns complete purpose-specific options without private employee fields', async () => {
    const { app } = harness({ permissions: ['asset.view'] });
    const response = await app.request('/employees/options');
    const result = await response.json() as { data: Array<Record<string, unknown>> };
    expect(response.status).toBe(200);
    expect(result.data).toHaveLength(1207);
    expect(result.data[1206].employee_code).toBe('EMP-1206');
    expect(result.data[0]).not.toHaveProperty('email');
    expect(result.data[0]).not.toHaveProperty('username_ad');
    expect(result.data[0]).not.toHaveProperty('notes');
  });

  it('returns a database-computed summary instead of counting a capped assignment response', async () => {
    const { app } = harness();
    const response = await app.request('/employees/overview');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { assignmentTotal: 10002, employeesWithAssignments: 2, pendingLifecycle: 3 } });
  });

  it('reports a lifecycle/summary failure instead of a successful zero', async () => {
    const { app } = harness({ overviewError: true });
    const response = await app.request('/employees/overview');
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ error: { code: 'EMPLOYEES_OVERVIEW_FAILED' } });
  });

  it('does not expose the employee register or summary through picker permissions', async () => {
    const { app, calls } = harness({ permissions: ['asset.view'] });
    for (const path of ['/employees', '/employees/export', '/employees/overview']) expect((await app.request(path)).status).toBe(403);
    expect(calls.some((call) => call.path.endsWith('/rpc/employee_register_rows') || call.path.endsWith('/rpc/employee_register_overview'))).toBe(false);
  });
});
