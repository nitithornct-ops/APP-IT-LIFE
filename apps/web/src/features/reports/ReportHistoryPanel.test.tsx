import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReportDataset, ReportSchedule } from '../../types/reports';
import { ReportHistoryPanel } from './ReportHistoryPanel';

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn(), canExport: true }));
vi.mock('../../services/apiClient', async (original) => ({ ...await original<object>(), apiFetch: mocks.apiFetch }));
vi.mock('../../stores/authContext', () => ({ useAuth: () => ({ hasPermission: (permission: string) => permission !== 'report.export' || mocks.canExport }) }));
let schedule: ReportSchedule;
const dataset: ReportDataset = { definition: { key: 'service-desk', label: 'Saved Service Desk', description: 'Saved data', sortOrder: 1, sourcePermissions: ['ticket.view'] }, metrics: [{ label: 'Saved count', value: 1 }], alerts: [], breakdowns: [], trend: [], columns: [{ key: 'title', label: 'รายการ' }], rows: [{ id: 'saved-row', title: 'Original snapshot record' }], totalRows: 1, rangeDays: 30, generatedAt: '2026-11-25T01:00:00Z' };
beforeEach(() => {
  mocks.canExport = true;
  schedule = { id: 'schedule-1', reportKey: 'service-desk', name: 'Monthly test', frequency: 'monthly', dayOfWeek: null, dayOfMonth: 1, runHour: 8, timezone: 'Asia/Bangkok', format: 'PDF', saveToDrive: false, filters: { rangeDays: 90 }, enabled: true, nextRunAt: '2026-12-01T01:00:00Z', lastRunAt: null, archivedAt: null };
  mocks.apiFetch.mockImplementation(async (path: string, options?: RequestInit) => {
    if (path.endsWith('/schedules')) return [{ ...schedule }];
    if (path.endsWith('/schedules/schedule-1') && options?.method === 'PATCH') { schedule = { ...schedule, ...JSON.parse(String(options.body)) }; return { ...schedule }; }
    if (path.endsWith('/schedules/schedule-1') && options?.method === 'DELETE') { schedule = { ...schedule, enabled: false, archivedAt: '2026-11-26T00:00:00Z' }; return { archived: true }; }
    if (path.includes('/snapshots?')) return [{ id: 'snapshot-1', reportKey: 'service-desk', title: 'Saved test report', generatedAt: dataset.generatedAt }];
    if (path.endsWith('/snapshots/snapshot-1')) return { id: 'snapshot-1', reportKey: 'service-desk', title: 'Saved test report', dataset, generatedAt: dataset.generatedAt };
    if (path.endsWith('/runs')) return [{ id: 'run-1', status: 'failed', scheduledFor: '2026-11-01T01:00:00Z', snapshotId: 'snapshot-1', errorMessage: 'Synthetic Drive upload failure', artifactDriveUrl: null }];
    return [];
  });
});
afterEach(() => { cleanup(); mocks.apiFetch.mockReset(); });
function renderPanel() {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ReportHistoryPanel reportKey="service-desk" driveEnabled={false} /></QueryClientProvider>);
  fireEvent.click(screen.getByText('ประวัติและกำหนดการรายงาน'));
}

it('pauses and edits an existing schedule while retaining its filters', async () => {
  renderPanel();
  fireEvent.click(await screen.findByRole('button', { name: 'พักกำหนดการ' }));
  expect(await screen.findByRole('button', { name: 'เปิดกำหนดการ' })).toBeVisible();
  expect(mocks.apiFetch).toHaveBeenCalledWith('/api/v1/reports/schedules/schedule-1', { method: 'PATCH', body: JSON.stringify({ enabled: false }) }, { successMessage: 'พักกำหนดการรายงานแล้ว' });
  fireEvent.click(screen.getByRole('button', { name: 'แก้ไขกำหนดการ' }));
  const dialog = await screen.findByRole('dialog', { name: 'แก้ไขกำหนดการรายงาน' });
  fireEvent.change(within(dialog).getByLabelText('ชื่อกำหนดการ'), { target: { value: 'Renamed schedule' } });
  fireEvent.change(within(dialog).getByLabelText(/เวลาที่สร้าง/), { target: { value: '9' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'บันทึกกำหนดการ' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(schedule).toMatchObject({ name: 'Renamed schedule', runHour: 9, filters: { rangeDays: 90 }, enabled: false });
});

it('confirms cancellation and keeps the run history available', async () => {
  renderPanel();
  fireEvent.click(await screen.findByRole('button', { name: 'ยกเลิกกำหนดการ' }));
  const dialog = await screen.findByRole('dialog', { name: 'ยกเลิกกำหนดการรายงาน' });
  expect(within(dialog).getByText(/เก็บประวัติผลการสร้างและ Snapshot/)).toBeVisible();
  fireEvent.click(within(dialog).getByRole('button', { name: 'ยืนยันยกเลิกกำหนดการ' }));
  expect(await screen.findByText('ยกเลิกแล้ว')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'เปิดกำหนดการ' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'ดูผลการสร้างรายงาน' }));
  expect(await screen.findByText('Synthetic Drive upload failure')).toBeVisible();
});

it('opens the saved dataset rather than regenerating a live report', async () => {
  renderPanel();
  fireEvent.click(await screen.findByRole('button', { name: 'เปิด Snapshot' }));
  const dialog = await screen.findByRole('dialog', { name: 'Snapshot รายงาน' });
  expect(await within(dialog).findByText('Original snapshot record')).toBeVisible();
  expect(within(dialog).getByRole('button', { name: 'ดาวน์โหลด PDF ของ Snapshot' })).toBeVisible();
  expect(mocks.apiFetch.mock.calls.every(([path]) => !String(path).includes('/service-desk/page'))).toBe(true);
});

it('shows a retryable history error separately from empty results', async () => {
  mocks.apiFetch.mockRejectedValue(new Error('Synthetic history unavailable'));
  renderPanel();
  expect((await screen.findAllByText('Synthetic history unavailable')).length).toBeGreaterThan(0);
  expect(screen.queryByText('ยังไม่มี Snapshot สำหรับรายงานนี้')).not.toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: /ลองใหม่/ }).length).toBeGreaterThan(0);
});

it('does not offer a client-side export that bypasses the report export permission', async () => {
  mocks.canExport = false;
  renderPanel();
  fireEvent.click(await screen.findByRole('button', { name: 'เปิด Snapshot' }));
  const dialog = await screen.findByRole('dialog', { name: 'Snapshot รายงาน' });
  expect(await within(dialog).findByText('Original snapshot record')).toBeVisible();
  expect(within(dialog).queryByRole('button', { name: /ดาวน์โหลด.*Snapshot|ส่งออกหน้านี้/ })).not.toBeInTheDocument();
});
