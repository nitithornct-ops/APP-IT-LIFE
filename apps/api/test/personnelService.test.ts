import { beforeEach, expect, it, vi } from 'vitest';
import type { Bindings } from '../src/types';

const mock = vi.hoisted(() => ({ rpc: vi.fn(), updateAuth: vi.fn(), filters: [] as Array<[string, unknown]>, dueEvents: [] as Array<{ id: string }> }));
vi.mock('../src/lib/supabase', () => ({ createAdminClient: () => ({
  rpc: mock.rpc,
  auth: { admin: { updateUserById: mock.updateAuth } },
  from(table: string) {
    const query = {
      select: () => query, in: () => query, not: () => query, is: () => query, order: () => query, limit: () => query,
      lt: () => query, eq: () => query, gte: () => query,
      lte: (key: string, value: unknown) => { mock.filters.push([key, value]); return query; },
      single: async () => ({ data: { id: 'event-1', status: 'PENDING', execution_applied_at: null }, error: null }),
      then: (resolve: (value: unknown) => unknown) => resolve({ data: table === 'employee_lifecycle_events' ? mock.dueEvents : [], count: 0, error: null }),
    };
    return query;
  },
}) }));

import { dispatchAccountAuthSync, dispatchPersonnelAutomation, executePersonnelLifecycle } from '../src/services/personnelService';
const job = { user_id: 'synthetic-user', revision: 'revision-1', lease_id: 'lease-1', desired_status: 'inactive' };

beforeEach(() => {
  mock.filters = []; mock.dueEvents = [];
  mock.updateAuth.mockReset().mockResolvedValue({ error: null });
  mock.rpc.mockReset().mockImplementation(async (name: string) => ({ data: name === 'claim_account_auth_sync' ? [job] : true, error: null }));
});

it('uses the leased status and acknowledges the exact revision only after Auth succeeds', async () => {
  expect(await dispatchAccountAuthSync({} as Bindings, job.user_id)).toEqual({ processed: 1, failed: 0 });
  expect(mock.updateAuth).toHaveBeenCalledWith(job.user_id, { ban_duration: '876000h' });
  expect(mock.rpc).toHaveBeenCalledWith('finish_account_auth_sync', { user_id_input: job.user_id, revision_input: job.revision, lease_id_input: job.lease_id, error_input: null });
  expect(mock.updateAuth.mock.invocationCallOrder[0]).toBeLessThan(mock.rpc.mock.invocationCallOrder[1]);
});

it('records an external failure for retry without exposing provider details', async () => {
  mock.updateAuth.mockRejectedValue(new Error('Synthetic provider response'));
  expect(await dispatchAccountAuthSync({} as Bindings)).toEqual({ processed: 0, failed: 1 });
  expect(mock.rpc).toHaveBeenCalledWith('finish_account_auth_sync', expect.objectContaining({ error_input: 'ACCOUNT_AUTH_UPDATE_FAILED' }));
  expect(mock.rpc).toHaveBeenCalledWith('refresh_employee_lifecycle_auth');
});

it('does not claim successful synchronization when the revision changed in flight', async () => {
  mock.rpc.mockImplementation(async (name: string) => ({ data: name === 'claim_account_auth_sync' ? [job] : name === 'finish_account_auth_sync' ? false : null, error: null }));
  expect(await dispatchAccountAuthSync({} as Bindings)).toEqual({ processed: 0, failed: 1 });
});

it('does not update Auth for a future event left pending by the database', async () => {
  mock.rpc.mockResolvedValue({ data: { accountIds: [] }, error: null });
  const result = await executePersonnelLifecycle({} as Bindings, 'event-1');
  expect(result.scheduled).toBe(true);
  expect(mock.updateAuth).not.toHaveBeenCalled();
});

it('uses the Bangkok day boundary when selecting scheduled personnel events', async () => {
  mock.rpc.mockImplementation(async () => ({ data: [], error: null }));
  await dispatchPersonnelAutomation({} as Bindings, new Date('2026-11-26T17:00:00Z'));
  expect(mock.filters).toContainEqual(['effective_date', '2026-11-27']);
});
