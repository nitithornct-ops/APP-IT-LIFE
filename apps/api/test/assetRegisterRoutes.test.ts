import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import type { AppEnv, Bindings } from '../src/types';
import { assetsRoute } from '../src/routes/assets';
import { createAdminClient } from '../src/lib/supabase';

vi.mock('../src/middleware/auth', () => ({ requireAuth: async (_c: unknown, next: () => Promise<void>) => next() }));
vi.mock('../src/services/auditService', () => ({ writeAuditLog: vi.fn(), loadAuditSnapshot: vi.fn() }));
vi.mock('../src/lib/supabase', () => ({ createAdminClient: vi.fn(), embeddedName: vi.fn() }));
const ID = '42000000-0000-4000-8000-000000000001';
const PERSON = '42000000-0000-4000-8000-000000000002';

function harness({ commandError = '', activeLoan = false, referenceError = false, assetType = 'Endpoint', permissions = ['asset.view', 'asset.update', 'asset.transfer'] } = {}) {
  const calls: Array<[string, unknown]> = [];
  const asset = { id: ID, asset_code: 'REG-1', name: 'อุปกรณ์ทดสอบ', asset_type: assetType, status: 'พร้อมใช้งาน', lifecycle_status: 'ready', owner_employee_id: null, price: null, warranty_expire: null, license_expiry: null, purchase_date: null, useful_life_years: null };
  const client = {
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      calls.push([name, args]);
      if (name === 'has_permission') return { data: permissions.includes(args.permission_key_input as string), error: null };
      if (name === 'asset_register_command') return commandError ? { data: null, error: { code: 'P0001', message: commandError } } : { data: { id: ID, assetCode: 'REG-1', status: 'ใช้งานอยู่' }, error: null };
      if (name === 'asset_register_summary') return { data: { total: 120 }, error: null };
      return { data: {}, error: null };
    }),
    from(table: string) {
      const query = {
        select: () => query, order: () => query, range: () => query, limit: () => query,
        eq: (key: string, value: unknown) => { calls.push([key, value]); return query; },
        is: (key: string, value: unknown) => { calls.push([key, value]); return query; },
        or: (value: unknown) => { calls.push(['or', value]); return query; },
        ilike: (key: string, value: unknown) => { calls.push([key, value]); return query; },
        lt: (key: string, value: unknown) => { calls.push([key, value]); return query; },
        gte: (key: string, value: unknown) => { calls.push([key, value]); return query; },
        lte: (key: string, value: unknown) => { calls.push([key, value]); return query; },
        update: (patch: unknown) => { calls.push(['patch', patch]); return query; },
        insert: (values: unknown) => { calls.push(['insert', { table, values }]); return query; },
        single: () => ({
          then: (resolve: (value: unknown) => unknown) => resolve({ data: asset, error: null }),
          overrideTypes: async () => ({ data: asset, error: null }),
        }),
        maybeSingle: async () => ({ data: table === 'assets' ? asset : table === 'asset_loans' && activeLoan ? { id: ID } : null, error: null }),
        then: (resolve: (value: unknown) => unknown) => resolve({ data: [], count: 0, error: referenceError && table === 'vendors' ? { message: 'unavailable' } : null }),
      };
      return query;
    },
  };
  vi.mocked(createAdminClient).mockReturnValue(client as never);
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => { c.set('requestId', 'register-test'); c.set('userId', ID); c.set('userEmail', 'test@example.test'); c.set('supabase', client as never); await next(); });
  app.route('/assets', assetsRoute);
  const request = (path: string, body: unknown, method = 'POST') => app.request(`/assets/${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, {} as Bindings);
  return { app, calls, request };
}

describe('asset register API contracts', () => {
  it('requires asset.create for registration and needs no update or transfer permission', async () => {
    const register = (app: Hono<AppEnv>) => app.request('/assets', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'เครื่องทดสอบ', assetType: 'Endpoint', lifecycleStatus: 'ready' }),
    }, {} as Bindings);
    const viewer = harness({ permissions: ['asset.view'] });
    expect((await register(viewer.app)).status).toBe(403);
    expect(viewer.calls.some(([operation]) => operation === 'insert')).toBe(false);

    const creator = harness({ permissions: ['asset.view', 'asset.create'] });
    expect((await creator.app.request('/assets/reference-options')).status).toBe(200);
    expect((await register(creator.app)).status).toBe(201);
    expect(creator.calls).toContainEqual(['insert', { table: 'assets', values: expect.objectContaining({
      name: 'เครื่องทดสอบ', lifecycle_status: 'ready', owner_employee_id: null,
    }) }]);
  });
  it('preserves automatic CMDB creation when transitioning a server lifecycle', async () => {
    const { request, calls } = harness({ assetType: 'Server' });
    const response = await request(`${ID}/lifecycle`, { toStatus: 'ready' });
    expect(response.status).toBe(200);
    expect(calls).toContainEqual(['insert', { table: 'configuration_items', values: expect.objectContaining({ asset_id: ID, ci_type: 'Server' }) }]);
    expect(await response.json()).toMatchObject({ data: { configurationItem: expect.any(Object) } });
  });
  it('lets asset editors load form references without access to vendor or contract modules', async () => {
    const { app } = harness({ permissions: ['asset.view', 'asset.update'] });
    const response = await app.request('/assets/reference-options');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { vendors: [], contracts: [] } });
  });
  it('does not expose form references to view-only users', async () => {
    const { app } = harness({ permissions: ['asset.view'] });
    expect((await app.request('/assets/reference-options')).status).toBe(403);
  });
  it('reports a reference service outage instead of returning an empty successful list', async () => {
    const { app } = harness({ referenceError: true });
    const response = await app.request('/assets/reference-options');
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ error: { code: 'ASSET_REFERENCES_FAILED' } });
  });
  it('maps a custody conflict without performing a direct asset update', async () => {
    const { request, calls } = harness({ commandError: 'ASSET_ACTIVE_LOAN' });
    const response = await request(`${ID}/assign`, { toEmployeeId: PERSON });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: 'ASSET_ACTIVE_LOAN' } });
    expect(calls.some(([key]) => key === 'patch')).toBe(false);
  });
  it('does not allow direct edits to change the custodian', async () => {
    const { request, calls } = harness();
    const response = await request(ID, { ownerEmployeeId: PERSON }, 'PATCH');
    expect(response.status).toBe(409);
    expect(calls.some(([key]) => key === 'patch')).toBe(false);
  });
  it('allows explicit nulls when clearing relationships and amounts', async () => {
    const { request, calls } = harness();
    const response = await request(ID, { categoryId: null, vendorId: null, contractId: null, parentAssetId: null, assetModelCatalogId: null, price: null, usefulLifeYears: null, depreciationRate: null, criticality: null }, 'PATCH');
    expect(response.status).toBe(200);
    expect(calls).toContainEqual(['patch', expect.objectContaining({ category_id: null, vendor_id: null, contract_id: null, parent_asset_id: null, price: null })]);
  });
  it('maps missing disposal permission to 403 even for a user who can edit', async () => {
    const { request } = harness({ commandError: 'ASSET_DISPOSE_PERMISSION_REQUIRED' });
    const response = await request(`${ID}/status`, { status: 'จำหน่าย/เลิกใช้', remark: 'หมดอายุ' });
    expect(response.status).toBe(403);
  });
  it('requires a reason before sending disposal to the database', async () => {
    const { request, calls } = harness({ permissions: ['asset.dispose'] });
    expect((await request(`${ID}/status`, { status: 'สูญหาย' })).status).toBe(400);
    expect(calls.some(([key]) => key === 'asset_register_command')).toBe(false);
  });
  it('uses normalized filters for a summary route, not an asset-id lookup', async () => {
    const { app, calls } = harness();
    const response = await app.request('/assets/summary?location=Office%25&ownerEmployeeId=unassigned&warranty=expiring');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { total: 120 } });
    expect(calls).toContainEqual(['asset_register_summary', expect.objectContaining({ p_filters: expect.objectContaining({ location: 'Office', ownerEmployeeId: 'unassigned', warranty: 'expiring' }) })]);
    expect(calls).not.toContainEqual(['id', 'summary']);
  });
  it('applies the same extended filters to both list and complete export', async () => {
    const filters = `departmentId=${PERSON}&ownerEmployeeId=unassigned&location=Office&warranty=expiring`;
    const list = harness(); const exported = harness();
    expect((await list.app.request(`/assets?${filters}`)).status).toBe(200);
    expect((await exported.app.request(`/assets/export?${filters}`)).status).toBe(200);
    for (const calls of [list.calls, exported.calls]) {
      expect(calls).toContainEqual(['department_id', PERSON]);
      expect(calls).toContainEqual(['owner_employee_id', null]);
      expect(calls).toContainEqual(['location', '%Office%']);
      expect(calls.filter(([key]) => key === 'warranty_expire')).toHaveLength(calls === list.calls ? 2 : 4);
    }
  });
  it('accepts complete return evidence from the asset detail form', async () => {
    const { request, calls } = harness({ activeLoan: true });
    const response = await request(`${ID}/return`, { assetLoanId: ID, returnedAt: '2026-11-25', returnReceiverEmployeeId: PERSON, conditionAfter: 'ปกติ', returnOutcome: 'good' });
    expect(response.status).toBe(200);
    expect(calls).toContainEqual(['return_asset_loan', expect.objectContaining({ p_return_receiver_employee_id: PERSON, p_condition_after: 'ปกติ', p_return_outcome: 'good' })]);
  });
  it('records missing stocktake evidence without silently disposing the asset', async () => {
    const { request, calls } = harness();
    expect((await request(`${ID}/verify`, { result: 'ไม่พบ/สูญหาย' })).status).toBe(200);
    const patch = calls.find(([key]) => key === 'patch')?.[1];
    expect(patch).toMatchObject({ audit_status: 'ไม่พบ/สูญหาย', physical_verification_status: 'exception' });
    expect(patch).not.toHaveProperty('status');
  });
});
