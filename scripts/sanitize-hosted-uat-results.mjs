import { readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, extname } from 'node:path';

const directory = resolve('apps/web/test-results/hosted-uat');
let values = [];
try { values = (await readFile(resolve(process.env.RUNNER_TEMP, 'hosted-uat-redactions.jsonl'), 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line)); } catch { /* A setup failure may precede fixture provisioning. */ }
for (const name of ['SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY','SUPABASE_DB_URL','CLOUDFLARE_API_TOKEN','CLOUDFLARE_ACCOUNT_ID']) if (process.env[name]) values.push(process.env[name], process.env[name].trim());
async function sanitize(folder) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = resolve(folder, entry.name);
    if (entry.isDirectory()) { await sanitize(path); continue; }
    if (!['.json', '.jsonl', '.md', '.txt', '.log'].includes(extname(entry.name))) continue;
    let text = await readFile(path, 'utf8');
    for (const value of [...new Set(values.filter(Boolean))].sort((a,b) => b.length-a.length)) text = text.replaceAll(value, '[redacted]');
    text = text.replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[redacted]').replace(/sb_(?:secret|publishable)_[A-Za-z0-9_-]+/g, '[redacted]');
    if (extname(path) === '.json') JSON.parse(text);
    await writeFile(path, text);
  }
}
try { await sanitize(directory); console.log('Sanitized all hosted UAT text evidence.'); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
