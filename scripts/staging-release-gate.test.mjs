import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const sha = 'a'.repeat(40);
async function gate(overrides = {}, jobs = ['checks','live-e2e','deploy-staging'].map(name=>({ name, status: 'completed', conclusion: 'success' }))) {
  const run = { path: '.github/workflows/delivery.yml', status: 'completed', conclusion: 'success', head_sha: sha, head_branch: 'master', event: 'push', updated_at: new Date().toISOString(), html_url: 'https://github.com/fixture/repository/actions/runs/42', ...overrides };
  const server = createServer((request,response)=>{ response.setHeader('content-type','application/json'); response.end(JSON.stringify(request.url.includes('/jobs') ? { jobs } : run)); });
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  try {
    return await new Promise((done,reject)=>{
      const child = spawn(process.execPath,[fileURLToPath(new URL('./verify-staging-e2e-run.mjs',import.meta.url))],{
        windowsHide: true, env: { ...process.env, STAGING_E2E_MODE: 'verified', STAGING_E2E_RUN_REF: '42', GITHUB_TOKEN: 'fixture-only', GITHUB_REPOSITORY: 'fixture/repository', GITHUB_SHA: sha, GITHUB_API_URL: `http://127.0.0.1:${server.address().port}` },
      });
      let output = ''; child.stdout.on('data',data=>{ output += data; }); child.stderr.on('data',data=>{ output += data; });
      child.once('error',reject); child.once('exit',code=>done({ code, output }));
    });
  } finally { await new Promise(done=>server.close(done)); }
}
test('release accepts complete staging delivery evidence for the exact master commit', async () => {
  const result = await gate(); assert.equal(result.code,0); assert.match(result.output,/Staging E2E gate passed/);
});
test('release rejects another commit, an old workflow and pull-request-only evidence', async () => {
  for (const overrides of [{ head_sha: 'b'.repeat(40) },{ path: '.github/workflows/staging-e2e.yml' },{ event: 'pull_request' }]) {
    const result = await gate(overrides); assert.equal(result.code,1); assert.match(result.output,/Staging E2E gate failed/);
  }
});
test('release refuses skipped, failed or missing staging deployment jobs', async () => {
  for (const jobs of [[], [{ name: 'checks',status:'completed',conclusion:'success' }], ['checks','live-e2e','deploy-staging'].map(name=>({name,status:'completed',conclusion:name==='deploy-staging'?'skipped':'success'}))]) {
    const result = await gate({},jobs); assert.equal(result.code,1); assert.match(result.output,/must complete/);
  }
});
