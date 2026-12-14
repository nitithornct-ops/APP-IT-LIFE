import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';
import { PDFDocument } from 'pdf-lib';
import { installTicketUxFixture } from './helpers/ticketUxFixture';

const permissions = ['dashboard.view', 'problem.view', 'change.view', 'incident.view', 'access_request.view', 'knowledge.view', 'workflow.view', 'workflow.delegate'];
const requester = { id: 'other', full_name: 'ผู้ยื่นคำขอ', email: 'requester@example.test' };
const change = { id: 'change-101', change_number: 'CHG-101', title: 'เปลี่ยนระบบเครือข่ายสาขา', system_affected: 'Network', status: 'ยื่นคำขอ', risk_level: 'ต่ำ', requester_id: 'other', requester, request_date: '2026-11-27T02:00:00Z', description: 'ปรับปรุงระบบเครือข่าย', configuration_item: null };
const problem = { id: 'problem-101', problem_number: 'PRB-101', title: 'ปัญหาเครือข่ายรายการที่ 101', status: 'เปิด', priority: 'สูง', created_at: '2026-11-27T02:00:00Z', problem_incidents: [], problem_tickets: [] };
const article = { id: 'older', article_code: 'KB-OLD', title: 'คู่มือเก่าที่อยู่นอก 500 บทความแรก', solution: 'วิธีแก้ไขระบบเครือข่ายฉบับเต็ม', status: 'เผยแพร่', version_number: 1, updated_at: '2026-11-27T02:00:00Z', views_count: 0, helpful_count: 0, tags: [] };
const overview = { summary: { pendingMine: 0, overdueMine: 0, activeMine: 0, activeVisible: 0 }, capabilities: { canManage: false, canApprove: false, canDelegate: true, canViewAll: false }, myApprovals: [], instances: [], definitions: [], delegations: [] };
const detail = { change, attachments: [{ id: 'file-1', original_filename: 'หลักฐานทดสอบระบบเครือข่าย.pdf', mime_type: 'application/pdf', size_bytes: 2048, created_at: '2026-11-27T02:00:00Z' }], relationships: [] };
async function fixture(page: Page) {
  await installTicketUxFixture(page);
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: { success: true, data: { profile: { id: 'staff-1', full_name: 'เจ้าหน้าที่ IT', email: 'test@example.test', status: 'active' }, roles: [], permissions } } }));
  await page.route('**/api/v1/changes/summary*', (route) => route.fulfill({ json: { success: true, data: { total: 137, pendingTest: 120, pendingApprovalOrDeploy: 5, deployed: 12 } } }));
  await page.route('**/api/v1/problems/summary*', (route) => route.fulfill({ json: { success: true, data: { total: 137, open: 125 } } }));
  await page.route('**/api/v1/workflows', (route) => route.fulfill({ json: { success: true, data: overview } }));
  await page.route('**/api/v1/workflows/instances/page?*', (route) => route.fulfill({ json: { success: true, data: { page: 1, pageSize: 25, total: 0, instances: [] } } }));
}
function list(items: unknown[], page: number, total = 137) { return { success: true, data: { items, pagination: { page, pageSize: 10, totalItems: total, totalPages: Math.ceil(total / 10) } } }; }
async function checkWidth(page: Page, width: number) { expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width); }

