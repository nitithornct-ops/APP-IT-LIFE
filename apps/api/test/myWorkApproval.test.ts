import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dashboardRoute } from '../src/routes/dashboard';
import type { AppEnv, Bindings } from '../src/types';

const mocks = vi.hoisted(() => ({ admin: {} }));
vi.mock('../src/lib/supabase', () => ({ createAdminClient: () => mocks.admin }));
vi.mock('../src/middleware/auth', () => ({ requireAuth: async (_c: unknown, next: () => Promise<void>) => next() }));
vi.mock('../src/services/auditService', () => ({ writeAuditLog: vi.fn() }));
const approvalId = '00000000-0000-4000-8000-000000000001';
const actorId = '00000000-0000-4000-8000-000000000002';
let permissions: string[];
let rows: Record<string, Array<Record<string, unknown>>>;
let lookups: Array<{ table: string; filters: Array<[string, unknown]> }>;
let app: Hono<AppEnv>;
beforeEach(() => {
  permissions = ['dashboard.view', 'workflow.approve']; lookups = [];
  rows = { workflow_approvals: [{ id: approvalId, instance_id: 'instance-1', approver_id: actorId, status: 'รอพิจารณา', step_order: 1, due_at: null }], workflow_instances: [{ id: 'instance-1', status: 'กำลังดำเนินการ', record_label: 'งานที่มอบหมาย', archived_at: null }] };
  mocks.admin = { from(table: string) {
    const filters: Array<[string, unknown]> = []; lookups.push({ table, filters });
    const query = { select() { return query; }, eq(key: string, value: unknown) { filters.push([key, value]); return query; }, is(key: string, value: unknown) { filters.push([key, value]); return query; }, async maybeSingle() { return { data: (rows[table] ?? []).find((row) => filters.every(([key, value]) => row[key] === value)) ?? null, error: null }; } };
    return query;
  } };
  app = new Hono<AppEnv>();
  app.use('*', async (c, next) => { c.set('requestId', 'approval-test'); c.set('userId', actorId); c.set('supabase', { rpc: async (_name: string, args: { permission_key_input: string }) => ({ data: permissions.includes(args.permission_key_input), error: null }) } as never); await next(); });
  app.route('/dashboard', dashboardRoute);
});
const request = (id = approvalId) => app.request(`/dashboard/my-work/workflow-approvals/${id}`, {}, {} as Bindings);

describe('My Work own workflow approval detail', () => {
  it('lets an approver open their own work without general workflow view permission', async () => {
    const response = await request(); expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { approval: { id: approvalId, can_act: true }, instance: { record_label: 'งานที่มอบหมาย' } } });
    expect(lookups[0].filters).toContainEqual(['approver_id', actorId]);
  });
  it('does not reveal another approver’s record or an archived instance', async () => {
    rows.workflow_approvals[0].approver_id = 'someone-else';
    expect((await request()).status).toBe(404); expect(lookups).toHaveLength(1);
    rows.workflow_approvals[0].approver_id = actorId; rows.workflow_instances[0].archived_at = '2026-11-01T00:00:00Z';
    expect((await request()).status).toBe(404);
  });
  it('rejects missing permissions and invalid identifiers before looking up records', async () => {
    permissions = ['dashboard.view']; expect((await request()).status).toBe(403); expect(lookups).toHaveLength(0);
    permissions.push('workflow.approve'); expect((await request('invalid-id')).status).toBe(400); expect(lookups).toHaveLength(0);
  });
});
