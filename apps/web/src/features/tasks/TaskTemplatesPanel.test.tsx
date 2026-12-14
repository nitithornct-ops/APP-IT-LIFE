import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyTaskTemplateSchema, createTaskTemplateSchema } from '../../../../api/src/validators/tasks';
import { ApiError } from '../../services/apiClient';
import type { TaskTemplate } from '../../types/tasks';
import { OFFICE_IT_TASK_TEMPLATES } from './officeItTemplates';
import { TaskTemplatesPanel } from './TaskTemplatesPanel';

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn() }));

vi.mock('../../services/apiClient', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../services/apiClient')>();
  return { ...original, apiFetch: mocks.apiFetch };
});

const templateId = '11111111-1111-4111-8111-111111111111';
let templates: TaskTemplate[];
const queryClients: QueryClient[] = [];

function renderPanel(initialPresetId?: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  queryClients.push(queryClient);
  const props = { initialPresetId, onClose: vi.fn(), onApplied: vi.fn() };
  render(<QueryClientProvider client={queryClient}><TaskTemplatesPanel {...props} /></QueryClientProvider>);
  return props;
}

beforeEach(() => {
  templates = [];
  mocks.apiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === '/api/v1/tasks/templates' && !init) return [...templates];
    if (path === '/api/v1/tasks/templates' && init?.method === 'POST') {
      const body = createTaskTemplateSchema.parse(JSON.parse(String(init.body)));
      const template: TaskTemplate = {
        id: templateId,
        owner_id: 'test-user',
        name: body.name,
        title: body.title,
        description: body.description ?? null,
        task_type: body.taskType ?? 'general',
        category: body.category ?? 'งานทั่วไป',
        priority: body.priority ?? 'ปกติ',
        recurrence: body.recurrence ?? 'ไม่ทำซ้ำ',
        recurrence_rule: body.recurrenceRule ?? null,
        due_offset_days: body.dueOffsetDays ?? 0,
        estimate_hours: body.estimateHours ?? null,
        tags: body.tags ?? null,
        notes: body.notes ?? null,
        checklist: body.checklist ?? [],
        created_at: '2026-11-17T02:00:00Z',
        updated_at: '2026-11-17T02:00:00Z',
      };
      templates.push(template);
      return template;
    }
    if (path === `/api/v1/tasks/templates/${templateId}/apply` && init?.method === 'POST') {
      applyTaskTemplateSchema.parse(JSON.parse(String(init.body)));
      return { id: 'created-task' };
    }
    throw new Error(`Unexpected request ${init?.method ?? 'GET'} ${path}`);
  });
});

afterEach(() => {
  cleanup();
  queryClients.splice(0).forEach((queryClient) => queryClient.clear());
  mocks.apiFetch.mockReset();
});

