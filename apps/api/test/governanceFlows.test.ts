import { Hono } from 'hono';
import { beforeEach, expect, it, vi } from 'vitest';
import type { AppEnv, Bindings } from '../src/types';

const state = vi.hoisted(() => ({ permissions: [] as string[], inserts: [] as Array<{ table: string; row: Record<string, unknown> }>, calls: [] as Array<[string, unknown]>, error: null as { message: string; code: string } | null, execute: vi.fn() }));
const actor = '00000000-0000-4000-8000-000000009731';
const recordId = '00000000-0000-4000-8000-000000009732';
vi.mock('../src/middleware/auth', () => ({ requireAuth: async (_c: unknown, next: () => Promise<void>) => next() }));
vi.mock('../src/services/auditService', () => ({ writeAuditLog: vi.fn() }));
vi.mock('../src/services/personnelService', async (original) => ({ ...await original<object>(), executePersonnelLifecycle: state.execute }));
const client = {
  rpc: vi.fn(async (name: string, args?: Record<string, unknown>) => {
    state.calls.push([name, args]);
    if (name === 'has_permission') return { data: state.permissions.includes(String(args?.permission_key_input)), error: null };
    if (name === 'request_employee_lifecycle') return { data: { id: recordId }, error: state.error };
    if (name === 'save_governance_dpia') return { data: { id: recordId, dpia_code: 'DPIA-1', status: 'ต้องแก้ไข', updated_at: '2026-11-26T03:00:00Z' }, error: state.error };
    return { data: null, error: null };
  }),
  from(table: string) {
    let row: Record<string, unknown> = {};
    const q = {
      select: () => q, eq: () => q,
      insert(value: Record<string, unknown>) { row = value; state.inserts.push({ table, row }); return q; },
      maybeSingle: async () => ({ data: { id: recordId }, error: null }),
      single: async () => ({ data: { id: recordId, ...row }, error: null }),
    };
    return q;
  },
};
vi.mock('../src/lib/supabase', () => ({ createAdminClient: () => client }));
import { governanceRoute } from '../src/routes/governance';

function request(path: string, method: string, body: unknown) {
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => { c.set('requestId', 'governance-flow-test'); c.set('userId', actor); c.set('userEmail', 'governance-actor@example.test'); c.set('supabase', client as never); await next(); });
  app.route('/governance', governanceRoute);
  return app.request('/governance' + path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, {} as Bindings);
}
beforeEach(() => { state.permissions = []; state.inserts = []; state.calls = []; state.error = null; state.execute.mockReset(); });

it('creates Risk Acceptance using only columns belonging to its table', async () => {
  state.permissions = ['risk.manage'];
  const response = await request('/risk/risk-acceptances', 'POST', { riskId: recordId, rationale: 'Synthetic acceptance', expiresAt: '2027-01-31' });
  expect(response.status).toBe(201);
  expect(state.inserts).toHaveLength(1);
  expect(state.inserts[0].table).toBe('governance_risk_acceptances');
  expect(state.inserts[0].row).toMatchObject({ risk_id: recordId, requested_by_id: actor, status: 'รออนุมัติ' });
  for (const key of ['risk_score','residual_score','identified_date']) expect(state.inserts[0].row).not.toHaveProperty(key);
});

it('sends Governance JML through the canonical scheduled personnel command', async () => {
  state.permissions = ['employee.manage'];
  state.execute.mockResolvedValue({ event: { id: recordId, status: 'PENDING', effective_date: '2027-12-31' }, actions: [], scheduled: true });
  const response = await request('/operations/employee-lifecycle', 'POST', { employeeId: recordId, eventType: 'LEAVER', effectiveDate: '2027-12-31', reason: 'Synthetic departure' });
  expect(response.status).toBe(201);
  expect(state.calls).toContainEqual(['request_employee_lifecycle', { employee_id_input: recordId, payload_input: { eventType: 'LEAVER', effectiveDate: '2027-12-31', reason: 'Synthetic departure' }, actor_id_input: actor, actor_email_input: 'governance-actor@example.test' }]);
  expect(state.execute).toHaveBeenCalledWith({}, recordId);
  expect(state.calls.some(([name]) => name === 'bulk_return_employee_assets')).toBe(false);
  expect(state.inserts).toEqual([]);
  expect(await response.json()).toMatchObject({ data: { scheduled: true } });
});

it('does not let operations.manage alone run a personnel command', async () => {
  state.permissions = ['operations.manage'];
  const response = await request('/operations/employee-lifecycle', 'POST', { employeeId: recordId, eventType: 'LEAVER', effectiveDate: '2027-12-31', reason: 'Synthetic departure' });
  expect(response.status).toBe(403);
  expect(state.execute).not.toHaveBeenCalled();
  expect(state.calls.some(([name]) => name === 'request_employee_lifecycle')).toBe(false);
});

it('requires a reason on the same lifecycle contract used by personnel', async () => {
  state.permissions = ['employee.manage'];
  const response = await request('/operations/employee-lifecycle', 'POST', { employeeId: recordId, eventType: 'LEAVER', effectiveDate: '2027-12-31' });
  expect(response.status).toBe(400);
  expect(state.execute).not.toHaveBeenCalled();
});

it('reports a stale DPIA edit as a conflict and rejects status injection', async () => {
  state.permissions = ['privacy.manage'];
  const body = { ropaId: recordId, screeningResult: 'ต้องทำ DPIA', riskLevel: 'สูง', owner: 'Synthetic owner', expectedUpdatedAt: '2026-11-26T03:00:00Z' };
  state.error = { code: '40001', message: 'DPIA_VERSION_CONFLICT' };
  const stale = await request(`/privacy/dpia/${recordId}`, 'PATCH', body);
  expect(stale.status).toBe(409);
  expect(await stale.json()).toMatchObject({ error: { code: 'DPIA_VERSION_CONFLICT' } });
  const forged = await request(`/privacy/dpia/${recordId}`, 'PATCH', { ...body, status: 'อนุมัติ' });
  expect(forged.status).toBe(400);
});
