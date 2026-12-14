import { expect } from '@playwright/test';
import { test } from './fixtures';
import { installTicketUxFixture } from './helpers/ticketUxFixture';

test.beforeEach(async ({ page }) => {
  await installTicketUxFixture(page);
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: { success: true, data: {
    profile: { id: 'staff-1', full_name: 'IT', email: 'test@example.test', status: 'active', onboarding_completed_at: '2026-11-02T00:00:00Z' },
    roles: [], permissions: ['dashboard.view', 'asset.view', 'asset.update'],
  } } }));
});

test('isolates persisted field queues across accounts and preserves unowned legacy records', async ({ page }) => {
  let owner = 'staff-1';
  await page.addInitScript(() => {
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      const value = original.call(this, key);
      if (this !== sessionStorage || !key.startsWith('sb-') || !key.endsWith('-auth-token') || !value) return value;
      const session = JSON.parse(value);
      session.user.id = original.call(localStorage, 'e2e-owner') || 'staff-1';
      const token = session.access_token.split('.');
      const claims = JSON.parse(atob(token[1].replace(/-/g, '+').replace(/_/g, '/')));
      claims.sub = session.user.id;
      token[1] = btoa(JSON.stringify(claims)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
      session.access_token = token.join('.');
      return JSON.stringify(session);
    };
  });
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: { success: true, data: {
    profile: { id: owner, full_name: 'IT', status: 'active' }, roles: [], permissions: ['asset.view','asset.update'],
  } } }));
  await page.route('**/api/v1/assets/field/campaigns', (route) => route.fulfill({ json: { success: true, data: [{
    id: 'campaign-test', campaign_code: 'FSC-TEST', name: 'Account isolation', planned_date: '2026-11-02', status: 'active', verificationCount: 0,
  }] } }));
  await page.goto('/field/scan');
  await page.evaluate(async () => {
    for (const [name, code] of [['itlife-field-scan-v2:staff-1','AS-ONE'],['itlife-field-scan-v2:staff-2','AS-TWO'],['itlife-field-scan','AS-LEGACY']]) {
      const db = await new Promise<IDBDatabase>((resolve) => {
        const request = indexedDB.open(name, 1);
        request.onupgradeneeded = () => request.result.createObjectStore('verification-queue', { keyPath: 'clientRef' });
        request.onsuccess = () => resolve(request.result);
      });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('verification-queue','readwrite');
        tx.objectStore('verification-queue').put({ clientRef: code, campaignId: 'campaign-test', assetId: null, assetCode: code, assetName: code,
          assetType: null, serialNumber: null, expectedLocation: '', actualLocation: '', expectedCustodianEmployeeId: null, expectedCustodianName: null,
          actualCustodianEmployeeId: null, result: 'found', note: '', scannedAt: '2026-11-02T00:00:00Z', photoDataUrl: null, serverId: null, syncState: 'pending', photoUploaded: false });
        tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error);
      });
      db.close();
    }
  });
  await page.reload();
  await expect(page.getByTestId('field-verification-AS-ONE')).toBeVisible();
  await expect(page.getByTestId('field-verification-AS-TWO')).toHaveCount(0);
  await expect(page.getByTestId('field-verification-AS-LEGACY')).toHaveCount(0);
  await expect(page.getByRole('alert').filter({ hasText: 'ไม่ระบุเจ้าของ' })).toBeVisible();
  owner = 'staff-2';
  await page.evaluate(() => localStorage.setItem('e2e-owner','staff-2'));
  await page.reload();
  await expect(page.getByTestId('field-verification-AS-TWO')).toBeVisible();
  await expect(page.getByTestId('field-verification-AS-ONE')).toHaveCount(0);
  owner = 'staff-1';
  await page.evaluate(() => localStorage.setItem('e2e-owner','staff-1'));
  await page.reload();
  await expect(page.getByTestId('field-verification-AS-ONE')).toBeVisible();
  await expect(page.getByTestId('field-verification-AS-TWO')).toHaveCount(0);
});

