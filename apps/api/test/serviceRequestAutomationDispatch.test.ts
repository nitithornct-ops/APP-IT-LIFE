import { beforeEach, expect, it, vi } from 'vitest';
import { dispatchPendingServiceRequestAutomation } from '../src/services/serviceRequestAutomationService';
import type { Bindings } from '../src/types';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), load: vi.fn(), assign: vi.fn(), finish: vi.fn() }));
vi.mock('../src/lib/supabase', () => ({ createAdminClient: () => ({
  rpc: mocks.rpc,
}) }));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.rpc.mockImplementation((name: string, args: unknown) => name === "claim_service_request_automation" ? mocks.load(args) : name === "auto_assign_service_request" ? mocks.assign(args) : mocks.finish(args));
  mocks.finish.mockResolvedValue({ data: true, error: null });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

it('continues after an individual assignment fails and reports partial failure', async () => {
  mocks.load.mockResolvedValue({ data: [
    { request_id: 'first', created_by: 'creator', requester_id: 'requester' },
    { request_id: 'broken', created_by: null, requester_id: 'requester' },
    { request_id: 'last', created_by: null, requester_id: 'requester' },
  ], error: null });
  mocks.assign.mockResolvedValueOnce({ data: { assigned: true, fulfillmentTaskId: 'task-1' }, error: null })
    .mockResolvedValueOnce({ data: null, error: { message: 'private database detail' } })
    .mockResolvedValueOnce({ data: { assigned: true, fulfillmentTaskId: 'task-3' }, error: null });
  expect(await dispatchPendingServiceRequestAutomation({} as Bindings)).toEqual({ attempted: 3, assigned: 2, tasksCreated: 2, failed: 1 });
  expect(mocks.assign).toHaveBeenLastCalledWith({ request_id_input: 'last', actor_id_input: 'requester' });
  expect(console.error).toHaveBeenCalledWith(JSON.stringify({ msg: 'service_request_automation_item_failed', requestId: 'broken' }));
});

it('keeps queue-load errors visible to the scheduled job', async () => {
  mocks.load.mockResolvedValue({ data: null, error: { message: 'load failed' } });
  await expect(dispatchPendingServiceRequestAutomation({} as Bindings)).rejects.toThrow('queue_load_failed');
  expect(mocks.assign).not.toHaveBeenCalled();
});
