import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { redactDiagnostic } from './diagnose-staging-api.mjs';

if (process.env.GITHUB_ACTIONS !== 'true' || process.env.HOSTED_UAT_API_URL !== 'https://itlife-api-staging.nitithornct.workers.dev') throw new Error('Staging CI target required.');
const directory = resolve('apps/web/test-results/hosted-uat');
await mkdir(directory, { recursive: true });
const tail = spawn(process.execPath, [resolve('node_modules/wrangler/bin/wrangler.js'), 'tail', 'itlife-api-staging', '--format', 'json', '--ip', 'self'], { detached: true, stdio: ['ignore','pipe','pipe'] });
let output = ''; let stderr = '';
tail.stdout.on('data', chunk => { if (output.length < 5_000_000) output += chunk.toString(); });
tail.stderr.on('data', chunk => { if (stderr.length < 100_000) stderr += chunk.toString(); });
tail.on('error', () => { stderr += '\nTail process could not start.'; });
let result = 1;
try {
  await new Promise(done => setTimeout(done, 12000));
  const test = spawn('npm', ['run','test:e2e','--workspace','apps/web','--','--config','playwright.hosted-uat.config.ts'], { stdio: 'inherit' });
  result = await new Promise(done => { test.on('exit', code => done(code ?? 1)); test.on('error', () => done(1)); });
  await new Promise(done => setTimeout(done, 3000));
} finally {
  try { process.kill(-tail.pid, 'SIGTERM'); } catch { tail.kill('SIGTERM'); }
}
let diagnostics = [];
try { diagnostics = (await readFile(resolve(directory, 'diagnostics.jsonl'), 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line)); } catch { /* Setup can fail before any request. */ }
const failures = new Set(diagnostics.filter(row => row.status >= 400).map(row => row.requestId).filter(Boolean));
const matched = [];
for (const chunk of output.split(/\r?\n(?=\{)/)) {
  let event;
  try { event = JSON.parse(chunk.slice(chunk.indexOf('{'))); } catch { continue; }
  for (const log of event.logs ?? []) for (const message of log.message ?? []) {
    let row;
    try { row = typeof message === 'string' ? JSON.parse(message) : message; } catch { continue; }
    if (!failures.has(row?.requestId)) continue;
    const safe = { requestId: row.requestId, code: row.code, sqlState: row.sqlState, message: redactDiagnostic(row.message ?? ''), details: redactDiagnostic(row.details ?? ''), hint: redactDiagnostic(row.hint ?? '') };
    matched.push(safe);
    console.log(`Hosted staging runtime: ${JSON.stringify(safe)}`);
  }
}
for (const line of stderr.split(/\r?\n/).filter(line => /ERROR|Error|permission|invalid/i.test(line)).slice(-3)) console.log(`Hosted tail status: ${redactDiagnostic(line)}`);
await writeFile(resolve(directory, 'runtime-diagnostics.json'), JSON.stringify({ failedRequests: failures.size, matched }, null, 2));
process.exitCode = result;
