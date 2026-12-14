import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GovernanceDomainData, GovernanceRecord } from '../../types/governance';
import { GovernancePage } from './GovernancePage';

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('../../services/apiClient', async (importOriginal) => ({ ...await importOriginal<typeof import('../../services/apiClient')>(), apiFetch: mocks.apiFetch }));
vi.mock('../../stores/authContext', () => ({ useAuth: () => ({ hasPermission: (permission: string) => ['data_class.view', 'awareness.view'].includes(permission) }) }));
const domainData: GovernanceDomainData = { domain: 'awareness', metrics: [], records: [], canManage: false, canAct: false, generatedAt: '2026-11-24T03:30:00Z' };
const training: GovernanceRecord = {
  id: 'training-old', entity: 'training-plans', code: 'TRN-101', title: 'อบรมความปลอดภัยประจำปี',
  subtitle: 'สำหรับเจ้าหน้าที่ทุกแผนก', status: 'รอดำเนินการ', due_date: '2026-11-24',
  details: [{ label: 'สถานที่', value: 'ห้องประชุมใหญ่' }], actions: ['complete'],
};

function LocationProbe() { const location = useLocation(); return <output data-testid="current-location">{location.pathname}{location.search}</output>; }
function renderPage(url: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[url]}><GovernancePage /><LocationProbe /></MemoryRouter></QueryClientProvider>);
}
afterEach(() => { cleanup(); mocks.apiFetch.mockReset(); });

describe('GovernancePage record links', () => {
  it('opens the requested Awareness plan outside the first page without exposing edit actions', async () => {
    mocks.apiFetch.mockImplementation((path: string) => Promise.resolve(path.includes('record=') ? { ...domainData, records: [training] } : domainData));
    renderPage('/governance?domain=awareness&entity=training-plans&record=training-old&dashboardRange=30');

    const dialog = await screen.findByRole('dialog', { name: 'รายละเอียดรายการ Governance' });
    expect(await within(dialog).findByText('อบรมความปลอดภัยประจำปี')).toBeVisible();
    expect(within(dialog).getByText('ห้องประชุมใหญ่')).toBeVisible();
    expect(within(dialog).queryByRole('button', { name: 'เสร็จสิ้น' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument();
    expect(mocks.apiFetch).toHaveBeenCalledWith('/api/v1/governance/awareness?record=training-old&entity=training-plans');
    expect(mocks.apiFetch).not.toHaveBeenCalledWith(expect.stringContaining('/data-classification'));

    fireEvent.click(within(dialog).getByRole('button', { name: 'ปิดหน้าต่าง' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByTestId('current-location')).toHaveTextContent('/governance?domain=awareness&dashboardRange=30');
    expect(mocks.apiFetch.mock.calls.every(([, options]) => !options?.method || options.method === 'GET')).toBe(true);
  });

  it('rejects an unavailable domain without loading its requested record', async () => {
    mocks.apiFetch.mockResolvedValue(domainData);
    renderPage('/governance?domain=privacy&entity=dsr&record=private-record');

    const dialog = await screen.findByRole('dialog', { name: 'รายละเอียดรายการ Governance' });
    expect(within(dialog).getByText('ไม่พบรายการหรือไม่มีสิทธิ์เข้าถึง')).toBeVisible();
    await waitFor(() => expect(mocks.apiFetch).toHaveBeenCalled());
    expect(mocks.apiFetch.mock.calls.every(([path]) => !String(path).includes('record='))).toBe(true);
  });
});
