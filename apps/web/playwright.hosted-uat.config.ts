import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './hosted-uat', testMatch: '**/*.spec.ts', fullyParallel: false,
  workers: 1, retries: 0, timeout: 120_000,
  reporter: [['list'], ['json', { outputFile: 'test-results/hosted-uat/results.json' }]],
  outputDir: 'test-results/hosted-uat/browser',
  expect: { timeout: 25_000 },
  use: { baseURL: process.env.HOSTED_UAT_WEB_URL, trace: 'off', video: 'off', screenshot: 'off' },
  projects: [{ name: 'hosted-chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 1000 } } }],
});
