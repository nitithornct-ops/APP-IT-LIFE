import { createClient } from '@supabase/supabase-js';
import { Hono } from 'hono';
import { beforeEach, expect, it, vi } from 'vitest';
import { dashboardRoute } from '../src/routes/dashboard';
import type { AppEnv, Bindings } from '../src/types';

const mocks = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('../src/lib/supabase', () => ({ createAdminClient: () => mocks.client }));
vi.mock('../src/middleware/auth', () => ({ requireAuth: async (_c: unknown, next: () => Promise<void>) => next() }));

const actor = '00000000-0000-4000-8000-000000000001';
type Row = Record<string, unknown>;
type WorkResponse = { data: { summary: Record<string, number>; items: Row[]; teamQueue: Row[] } };
let tables: Record<string, Row[]>;
let permissions: string[];
let requests: URL[];
let app: Hono<AppEnv>;

beforeEach(() => {
  tables = { profiles: [{ id: actor, full_name: 'Operator', email: 'operator@example.test' }] };
  permissions = ['ticket.view', 'ticket.update', 'compliance.view', 'service_request.view'];
  requests = [];
  // Exercise the real route and Supabase query builder with a PostgREST row cap
  // smaller than the requested page, so removing .limit alone cannot pass.
  const client = createClient('https://my-work.example.test', 'test-key', { global: { fetch: async (input) => {
    const url = new URL(String(input));
    requests.push(url);
    const table = url.pathname.split('/').at(-1)!;
    if (table === 'my_permissions') return Response.json(permissions.map((permission_key) => ({ permission_key })));
    if (table === 'has_permission') return Response.json(true);
    let rows = tables[table] ?? [];
    for (const [key, value] of url.searchParams) {
      if (value.startsWith('eq.')) rows = rows.filter((row) => String(row[key]) === value.slice(3));
      if (value === 'is.null') rows = rows.filter((row) => row[key] == null);
    }
    if (url.searchParams.has('order')) {
      const orders = url.searchParams.get('order')!.split(',').map((order) => order.split('.')[0]);
      rows = [...rows].sort((a, b) => {
        for (const key of orders) { const result = String(a[key] ?? '').localeCompare(String(b[key] ?? '')); if (result) return result; }
        return 0;
      });
    }
    if (table === 'profiles') return Response.json(rows[0] ?? null);
    const offset = Number(url.searchParams.get('offset') ?? 0);
    const size = Math.min(Number(url.searchParams.get('limit') ?? 37), 37);
    const page = rows.slice(offset, offset + size);
    return Response.json(page, { headers: { 'content-range': `${offset}-${offset + page.length - 1}/${rows.length}` } });
  } } });
  mocks.client = client;
  app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.set('requestId', 'my-work-test'); c.set('userId', actor); c.set('userEmail', 'operator@example.test'); c.set('supabase', client);
    await next();
  });
  app.route('/dashboard', dashboardRoute);
});

it('counts and ranks work beyond old per-source and team limits, including owner matching after paging', async () => {
  tables.tickets = [
    ...Array.from({ length: 1205 }, (_, index) => ({ id: `assigned-${index}`, assignee_id: actor, ticket_no: `${index}`, title: 'Assigned', status: 'เปิด', priority: index === 1204 ? 'วิกฤต' : 'ต่ำ', due_at: null })),
    ...Array.from({ length: 75 }, (_, index) => ({ id: `team-${index}`, assignee_id: null, ticket_no: `${index}`, title: 'Team', status: 'เปิด', priority: 'ต่ำ', due_at: null })),
  ];
  tables.compliance_corrective_actions = Array.from({ length: 251 }, (_, index) => ({ id: `capa-${String(index).padStart(3, '0')}`, action_code: `${index}`, title: 'CAPA', status: 'เปิด', owner: index === 250 ? 'Operator' : 'Other', due_date: null }));
  tables.approval_group_members = [{ id: 'member', group_id: 'group', user_id: actor, status: 'active' }];
  tables.service_requests = Array.from({ length: 105 }, (_, index) => ({ id: `approval-${index}`, approval_group_id: 'group', assignee_id: null, status: 'รออนุมัติ', service_code: `${index}`, service_name: 'Service', due_at: null }));
  const response = await app.request('/dashboard/my-work', {}, {} as Bindings);
  expect(response.status).toBe(200);
  const { data } = await response.json() as WorkResponse;
  expect(data.summary).toMatchObject({ total: 1311, approvals: 105, teamQueue: 75 });
  expect(data.items[0].id).toBe('assigned-1204');
  expect(data.items.some((item: Row) => item.id === 'capa-250')).toBe(true);
  expect(data.teamQueue).toHaveLength(75);
  expect(requests.some((url) => Number(url.searchParams.get('offset')) > 1000)).toBe(true);
});

it('returns an explicit incomplete-data error rather than partial totals beyond the safety budget', async () => {
  tables.tickets = Array.from({ length: 5001 }, (_, index) => ({ id: `${index}`, assignee_id: actor, status: 'เปิด' }));
  const response = await app.request('/dashboard/my-work', {}, {} as Bindings);
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ success: false, error: { code: 'MY_WORK_INCOMPLETE' } });
});

it('does not query or expose sources without module permissions', async () => {
  permissions = [];
  tables.tickets = [{ id: 'hidden', assignee_id: actor }];
  const response = await app.request('/dashboard/my-work', {}, {} as Bindings);
  expect(response.status).toBe(200);
  const { data } = await response.json() as WorkResponse;
  expect(data.items).toEqual([]);
  expect(data.teamQueue).toEqual([]);
  expect(requests.some((url) => url.pathname.endsWith('/tickets'))).toBe(false);
});
