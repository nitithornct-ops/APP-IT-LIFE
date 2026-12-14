import { describe, expect, it } from 'vitest';
import app from '../src/index';
import type { Bindings } from '../src/types';

const allowedOrigin = 'https://life-it.pages.dev';
const testEnv: Bindings = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'test-anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
  ALLOWED_ORIGINS: allowedOrigin,
  ENVIRONMENT: 'test',
};

describe('CORS preflight', () => {
  it.each(['%0A', '%0D', '%E2%80%A8', '%E2%80%A9'])('keeps security middleware on an unknown path containing %s', async (separator) => {
    const response = await app.request(`/api/v1/unknown${separator}path`, {
      headers: { Origin: allowedOrigin },
    }, testEnv);

    expect(response.status).toBe(404);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(allowedOrigin);
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('X-Request-Id')).toBeTruthy();
  });

  it('allows the LINE session header used by the public portal', async () => {
    const response = await app.request('/api/v1/line/bootstrap', {
      method: 'OPTIONS',
      headers: {
        Origin: allowedOrigin,
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'content-type,x-line-session,x-line-browser-proof',
      },
    }, testEnv);

    expect(response.status).toBe(204);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(allowedOrigin);
    expect(response.headers.get('Access-Control-Allow-Methods')).toContain('GET');
    expect(response.headers.get('Access-Control-Allow-Headers')?.toLowerCase()).toContain('x-line-session');
    expect(response.headers.get('Access-Control-Allow-Headers')?.toLowerCase()).toContain('x-line-browser-proof');
  });

  it('allows secret-bearing tracking headers without putting tokens in URLs', async () => {
    const response = await app.request('/api/v1/public/forms/current', {
      method: 'OPTIONS',
      headers: {
        Origin: allowedOrigin,
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'content-type,x-tracking-token,x-vendor-token',
      },
    }, testEnv);

    expect(response.status).toBe(204);
    const allowed = response.headers.get('Access-Control-Allow-Headers')?.toLowerCase() ?? '';
    expect(allowed).toContain('x-tracking-token');
    expect(allowed).toContain('x-vendor-token');
  });

  it('allows bearer-authenticated vendor portal requests', async () => {
    const preflight = await app.request('/api/v1/vendor-portal/tickets', {
      method: 'OPTIONS',
      headers: {
        Origin: allowedOrigin,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization,content-type',
      },
    }, testEnv);
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Headers')?.toLowerCase()).toContain('authorization');

    const bootstrap = await app.request('/api/v1/vendor-portal/bootstrap', { headers: { Origin: allowedOrigin } }, testEnv);
    expect(bootstrap.status).toBe(200);
    expect(bootstrap.headers.get('Set-Cookie')).toBeNull();
  });
});
