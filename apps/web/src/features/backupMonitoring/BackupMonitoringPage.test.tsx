import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BackupLog, BackupMonitoringOverview, LoggingSystem } from '../../types/backupMonitoring';
import { BackupMonitoringPage } from './BackupMonitoringPage';

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('../../services/apiClient', async (importOriginal) => ({ ...await importOriginal<typeof import('../../services/apiClient')>(), apiFetch: mocks.apiFetch }));
vi.mock('../../stores/authContext', () => ({ useAuth: () => ({ me: { profile: { id: 'viewer' } }, hasPermission: (permission: string) => ['backup.view', 'monitoring.view'].includes(permission) }) }));

const overview: BackupMonitoringOverview = {
  backups: [], recoveries: [], bcpPlans: [], loggingSystems: [], logReviews: [], policies: [], alerts: [], evidenceSnapshots: [],
  backupDashboard: {
    total_systems: 0, successful_systems: 0, success_label: '0/0', failure_count: 0,
    failure_items: [], recovery_due_items: [], dr_due_items: [], open_alert_count: 0,
    storage: { systems_over_threshold: 0, total_capacity_bytes: 0, total_used_bytes: 0, usage_percent: null }, generated_at: '2026-11-24T03:30:00Z',
  },
};
const backup: BackupLog = {
  id: 'backup-old', backup_code: 'BKP-101', system_name: 'ฐานข้อมูลหลัก', configuration_item_id: null,
  backup_type: 'Full', backup_date: '2026-11-23', result: 'ล้มเหลว', data_size: null, storage_location: 'Archive A',
  operator_id: 'operator-1', next_backup_due: '2026-11-24', evidence_link: null, checksum: null, row_count: null,
  notes: 'ตรวจสอบพื้นที่จัดเก็บ', operator: null, configuration_item: null,
};
const system: LoggingSystem = {
  id: 'system-old', log_system_code: 'LOG-101', system_name: 'ระบบเครือข่าย', configuration_item_id: null,
  log_type: 'Firewall', log_location: 'Archive B', review_frequency: 'รายวัน', responsible_id: 'operator-1',
  last_review_date: '2026-11-22', next_review_due: '2026-11-24', retention_period: '90 วัน', status: 'ใช้งาน',
  notes: null, responsible: null, configuration_item: null,
};

function LocationProbe() { const location = useLocation(); return <output data-testid="current-location">{location.pathname}{location.search}</output>; }
function renderPage(url: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[url]}><BackupMonitoringPage /><LocationProbe /></MemoryRouter></QueryClientProvider>);
}
afterEach(() => { cleanup(); mocks.apiFetch.mockReset(); });

describe('BackupMonitoringPage record links', () => {
  it('opens an older Backup record read-only even when it is absent from the normal overview', async () => {
    mocks.apiFetch.mockImplementation((path: string) => Promise.resolve(path.includes('record=') ? { ...overview, backups: [backup] } : overview));
    renderPage('/backup-monitoring?tab=backups&record=backup-old&dashboardRange=30');

    const dialog = await screen.findByRole('dialog', { name: 'รายละเอียด Backup Log' });
    expect(await within(dialog).findByText('BKP-101')).toBeVisible();
    expect(within(dialog).getByText('ตรวจสอบพื้นที่จัดเก็บ')).toBeVisible();
    expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'บันทึก' })).not.toBeInTheDocument();
    expect(mocks.apiFetch).toHaveBeenCalledWith('/api/v1/backup-monitoring?record=backup-old&tab=backups');

    fireEvent.click(within(dialog).getByRole('button', { name: 'ปิดหน้าต่าง' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByTestId('current-location')).toHaveTextContent('/backup-monitoring?tab=backups&dashboardRange=30');
    expect(mocks.apiFetch.mock.calls.every(([, options]) => !options?.method || options.method === 'GET')).toBe(true);
  });

  it('selects the Logging tab and opens its requested register record', async () => {
    mocks.apiFetch.mockImplementation((path: string) => Promise.resolve(path.includes('record=') ? { ...overview, loggingSystems: [system] } : overview));
    renderPage('/backup-monitoring?tab=systems&record=system-old');

    const dialog = await screen.findByRole('dialog', { name: 'รายละเอียดระบบ Logging' });
    expect(await within(dialog).findByText('LOG-101')).toBeVisible();
    expect(within(dialog).getByText('ระบบเครือข่าย')).toBeVisible();
    expect(screen.getByText('ยังไม่มีระบบ Logging')).toBeVisible();
    expect(screen.queryByText('ยังไม่มี Backup Log')).not.toBeInTheDocument();
    expect(mocks.apiFetch).toHaveBeenCalledWith('/api/v1/backup-monitoring?record=system-old&tab=systems');
  });
});
