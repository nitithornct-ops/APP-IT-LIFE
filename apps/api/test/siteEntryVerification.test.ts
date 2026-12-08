import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetRateLimitBucketsForTest } from '../src/middleware/rateLimit';
import { authRoute } from '../src/routes/auth';
import type { Bindings } from '../src/types';

const env: Bindings = {
  SUPABASE_URL: 'https://example.invalid',
  SUPABASE_ANON_KEY: 'test-anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
  ALLOWED_ORIGINS: 'https://app.example.test',
  ENVIRONMENT: 'test',
  PUBLIC_APP_URL: 'https://app.example.test',
  TURNSTILE_SECRET_KEY: 'test-secret',
};

function verify(token: string, bindings = env) {
  return authRoute.request('/verify-site-entry', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.9' },
    body: JSON.stringify({ turnstileToken: token }),
  }, bindings);
}

beforeEach(() => resetRateLimitBucketsForTest());
afterEach(() => vi.restoreAllMocks());

describe('site-entry verification', () => {
  it('checks the action and configured site hostname with Cloudflare', async () => {
    const cloudflare = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      success: true, action: 'site_entry', hostname: 'app.example.test',
    }), { status: 200 }));
    const response = await verify('fresh-token');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toMatchObject({ success: true, data: { verified: true } });
    const [url, init] = cloudflare.mock.calls[0];
    expect(url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    const body = new URLSearchParams(String((init as RequestInit).body));
    expect(body.get('response')).toBe('fresh-token');
    expect(body.get('remoteip')).toBe('192.0.2.9');
  });

  it.each([
    { success: false, 'error-codes': ['timeout-or-duplicate'] },
    { success: true, action: 'login', hostname: 'app.example.test' },
    { success: true, action: 'site_entry', hostname: 'other.example.test' },
  ])('rejects an invalid or mismatched result', async (result) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(result), { status: 200 }));
    const response = await verify('token');
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'SITE_VERIFICATION_FAILED' } });
  });

  it('does not accept missing credentials, hostname, or an empty token', async () => {
    const cloudflare = vi.spyOn(globalThis, 'fetch');
    expect((await verify('token', { ...env, TURNSTILE_SECRET_KEY: undefined })).status).toBe(503);
    expect((await verify('token', { ...env, PUBLIC_APP_URL: undefined })).status).toBe(503);
    expect((await verify('')).status).toBe(400);
    expect(cloudflare).not.toHaveBeenCalled();
  });

  it('accepts an explicitly allowed loopback origin only in local development', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      success: true, action: 'site_entry', hostname: 'localhost',
    }), { status: 200 }));
    const request = (origin: string, environment: string) => authRoute.request('/verify-site-entry', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({ turnstileToken: 'token' }),
    }, { ...env, ENVIRONMENT: environment, PUBLIC_APP_URL: undefined, ALLOWED_ORIGINS: 'http://localhost:5173' });
    expect((await request('http://localhost:5173', 'development')).status).toBe(200);
    expect((await request('http://localhost:5173', 'production')).status).toBe(503);
    expect((await request('https://attacker.example', 'development')).status).toBe(503);
  });

  it.runIf(process.env.RUN_CLOUDFLARE_TEST_KEYS === '1')('checks the real Cloudflare test-key service through this route', async () => {
    const staging = { ...env, ENVIRONMENT: 'staging' };
    const accepted = await verify('XXXX.DUMMY.TOKEN.XXXX', {
      ...staging, TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
    });
    expect(accepted.status).toBe(200);
    const rejected = await verify('XXXX.DUMMY.TOKEN.XXXX', {
      ...staging, TURNSTILE_SECRET_KEY: '3x0000000000000000000000000000000AA',
    });
    expect(rejected.status).toBe(400);
  });
});
