import { expect, it, vi } from 'vitest';
import type { Bindings } from '../src/types';
const state = vi.hoisted(() => ({ admin: {} }));
vi.mock('../src/lib/supabase', () => ({ createAdminClient: () => state.admin }));
import { generateScheduledSnapshot } from '../src/routes/reports';

it('uses actor-scoped source pages and does not expand the original schedule scope', async () => {
  const sourceCalls: string[] = [];
  let saved: Record<string, unknown> | null = null;
  state.admin = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === 'read_scheduled_report_source' && !args.source_input) return { data: { permissions: ['report.view','report.schedule','service_request.view','access_request.view','workflow.view'] }, error: null };
      if (name === 'read_scheduled_report_source') {
        sourceCalls.push(String(args.source_input));
        expect(args.actor_id_input).toBe('scheduled-owner');
        return { data: { data: [{ id: 'request-1', service_code: 'SYNTHETIC-SR', service_name: 'Scoped service request', summary: 'Synthetic', status: 'กำลังดำเนินการ', created_at: '2026-11-25T00:00:00Z' }], count: 1, lastUpdatedAt: '2026-11-25T00:00:00Z' }, error: null };
      }
      if (name === 'persist_scheduled_report_snapshot') { saved = args.snapshot_input as Record<string, unknown>; return { data: 'saved-snapshot', error: null }; }
      throw new Error('Unexpected RPC ' + name);
    },
    from(table: string) {
      if (!['report_definitions','report_schedule_runs'].includes(table)) throw new Error('Unexpected service table read: ' + table);
      const q = { select: () => q, eq: () => q, order: () => q,
        maybeSingle: async () => ({ data: { snapshot_id: null }, error: null }),
        then: (resolve: (value: unknown) => unknown) => resolve({ data: [], error: null }),
      };
      return q;
    },
  };
  const result = await generateScheduledSnapshot({} as Bindings, { report_key: 'requests-workflows', created_by: 'scheduled-owner', source_permissions: [['service_request.view']], filters: { rangeDays: 0, comparePrevious: false }, format: 'PRINT' }, new Date('2026-11-26T00:00:00Z'), { runId: 'run-1', token: 'token-1' });
  expect(result.id).toBe('saved-snapshot');
  expect(sourceCalls).toEqual(['service_requests']);
  expect(saved).toMatchObject({ created_by: 'scheduled-owner', source_permissions: [['service_request.view']], dataset: { rows: [expect.objectContaining({ code: 'SYNTHETIC-SR' })] } });
});