for (const width of [390, 1440]) {
  test(`pages Problem and Known Error independently beyond 100 records at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 }); await fixture(page);
    await page.route('**/api/v1/problems?*', (route) => { const p = Number(new URL(route.request().url()).searchParams.get('page')); return route.fulfill({ json: list([{ ...problem, title: `Problem หน้า ${p}` }], p) }); });
    await page.route('**/api/v1/problems/known-errors?*', (route) => { const p = Number(new URL(route.request().url()).searchParams.get('page')); return route.fulfill({ json: list([{ id: 'known-1', known_error_number: 'KE-101', problem_id: problem.id, problem, title: `Known Error หน้า ${p}`, workaround: 'เปลี่ยนเส้นทางเครือข่ายชั่วคราว', status: 'ร่าง' }], p, 126) }); });
    await page.goto('/problems?page=11&knownPage=11');
    const problems = page.getByRole('region', { name: 'Problems', exact: true });
    const known = page.getByRole('region', { name: 'Known Error Database' });
    await expect(problems.getByText('Problem หน้า 11')).toBeVisible();
    await expect(known.getByText('Known Error หน้า 11')).toBeVisible();
    await expect(page.getByText('125', { exact: true })).toBeVisible();
    await known.getByRole('button', { name: 'หน้าถัดไป' }).click();
    await expect(known.getByText('Known Error หน้า 12')).toBeVisible();
    await expect(problems.getByText('Problem หน้า 11')).toBeVisible();
    await expect(page).toHaveURL(/knownPage=12/);
    await checkWidth(page, width);
    await page.screenshot({ path: testInfo.outputPath(`problems-${width}.png`), fullPage: true });
  });

  test(`pages Change with a full summary at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 }); await fixture(page);
    await page.route('**/api/v1/changes?*', (route) => { const p = Number(new URL(route.request().url()).searchParams.get('page')); return route.fulfill({ json: list([{ ...change, title: `Change หน้า ${p}` }], p) }); });
    await page.goto('/changes?page=11');
    await expect(page.getByText('Change หน้า 11')).toBeVisible();
    await expect(page.getByText('120', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'หน้าถัดไป' }).click();
    await expect(page.getByText('Change หน้า 12')).toBeVisible();
    await checkWidth(page, width);
    await page.screenshot({ path: testInfo.outputPath(`changes-${width}.png`), fullPage: true });
  });

  test(`submits Bangkok delegation time with the device in UTC at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 }); await fixture(page);
    await page.clock.setFixedTime(new Date('2026-11-27T02:00:00Z'));
    const delegateId = '00000000-0000-4000-8000-000000000002';
    await page.route('**/api/v1/workflows/options', (route) => route.fulfill({ json: { success: true, data: { users: [{ id: delegateId, full_name: 'ผู้อนุมัติแทน', email: 'delegate@example.test' }], roles: [], groups: [] } } }));
    let payload: Record<string, unknown> | undefined;
    await page.route('**/api/v1/workflows/delegations', async (route) => { payload = route.request().postDataJSON(); await route.fulfill({ json: { success: true, data: { id: 'delegation-1' } } }); });
    await page.goto('/workflows');
    await page.getByRole('button', { name: 'ตั้งผู้อนุมัติแทน', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel('เริ่ม (เวลาไทย)', { exact: true })).toHaveValue('2026-11-27T09:00');
    await dialog.getByLabel('ผู้รับงานแทน').selectOption(delegateId);
    await dialog.getByLabel('เหตุผล').fill('ผู้อนุมัติหลักลาพักร้อน');
    await page.screenshot({ path: testInfo.outputPath(`delegation-${width}.png`), fullPage: true });
    await dialog.getByRole('button', { name: 'บันทึกการมอบหมาย' }).click();
    await expect.poll(() => payload?.startAt).toBe('2026-11-27T02:00:00.000Z');
    await expect.poll(() => payload?.endAt).toBe('2026-11-28T02:00:00.000Z');
    await checkWidth(page, width);
  });

  test(`opens an older knowledge link and keeps it dismissed at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 }); await fixture(page);
    await page.route('**/api/v1/knowledge', (route) => route.fulfill({ json: { success: true, data: { articles: [], taxonomies: [], categories: [], hasMore: true } } }));
    await page.route('**/api/v1/knowledge/articles/older/view', (route) => route.fulfill({ json: { success: true, data: article } }));
    await page.goto('/knowledge?article=older');
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText(article.solution)).toBeVisible();
    await checkWidth(page, width);
    await page.screenshot({ path: testInfo.outputPath(`knowledge-${width}.png`), fullPage: true });
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL('/knowledge');
  });

  test(`opens, downloads and retries Change evidence at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 }); await fixture(page);
    const pdf = await PDFDocument.create(); pdf.addPage([200, 200]);
    const pdfBytes = Buffer.from(await pdf.save());
    await page.route('**/api/v1/changes/change-101', (route) => route.fulfill({ json: { success: true, data: detail } }));
    let fail = true;
    await page.route('**/api/v1/files/file-1/signed-url*', (route) => route.fulfill(fail ? { status: 503, json: { success: false, error: { code: 'UNAVAILABLE', message: 'จัดเตรียมไฟล์ไม่สำเร็จ' } } } : { json: { success: true, data: { url: new URL(`/evidence.pdf${route.request().url().includes('download=true') ? '?download=true' : ''}`, page.url()).href } } }));
    await page.context().route('**/evidence.pdf*', (route) => route.fulfill({ contentType: 'application/pdf', headers: route.request().url().includes('download=true') ? { 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(detail.attachments[0].original_filename)}` } : {}, body: pdfBytes }));
    await page.goto('/changes/change-101');
    const filename = detail.attachments[0].original_filename;
    await expect(page.getByText(filename, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: `ดาวน์โหลด ${filename}`, exact: true }).click();
    await expect(page.getByText('จัดเตรียมไฟล์ไม่สำเร็จ', { exact: true }).first()).toBeVisible();
    fail = false;
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: `ดาวน์โหลด ${filename}`, exact: true }).click();
    expect((await download).suggestedFilename()).toBe(filename);
    const expectedPdfUrl = new URL('/evidence.pdf', page.url()).href;
    const pdfRequest = page.context().waitForEvent('request', (request) => request.url() === expectedPdfUrl && request.isNavigationRequest());
    const popup = page.waitForEvent('popup');
    await page.getByRole('button', { name: `เปิดไฟล์ ${filename}`, exact: true }).click();
    const preview = await popup;
    // PDF viewing is browser-managed; verify the signed document is requested by the new tab.
    expect((await pdfRequest).frame().page()).toBe(preview);
    await preview.close();
    await checkWidth(page, width);
    await page.screenshot({ path: testInfo.outputPath(`change-evidence-${width}.png`), fullPage: true });
  });

  test(`shows a failed detail load and recovers after retry at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 }); await fixture(page);
    let unavailable = true;
    await page.route('**/api/v1/changes/change-101', (route) => route.fulfill(unavailable ? { status: 503, json: { success: false, error: { code: 'UNAVAILABLE', message: 'บริการขัดข้องชั่วคราว' } } } : { json: { success: true, data: detail } }));
    await page.goto('/changes/change-101');
    await expect(page.getByText('โหลดรายละเอียด Change ไม่สำเร็จ')).toBeVisible({ timeout: 15_000 });
    unavailable = false;
    await page.getByRole('button', { name: 'ลองใหม่' }).click();
    await expect(page.getByText(change.title, { exact: true })).toBeVisible();
    await checkWidth(page, width);
  });
}
