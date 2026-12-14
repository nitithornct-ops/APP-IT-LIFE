import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { IncidentDetailPage } from './incidents/IncidentDetailPage';
import { ChangeDetailPage } from './changes/ChangeDetailPage';
import { ProblemDetailPage } from './problems/ProblemDetailPage';
import { AccessRequestDetailPage } from './accessRequests/AccessRequestDetailPage';
import { ApiError } from '../services/apiClient';

const mocks = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../services/apiClient', async (load) => ({ ...(await load<typeof import('../services/apiClient')>()), apiFetch: mocks.api }));
vi.mock('../stores/authContext', () => ({ useAuth: () => ({ hasPermission: () => false, me: { profile: { id: 'viewer' } } }) }));
afterEach(() => { cleanup(); mocks.api.mockReset(); });
it.each([
  ['/incidents', IncidentDetailPage, 'โหลดรายละเอียด Incident ไม่สำเร็จ', 'ไม่พบ Incident นี้'],
  ['/changes', ChangeDetailPage, 'โหลดรายละเอียด Change ไม่สำเร็จ', 'ไม่พบ Change นี้'],
  ['/problems', ProblemDetailPage, 'โหลดรายละเอียด Problem ไม่สำเร็จ', 'ไม่พบ Problem นี้'],
  ['/access-requests', AccessRequestDetailPage, 'โหลดคำขอสิทธิ์ไม่สำเร็จ', 'ไม่พบคำขอสิทธิ์นี้'],
] as const)('shows a recoverable failure for %s and distinguishes a missing record', async (path, Component, failure, missing) => {
  mocks.api.mockRejectedValue(new ApiError('SERVICE_UNAVAILABLE', 'บริการขัดข้อง', 500));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[`${path}/record`]}><Routes><Route path={`${path}/:id`} element={<Component />} /></Routes></MemoryRouter></QueryClientProvider>);
  expect(await screen.findByText(failure)).toBeVisible();
  expect(screen.queryByText(missing)).not.toBeInTheDocument();
  mocks.api.mockRejectedValue(new ApiError('NOT_FOUND', 'ไม่พบรายการ', 404));
  fireEvent.click(screen.getByRole('button', { name: 'ลองใหม่' }));
  expect(await screen.findByText(missing)).toBeVisible();
});

it('keeps loaded details visible when a background refresh fails', async () => {
  mocks.api.mockResolvedValue({ change: { id: 'record', title: 'ข้อมูล Change ที่โหลดไว้', risk_level: 'ต่ำ', status: 'ยื่นคำขอ', requester_id: 'other' }, attachments: [], relationships: [] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/changes/record']}><Routes><Route path="/changes/:id" element={<ChangeDetailPage />} /></Routes></MemoryRouter></QueryClientProvider>);
  expect(await screen.findByText('ข้อมูล Change ที่โหลดไว้')).toBeVisible();
  mocks.api.mockRejectedValue(new ApiError('UNAVAILABLE', 'บริการขัดข้อง', 503));
  await act(async () => { await client.invalidateQueries({ queryKey: ['changes', 'detail', 'record'] }); });
  expect(await screen.findByText('โหลดข้อมูลล่าสุดไม่สำเร็จ')).toBeVisible();
  expect(screen.getByText('ข้อมูล Change ที่โหลดไว้')).toBeVisible();
  mocks.api.mockRejectedValue(new ApiError('PERMISSION_DENIED', 'ไม่มีสิทธิ์', 403));
  await act(async () => { await client.invalidateQueries({ queryKey: ['changes', 'detail', 'record'] }); });
  expect(await screen.findByText('ไม่มีสิทธิ์ดู Change นี้')).toBeVisible();
  expect(screen.queryByText('ข้อมูล Change ที่โหลดไว้')).not.toBeInTheDocument();
});
