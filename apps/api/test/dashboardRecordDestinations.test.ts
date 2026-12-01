import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import { backupMonitoringRoute } from '../src/routes/backupMonitoring';
import { accessRegistryRoute } from '../src/routes/accessRequests';
import { governanceRoute } from '../src/routes/governance';
import { inventoryItemsRoute } from '../src/routes/inventory';
import { contractsRoute } from '../src/routes/vendorsContracts';
import type { AppEnv, Bindings } from '../src/types';

vi.mock('../src/middleware/auth', () => ({ requireAuth: async (_c: unknown, next: () => Promise<void>) => next() }));
vi.mock('../src/services/auditService', () => ({ writeAuditLog: vi.fn(), loadAuditSnapshot: vi.fn() }));
const mocks = vi.hoisted(() => ({ adminClient: {} }));
vi.mock('../src/lib/supabase', () => ({ createAdminClient: () => mocks.adminClient }));

const recordId = '00000000-0000-4000-8000-000000000001';
type Row = Record<string, unknown>;

function harness(permissions: string[], tables: Record<string, Row[]>) {
  const lookups: Array<{ table: string; filters: Array<[string, unknown]> }> = [];
  const selectedColumns: Array<[string, string]> = [];
  const client = {
    async rpc(_name: string, args: { permission_key_input: string }) { return { data: permissions.includes(args.permission_key_input), error: null }; },
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      lookups.push({ table, filters });
      const matching = () => (tables[table] ?? []).filter((row) => filters.every(([key, value]) => value === null ? row[key] === null || row[key] === undefined : row[key] === value));
      const query = {
        select(columns: string) { selectedColumns.push([table, columns]); return query; },
        eq(key: string, value: unknown) { filters.push([key, value]); return query; },
        is(key: string, value: unknown) { filters.push([key, value]); return query; },
        async maybeSingle() { return { data: matching()[0] ?? null, error: null }; },
        then(resolve: (value: unknown) => unknown) { return resolve({ data: matching(), error: null }); },
      };
      return query;
    },
  };
  mocks.adminClient = client;
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.set('requestId', 'dashboard-destination-test'); c.set('userId', 'actor'); c.set('userEmail', 'actor@example.test'); c.set('supabase', client as never);
    await next();
  });
  app.route('/contracts', contractsRoute);
  app.route('/access-registry', accessRegistryRoute);
  app.route('/inventory-items', inventoryItemsRoute);
  app.route('/backup-monitoring', backupMonitoringRoute);
  app.route('/governance', governanceRoute);
  const request = (path: string) => app.request(path, {}, {} as Bindings);
  return { request, lookups, selectedColumns };
}

