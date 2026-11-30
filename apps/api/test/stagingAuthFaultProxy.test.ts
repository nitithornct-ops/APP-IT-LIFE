import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it } from 'vitest';
import { startAuthFaultProxy } from '../../web/e2e/helpers/authFaultProxy';

const USER = '47000000-0000-4000-8000-000000000001';
const OTHER = '47000000-0000-4000-8000-000000000002';
const closers: Array<() => Promise<void>> = [];
afterEach(async () => { for (const close of closers.splice(0).reverse()) await close(); });

async function fixture() {
  const upstream = createServer((request, response) => {
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ path: request.url, method: request.method, authorization: request.headers.authorization }));
  });
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  closers.push(() => new Promise<void>((resolve) => { upstream.close(() => resolve()); upstream.closeAllConnections(); }));
  const proxy = await startAuthFaultProxy(`http://127.0.0.1:${(upstream.address() as AddressInfo).port}`, new Set([USER]));
  closers.push(proxy.close);
  return proxy;
}

it('fails only Auth updates to an explicitly registered disposable account and permits recovery', async () => {
  const proxy = await fixture();
  proxy.blockAuthUpdates(USER);
  expect((await fetch(`${proxy.url}/auth/v1/admin/users/${USER}`, { method: 'PUT', body: '{}' })).status).toBe(503);
  expect((await fetch(`${proxy.url}/auth/v1/admin/users/${OTHER}`, { method: 'PUT', body: '{}' })).status).toBe(200);
  expect((await fetch(`${proxy.url}/auth/v1/admin/users/${USER}`)).status).toBe(200);
  expect(proxy.failedAuthUpdates()).toBe(1);
  proxy.allowAuthUpdates(USER);
  expect((await fetch(`${proxy.url}/auth/v1/admin/users/${USER}`, { method: 'PUT', body: '{}' })).status).toBe(200);
});

it('keeps database requests real during the synthetic Auth outage', async () => {
  const proxy = await fixture();
  proxy.blockAuthUpdates(USER);
  const response = await fetch(`${proxy.url}/rest/v1/rpc/employee_register_overview`, { method: 'POST', headers: { authorization: 'Bearer synthetic-test-token' }, body: '{}' });
  expect(await response.json()).toEqual({ path: '/rest/v1/rpc/employee_register_overview', method: 'POST', authorization: 'Bearer synthetic-test-token' });
  expect(proxy.failedAuthUpdates()).toBe(0);
});

it('rejects unknown accounts and routes rather than offering a general fault or proxy endpoint', async () => {
  const proxy = await fixture();
  expect(() => proxy.blockAuthUpdates(OTHER)).toThrow('FIXTURE_USER_REQUIRED');
  expect((await fetch(`${proxy.url}/__control/block-all`)).status).toBe(404);
  expect((await fetch(`${proxy.url}/storage/v1/object/private`)).status).toBe(404);
});
