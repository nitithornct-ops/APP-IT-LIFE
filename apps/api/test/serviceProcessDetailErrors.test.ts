import { Hono } from 'hono';
import { expect, it, vi } from 'vitest';
import { changesRoute } from '../src/routes/changes';
import { problemsRoute } from '../src/routes/problems';
import { incidentsRoute } from '../src/routes/incidents';
import { accessRequestsRoute } from '../src/routes/accessRequests';
import type { AppEnv, Bindings } from '../src/types';

vi.mock('../src/middleware/auth', () => ({ requireAuth: async (_c: unknown, next: () => Promise<void>) => next() }));
vi.mock('../src/services/auditService', () => ({ writeAuditLog: vi.fn(), loadAuditSnapshot: vi.fn() }));
it.each([
  ['Change', changesRoute], ['Problem', problemsRoute], ['Incident', incidentsRoute], ['Access Request', accessRequestsRoute],
] as const)('distinguishes an unavailable database from a missing %s', async (_name, route) => {
  let unavailable = true;
  const from = () => {
    const result = () => ({ data: null, error: unavailable ? { code: '08006', message: 'simulated database outage' } : null });
    const query = { select: () => query, eq: () => query, or: () => query, order: () => query, maybeSingle: async () => result(), then: (resolve: (value: unknown) => unknown) => resolve(result()) };
    return query;
  };
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => { c.set('requestId', 'detail-error-test'); c.set('supabase', { from, rpc: async () => ({ data: true, error: null }) } as never); await next(); });
  app.route('/records', route);
  expect((await app.request('/records/record-id', {}, {} as Bindings)).status).toBe(500);
  unavailable = false;
  expect((await app.request('/records/record-id', {}, {} as Bindings)).status).toBe(404);
});
