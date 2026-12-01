import { appendFile, writeFile } from 'node:fs/promises';
import { checkProductionHealth, productionHealthConfig } from './check-production-health.mjs';

const config = productionHealthConfig({ ...process.env, PRODUCTION_WEB_URL: process.env.STAGING_WEB_URL, PRODUCTION_API_URL: process.env.STAGING_API_URL });
let result;
for (let attempt = 1; attempt <= config.attempts; attempt++) {
  result = await checkProductionHealth(config);
  if (result.ok) break;
  console.log(`Staging health attempt ${attempt}: ${result.failures.join('; ')}`);
  if (attempt < config.attempts) await new Promise((done)=>setTimeout(done,2000));
}
if (!result.ok) throw new Error(`Staging deployment health failed: ${result.failures.join('; ')}`);
const cors = await fetch(`${config.apiOrigin}/api/v1/health/live`, { headers: { Origin: config.webOrigin }, signal: AbortSignal.timeout(8000) });
if (cors.headers.get('access-control-allow-origin') !== config.webOrigin) throw new Error('Staging API did not allow the deployed staging web origin.');
const evidence = { version: 1, environment: 'staging', repository: process.env.GITHUB_REPOSITORY, commit: process.env.GITHUB_SHA, runId: process.env.GITHUB_RUN_ID, webUrl: config.webOrigin, apiUrl: config.apiOrigin, checks: result.results, checkedAt: new Date().toISOString() };
await writeFile('staging-release.json', JSON.stringify(evidence,null,2)+'\n');
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `### Staging deployment passed\n\n- Web: ${config.webOrigin}\n- API: ${config.apiOrigin}\n- Commit: ${process.env.GITHUB_SHA}\n`);
console.log(`Staging deployment passed: ${config.webOrigin}; ${config.apiOrigin}`);
