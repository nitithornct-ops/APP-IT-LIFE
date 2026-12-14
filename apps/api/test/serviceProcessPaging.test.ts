import { Hono } from 'hono';
import { expect, it, vi } from 'vitest';
import { changesRoute } from '../src/routes/changes';
import { problemsRoute } from '../src/routes/problems';
import type { AppEnv, Bindings } from '../src/types';

vi.mock('../src/middleware/auth', () => ({ requireAuth: async (_c: unknown, next: () => Promise<void>) => next() }));
vi.mock('../src/services/auditService', () => ({ writeAuditLog: vi.fn(), loadAuditSnapshot: vi.fn() }));

function app(route: Hono<AppEnv>, records: Record<string, unknown>[]) {
  const app = new Hono<AppEnv>();
  const from = () => {
    let rows = [...records]; let head = false; let start = 0; let end = Infinity;
    const query = {
      select(_select: string, options?: { head?: boolean }) { head = Boolean(options?.head); return query; },
      eq(key: string, value: unknown) { rows = rows.filter((row) => row[key] === value); return query; },
      is(key: string, value: unknown) { rows = rows.filter((row) => (row[key] ?? null) === value); return query; },
      neq(key: string, value: unknown) { rows = rows.filter((row) => row[key] !== value); return query; },
      in(key: string, values: unknown[]) { rows = rows.filter((row) => values.includes(row[key])); return query; },
      or(expression: string) { const terms = expression.split(',').map((term) => term.split('.ilike.%')); rows = rows.filter((row) => terms.some(([key, term]) => String(row[key] ?? '').includes(term.slice(0, -1)))); return query; },
      order() { return query; }, range(from: number, to: number) { start = from; end = to + 1; return query; },
      then(resolve: (result: unknown) => unknown) { return resolve({ data: head ? null : rows.slice(start, end), count: rows.length, error: null }); },
    };
    return query;
  };
  app.use('*', async (c, next) => { c.set('requestId', 'paging-test'); c.set('supabase', { from, rpc: async () => ({ data: true, error: null }) } as never); await next(); });
  app.route('/records', route); return app;
}

it('counts all visible Changes beyond page one and applies the same filters to each count', async () => {
  const rows: Record<string, unknown>[] = Array.from({ length: 137 }, (_, index) => ({ id: index, status: index < 120 ? 'ยื่นคำขอ' : 'ติดตั้งใช้งานแล้ว', risk_level: index < 125 ? 'ต่ำ' : 'สูง', archived_at: null }));
  rows.push({ id: 999, status: 'ยื่นคำขอ', risk_level: 'ต่ำ', archived_at: '2026-01-01' });
  const api = app(changesRoute, rows);
  expect(await (await api.request('/records/summary', {}, {} as Bindings)).json()).toMatchObject({ data: { total: 137, pendingTest: 120, deployed: 17 } });
  const filter = new URLSearchParams({ riskLevel: 'สูง' });
  expect(await (await api.request(`/records/summary?${filter}`, {}, {} as Bindings)).json()).toMatchObject({ data: { total: 12, pendingTest: 0, deployed: 12 } });
});
it('returns records after the old first 100 Changes', async () => {
  const rows = Array.from({ length: 137 }, (_, id) => ({ id, archived_at: null }));
  const response = await app(changesRoute, rows).request('/records?page=11&pageSize=10', {}, {} as Bindings);
  expect(await response.json()).toMatchObject({ data: { items: rows.slice(100, 110), pagination: { totalItems: 137, page: 11, totalPages: 14 } } });
});
it('counts all open Problems and keeps search, status and priority consistent', async () => {
  const rows = Array.from({ length: 137 }, (_, id) => ({ id, title: id < 120 ? 'Network issue' : 'Other issue', status: id < 125 ? 'เปิด' : 'ปิด', priority: id < 120 ? 'สูง' : 'ต่ำ' }));
  const api = app(problemsRoute, rows);
  expect(await (await api.request('/records/summary', {}, {} as Bindings)).json()).toMatchObject({ data: { total: 137, open: 125 } });
  const filter = new URLSearchParams({ search: 'Network', priority: 'สูง', status: 'เปิด' });
  expect(await (await api.request(`/records/summary?${filter}`, {}, {} as Bindings)).json()).toMatchObject({ data: { total: 120, open: 120 } });
});
