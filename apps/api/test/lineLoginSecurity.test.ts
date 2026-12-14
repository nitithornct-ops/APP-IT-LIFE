import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bindings } from '../src/types';

const mocks = vi.hoisted(() => ({
  verifyTurnstile: vi.fn(), issueChallenge: vi.fn(), consumeChallenge: vi.fn(), createLineLoginUrl: vi.fn(),
  createUser: vi.fn(), generateLink: vi.fn(), verifyOtp: vi.fn(), rpc: vi.fn(), from: vi.fn(), audit: vi.fn(),
  authGetUser: vi.fn(), scopedRpc: vi.fn(), update: vi.fn(), completeLogin: vi.fn(),
  rows: {} as Record<string, unknown>,
}));
vi.mock('../src/services/turnstileService', () => ({ verifyTurnstile: mocks.verifyTurnstile }));
vi.mock('../src/services/loginChallengeService', () => ({ issueLoginChallenge: mocks.issueChallenge, consumeLoginChallenge: mocks.consumeChallenge }));
vi.mock('../src/lib/lineAuth', async (original) => ({
  ...(await original<typeof import('../src/lib/lineAuth')>()), createLineLoginUrl: mocks.createLineLoginUrl,
  completeLineLoginCallback: mocks.completeLogin,
}));
vi.mock('../src/lib/supabase', async (original) => ({
  ...(await original<typeof import('../src/lib/supabase')>()),
  createAdminClient: () => ({ from: mocks.from, rpc: mocks.rpc, auth: { admin: { createUser: mocks.createUser, generateLink: mocks.generateLink } } }),
  createPublicAuthClient: () => ({ auth: { verifyOtp: mocks.verifyOtp } }),
  createUserScopedClient: () => ({ auth: { getUser: mocks.authGetUser }, rpc: mocks.scopedRpc }),
}));
vi.mock('../src/services/auditService', async (original) => ({
  ...(await original<typeof import('../src/services/auditService')>()), writeAuditLog: mocks.audit,
}));

import { lineRoute } from '../src/routes/line';
import { hashSessionToken } from '../src/lib/lineAuth';
import { resetRateLimitBucketsForTest } from '../src/middleware/rateLimit';

const env: Bindings = {
  SUPABASE_URL: 'https://example.invalid', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service',
  ALLOWED_ORIGINS: 'https://app.example.test', ENVIRONMENT: 'test', TURNSTILE_SECRET_KEY: 'turnstile-secret',
  TURNSTILE_EXPECTED_HOSTNAME: 'app.example.test',
  LINE_LOGIN_ENABLED: 'true', LINE_LOGIN_CHANNEL_ID: '1234567890', LINE_LOGIN_CHANNEL_SECRET: 'secret',
  LINE_LOGIN_CALLBACK_URL: 'https://api.example.test/api/v1/line/callback', LINE_SESSION_SECRET: 'session-secret',
};
const userId = '22222222-2222-4222-8222-222222222222';
const lineId = '11111111-1111-4111-8111-111111111111';
const challenge = 'c'.repeat(64);
const token = 'a'.repeat(64);
const browserProof = 'b'.repeat(64);
const browserProofHash = 'd'.repeat(64);

