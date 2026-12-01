import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { load } from 'js-yaml';

const workflow = load(await readFile(new URL('../.github/workflows/staging-personnel.yml', import.meta.url), 'utf8'));
const job = workflow.jobs.personnel;
const step = (name) => job.steps.find((entry) => entry.name === name);

test('runs only against the selected staging environment and serializes shared staging jobs', () => {
  assert.equal(job.environment, 'staging');
  assert.equal(job.env.PERSONNEL_TARGET_ENV, 'staging');
  assert.equal(workflow.concurrency.group, 'staging-live-e2e');
  assert.equal(workflow.concurrency['cancel-in-progress'], false);
});

test('does not demand migration credentials for an already migrated staging database', () => {
  const required = step('Require staging credentials').run;
  assert.match(required, /for name in SUPABASE_URL SUPABASE_ANON_KEY SUPABASE_SERVICE_ROLE_KEY;/);
  assert.equal(step('Apply candidate migrations to staging').if, "env.SUPABASE_DB_URL != ''");
  const migration = step('Apply candidate migrations to staging').run;
  assert.ok(migration.indexOf('node scripts/validate-staging-db-url.mjs') >= 0);
  assert.ok(migration.indexOf('node scripts/validate-staging-db-url.mjs') < migration.indexOf('npx --yes supabase@'));
});

test('executes and verifies all critical journeys in the workspace where the report is written', () => {
  assert.match(step('Exercise real personnel transactions and concurrent requests').run, /--workspace=apps\/web.*--config=playwright.personnel.config.ts/);
  assert.match(step('Verify every critical scenario and record evidence').run, /apps\/web\/test-results\/personnel\/results.json/);
  assert.equal(job.env.LIVE_PERSONNEL_E2E, '1');
});

test('previews migrations before confirming the authorized staging update without a terminal', () => {
  const commands = step('Apply candidate migrations to staging').run.split('\n').filter((line) => line.includes(' db push '));
  assert.equal(commands.length, 2);
  assert.match(commands[0], /--dry-run/);
  // npx --yes confirms package installation; Supabase needs its own --yes after db push.
  assert.match(commands[1], /db push .*--include-all --yes$/);
  assert.doesNotMatch(commands[1], /--dry-run/);
});

test('the standard staging release workflow enables the same live scenarios and verifies their evidence', async () => {
  const standard = load(await readFile(new URL('../.github/workflows/staging-e2e.yml', import.meta.url), 'utf8'));
  const steps = standard.jobs['live-e2e'].steps;
  const live = steps.find((entry) => entry.name === 'Run all live browser and API flows');
  assert.equal(live.env.LIVE_PERSONNEL_E2E, '1');
  assert.equal(live.env.PERSONNEL_TARGET_ENV, 'staging');
  const evidence = steps.find((entry) => entry.name === 'Verify personnel transaction evidence');
  assert.match(evidence.run, /verify-personnel-e2e.mjs apps\/web\/test-results\/results.json/);
});
