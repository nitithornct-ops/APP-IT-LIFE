import { pathToFileURL } from 'node:url';

// Check the target without printing credentials or opening a database connection.
export function validateStagingDbUrl({ supabaseUrl, dbUrl }) {
  const fail = (message) => { throw new Error(`STAGING_DB_URL_INVALID: ${message}`); };
  let api;
  let db;
  try {
    api = new URL(supabaseUrl);
    db = new URL(dbUrl);
  } catch {
    fail('Use the complete single-line PostgreSQL URI from Supabase Connect, without quotes.');
  }
  const project = /^([a-z0-9-]+)\.supabase\.co$/.exec(api.hostname)?.[1];
  if (api.protocol !== 'https:' || !project) fail('SUPABASE_URL must identify the staging Supabase project.');
  if (!['postgres:', 'postgresql:'].includes(db.protocol) || dbUrl !== dbUrl.trim() || /[\r\n]/.test(dbUrl)) {
    fail('Use a PostgreSQL URI on one line without surrounding whitespace.');
  }
  let user;
  let password;
  try {
    user = decodeURIComponent(db.username);
    password = decodeURIComponent(db.password);
  } catch {
    fail('The URI contains invalid percent encoding; encode the database password once.');
  }
  if (!password || /\[(?:YOUR[-_ ](?:DATABASE[-_ ])?)?PASSWORD\]|<[^>]*PASSWORD[^>]*>/i.test(password)) {
    fail('Replace the password placeholder with the staging database password.');
  }
  const direct = db.hostname === `db.${project}.supabase.co` && user === 'postgres';
  const pooler = /^(?:aws|gcp)-[a-z0-9-]+\.pooler\.supabase\.com$/.test(db.hostname) && user === `postgres.${project}`;
  if (!direct && !pooler) fail('The database host and username must belong to the project in staging SUPABASE_URL.');
  if ((db.port || '5432') !== '5432' || db.pathname !== '/postgres' || db.hash) {
    fail('Use the postgres database on port 5432, with no URI fragment.');
  }
  const allowedOptions = new Set(['sslmode', 'connect_timeout', 'application_name']);
  if ([...db.searchParams.keys()].some((key) => !allowedOptions.has(key))) {
    fail('Remove connection options that can override the database target; copy the standard Connect URI.');
  }
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    validateStagingDbUrl({ supabaseUrl: process.env.SUPABASE_URL, dbUrl: process.env.SUPABASE_DB_URL });
    console.log('Staging database target and URI format verified.');
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'STAGING_DB_URL_INVALID');
    process.exitCode = 1;
  }
}
