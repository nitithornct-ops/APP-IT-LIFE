import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { serviceCatalog, serviceDetail, serviceSummary } from '../../../e2e/helpers/serviceRequestData';
import { RequestDialog, ServiceRequestsPage } from './ServiceRequestsPage';
import { ServiceRequestDetailPage } from './ServiceRequestDetailPage';

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn<(path: string, init?: RequestInit) => Promise<unknown>>(), permissions: [] as string[] }));
vi.mock('../../services/apiClient', async (original) => ({ ...await original<typeof import('../../services/apiClient')>(), apiFetch: mocks.apiFetch }));
vi.mock('../../stores/authContext', () => ({ useAuth: () => ({ me: { profile: { id: 'staff-1' } }, hasPermission: (permission: string) => mocks.permissions.includes(permission) }) }));
function Location() { return <output data-testid="location">{useLocation().search}</output>; }
function page(component: React.ReactNode, url = '/service-requests') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[url]}>{component}<Location /></MemoryRouter></QueryClientProvider>);
}
beforeEach(() => {
  mocks.permissions = ['service_request.view', 'service_request.create'];
  mocks.apiFetch.mockImplementation((path: string, init?: RequestInit) => {
    if (init?.method) return Promise.resolve({ id: serviceDetail.id });
    if (path.endsWith('/summary')) return Promise.resolve(serviceSummary);
    if (path.includes('/categories')) return Promise.resolve(['ระบบงาน']);
    if (path.includes('/assignable-staff')) return Promise.resolve([{ id: 'staff-1', full_name: 'เจ้าหน้าที่ IT' }]);
    if (path.endsWith('/automation')) return Promise.resolve(null);
    if (path.includes(`/service-requests/${serviceDetail.id}`)) return Promise.resolve(serviceDetail);
    return Promise.resolve({ items: path.includes('/service-catalog?') ? [serviceCatalog] : [serviceDetail], pagination: { page: Number(new URL(path, 'http://test').searchParams.get('page') ?? 1), pageSize: 20, totalItems: 145, totalPages: 8 } });
  });
});
afterEach(() => { cleanup(); mocks.apiFetch.mockReset(); });

