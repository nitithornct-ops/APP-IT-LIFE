import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, type AddressInfo } from 'node:net';
import { startAuthFaultProxy } from './authFaultProxy';
import { createLiveAccessToken, liveSupabaseConfig } from './liveAuth';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
type DbResult<T> = { data: T; error: { message: string; code?: string } | null };
export function succeeded(result: { error: { message: string; code?: string } | null }): void {
  if (result.error) throw new Error(`PERSONNEL_FIXTURE_DATABASE_FAILED: ${result.error.code ?? 'unknown'} ${result.error.message}`);
}
export function checked<T>(result: DbResult<T>): NonNullable<T> {
  succeeded(result);
  if (result.data === null || result.data === undefined) throw new Error('PERSONNEL_FIXTURE_DATA_MISSING');
  return result.data;
}

export async function startWorker(proxyUrl: string, config: ReturnType<typeof liveSupabaseConfig>) {
  const scratchRoot = resolve(root, '.e2e-tools');
  await mkdir(scratchRoot, { recursive: true });
  const scratch = await mkdtemp(resolve(scratchRoot, 'personnel-'));
  const reservation = createServer();
  await new Promise<void>((done) => reservation.listen(0, '127.0.0.1', done));
  const port = (reservation.address() as AddressInfo).port;
  await new Promise<void>((done) => reservation.close(() => done()));
  const apiBaseUrl = `http://127.0.0.1:${port}`;
  const cli = ['.e2e-tools/node_modules/wrangler/bin/wrangler.js', 'node_modules/wrangler/bin/wrangler.js']
    .map((path) => resolve(root, path)).find(existsSync);
  if (!cli) throw new Error('PERSONNEL_FIXTURE_WRANGLER_REQUIRED');
  const quoted = (path: string) => JSON.stringify(path.replaceAll('\\', '/'));
  await writeFile(resolve(scratch, 'wrangler.toml'), [
    'name = "personnel-live-e2e"', `main = ${quoted(resolve(root, 'apps/api/src/worker.ts'))}`,
    'compatibility_date = "2026-07-28"', 'compatibility_flags = ["nodejs_compat"]',
    `tsconfig = ${quoted(relative(scratch, resolve(root, 'apps/api/tsconfig.json')))}`,
    '[alias]', `"bwip-js" = ${quoted(resolve(root, 'packages/shared/src/qrBarcodeSvgEngine.ts'))}`,
    `"brotli/decompress.js" = ${quoted(resolve(root, 'apps/api/src/lib/fontBrotli.ts'))}`,
  ].join('\n'));
  await writeFile(resolve(scratch, '.dev.vars'), Object.entries({
    SUPABASE_URL: proxyUrl, SUPABASE_ANON_KEY: config.anonKey, SUPABASE_SERVICE_ROLE_KEY: config.serviceRoleKey,
    ENVIRONMENT: 'staging', PUBLIC_APP_URL: 'http://localhost:5173', ALLOWED_ORIGINS: 'http://localhost:5173', NOTIFY_LINE_ENABLED: 'false',
  }).map(([name, value]) => `${name}=${JSON.stringify(value)}`).join('\n'));
  const child = spawn(process.execPath, [cli, 'dev', '--config', resolve(scratch, 'wrangler.toml'), '--local', '--ip', '127.0.0.1', '--port', String(port), '--show-interactive-dev-session=false'], {
    // Keep Wrangler's config normalization and esbuild's project root aligned.
    cwd: scratch, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32',
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
  });
  // Retain bounded startup diagnostics; secrets must never reach test artifacts.
  let diagnostics = '';
  const record = (chunk: Buffer) => {
    let text = chunk.toString('utf8');
    for (const value of [config.anonKey, config.serviceRoleKey, config.supabaseUrl]) {
      if (value) text = text.replaceAll(value, '[redacted]');
    }
    diagnostics = (diagnostics + text).slice(-4000);
  };
  child.stdout?.on('data', record); child.stderr?.on('data', record);
  child.on('error', (error) => { diagnostics = `${error.name}: ${error.message}`; });
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null && child.pid) {
      if (process.platform === 'win32') {
        await new Promise<void>((done) => spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).once('exit', () => done()));
      } else {
        process.kill(-child.pid, 'SIGTERM');
        await new Promise<void>((done) => child.once('exit', () => done()));
      }
    }
    const withinRoot = relative(scratchRoot, scratch);
    if (!withinRoot || withinRoot.startsWith('..') || isAbsolute(withinRoot)) throw new Error('PERSONNEL_FIXTURE_CLEANUP_PATH_INVALID');
    await rm(scratch, { recursive: true, force: true });
  };
  try {
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline && child.exitCode === null) {
      try { if ((await fetch(`${apiBaseUrl}/api/v1/health/live`, { signal: AbortSignal.timeout(1000) })).ok) return { apiBaseUrl, stop }; } catch { /* startup */ }
      await new Promise((done) => setTimeout(done, 250));
    }
    throw new Error(`PERSONNEL_FIXTURE_WORKER_START_FAILED: ${diagnostics}`);
  } catch (error) { await stop(); throw error; }
}

