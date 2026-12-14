import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BackupDashboardSummary } from '../types/backupMonitoring';
import type { DashboardSummary } from '../types/dashboard';
import { HomePage } from './HomePage';

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn(), downloadCsv: vi.fn(), permissions: ['dashboard.view'] }));

vi.mock('../services/apiClient', async (importOriginal) => ({
  ...await importOriginal<typeof import('../services/apiClient')>(),
  apiFetch: mocks.apiFetch,
}));
vi.mock('../utils/csv', () => ({ downloadCsv: mocks.downloadCsv }));
vi.mock('../stores/authContext', () => ({
  useAuth: () => ({
    me: { profile: { full_name: 'ผู้บริหาร ทดสอบ', onboarding_completed_at: '2026-08-01T00:00:00Z' } },
    hasPermission: (permission: string) => mocks.permissions.includes(permission),
  }),
}));

const summary: DashboardSummary = {
  mode: 'executive',
  metrics: [
    { key: 'critical-incidents', label: 'เหตุการณ์สำคัญที่เปิดอยู่', value: 2, note: 'Incident ระดับสูง/วิกฤต', tone: 'danger', path: '/incidents' },
    { key: 'control-health', label: 'สุขภาพมาตรการควบคุม', value: '86%', note: 'จากข้อมูลที่เข้าถึงได้', tone: 'amber' },
    { key: 'overdue-items', label: 'รายการเกินกำหนด', value: 4, note: 'รวมทุกโมดูล', tone: 'danger' },
    { key: 'open-service-requests', label: 'คำขอบริการที่เปิดอยู่', value: 8, note: '1 รายการเกินกำหนด', tone: 'primary', path: '/service-requests' },
  ],
  cards: [
    { key: 'tickets', label: 'Ticket', path: '/tickets', total: 12, warning: 3, overdue: 1, truncated: false, scanned: 12, tone: 'danger' },
    { key: 'incidents', label: 'Incident', path: '/incidents', total: 5, warning: 0, overdue: 0, truncated: false, scanned: 5, tone: 'teal' },
  ],
  upcoming: [
    { id: 'ticket-1', source: 'Ticket', title: 'แก้ไขระบบเครือข่าย', status: 'กำลังดำเนินการ', dueAt: '2026-08-20T00:00:00.000Z', daysRemaining: -1, tone: 'danger', path: '/tickets/ticket-1' },
  ],
  breakdowns: [
    { key: 'ticket-priority', label: 'Ticket ตามความสำคัญ', items: [{ label: 'สูง', value: 7 }, { label: 'ปกติ', value: 5 }] },
  ],
  executiveAnalytics: null,
  decisions: [
    { id: 'incident-1', source: 'Incident', title: 'INC-001 · ข้อมูลรั่วไหล', reason: 'Incident ระดับสูง/วิกฤต ต้องกำกับการตอบสนอง', path: '/incidents/incident-1' },
  ],
  trend: { label: 'รายการที่สร้าง', current: 12, previous: 9, delta: 3, percent: 33, sampled: false },
  alertCount: 3,
  urgentItems: [{ id: 'urgent-1', source: 'Ticket', title: 'ระบบบริการหยุดทำงาน', status: 'กำลังดำเนินการ', dueAt: '2026-08-21T09:00:00Z', daysRemaining: 0, isOverdue: true, tone: 'danger', path: '/tickets/urgent-1', reason: 'เกิน SLA' }],
  leadDays: 30,
  generatedAt: '2026-08-21T10:00:00.000Z',
};

function renderPage(initialEntry = '/') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <HomePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mocks.permissions = ['dashboard.view'];
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    matches: query === '(min-width: 640px)', media: query,
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }) as unknown as MediaQueryList);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  mocks.apiFetch.mockReset();
  mocks.downloadCsv.mockReset();
  vi.restoreAllMocks();
});

