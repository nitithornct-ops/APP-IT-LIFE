import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function stagingTestFiles(env = process.env) {
  env = Object.fromEntries(Object.entries(env).map(([key, value]) => [key, typeof value === "string" ? value.trim() : value]));
  const names = ['SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY','TURNSTILE_SECRET_KEY','VITE_TURNSTILE_SITE_KEY'];
  for (const name of names) if (!env[name] || /[\r\n]/.test(env[name])) throw new Error(`${name} is missing or is not a single-line value.`);
  const api = {
    SUPABASE_URL: env.SUPABASE_URL, SUPABASE_ANON_KEY: env.SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY: env.SUPABASE_SERVICE_ROLE_KEY,
    TURNSTILE_SECRET_KEY: env.TURNSTILE_SECRET_KEY, ALLOWED_ORIGINS: 'http://localhost:5173', ENVIRONMENT: 'staging',
    PUBLIC_APP_URL: 'http://localhost:5173', NOTIFY_LINE_ENABLED: 'false', LINE_LOGIN_ENABLED: 'false', GOOGLE_DRIVE_ENABLED: 'false',
  };
  const web = {
    VITE_APP_NAME: 'LIFE IT Smart Service Center (Staging)', VITE_API_BASE_URL: 'http://localhost:8787',
    VITE_SUPABASE_URL: env.SUPABASE_URL, VITE_SUPABASE_ANON_KEY: env.SUPABASE_ANON_KEY, VITE_TURNSTILE_SITE_KEY: env.VITE_TURNSTILE_SITE_KEY,
  };
  return { api: Object.entries(api).map(([key,value])=>`${key}=${value}`).join('\n')+'\n', web: Object.entries(web).map(([key,value])=>`${key}=${JSON.stringify(value)}`).join('\n')+'\n' };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('Temporary staging files must be prepared inside GitHub Actions.');
  const files = stagingTestFiles();
  await writeFile(resolve('apps/api/.dev.vars'), files.api, { mode: 0o600 });
  await writeFile(resolve('apps/web/.env.local'), files.web, { mode: 0o600 });
  console.log('Prepared temporary staging test configuration.');
}
