import { Hono } from 'hono';
import { beforeEach, expect, it, vi } from 'vitest';
import { filesRoute } from '../src/routes/files';
import type { AppEnv, Bindings } from '../src/types';

const mocks = vi.hoisted(() => ({ admin: {}, signed: vi.fn() }));
vi.mock('../src/lib/supabase', () => ({ createAdminClient: () => mocks.admin }));
vi.mock('../src/middleware/auth', () => ({ requireAuth: async (_c: unknown, next: () => Promise<void>) => next() }));
vi.mock('../src/services/storageService', () => ({ createSignedUrl: mocks.signed, deleteFile: vi.fn(), uploadFile: vi.fn() }));
beforeEach(() => { mocks.signed.mockReset().mockResolvedValue({ url: 'https://storage.example.test/signed' }); });

function app(allowed = true, visible = true, owns = false) {
  const metadata = { storage_path: 'private/evidence.pdf', original_filename: 'หลักฐาน.pdf', uploaded_by: owns ? 'viewer' : 'other', module: 'change', target_table: 'change_requests', target_id: 'change-1', asset_loan_stage: null };
  const query = (data: unknown) => { const q = { select: () => q, eq: () => q, is: () => q, maybeSingle: async () => ({ data, error: null }) }; return q; };
  mocks.admin = { from: () => query(metadata) };
  const api = new Hono<AppEnv>();
  api.use('*', async (c, next) => { c.set('requestId', 'attachment-test'); c.set('userId', 'viewer'); c.set('supabase', { rpc: async () => ({ data: allowed, error: null }), from: () => query(visible ? { id: 'change-1' } : null) } as never); await next(); });
  api.route('/files', filesRoute); return api;
}
it('allows a viewer of the Change to open its evidence without owning the upload', async () => {
  expect((await app().request('/files/file-1/signed-url', {}, {} as Bindings)).status).toBe(200);
  expect(mocks.signed).toHaveBeenCalledWith(mocks.admin, 'private/evidence.pdf', 300, undefined);
});
it('requests a download with the stored filename', async () => {
  expect((await app().request('/files/file-1/signed-url?download=true', {}, {} as Bindings)).status).toBe(200);
  expect(mocks.signed).toHaveBeenCalledWith(mocks.admin, 'private/evidence.pdf', 300, 'หลักฐาน.pdf');
});
it.each([[false, true, true], [true, false, true]])('denies a removed permission or inaccessible Change even for the uploader', async (allowed, visible, owns) => {
  expect((await app(allowed, visible, owns).request('/files/file-1/signed-url', {}, {} as Bindings)).status).toBe(404);
  expect(mocks.signed).not.toHaveBeenCalled();
});
