import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppEnv, Bindings } from '../src/types';

const state = vi.hoisted(() => ({
  permissions: ['user.manage', 'role.manage', 'employee.manage', 'approval_group.manage', 'access_registry.manage'],
  calls: [] as Array<[string, unknown]>,
  error: null as { code: string; message: string } | null,
  sync: vi.fn(),
}));
const targetId = '44000000-0000-4000-8000-000000000001';
const actorId = '44000000-0000-4000-8000-000000000002';
const reviewId = '44000000-0000-4000-8000-000000000003';
const profile = { id: targetId, status: 'active', employment_status: 'active', full_name: 'Synthetic User' };

vi.mock('../src/middleware/auth', () => ({ requireAuth: async (_c: unknown, next: () => Promise<void>) => next() }));
vi.mock('../src/services/auditService', () => ({ loadAuditSnapshot: async () => ({ ...profile }), writeAuditLog: vi.fn() }));
vi.mock('../src/services/notificationService', () => ({ sendNotification: vi.fn(), notifyItAdmins: vi.fn() }));
vi.mock('../src/services/personnelService', async (importOriginal) => ({ ...await importOriginal<object>(), dispatchAccountAuthSync: state.sync }));

const client = {
  auth: { admin: { updateUserById: vi.fn() } },
  rpc: vi.fn(async (name: string, args?: Record<string, unknown>) => {
    state.calls.push([name, args]);
    if (name === 'has_permission') return { data: state.permissions.includes(String(args?.permission_key_input)), error: null };
    if (['deactivate_user_access', 'decide_user_access_review', 'create_user_access_review'].includes(name)) {
      return { data: { id: reviewId, status: args?.status_input ?? 'pending', suspendedCount: 3 }, error: state.error };
    }
    return { data: null, error: null };
  }),
  from(table: string) {
    let mutation = false;
    const query = {
      select: (fields?: string) => { state.calls.push(['select', { table, fields }]); return query; },
      update: (patch: unknown) => { mutation = true; state.calls.push(['update', { table, patch }]); return query; },
      eq: (field: string, value: unknown) => { state.calls.push(['eq', { field, value }]); return query; },
      is: (field: string, value: unknown) => { state.calls.push(['is', { field, value }]); return query; },
      not: (field: string, op: string, value: unknown) => { state.calls.push(['not', { field, op, value }]); return query; },
      or: (filter: string) => { state.calls.push(['or', filter]); return query; },
      order: () => query,
      range: (from: number, to: number) => { state.calls.push(['range', [from, to]]); return query; },
      maybeSingle: async () => ({ data: table === 'user_access_reviews' ? { id: reviewId, user_id: targetId, reviewer_id: actorId, requested_by: 'someone-else', status: 'pending' } : { ...profile }, error: null }),
      then: (resolve: (value: unknown) => unknown) => resolve({ data: mutation ? null : [], count: 126, error: mutation ? state.error : null }),
    };
    return query;
  },
};
vi.mock('../src/lib/supabase', () => ({ createAdminClient: () => client }));

import { usersRoute } from '../src/routes/users';
import { approvalGroupsRoute } from '../src/routes/approvalGroups';
import { accessRegistryRoute } from '../src/routes/accessRequests';

function request(path: string, method = 'GET', body?: unknown) {
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.set('requestId', 'personnel-test'); c.set('userId', actorId); c.set('userEmail', 'operator@example.test'); c.set('supabase', client as never);
    await next();
  });
  app.route('/users', usersRoute); app.route('/approval-groups', approvalGroupsRoute); app.route('/access-registry', accessRegistryRoute);
  return app.request(path, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }, {} as Bindings);
}

beforeEach(() => {
  state.calls = []; state.error = null;
  state.permissions = ['user.manage', 'role.manage', 'employee.manage', 'approval_group.manage', 'access_registry.manage'];
  state.sync.mockReset().mockImplementation(async () => { state.calls.push(['auth-sync', null]); return { processed: 1, failed: 0 }; });
  client.auth.admin.updateUserById.mockClear();
});

describe('personnel API trust boundaries', () => {
  it('does not ban the last administrator before a rejected database update', async () => {
    state.error = { code: '23514', message: 'LAST_SUPER_ADMIN' };
    const response = await request(`/users/${targetId}`, 'PATCH', { status: 'inactive' });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: 'LAST_SUPER_ADMIN' } });
    expect(state.sync).not.toHaveBeenCalled();
    expect(client.auth.admin.updateUserById).not.toHaveBeenCalled();
  });

  it('commits profile status before synchronizing Auth and reports a retryable projection failure', async () => {
    state.sync.mockImplementation(async () => { state.calls.push(['auth-sync', null]); throw new Error('Auth unavailable'); });
    const response = await request(`/users/${targetId}`, 'PATCH', { status: 'inactive' });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { authSyncPending: true } });
    expect(state.calls.findIndex(([name]) => name === 'update')).toBeLessThan(state.calls.findIndex(([name]) => name === 'auth-sync'));
    expect(client.auth.admin.updateUserById).not.toHaveBeenCalled();
  });

  it('blocks self-deactivation without changing Auth or the profile', async () => {
    const response = await request(`/users/${actorId}`, 'PATCH', { employmentStatus: 'terminated' });
    expect(response.status).toBe(409);
    expect(state.calls.some(([name]) => name === 'update')).toBe(false);
    expect(state.sync).not.toHaveBeenCalled();
  });

  it('uses the same guard when deactivating through the access registry', async () => {
    state.permissions = ['access_registry.manage'];
    state.error = { code: '23514', message: 'LAST_SUPER_ADMIN' };
    const response = await request('/access-registry/deactivate', 'POST', { userId: targetId, reason: 'Synthetic termination' });
    expect(response.status).toBe(409);
    expect(state.sync).not.toHaveBeenCalled();
    expect(client.auth.admin.updateUserById).not.toHaveBeenCalled();
  });

  it('delegates review revocation to the atomic command instead of updating only the review label', async () => {
    const response = await request(`/users/${targetId}/access-review/${reviewId}`, 'PATCH', { status: 'revoked', decisionNote: 'No access needed' });
    expect(response.status).toBe(200);
    expect(state.calls).toContainEqual(['decide_user_access_review', expect.objectContaining({ target_user_id: targetId, actor_id_input: actorId, status_input: 'revoked' })]);
    expect(state.calls.some(([name]) => name === 'update')).toBe(false);
  });

  it('lets a group manager search beyond 100 users without user.manage or private profile fields', async () => {
    state.permissions = ['approval_group.manage'];
    const response = await request('/approval-groups/user-options?page=5&pageSize=25&search=EMP-126');
    expect(response.status).toBe(200);
    expect(state.calls).toContainEqual(['range', [100, 124]]);
    expect(state.calls).toContainEqual(['select', { table: 'profiles', fields: 'id,full_name,username,employee_code' }]);
    expect(state.calls).toContainEqual(['is', { field: 'account_deleted_at', value: null }]);
    expect(state.calls).toContainEqual(['or', expect.stringContaining('employee_code.ilike.%EMP-126%')]);
    expect((await request('/users')).status).toBe(403);
  });

  it('denies the purpose-specific picker to callers without group-management permission', async () => {
    state.permissions = ['user.manage'];
    expect((await request('/approval-groups/user-options')).status).toBe(403);
    expect(state.calls.some(([name]) => name === 'select')).toBe(false);
  });
});
