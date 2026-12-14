import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { EmployeesPage } from './EmployeesPage';

const mocks = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../../services/apiClient', async (load) => ({ ...(await load<typeof import('../../services/apiClient')>()), apiFetch: mocks.api }));
vi.mock('../../stores/authContext', () => ({ useAuth: () => ({ hasPermission: (key: string) => key === 'employee.manage' }) }));

const employee = { id: 'employee-1', employee_code: 'RG-1', first_name_th: 'สมชาย', last_name_th: 'ทดสอบ', status: 'active', employment_status: 'active' };
const overview = { total: 1207, active: 1207, employeesWithAssignments: 2, assignmentTotal: 10002, pendingLifecycle: 3, assignmentCounts: { 'employee-1': 10001 } };
const list = { items: [employee], pagination: { page: 1, pageSize: 25, totalItems: 1207, totalPages: 49 } };

function renderPage(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return { client, ...render(<QueryClientProvider client={client}><MemoryRouter><EmployeesPage /></MemoryRouter></QueryClientProvider>) };
}

afterEach(() => { cleanup(); mocks.api.mockReset(); });

it('keeps unknown metrics distinct from zero while the overview is loading', async () => {
  mocks.api.mockImplementation((url: string) => url.endsWith('/overview') ? new Promise(() => {}) : Promise.resolve(url.includes('/employees?') ? list : []));
  renderPage();
  await screen.findByText('RG-1');
  const stats = screen.getByTestId('employees-overview');
  expect(stats.querySelectorAll('[data-ui="kpi-value"]')).toHaveLength(5);
  expect([...stats.querySelectorAll('[data-ui="kpi-value"]')].map((node) => node.textContent)).toEqual(['—', '—', '—', '—', '—']);
  expect(screen.queryByText('ยังไม่มีรายการ')).not.toBeInTheDocument();
});

it('retries a failed summary without presenting stale or zero assignment counts', async () => {
  let unavailable = true;
  mocks.api.mockImplementation((url: string) => {
    if (url.endsWith('/overview')) return unavailable ? Promise.reject(new Error('Lifecycle unavailable')) : Promise.resolve(overview);
    return Promise.resolve(url.includes('/employees?') ? list : []);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['admin', 'employees-overview'], { ...overview, pendingLifecycle: 0 });
  renderPage(client);
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('โหลดข้อมูลสรุปพนักงานและ Lifecycle ไม่สำเร็จ');
  expect(screen.getByTestId('employees-overview').querySelector('[data-ui="kpi-value"]')).toHaveTextContent('—');
  expect(screen.queryByText('ยังไม่มีรายการ')).not.toBeInTheDocument();
  unavailable = false;
  fireEvent.click(within(alert).getByRole('button', { name: 'ลองใหม่' }));
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  expect(screen.getByText('10002', { exact: true })).toBeVisible();
  expect(screen.getByText('10001 รายการ')).toBeVisible();
  expect(screen.getByText('3', { exact: true })).toBeVisible();
});

it('shows a list service error with retry instead of an empty employee register', async () => {
  mocks.api.mockImplementation((url: string) => url.includes('/employees?') ? Promise.reject(new Error('Employee list unavailable')) : Promise.resolve(url.endsWith('/overview') ? overview : []));
  renderPage();
  expect(await screen.findByRole('alert')).toHaveTextContent('โหลดรายชื่อพนักงานไม่สำเร็จ');
  expect(screen.queryByText('ไม่พบพนักงาน')).not.toBeInTheDocument();
  expect(screen.queryByText('0 รายการ')).not.toBeInTheDocument();
});
