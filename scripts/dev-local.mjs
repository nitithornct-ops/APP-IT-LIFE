import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const configFiles = [
  ['apps/api/.dev.vars', ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'TURNSTILE_SECRET_KEY']],
  ['apps/web/.env.local', ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY', 'VITE_API_BASE_URL', 'VITE_TURNSTILE_SITE_KEY']],
];
const missing = [];
for (const [file, keys] of configFiles) {
  const source = await readFile(resolve(root, file), 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  const config = { ...parseEnv(source), ...process.env };
  for (const key of keys) if (!config[key]?.trim()) missing.push(`${file}: ${key}`);
}
if (missing.length) {
  console.error(`Local login is not configured. Set these values in the indicated local files:\n${missing.map((item) => `- ${item}`).join('\n')}`);
  console.error('Keep secret values in the local files; do not paste them into chat.');
  process.exit(1);
}
if (process.argv.includes('--check')) {
  console.log('Local login configuration: required values are present.');
  process.exit(0);
}
const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error('Start with npm run dev:local');

console.log('Local web: http://localhost:5173/forms');
console.log('Local API: http://localhost:8787/api/v1/health');
console.log('Uses the database configured in apps/api/.dev.vars. Press Ctrl+C to stop.');

const children = [
  ['run', 'dev', '--workspace=apps/api'],
  ['run', 'dev', '--workspace=apps/web', '--', '--host', 'localhost', '--port', '5173', '--strictPort', '--open', '/forms'],
].map((args) => spawn(process.execPath, [npmCli, ...args], { cwd: root, stdio: 'inherit', windowsHide: true }));

let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) {
    if (child.exitCode !== null || !child.pid) continue;
    if (process.platform === 'win32') {
      // Stop npm and its Vite/Wrangler children together; no shell interpolation.
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } else child.kill('SIGTERM');
  }
}
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
for (const child of children) {
  child.on('error', (error) => { console.error(error.message); stop(1); });
  child.on('exit', (code) => { if (!stopping) stop(code ?? 1); });
}
