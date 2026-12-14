import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CreateTaskModal } from './CreateTaskModal';

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('../../services/apiClient', async (original) => ({ ...await original<typeof import('../../services/apiClient')>(), apiFetch: mocks.apiFetch }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

function setup() {
  const onCreated = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><CreateTaskModal onCreated={onCreated} onClose={vi.fn()} /></QueryClientProvider>);
  fireEvent.change(screen.getByLabelText('ชื่องาน'), { target: { value: 'ตรวจ Backup' } });
  return onCreated;
}

it('sends the checklist and reminder in one request and reuses its key after a lost response', async () => {
  mocks.apiFetch.mockRejectedValueOnce(new Error('network lost')).mockResolvedValueOnce({ id: 'created' });
  const onCreated = setup();
  fireEvent.change(screen.getByLabelText('เพิ่มงานย่อย'), { target: { value: 'ตรวจไฟล์สำรอง' } });
  fireEvent.click(screen.getByLabelText('เพิ่มรายการงานย่อย'));
  fireEvent.change(screen.getByLabelText('วันครบกำหนด'), { target: { value: '2026-12-01' } });
  fireEvent.change(screen.getByLabelText('การแจ้งเตือน'), { target: { value: 'before_15m' } });
  fireEvent.click(screen.getByTestId('task-create-draft'));
  expect(await screen.findByRole('alert')).toHaveTextContent('สร้างงานไม่สำเร็จ');
  expect(screen.getByLabelText('ชื่องาน')).toHaveValue('ตรวจ Backup');
  expect(onCreated).not.toHaveBeenCalled();
  const first = JSON.parse(mocks.apiFetch.mock.calls[0][1].body);
  expect(first).toMatchObject({ checklist: ['ตรวจไฟล์สำรอง'], reminder: { remindAt: '2026-12-01T01:45:00.000Z', preset: 'before_15m' } });
  expect(first.requestId).toMatch(/^[\da-f-]{36}$/);
  fireEvent.click(screen.getByTestId('task-create-draft'));
  await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
  expect(mocks.apiFetch).toHaveBeenCalledTimes(2);
  expect(mocks.apiFetch.mock.calls[1][0]).toBe('/api/v1/tasks');
  expect(JSON.parse(mocks.apiFetch.mock.calls[1][1].body)).toEqual(first);
});

it('prevents duplicate submits while a save is pending', async () => {
  let resolve!: (value: unknown) => void;
  mocks.apiFetch.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  const onCreated = setup();
  fireEvent.click(screen.getByTestId('task-create-draft'));
  fireEvent.click(screen.getByTestId('task-create-draft'));
  await waitFor(() => expect(mocks.apiFetch).toHaveBeenCalledOnce());
  expect(screen.getByTestId('task-create-draft')).toBeDisabled();
  expect(screen.getByTestId('task-create-start')).toBeDisabled();
  resolve({ id: 'created' });
  await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
});
