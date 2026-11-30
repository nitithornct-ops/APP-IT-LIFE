import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PERSONNEL_SCENARIOS, verifyPersonnelReport } from './verify-personnel-e2e.mjs';

function report() {
  return { suites: [{ suites: [{ specs: PERSONNEL_SCENARIOS.map((title) => ({ title, tests: [{ expectedStatus: 'passed', status: 'expected', results: [{ status: 'passed', duration: 12 }] }] })) }] }], errors: [] };
}

test('requires persisted live proof for all four personnel scenarios', () => {
  assert.equal(verifyPersonnelReport(report()).scenarios.length, 4);
});
test('rejects missing and skipped critical journeys even if the workflow itself succeeded', () => {
  const missing = report(); missing.suites[0].suites[0].specs.pop();
  assert.throws(() => verifyPersonnelReport(missing), /Missing/);
  const skipped = report(); skipped.suites[0].suites[0].specs[0].tests[0].results[0].status = 'skipped';
  assert.throws(() => verifyPersonnelReport(skipped), /skipped/);
});
test('rejects retries, duplicate scenarios and teardown errors', () => {
  const retried = report(); retried.suites[0].suites[0].specs[0].tests[0].results.push({ status: 'passed', duration: 12 });
  assert.throws(() => verifyPersonnelReport(retried), /retried|repeated/);
  const duplicate = report(); duplicate.suites[0].suites[0].specs.push(duplicate.suites[0].suites[0].specs[0]);
  assert.throws(() => verifyPersonnelReport(duplicate), /repeated/);
  const teardown = report(); teardown.errors.push({ message: 'cleanup failed' });
  assert.throws(() => verifyPersonnelReport(teardown), /errors/);
});
