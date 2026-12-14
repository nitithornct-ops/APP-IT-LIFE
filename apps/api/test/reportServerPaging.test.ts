import { createClient } from '@supabase/supabase-js';
import { Hono } from 'hono';
import { beforeEach, expect, it, vi } from 'vitest';
import { reportsRoute } from '../src/routes/reports';
import type { AppEnv, Bindings } from '../src/types';

const mocks = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('../src/lib/supabase', () => ({ createAdminClient: () => mocks.client }));
vi.mock('../src/middleware/auth', () => ({ requireAuth: async (_c: unknown, next: () => Promise<void>) => next() }));
vi.mock('../src/services/auditService', () => ({ writeAuditLog: vi.fn() }));
let app: Hono<AppEnv>;
let calls: Array<Record<string, unknown>>;
beforeEach(() => {
  calls = [];
  const client = createClient('https://report.example.test', 'test-key', { global: { fetch: async (input, init) => {
    const table = new URL(String(input)).pathname.split('/').at(-1);
    if (table === 'has_permission') return Response.json(true);
    if (table === 'my_permissions') return Response.json(['report.view','ticket.view'].map((permission_key) => ({ permission_key })));
    if (table === 'report_definitions') return Response.json([]);
    if (table === 'report_exports') return Response.json([]);
    if (table === 'report_page_metrics') {
      calls.push(JSON.parse(String(init?.body)));
      return Response.json({ page: [{ table: 'tickets', id: 'ticket-old' }], filteredTotal: 5001,
        stats: { total: 5001, open: 5001, completed: 0, overdue: 0, critical: 0, paused: 0, warning: 0, amount: 0, rating_count: 0, rating_sum: 0 },
        sources: [{ label: 'Ticket', value: 5001 }], statuses: [], categories: [], trend: [], employeeCounts: [], csat: null });
    }
    if (table === 'tickets') return Response.json([{ id: 'ticket-old', ticket_no: 'TCK-OLD', title: 'Older ticket', status: 'pending', priority: 'low', created_at: '2026-10-01T00:00:00Z' }], { headers: { 'content-range': '0-0/1' } });
    throw new Error(`Unexpected table ${table}`);
  } } });
  mocks.client = client;
  app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.set('requestId', 'report-page'); c.set('userId', 'test-user'); c.set('userEmail', 'test@example.test'); c.set('supabase', client);
    await next();
  });
  app.route('/reports', reportsRoute);
});

it('hydrates only page IDs and keeps complete aggregate metrics and comparisons', async () => {
  const response = await app.request('/reports/service-desk/page?rangeDays=30&page=201&search=Older', {}, {} as Bindings);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ data: {
    rows: [{ id: 'ticket-old', code: 'TCK-OLD' }], totalRows: 5001, summary: { total: 5001 },
    pagination: { page: 201, pageSize: 25, total: 5001 }, comparison: expect.arrayContaining([expect.objectContaining({ current: 5001, previous: 5001, delta: 0 })]),
  } });
  expect(calls).toHaveLength(2);
  expect(calls[0]).toMatchObject({ report_input: 'service-desk', page_input: 201, search_input: 'Older' });
  expect(calls[1]).toMatchObject({ page_input: 1, search_input: '' });
});

it('rejects invalid page input before accessing report data', async () => {
  const response = await app.request('/reports/service-desk/page?page=0', {}, {} as Bindings);
  expect(response.status).toBe(400);
  expect(calls).toEqual([]);
});

it('returns complete print HTML instead of printing the current browser page', async () => {
  const response = await app.request('/reports/service-desk/exports/print', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rangeDays: 0, comparePrevious: false }),
  }, {} as Bindings);
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(200);
  expect(body).toMatchObject({ data: { recorded: true, html: expect.stringContaining('Older ticket') } });
});
