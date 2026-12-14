/** Lab measurement against a local production build. All account/API data are
 * fixtures; this script never saves a template or contacts a live database.
 * Start `npm run preview --workspace=apps/web -- --host 127.0.0.1` first. */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { chromium, devices } from '@playwright/test';
import ts from 'typescript';

const args = process.argv.slice(2);
function arg(name, fallback) { const index = args.indexOf(name); return index < 0 ? fallback : args[index + 1]; }
const baseURL = new URL(arg('--url', 'http://127.0.0.1:4173'));
if (!['localhost', '127.0.0.1', '[::1]'].includes(baseURL.hostname)) throw new Error('Use a local production preview; live targets are not supported by this fixture profiler.');
const runs = Number(arg('--runs', '3'));
if (!Number.isInteger(runs) || runs < 1 || runs > 10) throw new Error('--runs must be an integer from 1 to 10');
const profile = arg('--profile', 'mobile');
if (!['mobile', 'desktop'].includes(profile)) throw new Error('--profile must be mobile or desktop');
const output = resolve(arg('--out', `.tmp/form-studio-${profile}.json`));
const screenshot = arg('--screenshot', '');
const fixtureSource = await readFile(new URL('../apps/web/e2e/helpers/ticketUxFixture.ts', import.meta.url), 'utf8');
const fixtureModule = ts.transpileModule(fixtureSource, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { installTicketUxFixture } = await import(`data:text/javascript;base64,${Buffer.from(fixtureModule).toString('base64')}`);
const report = {
  environment: 'local production build with API fixtures', profile,
  viewport: profile === 'mobile' ? { width: 390, height: 844 } : { width: 1440, height: 900 },
  cpuSlowdown: profile === 'mobile' ? 4 : 1,
  network: profile === 'mobile' ? { latencyMs: 150, downloadBytesPerSecond: 200_000, uploadBytesPerSecond: 93_750 } : 'unthrottled localhost',
  notes: ['Lab emulation, not a physical mobile device or production backend.', 'Warm measurements reuse the same page and module cache.', 'API latency and backend generation are not measured.'],
  runs: [],
};
const browser = await chromium.launch();
try {
  for (let run = 1; run <= runs; run += 1) {
    console.log(`${profile} run ${run}/${runs}: loading Form Studio`);
    const context = await browser.newContext({
      ...(profile === 'mobile' ? devices['Pixel 7'] : {}), viewport: report.viewport,
      baseURL: baseURL.origin, serviceWorkers: 'block', reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    page.setDefaultTimeout(120_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await installTicketUxFixture(page);
    await page.route('**/api/v1/auth/me', route => route.fulfill({ json: { success: true, data: {
      profile: { id: 'staff-1', full_name: 'ผู้ดูแลแบบฟอร์มทดสอบ', email: 'profile@example.test', status: 'active', onboarding_completed_at: '2026-11-16T00:00:00Z' },
      roles: [], permissions: ['form.view', 'form.manage'],
    } } }));
    await page.route('**/api/v1/forms/**', route => {
      if (route.request().method() !== 'GET') throw new Error('The profiler must not mutate records');
      const path = new URL(route.request().url()).pathname;
      const data = path.endsWith('/templates') ? [{
        id: 'profile-template', template_code: 'IT-ERP-ISSUE', name: 'แบบฟอร์มทดสอบประสิทธิภาพ', category: 'IT Support', status: 'Published', current_version: 1,
        content_html: '<h1>เอกสารทดสอบ</h1><p>ข้อความภาษาไทยสำหรับตรวจการเปิดและแสดงตัวอย่าง PDF</p>', page_settings: {},
        created_at: '2026-11-16T00:00:00Z', updated_at: '2026-11-16T00:00:00Z',
      }] : path.endsWith('/references') ? { vendors: [], tickets: [], sources: [] } : [];
      return route.fulfill({ json: { success: true, data } });
    });
    await page.addInitScript(() => {
      window.__formProfile = { lcp: 0, cls: 0, longTaskMs: 0 };
      for (const type of ['largest-contentful-paint', 'layout-shift', 'longtask']) {
        if (!PerformanceObserver.supportedEntryTypes.includes(type)) continue;
        new PerformanceObserver(list => {
          for (const entry of list.getEntries()) {
            if (type === 'largest-contentful-paint') window.__formProfile.lcp = entry.startTime;
            if (type === 'layout-shift' && !entry.hadRecentInput) window.__formProfile.cls += entry.value;
            if (type === 'longtask') window.__formProfile.longTaskMs += entry.duration;
          }
        }).observe({ type, buffered: true });
      }
    });
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    // Routing turns off the HTTP cache by default. Restore it so the warm run
    // can distinguish cached font responses from additional network transfers.
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: false });
    await cdp.send('Network.clearBrowserCache');
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: report.cpuSlowdown });
    if (profile === 'mobile') {
      await cdp.send('Network.emulateNetworkConditionsByRule', { offline: false, matchedNetworkConditions: [{
        urlPattern: '', latency: report.network.latencyMs,
        downloadThroughput: report.network.downloadBytesPerSecond, uploadThroughput: report.network.uploadBytesPerSecond,
      }] });
    }
    await page.goto('/forms', { waitUntil: 'domcontentloaded', timeout: 120_000 });
    await page.getByRole('button', { name: 'เปิดใน Editor', exact: true }).first().waitFor({ state: 'visible' });
    await page.waitForFunction(() => performance.getEntriesByType('paint').some(entry => entry.name === 'first-contentful-paint'));
    const initial = await page.evaluate(() => ({
      readyMs: performance.now(), fcpMs: performance.getEntriesByType('paint').find(entry => entry.name === 'first-contentful-paint')?.startTime,
      ...window.__formProfile,
      resources: performance.getEntriesByType('resource').map(entry => ({ path: new URL(entry.name).pathname, encoded: entry.encodedBodySize, decoded: entry.decodedBodySize, transfer: entry.transferSize })),
    }));
    await page.getByRole('button', { name: 'เปิดใน Editor', exact: true }).first().click();
    const openDesigner = page.getByRole('button', { name: 'ออกแบบแม่แบบ pdfme', exact: true });
    await openDesigner.waitFor({ state: 'visible' });
    const passes = [];
    for (const cache of ['cold', 'warm']) {
      console.log(`${profile} run ${run}: opening ${cache} designer`);
      const start = await page.evaluate(() => performance.now());
      await openDesigner.click();
      const save = page.getByRole('button', { name: 'บันทึกแม่แบบ pdfme', exact: true });
      await save.waitFor({ state: 'visible' });
      const ready = page.waitForFunction(() => {
        const button = [...document.querySelectorAll('button')].find(el => el.textContent === 'บันทึกแม่แบบ pdfme');
        return button && !button.disabled && Boolean(document.querySelector('[data-testid="pdfme-designer"]')?.childElementCount);
      });
      const failed = page.getByRole('dialog').getByRole('alert').first().waitFor({ state: 'visible' }).then(async () => {
        throw new Error(await page.getByRole('dialog').getByRole('alert').first().textContent());
      });
      await Promise.race([ready, failed]);
      const designerReadyMs = await page.evaluate(start => performance.now() - start, start);
      const previewStart = await page.evaluate(() => performance.now());
      await page.getByRole('button', { name: 'ดูตัวอย่าง PDF', exact: true }).click();
      const image = page.getByRole('img', { name: 'ตัวอย่าง PDF จาก pdfme หน้า 1', exact: true });
      await image.waitFor({ state: 'visible' });
      await image.evaluate(node => node.complete && node.naturalWidth ? undefined : new Promise((resolve, reject) => { node.onload = resolve; node.onerror = reject; }));
      const previewReadyMs = await page.evaluate(start => performance.now() - start, previewStart);
      passes.push({ cache, designerReadyMs, previewReadyMs });
      console.log(JSON.stringify({ run, cache, designerReadyMs: Math.round(designerReadyMs), previewReadyMs: Math.round(previewReadyMs) }));
      if (screenshot && run === 1 && cache === 'cold') {
        await mkdir(dirname(resolve(screenshot)), { recursive: true });
        await page.screenshot({ path: resolve(screenshot), fullPage: true });
      }
      await page.getByRole('button', { name: 'ปิดหน้าต่าง', exact: true }).click();
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
    }
    const final = await page.evaluate(() => ({
      ...window.__formProfile,
      resources: performance.getEntriesByType('resource').map(entry => ({ path: new URL(entry.name).pathname, encoded: entry.encodedBodySize, decoded: entry.decodedBodySize, transfer: entry.transferSize })),
    }));
    report.runs.push({ run, initial, passes, final, errors });
    await context.close();
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, JSON.stringify(report, null, 2));
    if (errors.length) throw new Error(`Browser errors: ${errors.join('; ')}`);
  }
} finally { await browser.close(); }
console.log(`Saved ${runs} ${profile} run(s) to ${output}`);
