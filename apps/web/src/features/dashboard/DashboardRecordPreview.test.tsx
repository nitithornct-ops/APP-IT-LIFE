import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DashboardRecordPreview } from './DashboardRecordPreview';

const apiFetch = vi.hoisted(() => vi.fn());
vi.mock('../../services/apiClient', async (load) => ({ ...(await load<typeof import('../../services/apiClient')>()), apiFetch }));

function Location() {
  const location = useLocation();
  return <output data-testid="current-url">{location.pathname}{location.search}</output>;
}

function renderPreview({ endpoint = '/api/v1/records', url = '/register?record=record-101&search=printer&fromDashboard=1' }: {
  endpoint?: string; url?: string;
} = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[url]}>
    <Location />
    <DashboardRecordPreview<{ id: string; name: string; status: string }> endpoint={endpoint} title={(record) => record.name} fields={(record) => [{ label: 'สถานะ', value: record.status }]} />
  </MemoryRouter></QueryClientProvider>);
}

afterEach(() => { cleanup(); apiFetch.mockReset(); });

describe('DashboardRecordPreview', () => {
  it('loads the exact record independently of list pagination and preserves other URL parameters when closed', async () => {
    apiFetch.mockResolvedValue({ id: 'record-101', name: 'License ต่ออายุ', status: 'Active' });
    renderPreview({ endpoint: '/api/v1/software-licenses' });
    const dialog = await screen.findByRole('dialog', { name: 'License ต่ออายุ' });
    expect(apiFetch).toHaveBeenCalledWith('/api/v1/software-licenses/record-101');
    expect(within(dialog).getByText('Active')).toBeVisible();
    expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'ปิดหน้าต่าง' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByTestId('current-url')).toHaveTextContent('/register?search=printer&fromDashboard=1');
  });

  it('shows a failed exact lookup and recovers through the retry action', async () => {
    apiFetch.mockRejectedValueOnce(new Error('ไม่พบรายการหรือไม่มีสิทธิ์เข้าถึง'));
    renderPreview({ endpoint: '/api/v1/maintenance-plans' });
    expect(await screen.findByRole('alert')).toHaveTextContent('ไม่พบรายการหรือไม่มีสิทธิ์เข้าถึง');
    apiFetch.mockResolvedValue({ id: 'record-101', name: 'แผน PM', status: 'วางแผน' });
    fireEvent.click(screen.getByRole('button', { name: 'ลองใหม่' }));
    expect(await screen.findByRole('dialog', { name: 'แผน PM' })).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('reports a missing record instead of displaying an unrelated list entry', async () => {
    apiFetch.mockResolvedValue(null);
    renderPreview();
    expect(await screen.findByRole('alert')).toHaveTextContent('ไม่พบรายการนี้ หรือคุณไม่มีสิทธิ์เข้าถึง');
  });

  it('does not load or show a record when the URL has no selection', () => {
    renderPreview({ endpoint: '/api/v1/contracts', url: '/register?search=printer' });
    expect(apiFetch).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
