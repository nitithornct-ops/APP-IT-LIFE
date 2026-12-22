import { Hono, type Context, type Next } from 'hono';
import type { AppEnv } from '../src/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { formsRoute } from '../src/routes/forms';

const state = vi.hoisted(() => ({
  snapshot: null as Record<string, unknown> | null,
  version: null as Record<string, unknown> | null,
  permissions: ['form.view', 'form.export'],
  tables: [] as string[],
  render: vi.fn(),
}));
vi.mock('../src/middleware/auth', () => ({ requireAuth: async (c: Context<AppEnv>, next: Next) => { c.set('requestId', 'test'); c.set('userId', 'staff'); await next(); } }));
vi.mock('../src/middleware/permission', () => ({ requirePermission: (permission: string) => async (c: Context<AppEnv>, next: Next) => state.permissions.includes(permission) ? next() : c.json({ error: { code: 'FORBIDDEN' } }, 403) }));
vi.mock('../src/lib/supabase', () => ({ createAdminClient: () => ({ from: (table: string) => {
  state.tables.push(table);
  type Query = { select: () => Query; eq: () => Query; maybeSingle: () => Promise<{ data: Record<string, unknown> | null; error: null }> };
  const query: Query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: table === 'issue_form_snapshots' ? state.snapshot : state.version, error: null }) };
  return query;
} }) }));
vi.mock('../src/services/auditService', () => ({ loadAuditSnapshot: vi.fn(), writeAuditLog: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../src/services/pdfmeDocumentService', () => ({
  preparePdfmeDocument: (template: unknown) => ({ template, inputs: [{ caption: 'Approved' }] }),
  pdfLayoutMediaType: 'application/vnd.itlife.pdf-layout+json',
  publishedPdfmeLayout: (version: { page_settings?: { pdfmeTemplate?: unknown } }) => version?.page_settings?.pdfmeTemplate ?? null,
  issuedPdfmeValues: (snapshot: { form_data: Record<string, unknown>; document_number: string; title: string }) => ({ ...snapshot.form_data, document_no: snapshot.document_number, title: snapshot.title }),
  renderPdfmeDocument: (...args: unknown[]) => state.render(...args),
}));

const app = new Hono().route('/forms', formsRoute);
beforeEach(() => {
  state.tables = []; state.permissions = ['form.view', 'form.export']; state.render.mockReset();
  state.render.mockResolvedValue(new TextEncoder().encode('%PDF-test'));
  state.snapshot = { id: 'snapshot-1', template_id: 'template-1', template_version: 2, document_number: 'FRM-001', title: 'Issued title', form_data: { title: 'Fake title' }, snapshot_hash: 'hash' };
  state.version = { page_settings: { pdfmeTemplate: { schemas: [] } } };
});
describe('issued PDF export', () => {
  it('renders the pinned snapshot and version without Browser Rendering', async () => {
    const response = await app.request('/forms/issues/issue-1/exports/pdf', { method: 'POST' }, {});
    expect(response.status).toBe(200);
    expect(state.tables).toEqual(['issue_form_snapshots', 'form_template_versions']);
    expect(state.render).toHaveBeenCalledWith((state.version?.page_settings as { pdfmeTemplate: unknown }).pdfmeTemplate, { document_no: 'FRM-001', title: 'Issued title' });
    expect((await response.json() as { data: { snapshotHash: string } }).data.snapshotHash).toBe('hash');
  });
  it('provides only prepared PDF fields from the same pinned version to browsers', async () => {
    const response = await app.request('/forms/issues/issue-1/exports/pdf', { method: 'POST', headers: { Accept: 'application/vnd.itlife.pdf-layout+json' } }, {});
    expect(response.status).toBe(200);
    expect(state.tables).toEqual(['issue_form_snapshots', 'form_template_versions']);
    expect(state.render).not.toHaveBeenCalled();
    const result = await response.json() as { data: Record<string, unknown> };
    expect(result.data).toMatchObject({ snapshotHash: 'hash', prepared: { inputs: [{ caption: 'Approved' }] } });
    expect(result.data).not.toHaveProperty('form_data');
  });
  it('requires issuing the document before exporting', async () => {
    state.snapshot = null;
    const response = await app.request('/forms/issues/issue-1/exports/pdf', { method: 'POST' }, {});
    expect(response.status).toBe(409); expect(state.render).not.toHaveBeenCalled();
  });
  it('requires export permission', async () => {
    state.permissions = ['form.view'];
    const response = await app.request('/forms/issues/issue-1/exports/pdf', { method: 'POST' }, {});
    expect(response.status).toBe(403); expect(state.tables).toHaveLength(0);
  });
});
