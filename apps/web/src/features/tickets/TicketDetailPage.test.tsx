import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TicketDetail, TicketWorklog } from '../../types/tickets';
import { TicketConversationPanel } from './TicketConversationPanel';
import { UpdateWorkPanel } from './TicketDetailPage';

const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }));

vi.mock('../../services/apiClient', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../services/apiClient')>();
  return { ...original, apiFetch: apiFetchMock };
});

function makeTicket(overrides: Partial<TicketDetail> = {}): TicketDetail {
  return {
    id: 'ticket-1',
    ticket_no: 'TCK-001',
    title: 'ติดตั้งเครื่องพิมพ์',
    requester_id: 'requester-1',
    requester_name_snapshot: 'ผู้แจ้ง',
    department_name_snapshot: 'IT',
    guest_name: null,
    guest_department: null,
    source_channel: 'web',
    category_id: null,
    priority: 'ปานกลาง',
    status: 'กำลังดำเนินการ',
    assignee_id: 'staff-1',
    assignee_name_snapshot: 'เจ้าหน้าที่ IT',
    is_security: false,
    incident_id: null,
    due_at: null,
    created_at: '2026-08-21T00:00:00.000Z',
    outsource_name: null,
    ticket_categories: null,
    requester: null,
    assignee: null,
    requester_phone: null,
    requester_position_snapshot: null,
    location: null,
    incident_at: null,
    erp_module: null,
    response_sla_hours: 4,
    resolution_sla_hours: 24,
    response_due_at: null,
    description: 'เชื่อมต่อเครื่องพิมพ์ไม่ได้',
    acknowledged_at: null,
    resolved_at: null,
    resolution: null,
    closed_at: null,
    rating: null,
    rating_details: null,
    rating_criteria_snapshot: null,
    feedback: null,
    feedback_at: null,
    signature_storage_path: null,
    signature_url: null,
    signature_uploaded_by: null,
    signature_uploaded_at: null,
    requester_signature_storage_path: null,
    requester_signature_url: null,
    requester_signature_uploaded_by: null,
    requester_signature_uploaded_at: null,
    outsource_vendor_id: null,
    outsource_issue_no: null,
    outsource_sent_at: null,
    notes: null,
    reopen_count: 0,
    attachments: [],
    worklogs: [],
    ...overrides,
  };
}

function renderWorkPanel(ticket: TicketDetail) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <UpdateWorkPanel ticket={ticket} staff={[{ id: 'staff-1', full_name: 'เจ้าหน้าที่ 1', email: 'staff-1@example.com' }, { id: 'staff-2', full_name: 'เจ้าหน้าที่ 2', email: 'staff-2@example.com' }]} vendors={[]} />
    </QueryClientProvider>,
  );
}

afterEach(() => { cleanup(); apiFetchMock.mockReset(); });