describe('HomePage executive overview', () => {
  it('ไม่เสนอให้กลับหน้าหลักซ้ำเมื่อ Dashboard ไม่มีงานหรือข้อมูลควบคุม', async () => {
    mocks.apiFetch.mockResolvedValue({ ...summary, cards: [], upcoming: [], urgentItems: [], alertCount: 0 });
    renderPage();

    expect(await screen.findByText('ไม่มีรายการใกล้หรือเกินกำหนด')).toBeVisible();
    expect(screen.getByText('ไม่มีข้อมูลควบคุม')).toBeVisible();
    expect(screen.queryByRole('link', { name: 'กลับไปหน้าหลัก' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'เปิดศูนย์งาน' })).toBeVisible();
  });

  it('แสดง narrative dashboard พร้อม KPI, operational control, breakdown และกำหนดการ', async () => {
    mocks.apiFetch.mockResolvedValue(summary);
    renderPage();

    expect(await screen.findByRole('heading', { level: 1, name: 'วันนี้มี 3 เรื่อง ที่ควรจัดการก่อนงานอื่น' })).toBeVisible();
    expect(await screen.findByText('สุขภาพงานควบคุมเชิงปฏิบัติการ')).toBeVisible();
    expect(screen.getByText(/ภาพรวมการกำกับดูแลและความเสี่ยง/)).toBeVisible();
    expect(screen.getByRole('region', { name: 'ตัวชี้วัดสำคัญ' })).toBeVisible();
    expect(screen.getByText('สัดส่วนงานสำคัญ')).toBeVisible();
    expect(screen.getByText('กำหนดการที่ต้องติดตาม')).toBeVisible();
    expect(screen.getByText('แก้ไขระบบเครือข่าย')).toBeVisible();
    expect(screen.getByText('เกิน 1 วัน')).toBeVisible();
    expect(screen.getByTestId('dashboard-trend')).toBeVisible();
    expect(screen.getByTestId('dashboard-decisions')).toBeVisible();
    expect(screen.getByText('เรื่องที่ต้องตัดสินใจ')).toBeVisible();
  });

  it('ปักหมุดเฉพาะ KPI ที่เลือกและส่งช่วง Dashboard ไปยังรายการต้นทาง', async () => {
    mocks.apiFetch.mockResolvedValue(summary);
    renderPage();
    await screen.findByText('สุขภาพงานควบคุมเชิงปฏิบัติการ');

    expect(screen.getByRole('link', { name: 'คำขอบริการที่เปิดอยู่: 8' })).toHaveAttribute('href', '/service-requests?fromDashboard=1&dashboardRange=30');

    fireEvent.click(screen.getByRole('button', { name: 'จัดการ KPI' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /คำขอบริการที่เปิดอยู่/ }));

    expect(screen.queryByRole('link', { name: 'คำขอบริการที่เปิดอยู่: 8' })).not.toBeInTheDocument();
    expect(localStorage.getItem('itlife-dashboard-kpis:anonymous:executive')).toContain('critical-incidents');
  });

  it('เปลี่ยนช่วงติดตามแล้วโหลด summary ด้วยค่าใหม่', async () => {
    mocks.apiFetch.mockResolvedValue(summary);
    renderPage();
    await screen.findByText('สุขภาพงานควบคุมเชิงปฏิบัติการ');

    fireEvent.click(screen.getByRole('button', { name: '7 วัน' }));

    await waitFor(() => expect(mocks.apiFetch).toHaveBeenCalledWith('/api/v1/dashboard/summary?leadDays=7'));
  });

  it('ส่งออกกำหนดการที่ผู้ใช้เห็นเป็น CSV', async () => {
    mocks.apiFetch.mockResolvedValue(summary);
    renderPage();
    const exportButton = await screen.findByRole('button', { name: 'ส่งออกกำหนดการ' });
    await waitFor(() => expect(exportButton).toBeEnabled());

    fireEvent.click(exportButton);

    expect(mocks.downloadCsv).toHaveBeenCalledOnce();
    expect(mocks.downloadCsv.mock.calls[0][0][0]).toEqual(['แหล่งข้อมูล', 'รายการ', 'สถานะ', 'ครบกำหนด', 'คงเหลือ']);
    expect(mocks.downloadCsv.mock.calls[0][1]).toBe('dashboard-follow-up-2026-08-21.csv');
  });

  it('opens urgent work directly before showing KPIs and labels elapsed deadlines today', async () => {
    mocks.apiFetch.mockResolvedValue({ ...summary, leadDays: 7 });
    renderPage('/?dashboardRange=7');
    const urgent = await screen.findByTestId('dashboard-urgent-items');
    expect(within(urgent).getByRole('link', { name: 'เปิดงาน ระบบบริการหยุดทำงาน' })).toHaveAttribute('href', '/tickets/urgent-1?fromDashboard=1&dashboardRange=7');
    expect(within(urgent).getByText('เกินกำหนดวันนี้')).toBeVisible();
    expect(urgent.compareDocumentPosition(screen.getByTestId('dashboard-kpis')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(mocks.apiFetch).toHaveBeenCalledWith('/api/v1/dashboard/summary?leadDays=7');
  });

  it('does not draw comparison bars for counts alongside percentage KPIs', async () => {
    mocks.apiFetch.mockResolvedValue({ ...summary, metrics: [
      { key: 'count', label: 'งานค้าง', value: 0, note: 'รายการ', tone: 'primary', path: '/tickets' },
      { key: 'percent', label: 'สุขภาพมาตรการควบคุม', value: '0%', note: 'จาก 100%', tone: 'danger' },
    ] });
    renderPage();
    const kpis = await screen.findByRole('region', { name: 'ตัวชี้วัดสำคัญ' });
    expect(within(kpis).getByRole('link', { name: 'งานค้าง: 0' }).querySelector('[data-ui="metric-progress"]')).toBeNull();
    expect(kpis.querySelectorAll('[data-ui="metric-progress"]')).toHaveLength(1);
    expect(kpis.querySelector('[data-ui="metric-progress"] > span')).toHaveStyle({ width: '0%' });
  });

  it('keeps analytics collapsed on mobile until the user opens it', async () => {
    vi.mocked(window.matchMedia).mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as MediaQueryList);
    mocks.apiFetch.mockResolvedValue(summary);
    renderPage();
    const analytics = await screen.findByTestId('dashboard-analytics');
    expect(analytics).not.toHaveAttribute('open');
    fireEvent.click(within(analytics).getByText('ภาพรวมและการวิเคราะห์'));
    expect(analytics).toHaveAttribute('open');
  });

  it('refreshes Backup together with the main summary and retries a failed Backup load', async () => {
    mocks.permissions = ['dashboard.view', 'backup.view'];
    const backup: BackupDashboardSummary = {
      total_systems: 2, successful_systems: 1, success_label: '1/2', failure_count: 0, failure_items: [],
      recovery_due_items: [], dr_due_items: [], storage: { systems_over_threshold: 0, total_capacity_bytes: 0, total_used_bytes: 0, usage_percent: null },
      open_alert_count: 1, generated_at: summary.generatedAt,
    };
    let failBackup = true;
    mocks.apiFetch.mockImplementation((path: string) => path.includes('backup-monitoring')
      ? failBackup ? Promise.reject(new Error('เชื่อมต่อ Backup ไม่สำเร็จ')) : Promise.resolve(backup)
      : Promise.resolve(summary));
    renderPage();
    expect(await screen.findByText('โหลดสถานะ Backup ไม่สำเร็จ')).toBeVisible();
    expect(screen.getByTestId('dashboard-urgent-items')).toBeVisible();
    failBackup = false;
    fireEvent.click(screen.getByRole('button', { name: 'ลองใหม่' }));
    expect(await screen.findByText('ต้องตรวจสอบ 1 ระบบ')).toBeVisible();
    await waitFor(() => expect(screen.getByRole('button', { name: 'รีเฟรช' })).toBeEnabled());
    mocks.apiFetch.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'รีเฟรช' }));
    await waitFor(() => {
      expect(mocks.apiFetch).toHaveBeenCalledWith('/api/v1/dashboard/summary?leadDays=30');
      expect(mocks.apiFetch).toHaveBeenCalledWith('/api/v1/backup-monitoring/dashboard');
    });
  });
});
