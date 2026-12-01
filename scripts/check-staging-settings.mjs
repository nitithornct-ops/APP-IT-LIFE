import { pathToFileURL } from 'node:url';
import { validateStagingDbUrl } from './validate-staging-db-url.mjs';

export const STAGING_SECRET_NAMES = ['SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY','SUPABASE_DB_URL','CLOUDFLARE_API_TOKEN','CLOUDFLARE_ACCOUNT_ID'];
export function checkStagingSettings(env = process.env) {
  const missing = STAGING_SECRET_NAMES.filter((name) => !env[name]?.trim());
  if (missing.length) throw new Error(`Missing GitHub Environment staging secrets: ${missing.join(', ')}`);
  validateStagingDbUrl({ supabaseUrl: env.SUPABASE_URL, dbUrl: env.SUPABASE_DB_URL });
  for (const name of STAGING_SECRET_NAMES) {
    if (/[\r\n]/.test(env[name])) throw new Error(`${name} must be a single-line value.`);
  }
  return true;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { checkStagingSettings(); console.log('Staging configuration is complete; database target verified.'); }
  catch (error) { console.error(`::error::${error.message}`); process.exitCode = 1; }
}
