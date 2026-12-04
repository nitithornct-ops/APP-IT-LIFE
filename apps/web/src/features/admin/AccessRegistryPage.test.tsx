import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { AccessRegistryPage } from './AccessRegistryPage';

const mocks = vi.hoisted(() => ({ api: vi.fn(), canManage: true }));
vi.mock('../../services/apiClient', async (load) => ({ ...(await load<typeof import('../../services/apiClient')>()), apiFetch: mocks.api }));
vi.mock('../../stores/authContext', () => ({ useAuth: () => ({ hasPermission: (key: string) => key === 'access_registry.manage' && mocks.canManage }) }));
vi.mock('./AccessCertificationCampaigns', () => ({ AccessCertificationCampaigns: () => <div>Campaigns</div> }));

function renderPage(url = '/') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[url]}><AccessRegistryPage /></MemoryRouter></QueryClientProvider>);
}
afterEach(() => { cleanup(); mocks.api.mockReset(); mocks.canManage = true; });

it('searches deactivation candidates through the dedicated endpoint', async () => {
  mocks.api.mockImplementation((url: string) => url.includes('deactivation-candidates')
    ? Promise.resolve([{ id: 'user-101', full_name: 'User 101', email: 'user101@test.local' }]) : Promise.resolve([]));
  renderPage();
  fireEvent.click(screen.getByRole('tab', { name: 'ระงับสิทธิ์' }));
  fireEvent.change(screen.getByLabelText('ค้นหาชื่อ อีเมล ชื่อบัญชี หรือรหัสพนักงาน'), { target: { value: 'user101' } });
  expect(await screen.findByRole('option', { name: 'User 101 (user101@test.local)' })).toBeVisible();
  expect(mocks.api).toHaveBeenCalledWith('/api/v1/access-registry/deactivation-candidates?search=user101');
});

it('shows a registry error instead of zero metrics when loading fails', async () => {
  mocks.canManage = false;
  mocks.api.mockRejectedValue(new Error('Registry unavailable'));
  renderPage();
  expect(await screen.findByRole('alert')).toHaveTextContent('Registry unavailable');
  await waitFor(() => expect(screen.queryByText('สิทธิ์ในทะเบียน')).not.toBeInTheDocument());
});

it('opens the exact dashboard-linked entry even when it is absent from the registry list', async () => {
  mocks.canManage = false;
  mocks.api.mockImplementation((url: string) => Promise.resolve(url === '/api/v1/access-registry/entry-1001' ? {
    id: 'entry-1001', user: { full_name: 'ผู้ใช้ปลายรายการ', email: 'reader@example.test' },
    access_systems: { name: 'ระบบบัญชี' }, access_control_item: null, access_level: 'read',
    permission_actions: ['read'], status: 'active', next_review_due: '2026-11-24',
    business_reason: 'ตรวจสอบเอกสารประจำเดือน', notes: null,
  } : []));
  renderPage('/admin/access-registry?record=entry-1001&fromDashboard=1');
  const dialog = await screen.findByRole('dialog', { name: 'ผู้ใช้ปลายรายการ · ระบบบัญชี' });
  expect(dialog).toHaveTextContent('ตรวจสอบเอกสารประจำเดือน');
  expect(mocks.api).toHaveBeenCalledWith('/api/v1/access-registry/entry-1001');
  expect(screen.queryByRole('button', { name: 'เพิกถอน' })).not.toBeInTheDocument();
});
