import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { load } from 'js-yaml';

const directory = new URL('../.github/workflows/', import.meta.url);
const delivery = load(await readFile(new URL('delivery.yml',directory),'utf8'));
const release = load(await readFile(new URL('release.yml',directory),'utf8'));
const maintenance = load(await readFile(new URL('maintenance.yml',directory),'utf8'));

test('the old seven workflow files are replaced by four entry points', async () => {
  assert.deepEqual((await readdir(directory)).sort(), ['delivery.yml','maintenance.yml','release.yml','security.yml']);
});
test('production remains manual on master and requires matching staging evidence', () => {
  assert.deepEqual(Object.keys(release.on), ['workflow_dispatch']);
  assert.match(release.jobs.deploy.if, /github.ref == 'refs\/heads\/master'.*inputs.confirmation == 'DEPLOY'/);
  assert.equal(release.jobs.deploy.environment,'production');
  assert.ok(release.jobs.deploy.steps.some(step=>step.run?.includes('npm run staging:gate')));
});
test('staging deployments require configuration, all quality checks and complete live verification', () => {
  assert.deepEqual(delivery.jobs['deploy-staging'].needs, ['checks','configuration','cloudflare','live-e2e']);
  for (const job of ['configuration','cloudflare','live-e2e','deploy-staging']) {
    assert.equal(delivery.jobs[job].environment,'staging');
    assert.match(delivery.jobs[job].if, /github.event_name != 'pull_request'/);
  }
  assert.equal(delivery.jobs['live-e2e'].concurrency['cancel-in-progress'],false);
});
test('staging validates the database target before previewing and confirming migrations', () => {
  const run = delivery.jobs['live-e2e'].steps.find(step=>step.name==='Validate staging database target and apply migrations').run;
  assert.ok(run.indexOf('validate-staging-db-url.mjs') < run.indexOf(' db push '));
  assert.match(run, /--dry-run\n.*db push .*--include-all --yes$/);
  assert.doesNotMatch(run, /db reset|--reset/);
});
test('every live scenario is enabled and skipped cases and personnel evidence are checked', () => {
  const steps = delivery.jobs['live-e2e'].steps;
  const live = steps.find(step=>step.name==='Run all live browser and API flows');
  assert.equal(live.env.LIVE_PERSONNEL_E2E,'1');
  assert.equal(live.env.PERSONNEL_TARGET_ENV,'staging');
  assert.ok(steps.some(step=>step.run?.includes('verify-playwright-no-skips.mjs')));
  assert.ok(steps.some(step=>step.run?.includes('verify-personnel-e2e.mjs')));
});
test('backup and maintenance are explicit and start with staging', () => {
  assert.deepEqual(Object.keys(maintenance.on), ['workflow_dispatch']);
  assert.equal(maintenance.on.workflow_dispatch.inputs.environment.default,'staging');
  assert.equal(maintenance.jobs.backup.environment,'${{ inputs.environment }}');
  assert.ok(maintenance.jobs.backup.steps.some(step=>step.run?.includes('backup-archive.mjs encrypt')));
  assert.equal(maintenance.permissions.issues,undefined);
});
