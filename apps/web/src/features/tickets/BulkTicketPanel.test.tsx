import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BulkTicketPanel } from './TicketsPage';
import { ApiError } from '../../services/apiClient';

const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }));
vi.mock('../../services/apiClient', async (original) => ({ ...await original<typeof import('../../services/apiClient')>(), apiFetch: apiFetchMock }));
afterEach(() => { cleanup(); apiFetchMock.mockReset(); });
function renderBulk(overrides: Partial<ComponentProps<typeof BulkTicketPanel>> = {}) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}><BulkTicketPanel ids={['ticket-1']} staff={[{ id: 'staff-1', full_name: 'เจ้าหน้าที่หนึ่ง', email: '' }]} onClose={vi.fn()} onDone={vi.fn()} {...overrides} /></QueryClientProvider>);
}

describe('Ticket bulk assignment', () => {
  it('blocks assignment while staff are loading', () => {
    renderBulk({ staff: [], staffLoading: true });
    expect(screen.getByText('กำลังโหลดรายชื่อผู้รับผิดชอบ...')).toBeVisible();
    expect(screen.getByLabelText('ผู้รับผิดชอบ')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'ดำเนินการ' }));
    expect(apiFetchMock).not.toHaveBeenCalled();
  });
  it('shows staff loading errors with a retry action and prevents submitting an empty assignment', () => {
    const retry = vi.fn();
    renderBulk({ staff: [], staffError: new Error('offline'), onStaffRetry: retry });
    expect(screen.getByText('โหลดรายชื่อผู้รับผิดชอบไม่สำเร็จ')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /ลองใหม่/ }));
    expect(retry).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'ดำเนินการ' })).toBeDisabled();
  });
  it('requires an explicit person selection and sends that person', async () => {
    apiFetchMock.mockResolvedValue({ succeeded: [], failed: [] });
    renderBulk();
    const submit = screen.getByRole('button', { name: 'ดำเนินการ' });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText('ผู้รับผิดชอบ'), { target: { value: 'staff-1' } });
    fireEvent.click(submit);
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledOnce());
    expect(JSON.parse(apiFetchMock.mock.calls[0]![1].body as string)).toMatchObject({ ids: ['ticket-1'], assigneeId: 'staff-1' });
  });
  it('only clears assignments after choosing the explicit return-to-team action', async () => {
    apiFetchMock.mockResolvedValue({ succeeded: [], failed: [] });
    renderBulk({ staff: [], staffLoading: true });
    fireEvent.click(screen.getByRole('button', { name: 'นำกลับเข้าคิวทีม' }));
    expect(screen.getByText(/นำผู้รับผิดชอบออกจาก 1 ใบงาน/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'ดำเนินการ' }));
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledOnce());
    expect(JSON.parse(apiFetchMock.mock.calls[0]![1].body as string)).toMatchObject({ assigneeId: null });
  });
  it('allows a status update without relying on the staff lookup', async () => {
    apiFetchMock.mockResolvedValue({ succeeded: [], failed: [] });
    renderBulk({ staffError: new Error('offline') });
    fireEvent.click(screen.getByRole('button', { name: 'เปลี่ยนสถานะ' }));
    fireEvent.click(screen.getByRole('button', { name: 'ดำเนินการ' }));
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledOnce());
    const body = JSON.parse(apiFetchMock.mock.calls[0]![1].body as string);
    expect(body).toMatchObject({ status: 'กำลังดำเนินการ' });
    expect(body).not.toHaveProperty('assigneeId');
  });
});

