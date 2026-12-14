import { Hono } from 'hono';
import { beforeEach, expect, it, vi } from 'vitest';
import { accessRequestsRoute } from '../src/routes/accessRequests';
import type { AppEnv, Bindings } from '../src/types';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), notify: vi.fn() }));
vi.mock('../src/middleware/auth', () => ({ requireAuth: async (_c: unknown, next: () => Promise<void>) => next() }));
vi.mock('../src/services/notificationService', () => ({ sendNotification: mocks.notify }));
vi.mock('../src/services/auditService', () => ({ writeAuditLog: vi.fn() }));
const id = '00000000-0000-4000-8000-000000000001';
function app() {
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.set('requestId', 'process-test'); c.set('userId', id); c.set('userEmail', 'test@example.test');
    c.set('supabase', { rpc: mocks.rpc } as never); await next();
  });
  app.route('/access-requests', accessRequestsRoute);
  return app;
}
function submit() { return app().request(`/access-requests/${id}/process`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ success: true, evidence: 'Test evidence' }) }, {} as Bindings); }
beforeEach(() => { mocks.rpc.mockReset(); mocks.notify.mockReset().mockResolvedValue(undefined); });

it('passes fulfillment to one authenticated atomic command and preserves the response', async () => {
  mocks.rpc.mockImplementation((name: string) => Promise.resolve({ data: name === 'has_permission' ? true : { request: { id, requester_id: id, status: 'เสร็จสิ้น' }, replayed: false }, error: null }));
  expect(await (await submit()).json()).toMatchObject({ success: true, data: { id, status: 'เสร็จสิ้น' } });
  expect(mocks.rpc).toHaveBeenCalledWith('process_access_request_atomic', { access_request_id_input: id, success_input: true, comment_input: null, evidence_input: 'Test evidence', request_id_input: 'process-test' });
  expect(mocks.notify).not.toHaveBeenCalled();
});
it('does not repeat notification when the database replays an identical command', async () => {
  mocks.rpc.mockImplementation((name: string) => Promise.resolve({ data: name === 'has_permission' ? true : { request: { id, requester_id: id }, replayed: true }, error: null }));
  expect((await submit()).status).toBe(200);
  expect(mocks.notify).not.toHaveBeenCalled();
});
it.each([
  ['ACCESS_ALREADY_GRANTED', 409], ['ACCESS_REQUEST_NOT_PENDING_IT', 409],
  ['ACCESS_REQUEST_NOT_FOUND', 404], ['ACCESS_REQUEST_SOD_APPROVER_OPERATOR', 403],
])('returns the actionable database rejection %s', async (message, status) => {
  mocks.rpc.mockImplementation((name: string) => Promise.resolve(name === 'has_permission' ? { data: true, error: null } : { data: null, error: { message } }));
  expect((await submit()).status).toBe(status);
  expect(mocks.notify).not.toHaveBeenCalled();
});
