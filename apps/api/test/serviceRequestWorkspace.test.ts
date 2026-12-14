import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { serviceRequestsRoute } from '../src/routes/serviceRequests';
import { serviceCatalogRoute } from '../src/routes/serviceCatalog';
import type { AppEnv, Bindings } from '../src/types';

const mocks = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock('../src/lib/supabase', () => ({ createAdminClient: () => mocks.client }));
vi.mock('../src/middleware/auth', () => ({ requireAuth: async (_c: unknown, next: () => Promise<void>) => next() }));
vi.mock('../src/services/auditService', () => ({ writeAuditLog: vi.fn(), loadAuditSnapshot: vi.fn().mockResolvedValue(null) }));
vi.mock('../src/services/notificationService', () => ({ sendNotification: vi.fn() }));
vi.mock('../src/services/serviceRequestAutomationService', () => ({ automateServiceRequest: vi.fn().mockResolvedValue({ assigneeId: null }) }));
vi.mock('../src/services/storageService', () => ({ createSignedUrl: vi.fn() }));

const actorId = '00000000-0000-4000-8000-000000000001';
const requesterId = '00000000-0000-4000-8000-000000000002';
const catalogId = '00000000-0000-4000-8000-000000000003';
const requestId = '00000000-0000-4000-8000-000000000004';
const groupId = '00000000-0000-4000-8000-000000000005';
let permissions: string[];
let groups: string[];
let catalog: Record<string, unknown>;
let current: Record<string, unknown>;
let calls: Array<{ url: URL; method: string; body: Record<string, unknown> | null }>;
let app: Hono<AppEnv>;
const json = (value: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json', ...headers } });

beforeEach(() => {
  permissions = ['service_request.view', 'service_request.create']; groups = []; calls = [];
  catalog = { id: catalogId, version: 2, service_code: 'SR-TEST', service_name: 'ขอระบบ', status: 'active', sla_hours: 8, approval_mode: 'none', close_mode: 'requester_confirms', checklist: [], form_schema: [
    { key: 'quantity', label: 'จำนวนที่ขอ', type: 'number', required: true },
    { key: 'system', label: 'ระบบ', type: 'select', required: true, options: ['ERP'] },
  ] };
  current = { id: requestId, requester_id: requesterId, assignee_id: actorId, approval_group_id: groupId, status: 'รอมอบหมาย', approval_status: 'not_required', created_at: '2026-11-25T00:00:00Z', approved_at: null, completed_at: null, close_mode: 'requester_confirms' };
  mocks.client = createClient('https://supabase.test', 'test-key', { auth: { persistSession: false }, global: { fetch: async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const body = request.method === 'POST' || request.method === 'PATCH' ? await request.json() as Record<string, unknown> : null;
    calls.push({ url, method: request.method, body });
    const table = url.pathname.split('/').at(-1);
    if (table === 'has_permission') return json(permissions.includes(String(body?.permission_key_input)));
    if (table === 'service_catalog_categories') return json([{ category: 'ระบบงาน' }]);
    if (request.method === 'HEAD') return new Response(null, { headers: { 'Content-Range': '*/145' } });
    if (table === 'service_catalog') return json(url.searchParams.has('id') ? catalog : [catalog], { 'Content-Range': '0-0/145' });
    if (table === 'approval_group_members') return json(groups.map((group_id) => ({ group_id })));
    if (table === 'profiles') return json({ department_id: null });
    if (table === 'user_roles') return json([]);
    if (table === 'service_requests') {
      if (request.method === 'POST') return json({ id: requestId, ...body });
      if (request.method === 'PATCH') { current = { ...current, ...body }; return json(current); }
      return json(url.searchParams.has('id') ? current : [current], { 'Content-Range': '100-100/145' });
    }
    return json([]);
  } } });
  app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.set('requestId', 'service-workspace-test'); c.set('userId', actorId); c.set('userEmail', 'staff@example.test');
    c.set('supabase', mocks.client!); await next();
  });
  app.route('/service-requests', serviceRequestsRoute);
  app.route('/service-catalog', serviceCatalogRoute);
});

const request = (path: string, method = 'GET', body?: unknown) => app.request(path, {
  method, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
}, {} as Bindings);
const writes = () => calls.filter((call) => call.method === 'POST' && call.url.pathname.endsWith('/service_requests'));