for (const width of [390, 1440]) {
  test(`pages personal work and expands the team queue at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    const items = Array.from({ length: 26 }, (_, index) => ({
      id: `work-${index}`, kind: 'ticket', source: 'Ticket', title: `รายการทดสอบ ${String(index + 1).padStart(2, '0')}`, status: 'เปิด',
      priority: 'สูง', dueAt: null, riskScore: 10, slaState: 'none', slaRemainingSeconds: null, isOverdue: false,
      snoozedUntil: null, path: '/tickets', action: 'ดำเนินการ',
    }));
    await page.route('**/api/v1/dashboard/my-work/page?*', (route) => route.fulfill({ json: { success: true, data: {
      items, snoozedItems: [], savedViews: [], teamQueue: items.slice(0, 8).map((item, index) => ({ ...item, title: `คิวทีม ${index + 1}` })),
      summary: { total: 26, overdue: 0, approvals: 0, assigned: 26, snoozed: 0, teamQueue: 8 }, generatedAt: '2026-11-02T00:00:00Z',
    } } }));
    await page.goto('/my-work');
    await expect(page.getByRole('navigation', { name: 'การแบ่งหน้าตาราง' })).toBeVisible();
    await expect(page.locator('tbody tr')).toHaveCount(20);
    await page.getByRole('button', { name: 'หน้าถัดไป', exact: true }).click();
    await expect(page.locator('tbody tr')).toHaveCount(6);
    await expect(page.getByText('รายการทดสอบ 26', { exact: true }).filter({ visible: true })).toBeVisible();
    if (width < 1280) await page.getByRole('navigation', { name: 'ส่วนศูนย์งาน' }).getByRole('button', { name: /คิวทีม/ }).click();
    await expect(page.getByText('คิวทีม 8', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: /โหลดคิวทีมเพิ่ม/ }).click();
    await expect(page.getByText('คิวทีม 8', { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`my-work-${width}.png`), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });

  test(`retains field scans through reload and warns when durable storage is unavailable at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.route('**/api/v1/assets/field/campaigns', (route) => route.fulfill({ json: { success: true, data: [{
      id: 'campaign-test', campaign_code: 'FSC-TEST', name: 'ตรวจนับทดสอบ', planned_date: '2026-11-02', location: 'อาคาร A', status: 'active', completed_at: null, verificationCount: 0,
    }] } }));
    await page.route('**/api/v1/employees/options', (route) => route.fulfill({ json: { success: true, data: [] } }));
    await page.route('**/api/v1/assets/field/resolve?*', (route) => route.fulfill({ json: { success: true, data: {
      id: 'asset-test', assetCode: 'AS-TEST', name: 'เครื่องทดสอบ', assetType: 'Endpoint', serialNumber: null, location: 'อาคาร A', ownerEmployeeId: null, ownerName: null,
    } } }));
    await page.goto('/field/scan');
    await expect(page.getByRole('combobox', { name: 'Campaign ตรวจนับ' })).toHaveValue('campaign-test');
    await page.getByLabel('พิมพ์รหัสทรัพย์สินเอง').fill('AS-TEST');
    await page.getByRole('button', { name: 'ค้นหา', exact: true }).click();
    await expect(page.getByTestId('field-verification-AS-TEST')).toBeVisible();
    // Wait for actual IndexedDB persistence, not just the optimistic UI row.
    await expect.poll(() => page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('itlife-field-scan-v2:staff-1'); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
      });
      const count = await new Promise<number>((resolve) => {
        const request = db.transaction('verification-queue').objectStore('verification-queue').count(); request.onsuccess = () => resolve(request.result);
      });
      db.close(); return count;
    })).toBe(1);
    page.on('dialog', (dialog) => dialog.accept());
    await page.reload();
    await expect(page.getByTestId('field-verification-AS-TEST')).toBeVisible();
    await page.evaluate(() => Object.defineProperty(window, 'indexedDB', { configurable: true, value: undefined }));
    await page.getByLabel('สถานที่พบจริง AS-TEST').fill('อาคาร B');
    await expect(page.getByRole('alert').filter({ hasText: 'เครื่องนี้ยังเก็บคิวถาวรไม่ได้' })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`field-storage-warning-${width}.png`), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
