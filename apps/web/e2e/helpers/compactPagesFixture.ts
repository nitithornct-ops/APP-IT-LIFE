import type { Page } from '@playwright/test';
import type { SystemSetting } from '../../src/types/settings';
import { installTicketUxFixture } from './ticketUxFixture';

export async function installCompactPagesFixture(page: Page) {
  await installTicketUxFixture(page);
  const now = '2026-11-18T05:00:00Z';
  const pageData = { items: [], pagination: { page: 1, pageSize: 10, totalItems: 0, totalPages: 1 } };
  const permissions = [
    'dashboard.view', 'ticket.view', 'ticket.create', 'ticket.view_all', 'ticket.update',
    'inventory.view', 'inventory.manage', 'inventory.approve', 'setting.view', 'setting.manage', 'setting.approve',
    'integration.view', 'integration.manage', 'audit.view', 'audit.export', 'audit.archive', 'evidence.export',
    'report.view', 'report.export', 'access_registry.manage', 'access_registry.review',
    'ticket_category.manage', 'asset_category.manage', 'access_system.manage', 'cause_code.manage',
    'employee.manage', 'department.manage', 'position.manage',
  ];
  const settings: SystemSetting[] = [
    ['GENERAL_TEST', 'ทั่วไป', 'ค่าทั่วไป'], ['SERVICE_TEST', 'บริการ', 'ค่าบริการ'], ['SERVICE_SECOND', 'บริการ', 'ค่าบริการสำรอง'],
  ].map(([key, group_key, description], index) => ({
    key, group_key, description, value: 'ค่าเดิม', value_type: 'text', min_value: null, max_value: null,
    options: [], is_editable: true, support_status: 'active', sort_order: index,
    updated_by: null, updated_at: now, config_version: 1,
  }));
  const definition = { key: 'service-desk', label: 'แจ้งซ่อมและการให้บริการ', description: 'ข้อมูลทดสอบ', sourcePermissions: ['ticket.view'], sortOrder: 1 };
  const report = {
    definition, metrics: [{ label: 'งานทั้งหมด', value: 1, tone: 'primary' }], alerts: [], breakdowns: [], trend: [],
    columns: [{ key: 'code', label: 'รหัส' }, { key: 'title', label: 'รายการ' }], rows: [{ code: 'REPORT-001', title: 'รายการรายงานทดสอบ' }],
    totalRows: 1, rangeDays: 30, generatedAt: now, freshness: [], comparison: [],
    summary: { total: 1, open: 1, overdue: 0, critical: 0 },
  };
  const stock = {
    id: 'stock-1', item_name: 'หมึกพิมพ์ทดสอบ', category: 'วัสดุ', unit: 'กล่อง', stock_qty: 12,
    min_qty: 2, reorder_point: 3, location: 'คลัง IT', warehouse_id: null, bin_id: null, barcode: null,
    vendor_id: null, unit_price: 100, last_purchase_price: 100, reorder_qty: 5,
    low_stock_notification_enabled: true, valuation_method: 'STANDARD', status: 'active', notes: null,
    reserved_qty: 0, available_qty: 12, low: false, value: 1200,
  };
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    let data: unknown;
    if (path === '/auth/me') data = {
      profile: { id: 'staff-1', full_name: 'เจ้าหน้าที่ ทดสอบหน้ากระชับ', email: 'compact@example.test', phone: '1234', status: 'active', onboarding_completed_at: now },
      roles: [{ role_key: 'it_admin', role_name_th: 'ผู้ดูแลระบบ' }], permissions,
    };
    else if (path === '/settings') data = {
      settings, groups: ['ทั่วไป', 'บริการ'],
      summary: { total: 3, editable: 3, deferred: 0, externallyManaged: 0, critical: 0, pendingApprovals: 0 },
      pendingChanges: [], notices: { secretsStoredHere: false, designerDeferred: false, integrationMessage: 'ข้อมูลทดสอบ' },
    };
    else if (path === '/settings/branding') data = { organizationName: 'LIFE IT', logoUrl: '' };
    else if (path === '/integrations/overview') data = {
      generatedAt: now, canManage: true, retention: { days: 90, scope: 'เก็บเหตุการณ์ที่จบแล้ว 90 วัน' },
      summary: { activeChannels: 1, delivered24h: 12, failed24h: 1, outboxWaiting: 0, outboxFailed: 1 },
      outbox: { pending: 0, processing: 0, completed: 12, error: 1, dead: 0, cancelled: 0 },
      channels: [{ id: 'in-app', name: 'In-app Notification', status: 'active', description: 'การแจ้งเตือนภายใน', detail: 'พร้อมใช้งาน', delivered24h: 12 }],
      rules: [], templates: [], recentEvents: [{ id: 'event-1', source: 'outbox', code: 'INT-TEST-001', channel: 'notifications', eventType: 'NOTIFICATION', status: 'ERROR', attempt: '1/5', error: 'ข้อมูลจำลอง', occurredAt: now, actions: ['retry'] }],
    };
    else if (path === '/audit-logs/overview') data = { days: 30, auditTotal: 1, denied: 0, failedActions: 0, loginTotal: 1, failedLogins: 0, privilegedActions: 0, openAlerts: 0, unverifiedEntries: 0 };
    else if (path === '/audit-logs/controls') data = {
      available: true, retention: { audit_retention_days: 365, login_retention_days: 90, archive_after_days: 90, legal_hold: false },
      archive: { auditRows: 0, loginRows: 0 }, integrity: { auditHashed: 0, auditTotal: 0, loginHashed: 0, loginTotal: 0 }, openAlertCount: 0, alerts: [],
    };
    else if (path === '/audit-logs' || path === '/audit-logs/login-logs') data = pageData;
    else if (path === '/inventory-items') data = { items: [stock], pagination: { page: 1, pageSize: 50, totalItems: 1, totalPages: 1 } };
    else if (path === '/inventory-items/options') data = { warehouses: [], bins: [], vendors: [] };
    else if (path === '/inventory-items/requests' || path === '/inventory-items/purchase-receipts') data = pageData;
    else if (path === '/reports' || path === '/reports/overview') data = { definitions: [definition], metrics: [], alerts: [], rangeDays: 30, generatedAt: now };
    else if (path === '/reports/options') data = { departments: [], owners: [] };
    else if (path === '/reports/saved-filters' || path === '/reports/snapshots' || path === '/reports/schedules') data = [];
    else if (path.startsWith('/reports/')) data = report;
    else return route.fallback();
    await route.fulfill({ json: { success: true, data } });
  });
}
