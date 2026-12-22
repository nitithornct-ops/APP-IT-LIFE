import { Hono } from 'hono';
import { describe, it, expect, vi } from 'vitest';
import { createAdminClient } from '../src/lib/supabase';
import { formsRoute } from '../src/routes/forms';
import { ticketsRoute } from '../src/routes/tickets';
import { lineSubmitTicketSchema } from '../src/validators/line';
import type { AppEnv, Bindings } from '../src/types';

vi.mock('../src/middleware/auth', () => ({ requireAuth: async (_c: unknown, next: () => Promise<void>) => next() }));
vi.mock('../src/services/auditService', () => ({ writeAuditLog: vi.fn() }));
vi.mock('../src/lib/supabase', () => ({ createAdminClient: vi.fn() }));

const id = '42000000-0000-4000-8000-000000000001';
const other = '42000000-0000-4000-8000-000000000002';
const body = { title: 'ทดสอบ', description: 'ทดสอบ', categoryId: id, templateId: other, ticketId: id };
const roles = [
  ['user', ['ticket.create'], 200, 403],
  ['approver', ['form.view'], 403, 403],
  ['technician', ['form.view', 'form.manage'], 403, 201],
  ['super_admin', ['ticket.create', 'form.view', 'form.manage', 'form.export'], 200, 201],
] as const;
describe('ticket document access and version retention', () => {
  it.each(roles)('%s sees only permitted actions', async (_, permissions, intakeStatus, issueStatus) => {
    const inserts: unknown[] = [];
    const rows: Record<string, unknown> = {
      tickets: { id, ticket_no: '001', title: 'งานเดิม', intake_template_id: id, intake_template_version: 4,
        intake_values: { request_room: 'ห้อง 305', requester_name: 'fake' }, requester_name_snapshot: 'ผู้แจ้ง' },
      form_module_bindings: { template_id: id },
      form_templates: { id, current_version: 5, content_html: 'draft', page_settings: { pdfmeTemplate: {} } },
    };
    const client = {
      rpc: async (_: string, params: { permission_key_input: string }) => ({ data: (permissions as readonly string[]).includes(params.permission_key_input) }),
      from(table: string) {
        const filters: Record<string, unknown> = {};
        const get = () => ({ data: table === 'form_template_versions'
          ? { field_schema: [], content_html: 'version ' + filters.version, page_settings: {} } : rows[table] ?? { id } });
        const q = {
          select: () => q, neq: () => q,
          eq: (key: string, value: unknown) => { filters[key] = value; return q; },
          insert: (data: unknown) => { if (table === 'issue_forms') inserts.push(data); return q; },
          single: get, maybeSingle: get,
        };
        return q;
      },
    };
    vi.mocked(createAdminClient).mockReturnValue(client as never);
    const app = new Hono<AppEnv>();
    app.use('*', async (c, next) => {
      c.set('requestId', 'role-test'); c.set('userId', id); c.set('supabase', client as never); await next();
    });
    app.route('/forms', formsRoute);
    app.route('/tickets', ticketsRoute);
    const first = await app.request('/tickets/intake-template', {}, {} as Bindings);
    expect(first.status).toBe(intakeStatus);
    const post = await app.request('/forms/issues', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body) }, {} as Bindings);
    expect(post.status).toBe(issueStatus);
    if (issueStatus === 201) expect(inserts).toEqual([expect.objectContaining({
      template_id: id, template_version: 4, content_html: 'version 4',
      form_data: expect.objectContaining({ request_room: 'ห้อง 305', requester_name: 'ผู้แจ้ง' }),
    })]);
    else expect(inserts).toHaveLength(0);
  });
  it('LINE accepts the web intake shape and rejects signature overrides', () => {
    const intake = { id, version: 4, values: { request_room: 'ห้อง 305' } };
    expect(lineSubmitTicketSchema.parse({ ...body, privacyConsent: true, intake }).intake).toEqual(intake);
    expect(lineSubmitTicketSchema.safeParse({ ...body, privacyConsent: true, intake: { ...intake, values: { it_signature: 'fake' } } }).success).toBe(false);
  });
});
