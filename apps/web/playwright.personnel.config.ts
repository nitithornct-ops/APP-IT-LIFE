import { defineConfig } from '@playwright/test';

// API/Auth/Postgres journeys: the fixture starts its own local Worker and
// forwards requests to the GitHub staging project; no browser mocks are used.
export default defineConfig({
  testDir: './e2e', testMatch: '**/personnel-transactions.live.spec.ts', fullyParallel: false,
  workers: 1, retries: 0, timeout: 180_000,
  reporter: [['list'], ['json', { outputFile: 'test-results/personnel/results.json' }]],
  expect: { timeout: 20_000 },
  projects: [{ name: 'personnel-live' }],
});
