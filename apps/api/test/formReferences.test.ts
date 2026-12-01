import { Hono } from 'hono';
import type { Context, Next } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppEnv } from '../src/types';
import { formsRoute } from '../src/routes/forms';

const state = vi.hoisted(() => ({
  permissions: ['form.view'],
  rows: {} as Record<string, Array<Record<string, unknown>>>,
  tables: [] as string[],
  error: null as { message: string } | null,
  admin: vi.fn(() => { throw new Error('references must not use a service role'); }),
}));
vi.mock('../src/middleware/auth', () => ({ requireAuth: async (c: Context<AppEnv>, next: Next) => {
  c.set('requestId', 'references-test'); c.set('userId', 'synthetic-user');
  c.set('supabase', {
    rpc: async (_name: string, args: { permission_key_input: string }) => ({ data: state.permissions.includes(args.permission_key_input), error: null }),
    from: (table: string) => {
      state.tables.push(table);
      const query = { select: () => query, eq: () => query, order: () => query, limit: async () => ({ data: state.rows[table] ?? [], error: state.error }) };
      return query;
    },
  } as never);
  await next();
} }));
vi.mock('../src/lib/supabase', () => ({ createAdminClient: state.admin }));
vi.mock('../src/services/auditService', () => ({ writeAuditLog: vi.fn(), loadAuditSnapshot: vi.fn() }));

const app = new Hono<AppEnv>().route('/forms', formsRoute);
beforeEach(() => { state.permissions = ['form.view']; state.rows = {}; state.tables = []; state.error = null; state.admin.mockClear(); });

describe('form references record visibility', () => {
  it('returns no restricted records when the user-scoped RLS queries return none', async () => {
    const response = await app.request('/forms/references', {}, {});
    expect(response.status).toBe(200);
    const body = await response.json() as { data: { vendors: unknown[]; tickets: unknown[]; sources: Record<string, unknown[]> } };
    expect(body.data.vendors).toEqual([]);
    expect(body.data.tickets).toEqual([]);
    expect(Object.values(body.data.sources).every((rows) => rows.length === 0)).toBe(true);
    expect(state.admin).not.toHaveBeenCalled();
    expect(state.tables).toHaveLength(8);
  });

  it('preserves the response contract for visible records, including owned tickets', async () => {
    state.rows = { tickets: [{ id: 'owned-ticket', title: 'Visible to requester' }], vendors: [{ id: 'allowed-vendor' }], governance_risks: [{ id: 'allowed-risk' }] };
    const response = await app.request('/forms/references', {}, {});
    const body = await response.json() as { data: { vendors: unknown[]; tickets: unknown[]; sources: Record<string, unknown[]> } };
    expect(response.status).toBe(200);
    expect(body.data.tickets).toEqual(state.rows.tickets);
    expect(body.data.sources.ticket).toEqual(state.rows.tickets);
    expect(body.data.sources.risk).toEqual(state.rows.governance_risks);
    expect(body.data.sources.audit).toEqual([]);
    expect(body.data.vendors).toEqual(state.rows.vendors);
    expect(state.admin).not.toHaveBeenCalled();
  });

  it('still requires form.view before reading any records', async () => {
    state.permissions = [];
    const response = await app.request('/forms/references', {}, {});
    expect(response.status).toBe(403);
    expect(state.tables).toEqual([]);
  });

  it('fails closed on user-scoped query errors without retrying as admin', async () => {
    state.error = { message: 'synthetic query failure' };
    const response = await app.request('/forms/references', {}, {});
    expect(response.status).toBe(400);
    expect(state.admin).not.toHaveBeenCalled();
  });
});
