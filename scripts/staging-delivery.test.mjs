import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkStagingSettings } from './check-staging-settings.mjs';
import { stagingTestFiles } from './prepare-staging-configuration.mjs';
import { discoverStagingDeployment, verifyStagingPagesProject, stagingTurnstileConfiguration } from './prepare-staging-deploy.mjs';

const env = {
  SUPABASE_URL: 'https://stagingfixture.supabase.co', SUPABASE_ANON_KEY: 'fixture-anon', SUPABASE_SERVICE_ROLE_KEY: 'fixture-service',
  SUPABASE_DB_URL: 'postgresql://postgres.stagingfixture:fixture@aws-0-ap-south-1.pooler.supabase.com:5432/postgres',
  CLOUDFLARE_API_TOKEN: 'fixture-token-not-real', CLOUDFLARE_ACCOUNT_ID: 'fixture-account',
  TURNSTILE_SECRET_KEY: 'fixture-turnstile-secret', VITE_TURNSTILE_SITE_KEY: 'fixture-turnstile-site',
};
const project = { name: 'app-it-life-staging', production_branch: 'staging', subdomain: 'app-it-life-staging.pages.dev' };
const json = (result) => new Response(JSON.stringify({ success: true, result }), { status: 200 });

test('hosted staging uses real Turnstile keys and pins verification to its Pages hostname', () => {
  assert.deepEqual(stagingTurnstileConfiguration({ ...env, VITE_TURNSTILE_SITE_KEY: `\uFEFF ${env.VITE_TURNSTILE_SITE_KEY} ` }, 'https://app-it-life-staging.pages.dev'), {
    siteKey: env.VITE_TURNSTILE_SITE_KEY, secretKey: env.TURNSTILE_SECRET_KEY, expectedHostname: 'app-it-life-staging.pages.dev',
  });
  for (const name of ['VITE_TURNSTILE_SITE_KEY','TURNSTILE_SECRET_KEY']) {
    for (const value of ['', '1x00000000000000000000AA', '2x00000000000000000000AB', '3x00000000000000000000FF', 'bad\nvalue']) {
      assert.throws(() => stagingTurnstileConfiguration({ ...env, [name]: value }, 'https://app-it-life-staging.pages.dev'), error => {
        assert.match(error.message, new RegExp(name)); assert.ok(!value || !error.message.includes(value)); return true;
      });
    }
  }
});

test('configuration reports all missing secret names without revealing values', () => {
  assert.throws(() => checkStagingSettings({ SUPABASE_ANON_KEY: env.SUPABASE_ANON_KEY }), (error) => {
    assert.match(error.message, /SUPABASE_URL/); assert.match(error.message, /CLOUDFLARE_API_TOKEN/);
    assert.doesNotMatch(error.message, /fixture-anon/); return true;
  });
  assert.equal(checkStagingSettings(env), true);
  assert.equal(checkStagingSettings({ ...env, CLOUDFLARE_API_TOKEN: undefined, CLOUDFLARE_ACCOUNT_ID: undefined },'database'),true);
  assert.throws(()=>checkStagingSettings({ ...env, CLOUDFLARE_API_TOKEN: undefined },'cloudflare'),/CLOUDFLARE_API_TOKEN/);
});
test('configuration rejects a database for a different project', () => {
  assert.throws(() => checkStagingSettings({ ...env, SUPABASE_URL: 'https://anotherproject.supabase.co' }), /must belong to the project/);
});
test('ephemeral configuration uses actual line endings and keeps server credentials out of the web bundle', () => {
  const files = stagingTestFiles(env);
  assert.ok(files.api.split('\n').includes('TURNSTILE_SECRET_KEY=fixture-turnstile-secret'));
  assert.doesNotMatch(files.api, /\\n/);
  assert.doesNotMatch(files.web, /fixture-service|fixture-turnstile-secret/);
  assert.match(files.api, /NOTIFY_LINE_ENABLED=false\n/);
  assert.throws(() => stagingTestFiles({ ...env, SUPABASE_ANON_KEY: 'bad\nvalue' }), /SUPABASE_ANON_KEY/);
});
test('copied BOM and surrounding whitespace do not enter temporary credentials', () => {
  const copied = { ...env, SUPABASE_URL: `\uFEFF ${env.SUPABASE_URL} `, SUPABASE_ANON_KEY: `\uFEFF${env.SUPABASE_ANON_KEY} `, SUPABASE_SERVICE_ROLE_KEY: `\uFEFF${env.SUPABASE_SERVICE_ROLE_KEY} ` };
  assert.deepEqual(stagingTestFiles(copied), stagingTestFiles(env));
});

test('existing staging projects are discovered without creating or changing resources', async () => {
  let commands = 0;
  const config = await discoverStagingDeployment(env, async (url) => url.endsWith('/workers/subdomain') ? json({ subdomain: 'fixture-account' }) : json(project), async () => { commands++; });
  assert.equal(commands, 0); assert.equal(config.webOrigin, 'https://app-it-life-staging.pages.dev');
  assert.equal(config.apiOrigin, 'https://itlife-api-staging.fixture-account.workers.dev');
});
test('a missing Pages project is created only for the staging branch', async () => {
  let created = false;
  const config = await discoverStagingDeployment(env, async (url) => {
    if (url.endsWith('/workers/subdomain')) return json({ subdomain: 'fixture-account' });
    return created ? json(project) : new Response('', { status: 404 });
  }, async (args) => { assert.deepEqual(args, ['pages','project','create','app-it-life-staging','--production-branch','staging']); created = true; });
  assert.equal(config.projectName, 'app-it-life-staging');
});
test('a production Pages branch or name cannot be selected for staging', async () => {
  assert.throws(() => verifyStagingPagesProject({ ...project, production_branch: 'master' }, project.name), /must be the selected staging project/);
  await assert.rejects(discoverStagingDeployment({ ...env, STAGING_PAGES_PROJECT: 'app-production' }, async () => { assert.fail('must reject before network'); }), /must end in -staging/);
});
test('Cloudflare errors do not expose the API token', async () => {
  await assert.rejects(discoverStagingDeployment(env, async () => new Response('', { status: 403 })), (error) => {
    assert.match(error.message, /HTTP 403/); assert.doesNotMatch(error.message, /fixture-token-not-real/); return true;
  });
});

test('provider hostnames cannot inject lines into generated GitHub environment files', async () => {
  for (const hostname of ['attacker.example', 'fixture.pages.dev\n', 'fixture.pages.dev\r', 'fixture.pages.dev\nINJECTED=value', 'fixture.pages.dev/../../outside']) {
    assert.throws(() => verifyStagingPagesProject({ ...project, subdomain: hostname }, project.name), /valid staging Pages hostname/);
  }
  for (const subdomain of ['fixture\n', 'fixture\r', 'fixture\nINJECTED=value', 'fixture.example', 'fixture/../../outside']) {
    await assert.rejects(discoverStagingDeployment(env, async () => json({ subdomain })), /existing workers.dev subdomain/);
  }
});