function request(path: string, options: { method?: string; body?: unknown; lineToken?: string; auth?: boolean; proof?: string | null } = {}, bindings = env) {
  return lineRoute.request(path, {
    method: options.method ?? 'POST',
    headers: {
      'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.1', 'user-agent': 'test-browser',
      ...(options.lineToken ? { 'x-line-session': options.lineToken } : {}),
      ...(options.lineToken && options.proof !== null ? { 'x-line-browser-proof': options.proof ?? browserProof } : {}),
      ...(options.auth ? { authorization: 'Bearer app-session' } : {}),
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  }, bindings);
}

beforeEach(async () => {
  vi.clearAllMocks();
  resetRateLimitBucketsForTest();
  mocks.verifyTurnstile.mockResolvedValue(true);
  mocks.issueChallenge.mockResolvedValue(challenge);
  mocks.consumeChallenge.mockResolvedValue(true);
  mocks.createLineLoginUrl.mockResolvedValue('https://access.line.me/oauth2/v2.1/authorize');
  mocks.completeLogin.mockResolvedValue({ lineUserId: 'Uexample', displayName: 'LINE name', pictureUrl: null, friendStatus: 'Friend', returnMode: 'report', clientBindingHash: browserProofHash });
  mocks.audit.mockResolvedValue(undefined);
  mocks.authGetUser.mockResolvedValue({ data: { user: { id: userId, email: 'user@example.test', factors: [] } }, error: null });
  mocks.scopedRpc.mockResolvedValue({ data: { id: userId, status: 'active', mfa_enabled: false }, error: null });
  const now = new Date().toISOString();
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(browserProof)));
  const proofHash = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const browserBindingHash = await hashSessionToken(env.LINE_SESSION_SECRET!, `line-browser:${proofHash}`);
  mocks.rows = {
    line_sessions: { id: 'session', expires_at: new Date(Date.now() + 60000).toISOString(), revoked_at: null, last_seen_at: now, browser_binding_hash: browserBindingHash,
      line_users: { id: lineId, line_user_id: 'Uexample', link_status: 'Active', last_used_at: now, linked_user_id: userId, line_sso_user_id: userId } },
    line_account_registrations: { status: 'completed', user_id: userId, username: 'somchai.j' },
    profiles: { id: userId, email: 'somchai.j@no-email.invalid', username: 'somchai.j', status: 'active', employment_status: 'active', account_deleted_at: null },
    line_users: { linked_user_id: userId, line_sso_user_id: userId, link_status: 'Active' },
  };
  mocks.from.mockImplementation((table: string) => {
    let isUpdate = false;
    let excludesOther = false;
    const builder = {
      select: () => builder, eq: () => builder, or: () => builder,
      neq: () => { excludesOther = true; return builder; },
      update: (value: unknown) => { isUpdate = true; mocks.update(table, value); return builder; },
      maybeSingle: async () => ({ data: isUpdate ? { id: lineId } : excludesOther ? null : (mocks.rows[table] ?? null), error: null }),
    };
    return builder;
  });
  mocks.generateLink.mockResolvedValue({ data: { properties: { hashed_token: 'one-time-hash' }, user: { id: userId } }, error: null });
  mocks.verifyOtp.mockResolvedValue({ data: { user: { id: userId }, session: { access_token: 'access', refresh_token: 'refresh' } }, error: null });
  mocks.rpc.mockResolvedValue({ data: { status: 'pending', id: '33333333-3333-4333-8333-333333333333', username: 'somchai.j' }, error: null });
  mocks.createUser.mockResolvedValue({ data: { user: { id: userId } }, error: null });
});