describe('Ticket bulk deletion', () => {
  function chooseDelete(reason = '') {
    fireEvent.click(screen.getByRole('button', { name: 'ลบรายการที่เลือก' }));
    if (reason) fireEvent.change(screen.getByLabelText('เหตุผลการลบ'), { target: { value: reason } });
  }

  it('keeps deletion unavailable without the single-ticket deletion permission', () => {
    renderBulk();
    expect(screen.queryByRole('button', { name: 'ลบรายการที่เลือก' })).not.toBeInTheDocument();
  });

  it('requires a reason and a separate confirmation before sending any deletion', () => {
    renderBulk({ canDelete: true });
    chooseDelete();
    expect(screen.queryByLabelText('บันทึกการดำเนินงาน')).not.toBeInTheDocument();
    const submit = screen.getByRole('button', { name: 'ลบ 1 ใบงาน' });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText('เหตุผลการลบ'), { target: { value: '  ab  ' } });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText('เหตุผลการลบ'), { target: { value: 'แจ้งซ้ำกับใบงานเดิม' } });
    fireEvent.click(submit);
    const confirmation = screen.getByRole('dialog', { name: 'ยืนยันลบ 1 ใบงานที่เลือก' });
    expect(confirmation).toBeVisible();
    expect(apiFetchMock).not.toHaveBeenCalled();
    fireEvent.click(within(confirmation).getByRole('button', { name: 'ยกเลิก' }));
    expect(screen.queryByRole('dialog', { name: 'ยืนยันลบ 1 ใบงานที่เลือก' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('เหตุผลการลบ')).toHaveValue('แจ้งซ้ำกับใบงานเดิม');
    expect(apiFetchMock).not.toHaveBeenCalled();
  });

  it('reuses single-ticket deletion once per id and reports partial failures', async () => {
    const onDone = vi.fn();
    apiFetchMock.mockResolvedValueOnce({ mode: 'soft' })
      .mockRejectedValueOnce(new ApiError('RECORD_DELETE_FAILED', 'มีข้อมูลอ้างอิงอยู่', 409))
      .mockResolvedValueOnce({ mode: 'soft' });
    renderBulk({ canDelete: true, ids: ['ticket-1', 'ticket-2', 'ticket-1', 'ticket-3'], staffLoading: true, ticketLabels: { 'ticket-2': 'TCK-002' }, onDone });
    chooseDelete('  แจ้งซ้ำกับใบงานเดิม  ');
    fireEvent.click(screen.getByRole('button', { name: 'ลบ 3 ใบงาน' }));
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันลบ 3 ใบงาน' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(apiFetchMock.mock.calls.map(call => call[0])).toEqual([
      '/api/v1/record-deletions/tickets/ticket-1',
      '/api/v1/record-deletions/tickets/ticket-2',
      '/api/v1/record-deletions/tickets/ticket-3',
    ]);
    for (const call of apiFetchMock.mock.calls) {
      expect(call[1]).toMatchObject({ method: 'DELETE' });
      expect(JSON.parse(call[1].body as string)).toEqual({ reason: 'แจ้งซ้ำกับใบงานเดิม' });
      expect(call[2]).toEqual({ silent: true });
    }
    expect(onDone).toHaveBeenCalledWith({ succeeded: [{ id: 'ticket-1' }, { id: 'ticket-3' }], failed: [{ id: 'ticket-2', code: 'RECORD_DELETE_FAILED', message: 'TCK-002: มีข้อมูลอ้างอิงอยู่' }] });
  });

  it('locks confirmation while deletion is pending and reports completion once', async () => {
    let finish!: (result: unknown) => void;
    const onDone = vi.fn();
    apiFetchMock.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    renderBulk({ canDelete: true, onDone });
    chooseDelete('แจ้งซ้ำกับใบงานเดิม');
    fireEvent.click(screen.getByRole('button', { name: 'ลบ 1 ใบงาน' }));
    const confirm = screen.getByRole('button', { name: 'ยืนยันลบ 1 ใบงาน' });
    fireEvent.click(confirm);
    await waitFor(() => expect(confirm).toBeDisabled());
    fireEvent.click(confirm);
    expect(apiFetchMock).toHaveBeenCalledOnce();
    expect(within(screen.getByRole('dialog', { name: 'ยืนยันลบ 1 ใบงานที่เลือก' })).getByRole('button', { name: 'ยกเลิก' })).toBeDisabled();
    finish({ mode: 'soft' });
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  });

  it('limits the operation to fifty selected tickets', () => {
    renderBulk({ canDelete: true, ids: Array.from({ length: 51 }, (_, i) => `ticket-${i}`) });
    chooseDelete('แจ้งซ้ำกับใบงานเดิม');
    expect(screen.getByRole('alert')).toHaveTextContent('ไม่เกิน 50 ใบงาน');
    expect(screen.getByRole('button', { name: 'ลบ 51 ใบงาน' })).toBeDisabled();
    expect(apiFetchMock).not.toHaveBeenCalled();
  });
});
