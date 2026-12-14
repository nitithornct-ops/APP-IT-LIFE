import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppEnv, Bindings } from '../src/types';
import { requireAuth } from '../src/middleware/auth';
import { authRoute } from '../src/routes/auth';

const state = vi.hoisted(() => ({
  profile: { id: 'synthetic-user', status: 'active', mfa_enabled: true },
  verifiedFactor: false,
  invalidSession: false,
  writes: [] as Array<Record<string, unknown>>,
}));
vi.mock('../src/lib/supabase', () => ({
  createPublicAuthClient: vi.fn(),
  createUserScopedClient: () => ({
    auth: { getUser: async () => ({
      data: { user: state.invalidSession ? null : { id: state.profile.id, email: 'user@mfa.test', factors: state.verifiedFactor ? [{ status: 'verified' }] : [] } },
      error: state.invalidSession ? { message: 'invalid session' } : null,
    }) },
    rpc: async () => ({ data: [{ ...state.profile }], error: null }),
  }),
  createAdminClient: () => ({ from: () => {
    const query = {
      update: (patch: Record<string, unknown>) => { state.writes.push(patch); return query; },
      eq: () => query, select: () => query,
      maybeSingle: async () => {
        state.profile.mfa_enabled = true;
        return { data: { ...state.profile }, error: null };
      },
    };
    return query;
  } }),
}));
vi.mock('../src/services/auditService', () => ({
  loadAuditSnapshot: async () => ({ ...state.profile }), writeAuditLog: vi.fn(), sha256Hex: vi.fn(),
}));

const env: Bindings = {
  SUPABASE_URL: 'https://example.invalid', SUPABASE_ANON_KEY: 'synthetic',
  SUPABASE_SERVICE_ROLE_KEY: 'synthetic', ALLOWED_ORIGINS: '', ENVIRONMENT: 'test',
};
const app = new Hono<AppEnv>();
app.use('*', async (c, next) => { c.set('requestId', 'mfa-boundary-test'); await next(); });
app.route('/auth', authRoute);
app.get('/business', requireAuth, (c) => c.json({ allowed: true }));
function request(path: string, aal: string, method = 'GET') {
  // The Supabase getUser mock authenticates this synthetic token; it is never sent to a network.
  const token = `synthetic.${btoa(JSON.stringify({ aal }))}.synthetic`;
  return app.request(path, { method, headers: { authorization: `Bearer ${token}` } }, env);
}
beforeEach(() => {
  state.profile = { id: 'synthetic-user', status: 'active', mfa_enabled: true };
  state.verifiedFactor = false; state.invalidSession = false; state.writes = [];
});

describe('MFA enrollment and session boundary', () => {
  it('blocks business access at AAL1 but preserves MFA policy/enrollment discovery', async () => {
    expect((await request('/business', 'aal1')).status).toBe(403);
    const response = await request('/auth/mfa-policy', 'aal1');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { required: true, currentLevel: 'aal1', needsEnrollment: true } });
  });
  it('preserves the MFA challenge for enrolled users', async () => {
    state.verifiedFactor = true;
    expect((await request('/business', 'aal1')).status).toBe(403);
    expect(await (await request('/auth/mfa-policy', 'aal1')).json()).toMatchObject({ data: { required: true, enrolled: true, needsEnrollment: false } });
  });
  it('allows business access after MFA verification', async () => {
    state.verifiedFactor = true;
    expect((await request('/business', 'aal2')).status).toBe(200);
  });
  it('keeps MFA opt-in with the account switch off, including stale factors', async () => {
    state.profile.mfa_enabled = false; state.verifiedFactor = true;
    expect((await request('/business', 'aal1')).status).toBe(200);
  });
  it.each(['aal1', 'aal2'])('denies inactive accounts before MFA bootstrap or business access at %s', async (aal) => {
    state.profile.status = 'inactive';
    expect((await request('/business', aal)).status).toBe(403);
    expect((await request('/auth/mfa-policy', aal)).status).toBe(403);
  });
  it('requires AAL2 and a verified factor before enabling MFA', async () => {
    state.profile.mfa_enabled = false; state.verifiedFactor = true;
    expect((await request('/auth/mfa/enable', 'aal1', 'POST')).status).toBe(403);
    state.verifiedFactor = false;
    expect((await request('/auth/mfa/enable', 'aal2', 'POST')).status).toBe(403);
    expect(state.writes).toEqual([]);
  });
  it('still enables MFA after successful factor verification', async () => {
    state.profile.mfa_enabled = false; state.verifiedFactor = true;
    const response = await request('/auth/mfa/enable', 'aal2', 'POST');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { enabled: true } });
    expect(state.writes).toEqual([{ mfa_enabled: true, updated_by: 'synthetic-user' }]);
  });
  it('does not trust a claimed AAL2 when Supabase rejects the session', async () => {
    state.invalidSession = true;
    expect((await request('/business', 'aal2')).status).toBe(401);
    expect((await request('/auth/mfa-policy', 'aal2')).status).toBe(401);
  });
});
