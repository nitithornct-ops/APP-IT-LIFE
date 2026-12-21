import { Hono } from 'hono';
import { vi } from 'vitest';
import { ticketsRoute } from '../src/routes/tickets';
import { createAdminClient } from '../src/lib/supabase';
import type { AppEnv, Bindings } from '../src/types';
import { describe, expect, it } from 'vitest';
import { requesterFields, validateIntake } from '../src/services/ticketIntake';
import { renderTicketFormTemplate, ticketFormValues } from '../src/services/ticketFormDocument';

describe('published ticket intake', () => {
  const fields = requesterFields([
    { key: 'request_room', label: 'ห้อง', type: 'text', required: true },
    { key: 'request_floor', label: 'ชั้น', type: 'select', options: ['1','2'], required: true,
      condition: { fieldKey: 'request_room', operator: 'equals', value: 'A' } },
    { key: 'it_signature', label: 'ช่าง', type: 'text' },
    { key: 'request_signed', label: 'ลงนาม', type: 'signature' },
  ]);
  it('only accepts requester inputs and validates visible choices', () => {
    expect(fields.map(field => field.key)).toEqual(['request_room','request_floor']);
    expect(validateIntake(fields, {}).error).toBe('ห้อง');
    expect(validateIntake(fields, { request_room: 'A', request_floor: '3' }).error).toBe('ชั้น');
    expect(validateIntake(fields, { request_room: 'B', request_floor: '1', it_signature: 'fake' }).values).toEqual({ request_room: 'B' });
  });
  it('uses the same values for HTML and PDF without interpreting input as markup', () => {
    const data = { form_data: validateIntake(fields, { request_room: '<b>ชั้น 2</b>' }).values };
    expect(ticketFormValues({}, data).request_room).toBe('<b>ชั้น 2</b>');
    expect(renderTicketFormTemplate('<p>{{request_room}}</p>', {}, data)).toContain('&lt;b&gt;');
  });
});

vi.mock('../src/middleware/auth', () => ({ requireAuth: async (_c: unknown, next: () => Promise<void>) => next() }));
vi.mock('../src/services/auditService', () => ({ writeAuditLog: vi.fn() }));
vi.mock('../src/lib/supabase', () => ({ createAdminClient: vi.fn() }));

it('previews without inserting, rejects stale requests and pins the published version at creation', async () => {
  const id = '42000000-0000-4000-8000-000000000001';
  const rows: Record<string, unknown> = {
    profiles: { full_name: 'ผู้แจ้ง' }, ticket_categories: { name: 'IT' },
    form_module_bindings: { template_id: id }, form_templates: { id, current_version: 4, content_html: 'draft' },
    form_template_versions: { name: 'แจ้งซ่อม', content_html: '<p>{{issue_detail}} {{request_room}}</p>',
      field_schema: [{ key: 'request_room', type: 'text', label: 'ห้อง', required: true }] },
  };
  const inserts: unknown[] = [];
  const client = {
    rpc: async () => ({ data: true, error: null }),
    from(table: string) {
      const query = {
        select: () => query, eq: () => query, in: () => ({ data: [] }),
        insert: (payload: unknown) => { inserts.push(payload); return query; },
        maybeSingle: async () => ({ data: rows[table] ?? null, error: null }),
        single: async () => ({ data: rows[table] ?? { id }, error: null }),
      };
      return query;
    },
  };
  vi.mocked(createAdminClient).mockReturnValue(client as never);
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.set('requestId', 'ticket-test'); c.set('userId', id); c.set('userEmail', 'test@example.test');
    c.set('supabase', client as never); await next();
  });
  app.route('/tickets', ticketsRoute);
  const post = (path: string, version: number) => app.request('/tickets' + path, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'ปัญหา', description: 'ทดสอบ', categoryId: id, intake: { id, version, values: { request_room: 'A301' } } }),
  }, {} as Bindings);
  const preview = await post('/intake-preview', 4);
  expect(preview.status).toBe(200);
  expect(await preview.text()).toContain('A301');
  expect((await post('', 3)).status).toBe(409);
  expect(inserts).toHaveLength(0);
  expect((await post('', 4)).status).toBe(201);
  expect(inserts).toEqual([expect.objectContaining({ intake_template_id: id, intake_template_version: 4, intake_values: { request_room: 'A301' } })]);
});
