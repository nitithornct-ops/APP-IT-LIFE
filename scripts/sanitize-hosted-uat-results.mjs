import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const result = resolve('apps/web/test-results/hosted-uat/results.json');
let values = [];
try { values = (await readFile(resolve(process.env.RUNNER_TEMP, 'hosted-uat-redactions.jsonl'), 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line)); } catch { /* A setup failure may precede fixture provisioning. */ }
for (const name of ['SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY','SUPABASE_DB_URL']) if (process.env[name]) values.push(process.env[name], process.env[name].trim());
try {
  let text = await readFile(result, 'utf8');
  for (const value of values.filter(Boolean)) text = text.replaceAll(value, '[redacted]');
  text = text.replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[redacted]').replace(/sb_(?:secret|publishable)_[A-Za-z0-9_-]+/g, '[redacted]');
  JSON.parse(text);
  await writeFile(result, text);
  console.log('Sanitized hosted UAT report.');
} catch (error) { if (error.code !== 'ENOENT') throw error; }