describe('dashboard record destinations', () => {
  it('fetches the exact contract beyond a list page using the user-scoped client', async () => {
    const { request, lookups } = harness(['contract.view'], { contracts: [{ id: recordId, name: 'สัญญาที่เลือก' }] });
    const response = await request(`/contracts/${recordId}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { id: recordId, name: 'สัญญาที่เลือก' } });
    expect(lookups).toEqual([{ table: 'contracts', filters: [['id', recordId]] }]);
  });

  it('fetches the exact inventory record with its current active reservations', async () => {
    const { request } = harness(['inventory.view'], {
      inventory_items: [{ id: recordId, item_name: 'วัสดุที่เลือก', stock_qty: 10, min_qty: 5, unit_price: 20 }],
      inventory_reservations: [{ item_id: recordId, status: 'ACTIVE', reserved_qty: 3 }, { item_id: recordId, status: 'CANCELLED', reserved_qty: 8 }],
    });
    const response = await request(`/inventory-items/${recordId}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { id: recordId, reserved_qty: 3, available_qty: 7, low: false, value: 200 } });
  });

  it.each([
    ['/contracts', 'contract.view'], ['/inventory-items', 'inventory.view'],
  ])('rejects invalid, unavailable, and unauthorized records at %s', async (path, permission) => {
    const denied = harness([], {});
    expect((await denied.request(`${path}/${recordId}`)).status).toBe(403);
    expect(denied.lookups).toHaveLength(0);
    const allowed = harness([permission], {});
    expect((await allowed.request(`${path}/invalid-id`)).status).toBe(400);
    expect(allowed.lookups).toHaveLength(0);
    expect((await allowed.request(`${path}/${recordId}`)).status).toBe(404);
  });

  it.each([
    ['backups', 'backup.view', 'backup_logs', 'backups'],
    ['systems', 'monitoring.view', 'logging_systems', 'loggingSystems'],
    ['recoveries', 'backup.view', 'recovery_tests', 'recoveries'],
    ['reviews', 'monitoring.view', 'log_reviews', 'logReviews'],
  ])('resolves only the selected %s record rather than the first overview page', async (tab, permission, table, property) => {
    const { request, lookups } = harness([permission], { [table]: [{ id: recordId, system_name: 'ระบบที่เลือก', archived_at: null }] });
    const response = await request(`/backup-monitoring?tab=${tab}&record=${recordId}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { [property]: [{ id: recordId, system_name: 'ระบบที่เลือก' }] } });
    expect(lookups).toEqual([{ table, filters: [['id', recordId], ['archived_at', null]] }]);
  });

  it('does not allow monitoring permission to open a backup or expose an archived record', async () => {
    const denied = harness(['monitoring.view'], {});
    expect((await denied.request(`/backup-monitoring?tab=backups&record=${recordId}`)).status).toBe(403);
    expect(denied.lookups).toHaveLength(0);
    const allowed = harness(['backup.view'], { backup_logs: [{ id: recordId, archived_at: '2026-11-01T00:00:00Z' }] });
    expect((await allowed.request(`/backup-monitoring?tab=backups&record=${recordId}`)).status).toBe(404);
    expect((await allowed.request(`/backup-monitoring?tab=unknown&record=${recordId}`)).status).toBe(400);
  });

  it('resolves an awareness plan directly without depending on governance pagination', async () => {
    const { request, lookups } = harness(['awareness.view'], { governance_training_plans: [{ id: recordId, topic: 'อบรมที่เลือก', plan_code: 'TRN-1', status: 'วางแผน', planned_date: '2026-11-24' }] });
    const response = await request(`/governance/awareness?record=${recordId}&entity=training-plans`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { domain: 'awareness', canManage: false, canAct: false, records: [{ id: recordId, entity: 'training-plans', title: 'อบรมที่เลือก' }] } });
    expect(lookups).toEqual([{ table: 'governance_training_plans', filters: [['id', recordId]] }]);
  });

  it('enforces governance domain permission, configured entity, and unavailable record recovery', async () => {
    const denied = harness(['compliance.view'], {});
    expect((await denied.request(`/governance/awareness?record=${recordId}&entity=training-plans`)).status).toBe(403);
    expect(denied.lookups).toHaveLength(0);
    const allowed = harness(['awareness.view'], {});
    expect((await allowed.request(`/governance/awareness?record=${recordId}&entity=risks`)).status).toBe(400);
    expect(allowed.lookups).toHaveLength(0);
    expect((await allowed.request(`/governance/awareness?record=${recordId}&entity=training-plans`)).status).toBe(404);
  });

  it.each(['access_request.view', 'access_registry.manage', 'access_registry.review', 'audit.view'])('resolves one registry entry under %s without fetching the list', async (permission) => {
    const { request, lookups } = harness([permission], { user_access_registry: [{ id: recordId, status: 'active', access_level: 'read', access_control_item: { kind: 'role', code: 'R1', name: 'Role' } }] });
    const response = await request(`/access-registry/${recordId}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { id: recordId, access_level: 'read', access_control_item: { name: 'Role' } } });
    expect(lookups).toEqual([{ table: 'user_access_registry', filters: [['id', recordId]] }]);
  });

  it('rejects unavailable, invalid and unauthorized registry records before any enrichment', async () => {
    const denied = harness([], {});
    expect((await denied.request(`/access-registry/${recordId}`)).status).toBe(403);
    expect(denied.lookups).toHaveLength(0);
    const allowed = harness(['audit.view'], {});
    expect((await allowed.request('/access-registry/invalid-id')).status).toBe(400);
    expect(allowed.lookups).toHaveLength(0);
    expect((await allowed.request(`/access-registry/${recordId}`)).status).toBe(404);
    expect(allowed.lookups).toEqual([{ table: 'user_access_registry', filters: [['id', recordId]] }]);
  });

  it('resolves only display fields of the item referenced by an authorized registry entry', async () => {
    const accessItemId = '00000000-0000-4000-8000-000000000002';
    const { request, lookups, selectedColumns } = harness(['audit.view'], {
      user_access_registry: [{ id: recordId, access_item_id: accessItemId, access_control_item: null }],
      access_control_items: [{ id: accessItemId, kind: 'role', code: 'AUDIT', name: 'ผู้ตรวจสอบ' }],
    });
    const response = await request(`/access-registry/${recordId}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { access_control_item: { kind: 'role', code: 'AUDIT', name: 'ผู้ตรวจสอบ' } } });
    expect(lookups).toEqual([
      { table: 'user_access_registry', filters: [['id', recordId]] },
      { table: 'access_control_items', filters: [['id', accessItemId]] },
    ]);
    expect(selectedColumns).toContainEqual(['access_control_items', 'kind,code,name']);
    expect(selectedColumns.find(([table]) => table === 'user_access_registry')?.[1]).not.toContain('*');
  });
});