describe('LINE Turnstile gate', () => {
  it('rejects missing or invalid Turnstile tokens before issuing a challenge', async () => {
    expect((await request('/login-url', { body: { returnMode: 'report', browserProofHash } })).status).toBe(400);
    mocks.verifyTurnstile.mockResolvedValue(false);
    expect((await request('/login-url', { body: { returnMode: 'report', turnstileToken: 'invalid', browserProofHash } })).status).toBe(400);
    expect(mocks.issueChallenge).not.toHaveBeenCalled();
  });

  it('fails closed if the expected frontend hostname is not configured', async () => {
    const response = await request('/login-url', { body: { returnMode: 'report', turnstileToken: 'captcha', browserProofHash } }, { ...env, TURNSTILE_EXPECTED_HOSTNAME: undefined });
    expect(response.status).toBe(503);
    expect(mocks.verifyTurnstile).not.toHaveBeenCalled();
  });

  it('issues an IP/browser-bound challenge only after server verification', async () => {
    const response = await request('/login-url', { body: { returnMode: 'status', turnstileToken: 'captcha', browserProofHash } });
    expect(response.status).toBe(200);
    expect(mocks.verifyTurnstile).toHaveBeenCalledWith(expect.anything(), 'captcha', 'login', '192.0.2.1');
    expect(mocks.issueChallenge).toHaveBeenCalledWith(expect.anything(), {
      flow: 'line', identifier: `status:${browserProofHash}`, ip: '192.0.2.1', userAgent: 'test-browser',
    });
    const body = await response.json() as { data: { url: string } };
    expect(new URL(body.data.url).searchParams.get('challenge')).toBe(challenge);
    expect(new URL(body.data.url).searchParams.get('browser')).toBe(browserProofHash);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('blocks direct navigation and challenge replay at the OAuth start', async () => {
    expect((await request('/login-start?returnMode=report', { method: 'GET' })).status).toBe(400);
    mocks.consumeChallenge.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const path = `/login-start?returnMode=report&challenge=${challenge}&browser=${browserProofHash}`;
    const first = await request(path, { method: 'GET' });
    expect(first.status).toBe(302);
    expect(first.headers.get('referrer-policy')).toBe('no-referrer');
    expect((await request(path, { method: 'GET' })).status).toBe(401);
    expect(mocks.createLineLoginUrl).toHaveBeenCalledOnce();
  });
});

describe('LINE OAuth identity refresh', () => {
  it('refreshes provider metadata without replacing an account link, real name or suspension status', async () => {
    const insertSession = vi.fn().mockResolvedValue({ error: null });
    const builder = {
      select: () => builder, ilike: () => builder, eq: () => builder,
      update: (value: unknown) => { mocks.update('line_users', value); return builder; },
      maybeSingle: async () => ({ data: { id: lineId }, error: null }),
      single: async () => ({ data: { id: lineId }, error: null }),
    };
    mocks.from.mockImplementation((table: string) => table === 'line_users' ? builder : { insert: insertSession });

    const response = await request('/callback?code=test&state=test', { method: 'GET' });
    expect(response.status).toBe(302);
    expect(mocks.update).toHaveBeenCalledWith('line_users', {
      display_name: 'LINE name', picture_url: null, friend_status: 'Friend', last_login_at: expect.any(String),
    });
    expect(insertSession).toHaveBeenCalledWith(expect.objectContaining({ line_user_id: lineId, browser_binding_hash: expect.any(String) }));
  });
});

describe('LINE system account', () => {
  it('requires a valid LINE session for registration and session exchange', async () => {
    expect((await request('/system-session')).status).toBe(401);
    expect((await request('/register', { body: {} })).status).toBe(401);
  });

  it('rejects a copied LINE session when the initiating browser proof is missing or different', async () => {
    expect((await request('/system-session', { lineToken: token, proof: null })).status).toBe(401);
    expect((await request('/system-session', { lineToken: token, proof: 'e'.repeat(64) })).status).toBe(401);
    expect((await request('/my-link/login', { auth: true, lineToken: token, proof: 'e'.repeat(64), body: { acknowledged: true } })).status).toBe(401);
    expect(mocks.generateLink).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('prepares a unique account using the submitted employee information', async () => {
    const record = mocks.rows.line_sessions as { line_users: Record<string, unknown> };
    record.line_users.linked_user_id = null;
    record.line_users.line_sso_user_id = null;
    const response = await request('/register', { lineToken: token, body: {
      fullName: 'สมชาย ใจดี', firstNameEn: 'Somchai', lastNameEn: 'Jaidee',
      employeeCode: 'EMP-01', department: 'บัญชี', phone: '0812345678', password: 'Password123', consent: true,
    } });
    expect(response.status).toBe(201);
    expect(mocks.rpc).toHaveBeenCalledWith('prepare_line_account_registration', expect.objectContaining({
      base_username_input: 'somchai.j', claimed_employee_code_input: 'EMP-01', line_user_id_input: lineId,
    }));
    expect(mocks.createUser).toHaveBeenCalledWith(expect.objectContaining({
      email: 'somchai.j@no-email.invalid', password: 'Password123', email_confirm: true,
      user_metadata: expect.objectContaining({ username: 'somchai.j', line_registration_id: expect.any(String) }),
    }));
  });

  it('does not use notification-only links to sign into existing accounts', async () => {
    mocks.rows.line_account_registrations = null;
    (mocks.rows.line_sessions as { line_users: Record<string, unknown> }).line_users.line_sso_user_id = null;
    const response = await request('/system-session', { lineToken: token });
    expect(await response.json()).toMatchObject({ data: { status: 'existing_link' } });
    expect(mocks.generateLink).not.toHaveBeenCalled();
  });

  it('requires both application and LINE sessions to enable LINE login on an existing account', async () => {
    mocks.rows.line_account_registrations = null;
    expect((await request('/my-link/login', { lineToken: token, body: { acknowledged: true } })).status).toBe(401);
    const response = await request('/my-link/login', { auth: true, lineToken: token, body: { acknowledged: true } });
    expect(response.status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith('line_users', expect.objectContaining({ linked_user_id: userId, line_sso_user_id: userId }));
  });

  it('does not enable LINE login before the application MFA requirement is satisfied', async () => {
    mocks.scopedRpc.mockResolvedValue({ data: { id: userId, status: 'active', mfa_enabled: true }, error: null });
    const response = await request('/my-link/login', { auth: true, lineToken: token, body: { acknowledged: true } });
    expect(response.status).toBe(403);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('allows a newly consented existing account to sign in without a registration row', async () => {
    mocks.rows.line_account_registrations = null;
    const response = await request('/system-session', { lineToken: token });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { status: 'ready' } });
  });

  it('rejects inactive accounts or identities without the explicit sign-in link', async () => {
    (mocks.rows.line_sessions as { line_users: Record<string, unknown> }).line_users.line_sso_user_id = null;
    expect((await request('/system-session', { lineToken: token })).status).toBe(403);
    expect(mocks.generateLink).not.toHaveBeenCalled();
  });

  it('exchanges only a matching LINE identity for a Supabase session', async () => {
    const response = await request('/system-session', { lineToken: token });
    expect(response.status).toBe(200);
    expect(mocks.verifyOtp).toHaveBeenCalledWith({ token_hash: 'one-time-hash', type: 'magiclink' });
    expect(await response.json()).toMatchObject({ data: { status: 'ready', session: { access_token: 'access', refresh_token: 'refresh' } } });
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('never returns a session belonging to another account', async () => {
    mocks.verifyOtp.mockResolvedValue({ data: { user: { id: 'another-user' }, session: { access_token: 'wrong', refresh_token: 'wrong' } }, error: null });
    const response = await request('/system-session', { lineToken: token });
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain('wrong');
  });
});
