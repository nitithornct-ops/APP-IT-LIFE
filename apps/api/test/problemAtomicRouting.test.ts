import { Hono } from 'hono';
import { expect, it, vi } from 'vitest';
import type { AppEnv, Bindings } from '../src/types';
import { problemsRoute } from '../src/routes/problems';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock('../src/lib/supabase', () => ({ createAdminClient: () => ({ rpc: mocks.rpc, from: mocks.from }) }));
vi.mock('../src/middleware/auth', () => ({ requireAuth: async (_c: unknown, next: () => Promise<void>) => next() }));
vi.mock('../src/services/auditService', () => ({ writeAuditLog: vi.fn(), loadAuditSnapshot: vi.fn() }));

it('passes the validated update and links to the atomic database operation', async () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const ci = '00000000-0000-4000-8000-000000000002';
  mocks.rpc.mockReset().mockResolvedValue({ data: { id }, error: null });
  const query = { select: () => query, eq: () => query, single: async () => ({ data: { id, title: 'Updated' }, error: null }) };
  mocks.from.mockReset().mockReturnValue(query);
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.set('requestId', 'problem-test'); c.set('userId', id); c.set('userEmail', 'test@example.test');
    c.set('supabase', { rpc: async () => ({ data: true, error: null }) } as never);
    await next();
  });
  app.route('/problems', problemsRoute);
  const response = await app.request(`/problems/${id}`, {
    method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Updated', configurationItemIds: [ci] }),
  }, {} as Bindings);
  expect(response.status).toBe(200);
  expect(mocks.rpc).toHaveBeenCalledWith('update_problem_atomic', expect.objectContaining({
    problem_id_input: id, patch_input: { title: 'Updated' }, ci_ids_input: [ci], change_ids_input: null,
  }));
  expect(await response.json()).toMatchObject({ success: true, data: { title: 'Updated' } });
});

it('creates the main record, fix and all relationships with one atomic call', async () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const change = '00000000-0000-4000-8000-000000000002';
  mocks.rpc.mockReset().mockResolvedValue({ data: { id }, error: null });
  const query = { select: () => query, eq: () => query, single: async () => ({ data: { id, title: 'Created' }, error: null }) };
  mocks.from.mockReset().mockReturnValue(query);
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.set('requestId', 'problem-create'); c.set('userId', id); c.set('userEmail', 'test@example.test');
    c.set('supabase', { rpc: async () => ({ data: true, error: null }) } as never);
    await next();
  });
  app.route('/problems', problemsRoute);
  const response = await app.request('/problems', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Created', permanentFix: 'Fix', changeIds: [change] }),
  }, {} as Bindings);
  expect(response.status).toBe(201);
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('create_problem_atomic', expect.objectContaining({
    problem_input: expect.objectContaining({ title: 'Created', permanent_fix: 'Fix' }),
    incident_ids_input: [], ticket_ids_input: [], ci_ids_input: [], change_ids_input: [change], actor_id_input: id,
  }));
  expect(mocks.from).toHaveBeenCalledExactlyOnceWith('problems');
});
