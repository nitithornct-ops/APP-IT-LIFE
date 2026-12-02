import { Hono } from 'hono';
import { expect, it, vi } from 'vitest';
import { ticketsRoute } from '../src/routes/tickets';
import type { AppEnv, Bindings } from '../src/types';

vi.mock('../src/middleware/auth', () => ({ requireAuth: async (_c: unknown, next: () => Promise<void>) => next() }));

const id = '00000000-0000-4000-8000-000000000001';
function harness() {
  const current = { id, status: 'ใหม่', assignee_id: null };
  const rpc = vi.fn(async (name: string, args: Record<string, string>) => {
    if (name !== 'has_permission') throw new Error('A denied transition must never reach the mutation RPC.');
    return { data: ['ticket.update','ticket.assign'].includes(args.permission_key_input), error: null };
  });
  const query = {
    select: () => query, eq: () => query,
    maybeSingle: async () => ({ data: current, error: null }),
    in: async () => ({ data: [current], error: null }),
  };
  const client = { rpc, from: () => query };
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.set('requestId', 'triage-permission-test'); c.set('userId', id); c.set('supabase', client as never);
    await next();
  });
  app.route('/tickets', ticketsRoute);
  const request = (path: string, body: unknown) => app.request(`/tickets/${path}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, {} as Bindings);
  return { request, rpc };
}

it.each(['รับเรื่องแล้ว', 'กำลังดำเนินการ'])('returns 403 when a technician skips initial triage to %s', async status => {
  const { request, rpc } = harness();
  const response = await request(id, { status });
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ error: { code: 'PERMISSION_DENIED' } });
  expect(rpc.mock.calls.every(([name]) => name === 'has_permission')).toBe(true);
});

it.each(['รับเรื่องแล้ว', 'กำลังดำเนินการ'])('rejects initial triage to %s in bulk without invoking the database mutation', async status => {
  const { request, rpc } = harness();
  const response = await request('bulk', { ids: [id], status });
  expect(response.status).toBe(200);
  expect(await response.text()).toContain('PERMISSION_DENIED');
  expect(rpc.mock.calls.every(([name]) => name === 'has_permission')).toBe(true);
});
