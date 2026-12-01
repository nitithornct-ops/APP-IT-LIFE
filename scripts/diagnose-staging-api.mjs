import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

export function redactDiagnostic(value, env = process.env) {
  let text = String(value);
  for (const name of ['SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY','SUPABASE_DB_URL','CLOUDFLARE_API_TOKEN','CLOUDFLARE_ACCOUNT_ID']) {
    if (env[name]) text = text.replaceAll(env[name], '[redacted]');
  }
  return text.replace(/\(raw bytes:[^)]*\)/gi, '(raw bytes: [redacted])').replace(/sb_(?:secret|publishable)_[A-Za-z0-9_-]+/g, '[redacted]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[redacted]')
    .replace(/[A-Za-z0-9_-]{32,}/g, '[redacted]').replace(/[\r\n]/g, ' ').slice(0, 240);
}

/** Read-only preflight. Only our nonce-tagged GET requests enter the log stream. */
export async function diagnoseStagingApi(env = process.env) {
  if (env.GITHUB_ACTIONS !== 'true') return;
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CLOUDFLARE_ACCOUNT_ID)}/workers/subdomain`, {
    headers: { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` }, signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`Cloudflare staging API access failed (HTTP ${response.status}).`);
  const body = await response.json();
  const subdomain = body.result?.subdomain;
  if (!body.success || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(subdomain ?? '')) throw new Error('Cloudflare workers.dev subdomain is not configured.');
  const origin = `https://itlife-api-staging.${subdomain}.workers.dev`;
  const health = await fetch(`${origin}/api/v1/health`, { signal: AbortSignal.timeout(10000) });
  console.log(`Existing staging API readiness: HTTP ${health.status}.`);
  if (health.status !== 503) return;
  const nonce = randomUUID();
  const child = spawn('npm', ['exec','--yes','--package=wrangler@4.147.0','--','wrangler','tail','itlife-api-staging','--format','json','--header',`x-staging-probe:${nonce}`], { env, detached: true, stdio: ['ignore','pipe','pipe'] });
  let output = ''; let stderr = ''; let spawnError = false;
  child.stdout.on('data', chunk => { if (output.length < 1000000) output += chunk.toString(); });
  child.stderr.on('data', chunk => { if (stderr.length < 100000) stderr += chunk.toString(); });
  child.on('error', () => { spawnError = true; });
  const sleep = ms => new Promise(done => setTimeout(done, ms));
  try {
    // JSON mode intentionally omits Wrangler's human-readable connection notice.
    // Repeat a bounded set of nonce-tagged probes while the CLI starts.
    for (let attempt = 0; attempt < 3; attempt++) {
      await sleep(10000);
      if (spawnError || child.exitCode !== null) break;
      for (const path of ['/api/v1/health','/api/v1/public/knowledge']) {
        const probe = await fetch(origin + path, { headers: { 'x-staging-probe': nonce }, signal: AbortSignal.timeout(10000) });
        console.log(`Staging diagnostic ${path}: HTTP ${probe.status}.`);
      }
      await sleep(3000);
      if (output.includes('"logs"')) break;
    }
    for (const line of stderr.split(/\r?\n/).filter(line => /ERROR|Error|code:|permission|invalid/i.test(line)).slice(-3)) console.log(`Staging tail startup: ${redactDiagnostic(line, env)}`);
    for (const chunk of output.split(/\r?\n(?=\{)/)) {
      let event;
      try { event = JSON.parse(chunk.slice(chunk.indexOf('{'))); } catch { continue; }
      for (const log of event.logs ?? []) {
        if (!['error','warn'].includes(log.level)) continue;
        for (const message of log.message ?? []) console.log(`Staging runtime diagnostic: ${redactDiagnostic(typeof message === 'string' ? message : JSON.stringify(message), env)}`);
      }
      for (const error of event.exceptions ?? []) console.log(`Staging runtime exception: ${redactDiagnostic(error.message, env)}`);
    }
  } finally {
    // Ubuntu CI: terminate only the new process group, including npm's CLI child.
    try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill('SIGTERM'); }
  }
}
