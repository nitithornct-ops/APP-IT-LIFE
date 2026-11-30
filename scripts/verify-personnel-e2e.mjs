import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

export const PERSONNEL_SCENARIOS = [
  'personnel-live: offboarding blocks access during Auth failure and retries without duplicate returns',
  'personnel-live: independent review revokes persisted role group override and registry access',
  'personnel-live: concurrent assignment has one owner and one committed movement',
  'personnel-live: concurrent Auth workers claim a single lease and preserve a newer revision',
];

export function verifyPersonnelReport(report) {
  const scenarios = [];
  function visit(suite) {
    for (const spec of suite.specs ?? []) {
      if (!PERSONNEL_SCENARIOS.includes(spec.title)) continue;
      for (const test of spec.tests ?? []) scenarios.push({
        scenario: spec.title,
        passed: test.expectedStatus === 'passed' && test.status === 'expected' && test.results?.length === 1 && test.results[0].status === 'passed',
        durationMs: test.results?.[0]?.duration ?? 0,
      });
    }
    for (const child of suite.suites ?? []) visit(child);
  }
  for (const suite of report.suites ?? []) visit(suite);
  for (const expected of PERSONNEL_SCENARIOS) {
    const matches = scenarios.filter((entry) => entry.scenario === expected);
    if (matches.length !== 1 || !matches[0].passed) throw new Error(`Missing, skipped, failed or repeated personnel scenario: ${expected}`);
  }
  if (report.errors?.length || report.stats?.unexpected || report.stats?.flaky) throw new Error('Personnel run contains errors or flaky tests');
  return { version: 1, environment: 'staging', commit: process.env.GITHUB_SHA ?? null, generatedAt: new Date().toISOString(), scenarios };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const report = JSON.parse(await readFile(process.argv[2], 'utf8'));
    const evidence = verifyPersonnelReport(report);
    const output = process.argv[3];
    if (output) { await mkdir(dirname(output), { recursive: true }); await writeFile(output, JSON.stringify(evidence, null, 2)); }
    console.log(`Personnel staging evidence verified: ${evidence.scenarios.length} passed, no skipped or retried cases.`);
  } catch (error) { console.error(error instanceof Error ? error.message : 'Personnel evidence verification failed'); process.exitCode = 1; }
}
