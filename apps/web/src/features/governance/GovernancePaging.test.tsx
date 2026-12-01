import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { GovernancePage } from './GovernancePage';

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('../../services/apiClient', async (original) => ({ ...await original<typeof import('../../services/apiClient')>(), apiFetch: mocks.apiFetch }));
vi.mock('../../stores/authContext', () => ({ useAuth: () => ({ hasPermission: () => true }) }));

afterEach(() => { cleanup(); mocks.apiFetch.mockReset(); });
function showPage() {
  mocks.apiFetch.mockImplementation((path: string) => {
    const query = new URL(path, 'https://example.test').searchParams;
    const page = Number(query.get('page') ?? 1);
    return Promise.resolve({ domain: 'data-classification', records: [{ id: `record-${page}`, entity: 'data-assets', code: `REC-${page}`, title: `Record page ${page}`, status: 'active', details: [], actions: [] }], metrics: [], pagination: { page, pageSize: 25, total: 26 }, canManage: false, canAct: false });
  });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><GovernancePage /></MemoryRouter></QueryClientProvider>);
}

it('loads later pages and sends search to the server while resetting the page', async () => {
  showPage();
  expect(await screen.findByText('Record page 1')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'หน้าถัดไป' }));
  expect(await screen.findByText('Record page 2')).toBeVisible();
  expect(mocks.apiFetch).toHaveBeenCalledWith('/api/v1/governance/data-classification?page=2&search=');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'older record' } });
  await waitFor(() => expect(mocks.apiFetch).toHaveBeenCalledWith('/api/v1/governance/data-classification?page=1&search=older%20record'));
});

it('requests the selected calendar month and reloads it when navigating months', async () => {
  showPage();
  await screen.findByText('Record page 1');
  fireEvent.click(screen.getByRole('button', { name: 'Hardening' }));
  await waitFor(() => expect(mocks.apiFetch).toHaveBeenCalledWith('/api/v1/governance/operations?page=1&search='));
  fireEvent.click(screen.getByRole('button', { name: 'ปฏิทิน' }));
  const month = new Date();
  const format = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  await waitFor(() => expect(mocks.apiFetch).toHaveBeenCalledWith(`/api/v1/governance/operations?page=1&search=&calendarMonth=${format(month)}`));
  fireEvent.click(screen.getByRole('button', { name: 'เดือนถัดไป' }));
  month.setMonth(month.getMonth() + 1, 1);
  await waitFor(() => expect(mocks.apiFetch).toHaveBeenCalledWith(`/api/v1/governance/operations?page=1&search=&calendarMonth=${format(month)}`));
});
