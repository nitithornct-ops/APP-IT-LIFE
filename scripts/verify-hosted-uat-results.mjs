import { readdir, readFile, writeFile, appendFile } from 'node:fs/promises';

const directory = 'apps/web/test-results/hosted-uat';
const report = JSON.parse(await readFile(`${directory}/results.json`, 'utf8'));
if (report.stats.expected !== 5 || report.stats.unexpected || report.stats.skipped || report.stats.flaky || report.errors?.length) throw new Error('HOSTED_UAT_FIVE_AUTOMATED_PASSING_CASES_REQUIRED');
const manifests = await Promise.all((await readdir(directory)).filter(name => /^fixture-.+\.json$/.test(name)).map(async name => JSON.parse(await readFile(`${directory}/${name}`, 'utf8'))));
if (!manifests.length || manifests.some(item => item.state !== 'cleaned' || item.cleanupErrors?.length)) throw new Error('HOSTED_UAT_FIXTURE_CLEANUP_REQUIRED');
const evidence = { status: 'automated-passed-manual-pending', manualAcceptance: { requesterPasswordLogin: 'pending-real-keys-and-human-check', administratorPasswordAndMfa: 'pending-real-keys-and-human-check' }, environment: 'staging', webUrl: process.env.HOSTED_UAT_WEB_URL, apiUrl: process.env.HOSTED_UAT_API_URL, deployedCommit: process.env.HOSTED_UAT_DEPLOYED_COMMIT, runId: process.env.GITHUB_RUN_ID, passed: report.stats.expected, skipped: 0, roles: ['user','technician','it_admin'], fixtures: manifests.length, cleanupVerified: true, checkedAt: new Date().toISOString() };
await writeFile(`${directory}/acceptance-summary.json`, JSON.stringify(evidence, null, 2));
console.log('Hosted staging automated UAT: 5 passed, zero skips, fixture cleanup verified. Human password login and MFA acceptance remain pending.');
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `### Hosted staging automated UAT\n\n5 cases across user, technician and administrator. No skips. Fixture cleanup verified.\n\nHuman password login and MFA acceptance: pending real keys and manual check.\n\nWeb: ${evidence.webUrl}\nAPI: ${evidence.apiUrl}\n`);
