import { createClient, type Session } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createLiveSession, liveSupabaseConfig, totpCode } from '../e2e/helpers/liveAuth';

export type Role = 'requester' | 'technician' | 'admin';
export type Account = { id: string; email: string; password: string; role: string; session: Session; totpSecret?: string };
export const webOrigin = 'https://app-it-life-staging.pages.dev';
export const apiOrigin = 'https://itlife-api-staging.nitithornct.workers.dev';
const directory = resolve('test-results/hosted-uat');

function checked(result: { error: { code?: string } | null }) {
  if (result.error) throw new Error(`HOSTED_UAT_DATABASE_FAILED:${result.error.code ?? 'unknown'}`);
}
export async function protect(values: string[]) {
  if (!process.env.RUNNER_TEMP) throw new Error('HOSTED_UAT_CI_REQUIRED');
  for (const value of values) {
    console.log(`::add-mask::${value}`);
    await appendFile(resolve(process.env.RUNNER_TEMP, 'hosted-uat-redactions.jsonl'), JSON.stringify(value) + '\n', { mode: 0o600 });
  }
}

export async function hostedFixture() {
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.HOSTED_UAT_WEB_URL !== webOrigin || process.env.HOSTED_UAT_API_URL !== apiOrigin) throw new Error('HOSTED_UAT_STAGING_TARGET_REQUIRED');
  const readiness = await fetch(`${apiOrigin}/api/v1/health`, { signal: AbortSignal.timeout(10000) });
  if (!readiness.ok) throw new Error(`HOSTED_UAT_NOT_READY:${readiness.status}`);
  const config = liveSupabaseConfig();
  const service = createClient(config.supabaseUrl, config.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const tag = `Hosted UAT ${randomUUID().slice(0, 12)}`;
  const ids: string[] = [];
  const accounts = {} as Record<Role, Account>;
  let categoryId = '';
  let cleaned = false;
  await mkdir(directory, { recursive: true });
  const manifest = resolve(directory, `fixture-${tag.slice(-12)}.json`);
  const save = (state: string, extra: object = {}) => writeFile(manifest, JSON.stringify({ environment: 'staging', tag, state, userIds: ids, categoryId, ...extra }, null, 2));
  const cleanup = async () => {
    if (cleaned) return;
    const errors: string[] = [];
    let removedTickets = 0;
    const run = async (label: string, fn: () => Promise<void>) => { try { await fn(); } catch { errors.push(label); } };
    if (ids.length) await run('tickets', async () => {
      const owned = await service.from('tickets').select('id').in('requester_id', ids).like('title', `${tag}%`);
      checked(owned);
      for (const ticket of owned.data ?? []) {
        checked(await service.from('notifications').delete().eq('link', `/tickets/${ticket.id}`));
        checked(await service.from('integration_outbox').delete().contains('payload', { link: `/tickets/${ticket.id}` }));
        checked(await service.from('tickets').delete().eq('id', ticket.id).in('requester_id', ids));
        removedTickets++;
      }
    });
    if (categoryId) await run('category', async () => {
      const remaining = await service.from('tickets').select('id', { count: 'exact', head: true }).eq('category_id', categoryId);
      checked(remaining);
      if (remaining.count !== 0) throw new Error('FIXTURE_CATEGORY_STILL_REFERENCED');
      checked(await service.from('ticket_categories').delete().eq('id', categoryId));
    });
    for (const id of [...ids].reverse()) await run(`account:${id}`, async () => {
      checked(await service.from('profiles').update({ status: 'inactive' }).eq('id', id));
      checked(await service.from('user_roles').delete().eq('user_id', id));
      checked(await service.auth.admin.deleteUser(id));
    });
    if (ids.length) await run('account-verification', async () => {
      const rows = await service.from('profiles').select('id', { count: 'exact', head: true }).in('id', ids);
      checked(rows); if (rows.count !== 0) throw new Error('FIXTURE_ACCOUNTS_REMAIN');
    });
    await save(errors.length ? 'cleanup-failed' : 'cleaned', { removedTickets, cleanupErrors: errors });
    if (errors.length) throw new Error(`HOSTED_UAT_CLEANUP_FAILED:${errors.join(',')}`);
    cleaned = true;
  };
  try {
    for (const [key, role] of Object.entries({ requester: 'user', technician: 'technician', admin: 'it_admin' }) as [Role, string][]) {
      const email = `hosted-uat-${key}-${randomUUID()}@example.invalid`;
      const password = `Uat!${randomUUID()}Aa9`;
      await protect([password]);
      const created = await service.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: `${tag} ${key}` } });
      checked(created); if (!created.data.user) throw new Error('HOSTED_UAT_ACCOUNT_MISSING');
      const id = created.data.user.id; ids.push(id); await save('provisioning');
      const roleRow = await service.from('roles').select('id').eq('key', role).single(); checked(roleRow);
      checked(await service.from('user_roles').insert({ user_id: id, role_id: roleRow.data.id }));
      checked(await service.from('profiles').update({ status: 'active', onboarding_completed_at: new Date().toISOString() }).eq('id', id));
      let session = await createLiveSession(email, undefined, false, apiOrigin);
      let totpSecret: string | undefined;
      if (key === 'admin') {
        const client = createClient(config.supabaseUrl, config.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
        checked(await client.auth.setSession(session));
        const factor = await client.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Hosted staging UAT temporary factor' }); checked(factor);
        if (!factor.data) throw new Error('HOSTED_UAT_MFA_ENROLLMENT_MISSING');
        totpSecret = factor.data.totp.secret; await protect([totpSecret]);
        checked(await client.auth.mfa.challengeAndVerify({ factorId: factor.data.id, code: totpCode(totpSecret) }));
        const current = await client.auth.getSession(); checked(current);
        if (!current.data.session) throw new Error('HOSTED_UAT_MFA_SESSION_MISSING');
        session = current.data.session;
        checked(await service.from('profiles').update({ mfa_enabled: true }).eq('id', id));
      }
      await protect([session.access_token, session.refresh_token]);
      accounts[key] = { id, email, password, role, session, totpSecret };
    }
    const category = await service.from('ticket_categories').insert({ name: tag, status: 'active' }).select('id').single();
    checked(category); categoryId = category.data.id; await save('ready');
    return { tag, accounts, categoryId, service, cleanup };
  } catch (error) { await cleanup(); throw error; }
}

export async function requestAs(path: string, account: Account, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set('authorization', `Bearer ${account.session.access_token}`);
  return fetch(apiOrigin + path, { ...init, headers, signal: AbortSignal.timeout(15000) });
}
