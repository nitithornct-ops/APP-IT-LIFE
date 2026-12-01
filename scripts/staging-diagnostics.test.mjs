import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redactDiagnostic } from './diagnose-staging-api.mjs';

test('runtime diagnostics redact environment credentials, Supabase secrets and JWTs', () => {
  const output = redactDiagnostic('Invalid key test-private-key sb_secret_example0123456789 eyJabcdef.abcdefgh.abcdefgh at https://private-project.example', { SUPABASE_SERVICE_ROLE_KEY: 'test-private-key', SUPABASE_URL: 'https://private-project.example' });
  assert.equal(output.includes('test-private-key'), false);
  assert.equal(output.includes('sb_secret_'), false);
  assert.equal(output.includes('eyJabcdef'), false);
  assert.equal(output.includes('private-project'), false);
  assert.match(output, /Invalid key/);
  assert.equal(redactDiagnostic('Invalid header (raw bytes: "\\xef\\xbb\\xbf\\x61")').includes('\\xef'), false);
});
