import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dashboardRoute } from '../src/routes/dashboard';
import { dashboardDaysUntil, dashboardDeadlinePassed, dashboardRecordPath } from '../src/services/dashboardFollowUpService';
import type { AppEnv, Bindings } from '../src/types';

vi.mock('../src/middleware/auth', () => ({ requireAuth: async (_c: unknown, next: () => Promise<void>) => next() }));
vi.mock('../src/services/auditService', () => ({ writeAuditLog: vi.fn() }));

type Row = Record<string, unknown>;
interface FollowUp {
  id: string;
  daysRemaining: number | null;
  isOverdue: boolean;
  path: string;
  reason?: string;
  actionLabel?: string;
}

function harness(tables: Record<string, Row[]>, permissions = ['dashboard.view', 'ticket.view', 'task.view', 'incident.view'], role = 'technician') {
  const queried: string[] = [];
  const personalFilters: string[] = [];
  const nullFilters: Array<[string, string]> = [];
  const client = {
    async rpc(name: string, args?: { permission_key_input: string }) {
      if (name === 'my_permissions') return { data: permissions.map((permission_key) => ({ permission_key })), error: null };
      if (name === 'my_roles') return { data: [{ role_key: role }], error: null };
      return { data: permissions.includes(args?.permission_key_input ?? ''), error: null };
    },
    from(table: string) {
      queried.push(table);
      const nullColumns: string[] = [];
      const query = {
        select() { return query; },
        order() { return query; },
        is(column: string, value: null) { if (value === null) { nullColumns.push(column); nullFilters.push([table, column]); } return query; },
        or(value: string) { personalFilters.push(value); return query; },
        async range(from: number, to: number) {
          const rows = (tables[table] ?? []).filter((row) => nullColumns.every((column) => row[column] === null || row[column] === undefined));
          return { data: rows.slice(from, to + 1), count: rows.length, error: null };
        },
      };
      return query;
    },
  };
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.set('requestId', 'dashboard-summary-test'); c.set('userId', 'actor'); c.set('userEmail', 'actor@example.test'); c.set('supabase', client as never);
    await next();
  });
  app.route('/dashboard', dashboardRoute);
  async function summary() {
    const response = await app.request('/dashboard/summary?leadDays=30', {}, {} as Bindings);
    expect(response.status).toBe(200);
    return (await response.json() as { data: { alertCount: number; urgentItems: FollowUp[]; upcoming: FollowUp[]; metrics: Array<{ key: string; value: number }> } }).data;
  }
  return { app, summary, queried, personalFilters, nullFilters };
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-24T03:00:00Z')); });
afterEach(() => { vi.useRealTimers(); });

describe('dashboard deadlines', () => {
  it('labels timestamps on the same Thai date as today without rounding them to yesterday', () => {
    expect(dashboardDaysUntil('2026-11-24T11:00:00Z')).toBe(0);
    expect(dashboardDeadlinePassed('2026-11-24T11:00:00Z')).toBe(false);
    expect(dashboardDaysUntil('2026-11-24T02:00:00Z')).toBe(0);
    expect(dashboardDeadlinePassed('2026-11-24T02:00:00Z')).toBe(true);
  });

  it('keeps date-only deadlines valid through the Thai day and changes at local midnight', () => {
    expect(dashboardDeadlinePassed('2026-11-24')).toBe(false);
    vi.setSystemTime(new Date('2026-11-24T17:00:00Z'));
    expect(dashboardDaysUntil('2026-11-24')).toBe(-1);
    expect(dashboardDaysUntil('2026-11-24T18:00:00Z')).toBe(0);
    expect(dashboardDeadlinePassed('2026-11-24')).toBe(true);
    expect(dashboardDaysUntil(null)).toBeNull();
    expect(dashboardDaysUntil('invalid')).toBeNull();
    expect(dashboardDeadlinePassed('invalid')).toBe(false);
  });
});