describe('service request workspace API', () => {
  it('rejects omitted required answers before creating any record', async () => {
    const response = await request('/service-requests', 'POST', { catalogId, answers: {} });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR', details: [
      { field: 'answers.quantity' }, { field: 'answers.system' },
    ] } });
    expect(writes()).toHaveLength(0);
  });
  it('persists normalized answers and the exact form definition used to validate them', async () => {
    const response = await request('/service-requests', 'POST', { catalogId, answers: { quantity: '0', system: 'ERP' } });
    expect(response.status).toBe(201);
    expect(writes()[0].body).toMatchObject({ request_details: { quantity: 0, system: 'ERP' }, form_schema_snapshot: catalog.form_schema, catalog_version: 2 });
  });
  it('rejects invalid selections and catalog changes rather than trusting browser validation', async () => {
    expect((await request('/service-requests', 'POST', { catalogId, answers: { quantity: 1, system: 'Admin' } })).status).toBe(400);
    catalog.form_schema = [...catalog.form_schema as object[], { key: 'reason', label: 'เหตุผล', type: 'text', required: true }];
    expect((await request('/service-requests', 'POST', { catalogId, answers: { quantity: 1, system: 'ERP' } })).status).toBe(400);
    expect(writes()).toHaveLength(0);
  });
  it('pages at the database and combines action, status, priority and escaped search filters', async () => {
    groups = [groupId];
    const search = 'ERP"),status.eq.ปิดงาน';
    const response = await request(`/service-requests?scope=action&page=6&pageSize=20&priority=สูง&search=${encodeURIComponent(search)}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { pagination: { page: 6, totalItems: 145, totalPages: 8 } } });
    const url = calls.find((call) => call.url.pathname.endsWith('/service_requests'))!.url;
    expect(url.searchParams.get('offset')).toBe('100');
    expect(url.searchParams.get('limit')).toBe('20');
    expect(url.searchParams.get('order')).toBe('created_at.desc,id.desc');
    expect(url.searchParams.get('priority')).toBe('eq.สูง');
    const filter = url.searchParams.get('or')!;
    expect(filter).toContain(`assignee_id.eq.${actorId}`);
    expect(filter).toContain(`requester_id.neq.${actorId}`);
    expect(filter).toContain(`approval_group_id.in.(${groupId})`);
    expect(filter).toContain('status.eq.รอยืนยันผล');
    expect(filter).toContain('summary.ilike."%ERP\\"),status.eq.ปิดงาน%"');
  });
  it('includes global approvers without requiring membership and excludes self approvals', async () => {
    permissions.push('service_request.approve');
    const response = await request('/service-requests?pendingMyApproval=true');
    expect(response.status).toBe(200);
    const filter = calls.find((call) => call.url.pathname.endsWith('/service_requests'))!.url.searchParams.get('or');
    expect(filter).toContain(`requester_id.neq.${actorId}`);
    expect(filter).not.toContain('approval_group_id');
  });
  it('counts the full visible dataset and excludes paused, completed and terminal work from SLA breaches', async () => {
    const response = await request('/service-requests/summary');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { visibleTotal: 145, mineTotal: 145, openMine: 145, pendingApproval: 0, actionTotal: 145, overdue: 145 } });
    const overdue = calls.find((call) => call.url.searchParams.has('due_at'))!;
    expect(overdue.method).toBe('HEAD');
    expect(overdue.url.searchParams.get('sla_paused_at')).toBe('is.null');
    expect(overdue.url.searchParams.get('completed_at')).toBe('is.null');
    expect(overdue.url.searchParams.get('status')).not.toContain('รอยืนยันผล');
    expect(overdue.url.searchParams.get('status')).not.toContain('ปิดงาน');
    expect(overdue.url.searchParams.has('limit')).toBe(false);
  });
  it('returns actual approval and checklist permissions for the current record', async () => {
    current.status = 'รออนุมัติ';
    let response = await request(`/service-requests/${requestId}`);
    expect(await response.json()).toMatchObject({ data: { permissions: { canApprove: false, canUpdateTasks: false } } });
    groups = [groupId];
    response = await request(`/service-requests/${requestId}`);
    expect(await response.json()).toMatchObject({ data: { permissions: { canApprove: true } } });
    current.requester_id = actorId;
    permissions.push('service_request.approve', 'service_request.update');
    response = await request(`/service-requests/${requestId}`);
    expect(await response.json()).toMatchObject({ data: { permissions: { canApprove: false, canUpdateTasks: false } } });
    current.status = 'กำลังดำเนินการ';
    response = await request(`/service-requests/${requestId}`);
    expect(await response.json()).toMatchObject({ data: { permissions: { canUpdateTasks: true } } });
  });
  it('restarts fulfillment timing when the requester sends a completed request back', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-25T03:00:00Z'));
    try {
      current = { ...current, requester_id: actorId, status: 'รอยืนยันผล', completed_at: '2026-11-25T01:00:00Z', due_at: '2026-11-25T08:00:00Z', sla_paused_minutes: 10 };
      const response = await request(`/service-requests/${requestId}`, 'PATCH', { status: 'กำลังดำเนินการ', note: 'ยังเข้าใช้งานไม่ได้' });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ data: {
        status: 'กำลังดำเนินการ', completed_at: null, requester_confirmation: false,
        due_at: '2026-11-25T10:00:00.000Z', sla_paused_minutes: 130,
      } });
    } finally { vi.useRealTimers(); }
  });
  it('filters and pages the catalog before enriching the current page', async () => {
    permissions.push('service_catalog.manage');
    const response = await request('/service-catalog?available=true&page=6&pageSize=20&search=ERP&category=Software');
    expect(response.status).toBe(200);
    const url = calls.find((call) => call.url.pathname.endsWith('/service_catalog'))!.url;
    expect(url.searchParams.get('offset')).toBe('100');
    expect(url.searchParams.get('status')).toBe('eq.active');
    expect(url.searchParams.has('effective_date')).toBe(true);
    expect(url.searchParams.get('category')).toBe('eq.Software');
    expect(url.searchParams.get('or')).toContain('service_name.ilike."%ERP%"');
  });
});
