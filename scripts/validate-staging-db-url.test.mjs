import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateStagingDbUrl } from './validate-staging-db-url.mjs';

const supabaseUrl = 'https://stagingfixture.supabase.co';
const pooler = 'postgresql://postgres.stagingfixture:Example%40Pass%23123@aws-0-ap-south-1.pooler.supabase.com:5432/postgres';
const validate = (dbUrl) => validateStagingDbUrl({ supabaseUrl, dbUrl });

test('accepts direct and session pooler connections for the staging API project', () => {
  assert.equal(validate(pooler), true);
  assert.equal(validate('postgresql://postgres:fixture-only@db.stagingfixture.supabase.co:5432/postgres?sslmode=require'), true);
});

test('rejects a different project before a migration can connect', () => {
  assert.throws(() => validate(pooler.replace('postgres.stagingfixture', 'postgres.otherproject')), /must belong to the project/);
  assert.throws(() => validate('postgresql://postgres:fixture-only@db.otherproject.supabase.co:5432/postgres'), /must belong to the project/);
});

test('rejects missing passwords, placeholders and malformed password encoding', () => {
  for (const password of ['', '%5BYOUR-PASSWORD%5D', '%5BYOUR-DATABASE-PASSWORD%5D', '%3CDATABASE_PASSWORD%3E']) {
    assert.throws(() => validate(pooler.replace('Example%40Pass%23123', password)), /Replace the password placeholder/);
  }
  assert.throws(() => validate(pooler.replace('Example%40Pass%23123', 'broken%zz')), /invalid percent encoding/);
});

test('rejects URI options that can redirect the connection or override credentials', () => {
  for (const query of ['host=another.invalid', 'user=postgres.otherproject', 'password=other', 'options=reference%3Dotherproject', 'service=another']) {
    assert.throws(() => validate(`${pooler}?${query}`), /override the database target/);
  }
});

test('rejects API URLs, transaction poolers, quoted values and multiline secrets', () => {
  for (const value of [supabaseUrl, pooler.replace(':5432/', ':6543/'), `"${pooler}"`, `${pooler}\n`]) {
    assert.throws(() => validate(value), /STAGING_DB_URL_INVALID/);
  }
});

test('validation errors do not expose the connection string or password', () => {
  const secret = 'fixture-secret-only';
  try {
    validate(`postgresql://postgres:${secret}@db.otherproject.supabase.co:5432/postgres`);
    assert.fail('Expected target rejection');
  } catch (error) {
    assert.match(error.message, /STAGING_DB_URL_INVALID/);
    assert.doesNotMatch(error.message, new RegExp(secret));
    assert.doesNotMatch(error.message, /postgresql:\/\//);
  }
});

test('identifies the incorrect secret and common paste mistakes without printing its value', () => {
  assert.throws(() => validateStagingDbUrl({ supabaseUrl: 'fixture-password', dbUrl: pooler }), /SUPABASE_URL must be the HTTPS project URL/);
  assert.throws(() => validate('fixture-password'), /complete postgresql:\/\/ connection URI/);
  assert.throws(() => validate(`SUPABASE_DB_URL=${pooler}`), /without the variable name/);
  assert.throws(() => validate(`"${pooler}"`), /surrounding quotes/);
  assert.throws(() => validate(`${pooler}\n`), /one line without surrounding whitespace/);
});