describe('dashboard summary follow-up', () => {
  it('includes personal task deadlines and deduplicates an overdue critical incident in the urgent total', async () => {
    const { summary } = harness({
      personal_tasks: [
        { id: 'task-overdue', title: 'งานส่วนตัวเกินกำหนด', status: 'กำลังทำ', due_date: '2026-11-23' },
        { id: 'task-today', title: 'งานส่วนตัววันนี้', status: 'ยังไม่เริ่ม', due_date: '2026-11-24' },
        { id: 'task-closed', title: 'งานที่เสร็จแล้ว', status: 'เสร็จแล้ว', due_date: '2026-11-20' },
      ],
      tickets: [
        { id: 'ticket-overdue', title: 'เลยเวลาแล้ววันนี้', status: 'กำลังดำเนินการ', due_at: '2026-11-24T02:00:00Z' },
        { id: 'ticket-future', title: 'ครบกำหนดเย็นนี้', status: 'กำลังดำเนินการ', due_at: '2026-11-24T11:00:00Z' },
        { id: 'ticket-paused', title: 'งานพัก SLA', status: 'รอผู้ใช้', due_at: '2026-11-20T02:00:00Z', sla_paused_at: '2026-11-19T02:00:00Z' },
      ],
      incidents: [{ id: 'incident-high', title: 'Incident สูงเกินกำหนด', severity: 'สูง', status: 'เปิด', dpo_notify_deadline: '2026-11-23T11:00:00Z' }],
    });
    const data = await summary();
    expect(data.alertCount).toBe(3);
    expect(data.urgentItems.map((item) => item.id)).toEqual(expect.arrayContaining(['task-overdue', 'ticket-overdue', 'incident-high']));
    expect(data.urgentItems.filter((item) => item.id === 'incident-high')).toHaveLength(1);
    expect(data.upcoming).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'task-overdue', daysRemaining: -1, isOverdue: true, path: '/tasks?record=task-overdue&fromDashboard=1&dashboardRange=30' }),
      expect.objectContaining({ id: 'task-today', daysRemaining: 0, isOverdue: false }),
      expect.objectContaining({ id: 'ticket-overdue', daysRemaining: 0, isOverdue: true, path: '/tickets/ticket-overdue?fromDashboard=1&dashboardRange=30' }),
      expect.objectContaining({ id: 'ticket-future', daysRemaining: 0, isOverdue: false }),
    ]));
    expect(data.upcoming.map((item) => item.id)).not.toContain('ticket-paused');
    expect(data.upcoming.map((item) => item.id)).not.toContain('task-closed');
    expect(data.metrics.find((item) => item.key === 'open-tickets')?.value).toBe(3);
  });

  it('limits the preview to five while counting every urgent record', async () => {
    const { summary } = harness({ personal_tasks: Array.from({ length: 8 }, (_, index) => ({ id: `task-${index}`, title: `งาน ${index}`, status: 'กำลังทำ', due_date: '2026-11-23' })) });
    const data = await summary();
    expect(data.alertCount).toBe(8);
    expect(data.urgentItems).toHaveLength(5);
    expect(data.upcoming).toHaveLength(8);
  });

  it('excludes archived incidents, backups and logging systems from urgent totals and follow-up links', async () => {
    const archivedAt = '2026-11-20T00:00:00Z';
    const { summary, nullFilters } = harness({
      incidents: [{ id: 'archived-incident', title: 'archived', severity: 'สูง', status: 'เปิด', dpo_notify_deadline: '2026-11-23', archived_at: archivedAt }],
      backup_logs: [{ id: 'archived-backup', next_backup_due: '2026-11-23', result: 'ล้มเหลว', archived_at: archivedAt }],
      logging_systems: [{ id: 'archived-system', next_review_due: '2026-11-23', status: 'ใช้งาน', archived_at: archivedAt }],
      personal_tasks: [{ id: 'active-task', title: 'งานที่ยังใช้งาน', due_date: '2026-11-23', status: 'กำลังทำ' }],
    }, ['dashboard.view', 'incident.view', 'backup.view', 'monitoring.view', 'task.view']);
    const data = await summary();
    expect(data.alertCount).toBe(1);
    expect(data.urgentItems.map((item) => item.id)).toEqual(['active-task']);
    expect(data.upcoming.map((item) => item.id)).toEqual(['active-task']);
    expect(nullFilters).toEqual(expect.arrayContaining([['incidents', 'archived_at'], ['backup_logs', 'archived_at'], ['logging_systems', 'archived_at']]));
    expect(nullFilters).not.toContainEqual(['personal_tasks', 'archived_at']);
  });

  it('keeps source permission checks and personal ownership filters in the data query', async () => {
    const { summary, queried, personalFilters } = harness({ personal_tasks: [{ id: 'hidden-task', title: 'hidden', due_date: '2026-11-23' }], tickets: [] }, ['dashboard.view', 'ticket.view'], 'requester');
    expect((await summary()).alertCount).toBe(0);
    expect(queried).not.toContain('personal_tasks');
    expect(personalFilters).toContain('requester_id.eq.actor,assignee_id.eq.actor');
  });

  it('opens registry reviews only through the registry route when its permission is present', async () => {
    const tables = { user_access_registry: [{ id: 'registry-1', status: 'active', next_review_due: '2026-11-23', access_level: 'read' }] };
    const denied = await harness(tables, ['dashboard.view', 'access_request.view']).summary();
    expect(denied.upcoming[0]).toMatchObject({ path: '/access-requests?fromDashboard=1&dashboardRange=30', actionLabel: 'เปิดคำขอสิทธิ์' });
    const allowed = await harness(tables, ['dashboard.view', 'access_request.view', 'access_registry.review']).summary();
    expect(allowed.upcoming[0].path).toBe('/admin/access-registry?record=registry-1&fromDashboard=1&dashboardRange=30');
  });

  it('uses supported detail routes and preserves record selection on list-based modules', () => {
    expect(dashboardRecordPath({ key: 'assets', path: '/assets' }, 'asset-1')).toBe('/assets/asset-1');
    expect(dashboardRecordPath({ key: 'service-requests', path: '/service-requests' }, 'request-1')).toBe('/service-requests/request-1');
    expect(dashboardRecordPath({ key: 'log-reviews', path: '/backup-monitoring' }, 'system-1')).toBe('/backup-monitoring?record=system-1&tab=systems');
    expect(dashboardRecordPath({ key: 'backups', path: '/backup-monitoring' }, 'backup-1')).toBe('/backup-monitoring?record=backup-1&tab=backups');
    expect(dashboardRecordPath({ key: 'awareness', path: '/governance' }, 'plan-1')).toBe('/governance?record=plan-1&domain=awareness&entity=training-plans');
  });
});