describe('service request user journeys', () => {
  it('blocks missing dynamic answers, focuses the first error and submits normalized values', async () => {
    const onClose = vi.fn();
    page(<RequestDialog item={serviceCatalog} onClose={onClose} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'ปิดหน้าต่าง' })).toHaveFocus());
    fireEvent.click(screen.getByRole('button', { name: 'ยื่นคำขอ' }));
    expect(await screen.findByText('จำนวนที่ขอ: กรุณากรอกข้อมูล')).toBeInTheDocument();
    expect(screen.getByLabelText(/จำนวนที่ขอ/)).toHaveFocus();
    expect(mocks.apiFetch).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/จำนวนที่ขอ/), { target: { value: '0' } });
    fireEvent.change(screen.getByLabelText(/ระบบที่ขอ/), { target: { value: 'ERP' } });
    fireEvent.click(screen.getByLabelText(/รับทราบเงื่อนไข/));
    fireEvent.click(screen.getByRole('button', { name: 'ยื่นคำขอ' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(JSON.parse(String(mocks.apiFetch.mock.calls[0][1]?.body))).toMatchObject({ answers: { quantity: 0, system: 'ERP', consent: true } });
  });
  it('uses server totals and restores page, scope and filters from the URL', async () => {
    page(<ServiceRequestsPage />, '/service-requests?tab=action&page=6&priority=สูง');
    expect(await screen.findByRole('link', { name: serviceDetail.service_name })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'คิวดำเนินการ (105)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'คำขอทั้งหมด (145)' })).toBeInTheDocument();
    const path = mocks.apiFetch.mock.calls.find(([path]) => path.startsWith('/api/v1/service-requests?'))![0];
    expect(Object.fromEntries(new URL(path, 'http://test').searchParams)).toMatchObject({ page: '6', scope: 'action', priority: 'สูง' });
    fireEvent.change(screen.getByRole('combobox', { name: 'กรองสถานะ' }), { target: { value: 'กำลังดำเนินการ' } });
    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent('page=6'));
    expect(screen.getByTestId('location')).toHaveTextContent('tab=action');
    expect(screen.getByRole('combobox', { name: 'กรองสถานะ' })).toHaveValue('กำลังดำเนินการ');
  });
  it('keeps search available after loading and clears incompatible filters when switching tabs', async () => {
    page(<ServiceRequestsPage />, '/service-requests?tab=mine&page=6&status=ปิดงาน');
    await screen.findByRole('link', { name: serviceDetail.service_name });
    fireEvent.change(screen.getByRole('searchbox', { name: 'ค้นหาในตาราง' }), { target: { value: 'ERP' } });
    await waitFor(() => expect(mocks.apiFetch.mock.calls.some(([path]) => path.includes('search=ERP'))).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'รายการบริการ (125)' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('tab=catalog'));
    expect(screen.getByTestId('location')).not.toHaveTextContent('status=');
    expect(screen.getByRole('searchbox', { name: 'ค้นหาในตาราง' })).toHaveValue('');
    expect(await screen.findByRole('button', { name: 'ขอรับบริการ' })).toBeInTheDocument();
  });
  it('shows historical labels, zero, false and unmapped legacy answers on closed work', async () => {
    mocks.apiFetch.mockResolvedValue({ ...serviceDetail, status: 'ปิดงาน', completed_at: '2026-11-25T02:00:00Z',
      request_details: { ...serviceDetail.request_details, legacyKey: 'คำตอบเดิม' } });
    page(<Routes><Route path="/service-requests/:id" element={<ServiceRequestDetailPage />} /></Routes>, `/service-requests/${serviceDetail.id}`);
    expect(await screen.findByText('ข้อมูลจากแบบฟอร์มคำขอ')).toBeInTheDocument();
    expect(within(screen.getByText('จำนวนที่ขอ').parentElement!).getByText('0')).toBeInTheDocument();
    expect(within(screen.getByText('รับทราบเงื่อนไข').parentElement!).getByText('ไม่')).toBeInTheDocument();
    expect(screen.getByText('คำตอบเดิม')).toBeInTheDocument();
    expect(screen.getByText('หยุดนับ SLA แล้ว')).toBeInTheDocument();
    expect(screen.queryByText('SLA กำลังนับเวลา')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByText('พิจารณาอนุมัติคำขอ')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'อัปโหลด' })).not.toBeInTheDocument();
  });
  it('allows an assign-only user to clear an assignee without sending update-only fields', async () => {
    mocks.permissions.push('service_request.assign');
    mocks.apiFetch.mockImplementation((path: string, init?: RequestInit) => init?.method ? Promise.resolve({})
      : path.endsWith('/assignable-staff') ? Promise.resolve([{ id: 'staff-1', full_name: 'เจ้าหน้าที่ IT' }])
        : Promise.resolve({ ...serviceDetail, permissions: { ...serviceDetail.permissions, canAssign: true } }));
    page(<Routes><Route path="/service-requests/:id" element={<ServiceRequestDetailPage />} /></Routes>, `/service-requests/${serviceDetail.id}`);
    const assignee = await screen.findByLabelText('ผู้รับผิดชอบ', { selector: 'select' });
    fireEvent.change(assignee, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก' }));
    await waitFor(() => expect(mocks.apiFetch.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(true));
    const payload = JSON.parse(String(mocks.apiFetch.mock.calls.find(([, init]) => init?.method === 'PATCH')?.[1]?.body));
    expect(payload).toEqual({ assigneeId: null });
    expect(screen.queryByRole('option', { name: 'รอยืนยันผล' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: /สถานะ Checklist/ })).not.toBeInTheDocument();
  });
  it('lets close-only staff submit fulfillment without showing an assignment control', async () => {
    mocks.permissions.push('service_request.close');
    mocks.apiFetch.mockImplementation((_path: string, init?: RequestInit) => init?.method ? Promise.resolve({})
      : Promise.resolve({ ...serviceDetail, permissions: { ...serviceDetail.permissions, canClose: true } }));
    page(<Routes><Route path="/service-requests/:id" element={<ServiceRequestDetailPage />} /></Routes>, `/service-requests/${serviceDetail.id}`);
    expect(await screen.findByLabelText('สถานะ')).toHaveValue('รอยืนยันผล');
    expect(screen.queryByLabelText('ผู้รับผิดชอบ', { selector: 'select' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('ผลการดำเนินการ (จำเป็นก่อนส่งมอบ/ปิดงาน)'), { target: { value: 'เปิดสิทธิ์แล้ว' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก' }));
    await waitFor(() => expect(mocks.apiFetch.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(true));
    expect(JSON.parse(String(mocks.apiFetch.mock.calls.find(([, init]) => init?.method === 'PATCH')?.[1]?.body))).toEqual({
      status: 'รอยืนยันผล', note: 'เปิดสิทธิ์แล้ว', fulfillmentNotes: 'เปิดสิทธิ์แล้ว',
    });
  });
});
