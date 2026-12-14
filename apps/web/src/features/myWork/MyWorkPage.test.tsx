import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MyWorkItem, MyWorkResponse } from '../../types/dashboard';
import { MyWorkPage } from './MyWorkPage';

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('../../services/apiClient', async (original) => ({ ...await original<typeof import('../../services/apiClient')>(), apiFetch: mocks.apiFetch }));
const task: MyWorkItem = { id: 'task-1', kind: 'task', source: 'งานส่วนตัว', title: 'ตรวจรายการวันนี้', status: 'ต้องทำ', priority: 'ปกติ', dueAt: '2026-11-25', dueDateOnly: true, riskScore: null, slaState: 'on_track', slaRemainingSeconds: 0, isOverdue: false, snoozedUntil: null, path: '/tasks?record=task-1', action: 'เปิดงาน' };
const base: MyWorkResponse = { items: [task], snoozedItems: [], teamQueue: [], todayItems: [], delegatedItems: [], savedViews: [], sourceOptions: ['งานส่วนตัว'], summary: { total: 1, assigned: 0, approvals: 0, overdue: 0, snoozed: 0, teamQueue: 0, today: 1, overdueSnoozed: 0 }, pagination: { page: 1, pageSize: 20, total: 1, teamPage: 1, teamPageSize: 6, snoozedPage: 1, snoozedPageSize: 25 }, generatedAt: '2026-11-25T03:00:00Z' };
function Location() { return <output data-testid="location">{useLocation().search}</output>; }
function page(url = '/my-work') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[url]}><MyWorkPage /><Location /></MemoryRouter></QueryClientProvider>);
}
afterEach(() => { cleanup(); mocks.apiFetch.mockReset(); });

describe('My Work user journey', () => {
  it('reads filters and paging from the URL and clears the saved view when a category changes', async () => {
    const saved = { id: 'view-1', name: 'งานส่วนตัวใกล้ครบกำหนด', scope: 'personal' as const, sourceKind: 'งานส่วนตัว', sortBy: 'due_date' as const, updatedAt: base.generatedAt };
    mocks.apiFetch.mockResolvedValue({ ...base, savedViews: [saved], pagination: { ...base.pagination, total: 80 } });
    page('/my-work?page=3&scope=personal&source=งานส่วนตัว&sort=due_date&view=view-1');
    await screen.findByTestId('my-work-list');
    expect(mocks.apiFetch.mock.calls[0][0]).toContain('page=3&scope=personal');
    fireEvent.click(screen.getByText('ตัวกรองและมุมมองที่บันทึกไว้'));
    expect(screen.getByRole('combobox', { name: 'มุมมองที่บันทึกไว้' })).toHaveValue('view-1');
    fireEvent.click(within(screen.getByRole('group', { name: 'กรองหมวดงาน' })).getByRole('button', { name: 'เกินกำหนด' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('scope=overdue'));
    expect(screen.getByTestId('location')).not.toHaveTextContent('page=3');
    expect(screen.getByTestId('location')).not.toHaveTextContent('view=');
    expect(screen.getByTestId('location')).toHaveTextContent('sort=due_date');
    fireEvent.click(await screen.findByRole('button', { name: 'ดูงานวันนี้ทั้งหมด' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('scope=today'));
    expect(screen.getByTestId('location')).not.toHaveTextContent('source=');
  });

  it('applies every part of a saved view together', async () => {
    mocks.apiFetch.mockResolvedValue({ ...base, savedViews: [{ id: 'view-1', name: 'วันนี้', scope: 'today', sourceKind: 'งานส่วนตัว', sortBy: 'due_date', updatedAt: base.generatedAt }] });
    page(); await screen.findByTestId('my-work-list');
    fireEvent.click(screen.getByText('ตัวกรองและมุมมองที่บันทึกไว้'));
    fireEvent.change(screen.getByRole('combobox', { name: 'มุมมองที่บันทึกไว้' }), { target: { value: 'view-1' } });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('scope=today'));
    const url = new URLSearchParams(screen.getByTestId('location').textContent!);
    expect(Object.fromEntries(url)).toMatchObject({ scope: 'today', source: 'งานส่วนตัว', sort: 'due_date', view: 'view-1' });
  });

  it('lets a user choose a snooze duration and shows its return time in the snoozed panel', async () => {
    let snoozed = false;
    mocks.apiFetch.mockImplementation((path: string, init?: RequestInit) => {
      if (init?.method === 'POST' && path.endsWith('/snooze')) { snoozed = true; return Promise.resolve({ snoozedUntil: '2026-11-25T04:00:00Z' }); }
      return Promise.resolve(snoozed ? { ...base, items: [], snoozedItems: [{ id: task.id, kind: task.kind, title: task.title, snoozedUntil: '2026-11-25T04:00:00Z' }], summary: { ...base.summary, total: 0, snoozed: 1 }, pagination: { ...base.pagination, total: 0 } } : base);
    });
    page(); const cards = await screen.findByTestId('my-work-cards');
    fireEvent.click(within(cards).getByRole('button', { name: `พักรายการ ${task.title}` }));
    const dialog = screen.getByRole('dialog', { name: 'พักรายการ' });
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'ระยะเวลาพักรายการ' }), { target: { value: '60' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'พักรายการ' }));
    await waitFor(() => expect(mocks.apiFetch).toHaveBeenCalledWith('/api/v1/dashboard/my-work/task/task-1/snooze', { method: 'POST', body: JSON.stringify({ minutes: 60 }) }, { successMessage: 'พักรายการไว้แล้ว' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    fireEvent.click(within(screen.getByRole('navigation', { name: 'ส่วนศูนย์งาน' })).getByRole('button', { name: /พักไว้/ }));
    expect(within(screen.getByTestId('my-work-snoozed')).getByText('กลับมาแสดง 25 พฤศจิกายน 2569 11:00')).toBeInTheDocument();
  });

  it('explains overdue work that is snoozed instead of presenting a contradictory empty result', async () => {
    mocks.apiFetch.mockResolvedValue({ ...base, items: [], summary: { ...base.summary, total: 0, today: 0, overdueSnoozed: 2, snoozed: 2 }, pagination: { ...base.pagination, total: 0 } });
    page('/my-work?scope=overdue');
    expect(await screen.findByText('มีงานเกินกำหนดที่พักไว้ 2 รายการ เปิดส่วนพักรายการเพื่อดูหรือนำกลับ')).toBeInTheDocument();
  });

  it('returns to a valid page after the last record on a page is removed', async () => {
    mocks.apiFetch.mockResolvedValue({ ...base, pagination: { ...base.pagination, total: 20 } });
    page('/my-work?page=2&scope=personal');
    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent('page=2'));
    expect(screen.getByTestId('location')).toHaveTextContent('scope=personal');
  });
});
