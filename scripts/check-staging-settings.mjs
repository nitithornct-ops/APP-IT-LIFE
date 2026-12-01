import { pathToFileURL } from 'node:url';
import { validateStagingDbUrl } from './validate-staging-db-url.mjs';

export const STAGING_SECRET_NAMES = ['SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY','SUPABASE_DB_URL','CLOUDFLARE_API_TOKEN','CLOUDFLARE_ACCOUNT_ID'];
export function checkStagingSettings(env = process.env, scope = 'all') {
  if (!['all','database','cloudflare'].includes(scope)) throw new Error('Unknown staging configuration scope.');
  const names = STAGING_SECRET_NAMES.filter(name=>scope==='all'||(scope==='database'?name.startsWith('SUPABASE_'):name.startsWith('CLOUDFLARE_')));
  const missing = names.filter((name) => !env[name]?.trim());
  if (missing.length) throw new Error(`Missing GitHub Environment staging secrets: ${missing.join(', ')}`);
  if (scope !== 'cloudflare') validateStagingDbUrl({ supabaseUrl: env.SUPABASE_URL, dbUrl: env.SUPABASE_DB_URL });
  for (const name of names) {
    if (/[\r\n]/.test(env[name])) throw new Error(`${name} must be a single-line value.`);
  }
  return true;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const scope = process.argv.includes('--database-only') ? 'database' : process.argv.includes('--cloudflare-only') ? 'cloudflare' : 'all';
  try {
    checkStagingSettings(process.env,scope); console.log(`Staging ${scope} configuration verified.`);
    if (scope === 'cloudflare') await (await import('./diagnose-staging-api.mjs')).diagnoseStagingApi();
  }
  catch (error) { console.error(`::error::${error.message}`); process.exitCode = 1; }
}