describe('Ticket work panel', () => {
  it('requires triage before a technician can start work on a new ticket', () => {
    renderWorkPanel(makeTicket({ status: 'ใหม่' }));
    expect(screen.queryByRole('option', { name: 'รับเรื่องแล้ว' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'รับเรื่อง' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'กำลังดำเนินการ' })).not.toBeInTheDocument();
    cleanup();
    renderWorkPanel(makeTicket({ status: 'รับเรื่องแล้ว' }));
    expect(screen.getByRole('option', { name: 'กำลังดำเนินการ' })).toBeVisible();
  });

  it('keeps acknowledgment available for staff with triage permission', () => {
    render(<QueryClientProvider client={new QueryClient()}><UpdateWorkPanel ticket={makeTicket({ status: 'ใหม่' })} staff={[]} vendors={[]} canTriage /></QueryClientProvider>);
    expect(screen.getByRole('option', { name: 'รับเรื่องแล้ว' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'รับเรื่อง' })).toBeVisible();
  });

  it('keeps the Outsource sidebar fields in one explicit grid column', () => {
    renderWorkPanel(makeTicket());
    fireEvent.change(screen.getByLabelText('สถานะ'), { target: { value: 'ส่งต่อ Outsource' } });

    const form = screen.getByTestId('ticket-work-panel').querySelector('form');
    expect(screen.getByLabelText('เลือกจากทะเบียน Vendor')).toBeVisible();
    expect(screen.getByLabelText('ชื่อผู้ให้บริการภายนอก (กรณีไม่มีในทะเบียน)')).toBeVisible();
    expect(screen.getByLabelText('เลขแจ้งปัญหา (ถ้ามี)')).toBeVisible();
    expect(form).toHaveClass('grid-cols-1');
    expect(form).not.toHaveClass('sm:grid-cols-2');
    expect(form?.querySelectorAll('[class~="sm:col-span-2"]')).toHaveLength(0);
  });

  it('updates untouched work fields from the refreshed Ticket', async () => {
    const ticket = makeTicket();
    const { rerender } = renderWorkPanel(ticket);
    const status = screen.getByLabelText('สถานะ');

    expect(status).toHaveValue('กำลังดำเนินการ');

    rerender(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <UpdateWorkPanel ticket={makeTicket({ status: 'รอผู้ใช้งาน', assignee_id: 'staff-2', root_cause: 'ต้องให้ผู้แจ้งทดสอบ' })} staff={[{ id: 'staff-1', full_name: 'เจ้าหน้าที่ 1', email: 'staff-1@example.com' }, { id: 'staff-2', full_name: 'เจ้าหน้าที่ 2', email: 'staff-2@example.com' }]} vendors={[]} />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(status).toHaveValue('รอผู้ใช้งาน'));
    expect(screen.getByLabelText('ผู้รับผิดชอบ')).toHaveValue('staff-2');
    expect(screen.getByLabelText('สาเหตุของปัญหา')).toHaveValue('ต้องให้ผู้แจ้งทดสอบ');
  });

  it('preserves an unsaved update when polling returns the same saved values', () => {
    const ticket = makeTicket();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const panel = (data: TicketDetail) => <QueryClientProvider client={queryClient}><UpdateWorkPanel ticket={data} staff={[]} vendors={[]} /></QueryClientProvider>;
    const { rerender } = render(panel(ticket));
    fireEvent.change(screen.getByLabelText('สถานะ'), { target: { value: 'รออะไหล่' } });
    fireEvent.change(screen.getByLabelText('เวลาที่ใช้ (นาที)'), { target: { value: '30' } });

    rerender(panel({ ...ticket, worklogs: [] }));

    expect(screen.getByLabelText('สถานะ')).toHaveValue('รออะไหล่');
    expect(screen.getByLabelText('เวลาที่ใช้ (นาที)')).toHaveValue(30);
  });

  it('shows state-specific requirements before calling the API', async () => {
    renderWorkPanel(makeTicket({ status: 'เสร็จสิ้น' }));
    expect(screen.queryByTestId('ticket-work-panel')).not.toBeInTheDocument();

    cleanup();
    renderWorkPanel(makeTicket());
    fireEvent.change(screen.getByLabelText('สถานะ'), { target: { value: 'ยกเลิก' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก' }));
    expect(await screen.findByText('กรุณาระบุเหตุผลการยกเลิก')).toBeVisible();
    expect(apiFetchMock).not.toHaveBeenCalled();

    cleanup();
    renderWorkPanel(makeTicket());
    fireEvent.change(screen.getByLabelText('สถานะ'), { target: { value: 'ส่งต่อ Outsource' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก' }));
    expect(await screen.findByText('กรุณาระบุชื่อผู้ให้บริการภายนอก')).toBeVisible();
    expect(apiFetchMock).not.toHaveBeenCalled();
  });

  it('omits empty waiting fields when saving a normal ticket update', async () => {
    apiFetchMock.mockResolvedValue({});
    renderWorkPanel(makeTicket({ status: 'ใหม่' }));

    fireEvent.change(screen.getByLabelText('เวลาที่ใช้ (นาที)'), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก' }));

    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledTimes(1));
    const [, request] = apiFetchMock.mock.calls[0] as [string, { body: string }];
    const payload = JSON.parse(request.body) as Record<string, unknown>;

    expect(payload).toMatchObject({ status: 'ใหม่', minutesSpent: 50 });
    expect(payload).not.toHaveProperty('assigneeId');
    expect(payload).not.toHaveProperty('waitingOwnerId');
    expect(payload).not.toHaveProperty('waitingFollowUpAt');
  });

  it('preserves a dirty note and time when another person changes the assignee, while updating untouched fields', async () => {
    apiFetchMock.mockResolvedValue({});
    const client = new QueryClient();
    const panel = (data: TicketDetail) => <QueryClientProvider client={client}><UpdateWorkPanel ticket={data} staff={[{ id: 'staff-1', full_name: 'คนแรก', email: '' }, { id: 'staff-2', full_name: 'คนที่สอง', email: '' }]} vendors={[]} /></QueryClientProvider>;
    const { rerender } = render(panel(makeTicket()));
    fireEvent.change(screen.getByLabelText('บันทึกเพิ่มเติม'), { target: { value: 'กำลังตรวจสอบสายสัญญาณ' } });
    fireEvent.change(screen.getByLabelText('เวลาที่ใช้ (นาที)'), { target: { value: '30' } });
    rerender(panel(makeTicket({ assignee_id: 'staff-2' })));
    expect(screen.getByLabelText('บันทึกเพิ่มเติม')).toHaveValue('กำลังตรวจสอบสายสัญญาณ');
    expect(screen.getByLabelText('เวลาที่ใช้ (นาที)')).toHaveValue(30);
    expect(screen.getByLabelText('ผู้รับผิดชอบ')).toHaveValue('staff-2');
    expect(screen.getByRole('status')).toHaveTextContent('มีข้อมูลใหม่จากระบบ');
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก' }));
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledOnce());
    const payload = JSON.parse(apiFetchMock.mock.calls[0]![1].body as string);
    expect(payload).toMatchObject({ note: 'กำลังตรวจสอบสายสัญญาณ', minutesSpent: 30 });
    expect(payload).not.toHaveProperty('assigneeId');
    await waitFor(() => expect(screen.getByLabelText('บันทึกเพิ่มเติม')).toHaveValue(''));
  });

  it('keeps the draft available when the Ticket is completed elsewhere and blocks stale submission', () => {
    const client = new QueryClient();
    const panel = (data: TicketDetail) => <QueryClientProvider client={client}><UpdateWorkPanel ticket={data} staff={[]} vendors={[]} /></QueryClientProvider>;
    const { rerender } = render(panel(makeTicket()));
    fireEvent.change(screen.getByLabelText('บันทึกเพิ่มเติม'), { target: { value: 'ข้อความที่ยังไม่ส่ง' } });
    rerender(panel(makeTicket({ status: 'ปิดงาน' })));
    expect(screen.getByLabelText('บันทึกเพิ่มเติม')).toHaveValue('ข้อความที่ยังไม่ส่ง');
    expect(screen.getByRole('button', { name: 'บันทึก' })).toBeDisabled();
    expect(apiFetchMock).not.toHaveBeenCalled();
  });

  it('explicitly clears the assignee instead of silently retaining the previous person', async () => {
    apiFetchMock.mockResolvedValue({});
    renderWorkPanel(makeTicket());
    fireEvent.change(screen.getByLabelText('ผู้รับผิดชอบ'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก' }));
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledOnce());
    expect(JSON.parse(apiFetchMock.mock.calls[0]![1].body as string)).toMatchObject({ assigneeId: null });
  });

  it('prevents further edits while the submitted note is being saved', async () => {
    apiFetchMock.mockImplementation(() => new Promise(() => {}));
    renderWorkPanel(makeTicket());
    fireEvent.change(screen.getByLabelText('บันทึกเพิ่มเติม'), { target: { value: 'ข้อความที่กำลังบันทึก' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก' }));
    await waitFor(() => expect(screen.getByLabelText('บันทึกเพิ่มเติม')).toBeDisabled());
    expect(screen.getByLabelText('ผู้รับผิดชอบ')).toBeDisabled();
    expect(apiFetchMock).toHaveBeenCalledOnce();
  });

  it('shows and submits follow-up appointments in Bangkok time', async () => {
    apiFetchMock.mockResolvedValue({});
    renderWorkPanel(makeTicket({ status: 'รออะไหล่', waiting_reason: 'รออะไหล่ใหม่', waiting_owner_id: 'staff-1', waiting_follow_up_at: '2026-11-26T02:00:00Z' }));
    const followUp = screen.getByLabelText(/วันติดตาม \(เวลาไทย\)/);
    expect(followUp).toHaveValue('2026-11-26T09:00');
    fireEvent.change(followUp, { target: { value: '2026-11-27T10:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก' }));
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledOnce());
    expect(JSON.parse(apiFetchMock.mock.calls[0]![1].body as string)).toMatchObject({ waitingFollowUpAt: '2026-11-27T03:00:00.000Z' });
  });
});

function makeWorklog(overrides: Partial<TicketWorklog> = {}): TicketWorklog {
  return {
    id: 'log-1',
    ticket_id: 'ticket-1',
    action: 'ข้อความสนทนา',
    detail: 'ข้อความทดสอบ',
    status_from: null,
    status_to: null,
    minutes_spent: null,
    is_public: true,
    entry_type: 'comment',
    actor_id: null,
    actor_line_user_id: null,
    actor_label: null,
    actor: null,
    created_at: '2026-09-01T03:00:00.000Z',
    ...overrides,
  };
}

function renderConversation(ticket: TicketDetail, viewerId = 'staff-1') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <TicketConversationPanel ticket={ticket} viewerId={viewerId} canComment canInternalNote={false} />
    </QueryClientProvider>,
  );
}

describe('Ticket conversation panel', () => {
  it('shows only the chat entries, so status events stay on the work timeline', () => {
    renderConversation(makeTicket({
      worklogs: [
        makeWorklog({ id: 'log-1', detail: 'เครื่องยังเปิดไม่ติดครับ' }),
        makeWorklog({ id: 'log-2', entry_type: 'timeline', action: 'รับเรื่องแล้ว', detail: 'กำลังเข้าตรวจสอบ', actor_id: 'staff-1' }),
        makeWorklog({ id: 'log-3', detail: 'กำลังเข้าไปดูให้ครับ', actor_id: 'staff-1', actor: { full_name: 'ช่างเอ', email: 'a@example.com' } }),
      ],
    }));

    expect(screen.getByText('เครื่องยังเปิดไม่ติดครับ')).toBeVisible();
    expect(screen.getByText('กำลังเข้าไปดูให้ครับ')).toBeVisible();
    expect(screen.queryByText('กำลังเข้าตรวจสอบ')).toBeNull();
    expect(screen.getByText('2 ข้อความ')).toBeVisible();
  });

  it('names each side so the requester and the technician are never confused', () => {
    renderConversation(makeTicket({
      requester_name_snapshot: 'สมชาย ใจดี',
      worklogs: [
        makeWorklog({ id: 'log-1', detail: 'เครื่องยังเปิดไม่ติดครับ' }),
        makeWorklog({ id: 'log-2', detail: 'กำลังเข้าไปดูให้ครับ', actor_id: 'staff-1', actor: { full_name: 'ช่างเอ', email: 'a@example.com' } }),
      ],
    }));

    expect(screen.getByText(/สมชาย ใจดี · ผู้แจ้ง/)).toBeVisible();
    expect(screen.getByText(/^คุณ ·/)).toBeVisible();
  });

  it('sends the typed message to the ticket conversation endpoint', async () => {
    apiFetchMock.mockResolvedValue({});
    renderConversation(makeTicket());

    fireEvent.change(screen.getByLabelText('ข้อความสนทนา'), { target: { value: 'อีกครึ่งชั่วโมงเข้าไปดูครับ' } });
    fireEvent.click(screen.getByRole('button', { name: /ส่ง/ }));

    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledWith('/api/v1/tickets/ticket-1/conversation', {
      method: 'POST',
      body: JSON.stringify({ message: 'อีกครึ่งชั่วโมงเข้าไปดูครับ', visibility: 'public' }),
    }));
  });

  it('blocks a new public message once the Ticket is closed', () => {
    renderConversation(makeTicket({ status: 'ปิดงาน' }));

    expect(screen.getByLabelText('ข้อความสนทนา')).toBeDisabled();
    expect(screen.getByText('Ticket ที่ปิดหรือยกเลิกแล้วเพิ่มได้เฉพาะบันทึกภายใน')).toBeVisible();
  });
});
