import { spawn } from 'node:child_process';
import { appendFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const STAGING_WORKER = 'itlife-api-staging';
export function stagingTurnstileConfiguration(env, webOrigin) {
  const values = {};
  for (const name of ['VITE_TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY']) {
    const value = env[name]?.trim();
    if (!value || /[\r\n]/.test(value) || /^[123]x/.test(value)) throw new Error(`${name} must be a real Turnstile key in GitHub Environment staging.`);
    values[name] = value;
  }
  return { siteKey: values.VITE_TURNSTILE_SITE_KEY, secretKey: values.TURNSTILE_SECRET_KEY, expectedHostname: new URL(webOrigin).hostname };
}
export function verifyStagingPagesProject(project, name) {
  if (!/^[a-z0-9][a-z0-9-]*-staging$/.test(name)) throw new Error('STAGING_PAGES_PROJECT must end in -staging.');
  if (project?.name !== name || project.production_branch !== 'staging') throw new Error('The Pages project must be the selected staging project and use the staging branch.');
  const hostname = project.subdomain;
  if (typeof hostname !== 'string' || /[\r\n]/.test(hostname) || !/^[a-z0-9-]+\.pages\.dev$/.test(hostname)) throw new Error('Cloudflare did not return a valid staging Pages hostname.');
  return `https://${hostname}`;
}
async function runWrangler(args) {
  await new Promise((done, reject) => {
    const child = spawn(process.execPath, [resolve('node_modules/wrangler/bin/wrangler.js'), ...args], { stdio: 'inherit', windowsHide: true });
    child.once('error', reject); child.once('exit', (code) => code === 0 ? done() : reject(new Error(`Wrangler exited with code ${code}.`)));
  });
}
export async function discoverStagingDeployment(env = process.env, fetchImpl = fetch, run = runWrangler) {
  for (const key of ['CLOUDFLARE_ACCOUNT_ID','CLOUDFLARE_API_TOKEN']) if (!env[key]?.trim()) throw new Error(`${key} is required in GitHub Environment staging.`);
  const name = env.STAGING_PAGES_PROJECT || 'app-it-life-staging';
  if (!/^[a-z0-9][a-z0-9-]*-staging$/.test(name)) throw new Error('STAGING_PAGES_PROJECT must end in -staging.');
  const base = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CLOUDFLARE_ACCOUNT_ID)}`;
  async function read(path, allowMissing = false) {
    const response = await fetchImpl(base+path, { headers: { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` }, signal: AbortSignal.timeout(30_000) });
    if (allowMissing && response.status === 404) return null;
    if (!response.ok) throw new Error(`Cloudflare staging preflight failed (HTTP ${response.status}); check Workers and Pages permissions.`);
    const body = await response.json();
    if (!body.success) throw new Error('Cloudflare did not confirm staging configuration.');
    return body.result;
  }
  const account = await read('/workers/subdomain');
  if (typeof account?.subdomain !== 'string' || /[\r\n]/.test(account.subdomain) || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(account.subdomain)) throw new Error('The Cloudflare account needs an existing workers.dev subdomain.');
  const path = `/pages/projects/${encodeURIComponent(name)}`;
  let project = await read(path, true);
  if (!project) { await run(['pages','project','create',name,'--production-branch','staging']); project = await read(path); }
  const webOrigin = verifyStagingPagesProject(project, name);
  return { projectName: name, workerName: STAGING_WORKER, webOrigin, apiOrigin: `https://${STAGING_WORKER}.${account.subdomain}.workers.dev` };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = await discoverStagingDeployment();
  const turnstile = stagingTurnstileConfiguration(process.env, config.webOrigin);
  for (const key of ['RUNNER_TEMP','GITHUB_ENV','SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY','TURNSTILE_SECRET_KEY']) if (!process.env[key]) throw new Error(`${key} is required.`);
  const secrets = {
    SUPABASE_URL: process.env.SUPABASE_URL.trim(), SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY.trim(), SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY.trim(),
    ALLOWED_ORIGINS: config.webOrigin, PUBLIC_APP_URL: config.webOrigin, TURNSTILE_SECRET_KEY: turnstile.secretKey,
    TURNSTILE_EXPECTED_HOSTNAME: turnstile.expectedHostname,
    LINE_LOGIN_ENABLED: 'false', NOTIFY_LINE_ENABLED: 'false', GOOGLE_DRIVE_ENABLED: 'false',
  };
  for (const key of ['SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY','TURNSTILE_SECRET_KEY']) {
    console.log(`::add-mask::${secrets[key].replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')}`);
  }
  await writeFile(resolve(process.env.RUNNER_TEMP,'staging-worker-secrets.json'), JSON.stringify(secrets), { mode: 0o600 });
  await appendFile(process.env.GITHUB_ENV, `VITE_SUPABASE_URL=${process.env.SUPABASE_URL.trim()}\nVITE_SUPABASE_ANON_KEY=${process.env.SUPABASE_ANON_KEY.trim()}\nVITE_TURNSTILE_SITE_KEY=${turnstile.siteKey}\nSTAGING_API_URL=${config.apiOrigin}\nSTAGING_WEB_URL=${config.webOrigin}\nSTAGING_PAGES_PROJECT=${config.projectName}\n`);
  console.log('Verified the isolated Cloudflare staging target and prepared its secret file.');
}