export async function provisionPersonnelFixture() {
  if (process.env.LIVE_PERSONNEL_E2E !== '1' || process.env.PERSONNEL_TARGET_ENV !== 'staging') throw new Error('PERSONNEL_FIXTURE_STAGING_TARGET_REQUIRED');
  const config = liveSupabaseConfig();
  const service = createClient(config.supabaseUrl, config.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const fixtureUserIds = new Set<string>();
  const proxy = await startAuthFaultProxy(config.supabaseUrl, fixtureUserIds);
  const cleanups: Array<() => Promise<void>> = [];
  const suffix = `${Date.now().toString(36)}${randomUUID().slice(0, 8)}`;
  let worker: Awaited<ReturnType<typeof startWorker>> | undefined;
  const cleanup = async () => {
    const errors: unknown[] = [];
    if (worker) { try { await worker.stop(); } catch (error) { errors.push(error); } }
    await proxy.close();
    for (const run of cleanups.splice(0).reverse()) { try { await run(); } catch (error) { errors.push(error); } }
    if (errors.length) throw new AggregateError(errors, 'PERSONNEL_FIXTURE_CLEANUP_FAILED');
  };
  async function insert(table: string, values: Record<string, unknown>) {
    const row = checked(await service.from(table).insert(values).select('id').single()) as { id: string };
    cleanups.push(async () => { succeeded(await service.from(table).delete().eq('id', row.id)); });
    return row.id;
  }
  async function account(roleKey = 'user') {
    const email = `e2e-personnel-${randomUUID()}@example.invalid`;
    const result = await service.auth.admin.createUser({ email, email_confirm: true, user_metadata: { full_name: `E2E Personnel ${suffix}` } });
    if (result.error || !result.data.user) throw new Error('PERSONNEL_FIXTURE_ACCOUNT_CREATE_FAILED');
    const id = result.data.user.id;
    fixtureUserIds.add(id);
    cleanups.push(async () => {
      succeeded(await service.from('user_access_reviews').delete().eq('user_id', id));
      succeeded(await service.from('user_access_registry').delete().eq('user_id', id));
      succeeded(await service.from('profiles').update({ status: 'inactive' }).eq('id', id));
      succeeded(await service.from('user_roles').delete().eq('user_id', id));
      const removed = await service.auth.admin.deleteUser(id);
      if (removed.error) throw new Error('PERSONNEL_FIXTURE_ACCOUNT_CLEANUP_FAILED');
    });
    const role = checked(await service.from('roles').select('id').eq('key', roleKey).single()) as { id: string };
    succeeded(await service.from('user_roles').insert({ user_id: id, role_id: role.id }));
    const token = await createLiveAccessToken(email, undefined, worker!.apiBaseUrl);
    return { id, email, token };
  }
  async function employee(userId?: string) {
    const id = await insert('employees', { employee_code: `E2E-${randomUUID()}`, first_name_th: 'ทดสอบ Staging', last_name_th: suffix });
    cleanups.push(async () => {
      succeeded(await service.from('employee_lifecycle_events').delete().eq('employee_id', id));
      succeeded(await service.from('employee_assignments').delete().eq('employee_id', id));
      succeeded(await service.from('employee_assignment_batches').delete().eq('employee_id', id));
      succeeded(await service.from('software_license_allocations').delete().eq('employee_id', id));
    });
    if (userId) succeeded(await service.from('profiles').update({ employee_id: id }).eq('id', userId));
    return id;
  }
  async function asset() {
    const id = await insert('assets', { asset_code: `E2E-${randomUUID()}`, name: `E2E Personnel ${suffix}`, status: 'พร้อมใช้งาน', lifecycle_status: 'ready' });
    cleanups.push(async () => {
      succeeded(await service.from('employee_assignments').delete().eq('asset_id', id));
      succeeded(await service.from('asset_movements').delete().eq('asset_id', id));
      succeeded(await service.from('asset_lifecycle_events').delete().eq('asset_id', id));
    });
    return id;
  }
  try {
    // Fail before creating accounts when staging does not have this release's schema.
    const schema = await Promise.all([
      service.from('employee_lifecycle_events').select('execution_applied_at,execution_attempts,command_payload').limit(0),
      service.from('account_auth_sync_jobs').select('revision,lease_id,desired_status').limit(0),
    ]);
    if (schema.some((result) => result.error)) {
      throw new Error('STAGING_SCHEMA_NOT_READY: apply the candidate migrations or configure SUPABASE_DB_URL in GitHub Environment staging, then rerun this job');
    }
    worker = await startWorker(proxy.url, config);
    const operator = await account('it_admin');
    const reviewer = await account('it_admin');
    async function api<T = Record<string, unknown>>(path: string, method = 'GET', body?: unknown, token = operator.token) {
      const response = await fetch(`${worker!.apiBaseUrl}/api/v1${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(30_000) });
      const payload = await response.json() as { success: boolean; data: T; error?: { code: string; message: string } };
      return { status: response.status, ...payload };
    }
    const me = await api<{ permissions: string[] }>('/auth/me');
    if (!me.success || !['employee.manage', 'role.manage', 'asset.transfer'].every((key) => me.data.permissions.includes(key))) throw new Error('PERSONNEL_FIXTURE_OPERATOR_PERMISSIONS_REQUIRED');
    return { service, operator, reviewer, proxy, api, account, employee, asset, insert, cleanup, suffix, config };
  } catch (error) { await cleanup(); throw error; }
}

export type PersonnelFixture = Awaited<ReturnType<typeof provisionPersonnelFixture>>;
export function scopedClient(fixture: PersonnelFixture, token: string): SupabaseClient {
  return createClient(fixture.config.supabaseUrl, fixture.config.anonKey, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${token}` } } });
}
