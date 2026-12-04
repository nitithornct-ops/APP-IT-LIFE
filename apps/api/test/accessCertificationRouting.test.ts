import type { Context } from 'hono';
import { beforeEach, expect, it, vi } from 'vitest';
import app from '../src/index';
import type { AppEnv, Bindings } from '../src/types';

const state = vi.hoisted(() => ({ permissions: ['access_registry.manage'], tables: [] as string[] }));
const campaignId = '11111111-1111-4111-8111-111111111111';
const registryId = '22222222-2222-4222-8222-222222222222';
const campaign = { id: campaignId, campaign_code: 'ACL-Q4', name: 'รอบทบทวนสิทธิ์', status: 'open', due_date: '2099-12-31', escalation_count: 0 };

function client() {
  return {
    rpc: async (_name: string, args: { permission_key_input: string }) => ({ data: state.permissions.includes(args.permission_key_input), error: null }),
    from(table: string) {
      state.tables.push(table);
      const rows = table === 'access_certification_campaigns' ? [campaign]
        : table === 'user_access_registry' ? [{ id: registryId, access_control_item: null }] : [];
      const query = {
        select() { return query; }, order() { return query; }, eq() { return query; }, in() { return query; }, limit() { return query; },
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then(resolve: (value: unknown) => unknown) { return Promise.resolve({ data: rows, error: null }).then(resolve); },
      };
      return query;
    },
  };
}

vi.mock('../src/middleware/auth', async (load) => ({
  ...await load<typeof import('../src/middleware/auth')>(),
  requireAuth: async (c: Context<AppEnv>, next: () => Promise<void>) => {
    c.set('supabase', client() as never);
    c.set('userId', 'test-user');
    c.set('userEmail', 'test@example.test');
    await next();
  },
}));
vi.mock('../src/lib/supabase', async (load) => ({
  ...await load<typeof import('../src/lib/supabase')>(),
  createAdminClient: () => client(),
}));
vi.mock('../src/services/auditService', () => ({ writeAuditLog: vi.fn() }));

const env = { ENVIRONMENT: 'test' } as Bindings;

beforeEach(() => { state.permissions = ['access_registry.manage']; state.tables = []; });

it.each(['access_registry.manage', 'access_registry.review', 'audit.view'])('loads campaigns through the production router for %s', async (permission) => {
  state.permissions = [permission];
  const response = await app.request('/api/v1/access-registry/campaigns', {}, env);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ success: true, data: [{ id: campaignId, name: 'รอบทบทวนสิทธิ์', stats: { pending: 0 } }] });
  expect(state.tables).toContain('access_certification_campaigns');
  expect(state.tables).not.toContain('user_access_registry');
});

it('loads campaign options through the nested route', async () => {
  const response = await app.request('/api/v1/access-registry/campaigns/options', {}, env);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ success: true, data: { systems: [], reviewers: [] } });
});

it('keeps campaign permissions separate from registry read access', async () => {
  state.permissions = ['access_request.view'];
  const response = await app.request('/api/v1/access-registry/campaigns', {}, env);
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ success: false, error: { code: 'PERMISSION_DENIED' } });
  expect(state.tables).toEqual([]);
});

it('still loads a registry entry by UUID', async () => {
  const response = await app.request(`/api/v1/access-registry/${registryId}`, {}, env);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ success: true, data: { id: registryId } });
});

it('still rejects an invalid registry identifier', async () => {
  const response = await app.request('/api/v1/access-registry/not-a-uuid', {}, env);
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ success: false, error: { code: 'VALIDATION_ERROR' } });
  expect(state.tables).toEqual([]);
});