describe('office IT starter templates', () => {
  it('keeps every starter compatible with the server contract', () => {
    const ids = OFFICE_IT_TASK_TEMPLATES.map((preset) => preset.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(OFFICE_IT_TASK_TEMPLATES.filter((preset) => preset.group === 'setup')).toHaveLength(4);
    for (const preset of OFFICE_IT_TASK_TEMPLATES) {
      expect(createTaskTemplateSchema.safeParse({
        ...preset,
        tags: `office-it ${preset.id}`,
        notes: preset.considerations?.join('\n') ?? '',
      }).success, preset.id).toBe(true);
    }
  });

  it('saves an edited office plan and shows its saved checklist before applying it', async () => {
    renderPanel('office-hardware');
    expect(screen.getByLabelText('รอบการทำซ้ำ')).toHaveValue('ไม่ทำซ้ำ');
    expect(screen.getByLabelText('ครบกำหนดหลังเริ่ม (วัน)')).toHaveValue(7);
    fireEvent.change(screen.getByLabelText('ชื่อ Template', { exact: true }), { target: { value: 'แผนอุปกรณ์ของสำนักงาน' } });
    fireEvent.change(screen.getByLabelText('Checklist (หนึ่งรายการต่อหนึ่งบรรทัด)'), { target: { value: 'สำรวจเครื่องเดิม\n\n ทดสอบ UPS ' } });
    fireEvent.change(screen.getByLabelText('ครบกำหนดหลังเริ่ม (วัน)'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก Template' }));

    await waitFor(() => expect(templates).toHaveLength(1));
    expect(templates[0]).toMatchObject({
      name: 'แผนอุปกรณ์ของสำนักงาน',
      recurrence: 'ไม่ทำซ้ำ',
      due_offset_days: 5,
      task_type: 'project',
      category: 'โครงการ',
      priority: 'สูง',
      tags: 'office-it office-hardware',
      checklist: ['สำรวจเครื่องเดิม', 'ทดสอบ UPS'],
    });
    const savedList = screen.getByRole('list', { name: 'Template ของฉัน' });
    await waitFor(() => expect(within(savedList).getByText('แผนอุปกรณ์ของสำนักงาน')).toBeVisible());
    fireEvent.click(within(savedList).getByText('ดู Checklist 2 รายการ'));
    expect(within(savedList).getByText('ทดสอบ UPS')).toBeVisible();
    expect(OFFICE_IT_TASK_TEMPLATES[0].checklist).not.toContain('สำรวจเครื่องเดิม');
  });

  it('applies a recurring checklist using the selected start date', async () => {
    const props = renderPanel();
    fireEvent.change(screen.getByLabelText('แม่แบบเริ่มต้น IT สำนักงาน'), { target: { value: 'monthly-endpoint-review' } });
    expect(screen.getByLabelText('รอบการทำซ้ำ')).toHaveValue('รายเดือน');
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก Template' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'สร้าง Task' })).toBeEnabled());
    fireEvent.change(screen.getByLabelText('วันที่เริ่ม'), { target: { value: '2026-12-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'สร้าง Task' }));

    await waitFor(() => expect(props.onApplied).toHaveBeenCalledOnce());
    expect(mocks.apiFetch).toHaveBeenCalledWith(`/api/v1/tasks/templates/${templateId}/apply`, {
      method: 'POST',
      body: JSON.stringify({ startDate: '2026-12-01', status: 'ต้องทำ' }),
    });
    expect(templates[0].recurrence).toBe('รายเดือน');
  });

  it('retains the manual template creation flow', async () => {
    renderPanel();
    expect(screen.getByLabelText('แม่แบบเริ่มต้น IT สำนักงาน')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('ชื่อ Template', { exact: true }), { target: { value: 'งานติดตามของฉัน' } });
    fireEvent.change(screen.getByLabelText('ชื่อ Task ที่จะสร้าง'), { target: { value: 'ติดตามงานประจำเดือน' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก Template' }));
    await waitFor(() => expect(templates).toHaveLength(1));
    expect(templates[0]).toMatchObject({ task_type: 'general', category: 'งานทั่วไป', priority: 'ปกติ', recurrence: 'รายเดือน', checklist: [] });
  });

  it('creates a one-off manual backup checklist through the existing task flow', async () => {
    const props = renderPanel('manual-system-backup');
    expect(screen.getByLabelText('รอบการทำซ้ำ')).toHaveValue('ไม่ทำซ้ำ');
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก Template' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'สร้าง Task' })).toBeEnabled());
    expect(templates[0]).toMatchObject({
      name: 'สำรองข้อมูลระบบแบบกดเอง',
      recurrence: 'ไม่ทำซ้ำ',
      tags: 'office-it manual-system-backup',
    });
    expect(templates[0].checklist.length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'สร้าง Task' }));
    await waitFor(() => expect(props.onApplied).toHaveBeenCalledOnce());
    expect(mocks.apiFetch.mock.calls.every(([path]) => String(path).startsWith('/api/v1/tasks/templates'))).toBe(true);
  });

  it('keeps the draft after a failed save so the same edit can be retried', async () => {
    renderPanel('employee-offboarding');
    await waitFor(() => expect(mocks.apiFetch).toHaveBeenCalledWith('/api/v1/tasks/templates'));
    mocks.apiFetch.mockRejectedValueOnce(new ApiError('TEMPORARY_ERROR', 'บันทึกขัดข้องชั่วคราว', 503));
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก Template' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('บันทึกขัดข้องชั่วคราว');
    expect(screen.getByLabelText('ชื่อ Template', { exact: true })).toHaveValue('พนักงานออก — คืนอุปกรณ์และถอนสิทธิ์');
    expect(screen.getByLabelText('Checklist (หนึ่งรายการต่อหนึ่งบรรทัด)')).toHaveValue(OFFICE_IT_TASK_TEMPLATES.find((preset) => preset.id === 'employee-offboarding')!.checklist.join('\n'));
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก Template' }));
    await waitFor(() => expect(templates).toHaveLength(1));
  });

  it('prevents duplicate saves and preset changes while a save is pending', async () => {
    renderPanel('office-network');
    await waitFor(() => expect(mocks.apiFetch).toHaveBeenCalledWith('/api/v1/tasks/templates'));
    let resolveSave!: (value: unknown) => void;
    mocks.apiFetch.mockImplementationOnce(() => new Promise((resolve) => { resolveSave = resolve; }));
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก Template' }));
    await waitFor(() => expect(screen.getByLabelText('แม่แบบเริ่มต้น IT สำนักงาน')).toBeDisabled());
    expect(screen.getByRole('button', { name: 'บันทึก Template' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'ปิดหน้าต่าง' })).toBeDisabled();
    resolveSave({ id: templateId });
    await waitFor(() => expect(screen.getByRole('button', { name: 'ปิดหน้าต่าง' })).toBeEnabled());
    expect(mocks.apiFetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  });

  it.each([
    ['too many items', Array.from({ length: 51 }, (_, index) => `รายการ ${index}`).join('\n')],
    ['an oversized item', 'ก'.repeat(301)],
  ])('rejects %s before sending a request', async (_name, checklist) => {
    renderPanel('office-hardware');
    fireEvent.change(screen.getByLabelText('Checklist (หนึ่งรายการต่อหนึ่งบรรทัด)'), { target: { value: checklist } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก Template' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Checklist มีได้ไม่เกิน 50 รายการ');
    expect(mocks.apiFetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
  });

  it('lets a failed template list recover without displaying an empty success state', async () => {
    mocks.apiFetch.mockRejectedValueOnce(new ApiError('TEMPORARY_ERROR', 'โหลดขัดข้อง', 503));
    renderPanel();
    expect(await screen.findByRole('alert')).toHaveTextContent('โหลด Template ไม่สำเร็จ');
    expect(screen.queryByText('ยังไม่มี Template งานประจำ')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'ลองใหม่' }));
    expect(await screen.findByText('ยังไม่มี Template งานประจำ')).toBeVisible();
  });
});
