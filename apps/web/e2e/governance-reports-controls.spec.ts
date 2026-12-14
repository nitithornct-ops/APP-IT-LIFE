import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';
import { installTicketUxFixture } from './helpers/ticketUxFixture';

const recordId = '00000000-0000-4000-8000-000000009751';
const employeeId = '00000000-0000-4000-8000-000000009752';
const definition = { key: 'service-desk', label: 'Service Desk', description: 'รายงานบริการสำหรับทดสอบ', sourcePermissions: ['ticket.view'], sortOrder: 1 };
const dataset = { definition, metrics: [{ label: 'รายการทั้งหมด', value: 1, tone: 'primary' }], alerts: [], breakdowns: [], trend: [], columns: [{ key: 'title', label: 'รายการ' }], rows: [{ id: 'saved-record', title: 'ข้อมูลเดิมที่บันทึกใน Snapshot' }], totalRows: 1, generatedAt: '2026-11-25T01:00:00Z', rangeDays: 30 };

async function fixture(page: Page) {
  await installTicketUxFixture(page);
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: { success: true, data: {
    profile: { id: 'staff-1', full_name: 'ผู้ทดสอบ Governance', status: 'active', onboarding_completed_at: '2026-11-01T00:00:00Z' },
    roles: [], permissions: ['report.view','report.export','report.schedule','ticket.view','privacy.view','privacy.manage','operations.view','employee.manage'],
  } } }));
  let schedule = { id: recordId, reportKey: 'service-desk', name: 'รายงานประจำเดือนสำหรับทดสอบ', frequency: 'monthly', dayOfMonth: 1, dayOfWeek: null, runHour: 8, timezone: 'Asia/Bangkok', format: 'PDF', saveToDrive: false, filters: { rangeDays: 30 }, enabled: true, nextRunAt: '2026-12-01T01:00:00Z', lastRunAt: '2026-11-01T01:00:00Z', archivedAt: null as string | null };
  let dpia = { id: recordId, entity: 'dpia', code: 'DPIA-SYNTHETIC-01', title: 'การประเมินที่ส่งกลับแก้ไข', status: 'ต้องแก้ไข', details: [], actions: ['edit-dpia','submit-dpia'], updatedAt: '2026-11-25T01:00:00Z', reviewComment: 'เพิ่มรายละเอียดมาตรการคุ้มครอง', editValues: { ropaId: recordId, dataAssetId: '', screeningResult: 'ต้องทำ DPIA', riskLevel: 'สูง', owner: 'ผู้รับผิดชอบทดสอบ', dueDate: '', processingDescription: 'รายละเอียดเดิม', necessityProportionality: '', safeguards: '', residualRisk: '', evidenceUrl: '' } };
  const calls: Array<{ path: string; body: Record<string, unknown> }> = [];
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url()); const path = url.pathname;
    if (path.includes('/auth/') || path.endsWith('/notifications') || path.includes('/settings/')) return route.fallback();
    const method = route.request().method();
    if (method === 'OPTIONS') return route.fallback();
    const body = method === 'PATCH' || method === 'POST' ? route.request().postDataJSON() ?? {} : {};
    if (method !== 'GET') calls.push({ path, body });
    let data: unknown = [];
    if (path.endsWith('/reports')) data = { definitions: [definition], metrics: [], alerts: [] };
    else if (path.endsWith('/reports/options')) data = { departments: [], owners: [] };
    else if (path.endsWith('/reports/service-desk/page')) data = { ...dataset, pagination: { page: 1, pageSize: 25, total: 1 } };
    else if (path.endsWith('/reports/schedules')) data = [{ ...schedule }];
    else if (path.endsWith(`/reports/schedules/${recordId}`)) {
      schedule = method === 'DELETE' ? { ...schedule, enabled: false, archivedAt: '2026-11-26T01:00:00Z' } : { ...schedule, ...body };
      data = { ...schedule };
    } else if (path.endsWith('/runs')) data = [{ id: 'run-1', scheduledFor: '2026-11-01T01:00:00Z', status: 'failed', snapshotId: recordId, errorMessage: 'เก็บสำเนาลง Drive ไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่อ', artifactDriveUrl: null }];
    else if (path.endsWith('/reports/snapshots')) data = url.searchParams.get('reportKey') === 'executive-pack' ? [] : [{ id: recordId, title: 'รายงานที่บันทึกไว้สำหรับทดสอบ', generatedAt: dataset.generatedAt }];
    else if (path.endsWith(`/reports/snapshots/${recordId}`)) data = { id: recordId, reportKey: 'service-desk', title: 'รายงานที่บันทึกไว้สำหรับทดสอบ', generatedAt: dataset.generatedAt, dataset };
    else if (path.endsWith('/governance/references')) data = Object.fromEntries(['dataAssets','laws','obligations','assessments','controls','evidenceItems','controlTests','audits','findings','risks','capas','changes','ropa','employees','allRecords'].map((key) => [key, key === 'ropa' ? [{ id: recordId, label: 'RoPA ทดสอบ' }] : key === 'employees' ? [{ id: employeeId, label: 'พนักงานทดสอบ' }] : []]));
    else if (path.endsWith('/governance/privacy')) data = { domain: 'privacy', metrics: [], records: [dpia], canManage: true, canAct: true };
    else if (path.endsWith(`/governance/privacy/dpia/${recordId}`)) {
      expect(body.expectedUpdatedAt).toBe(dpia.updatedAt);
      dpia = { ...dpia, title: String(body.processingDescription), updatedAt: '2026-11-26T01:00:00Z', editValues: { ...dpia.editValues, ...body } };
      data = dpia;
    } else if (path.endsWith('/actions/submit-dpia')) {
      expect(body.expectedUpdatedAt).toBe(dpia.updatedAt);
      dpia = { ...dpia, status: 'รอตรวจ', actions: [] }; data = dpia;
    } else if (path.endsWith('/governance/operations')) data = { domain: 'operations', metrics: [], records: [], canManage: false, canAct: false };
    else if (path.endsWith('/governance/operations/employee-lifecycle')) data = {
      event: { id: recordId, employee_id: employeeId, status: 'PENDING', effective_date: '2099-12-31' }, scheduled: true,
      actions: ['user','access','asset','license','approval_group'].map((target_type) => ({ target_type, affected_count: 0, status: 'PENDING', detail: {} })),
    };
    await route.fulfill({ json: { success: true, data } });
  });
  return calls;
}

for (const width of [390, 1440]) {
  test(`edits, pauses, cancels and inspects saved reports at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await fixture(page);
    await page.goto('/reports');
    await page.getByText('ประวัติและกำหนดการรายงาน', { exact: true }).click();
    await page.getByRole('button', { name: 'แก้ไขกำหนดการ', exact: true }).click();
    const editor = page.getByRole('dialog', { name: 'แก้ไขกำหนดการรายงาน' });
    await expect(editor.getByLabel('ชื่อกำหนดการ', { exact: true })).toBeFocused();
    await editor.getByLabel('ชื่อกำหนดการ', { exact: true }).fill('กำหนดการหลังแก้ไข');
    await editor.getByRole('button', { name: 'บันทึกกำหนดการ' }).click();
    await expect(editor).toBeHidden();
    await expect(page.getByText('กำหนดการหลังแก้ไข', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'พักกำหนดการ', exact: true }).click();
    await expect(page.getByRole('button', { name: 'เปิดกำหนดการ', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'ยกเลิกกำหนดการ', exact: true }).click();
    await page.getByRole('button', { name: 'ยืนยันยกเลิกกำหนดการ' }).click();
    await expect(page.getByText('ยกเลิกแล้ว', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'ดูผลการสร้างรายงาน' }).click();
    await expect(page.getByText('เก็บสำเนาลง Drive ไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่อ')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`report-history-${width}.png`), fullPage: true });
    await page.getByRole('button', { name: 'เปิด Snapshot', exact: true }).click();
    const viewer = page.getByRole('dialog', { name: 'Snapshot รายงาน' });
    await expect(viewer.getByText('ข้อมูลเดิมที่บันทึกใน Snapshot', { exact: true })).toBeVisible();
    await viewer.screenshot({ path: testInfo.outputPath(`report-snapshot-${width}.png`), animations: 'disabled' });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });

  test(`edits and resubmits a returned DPIA at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    const calls = await fixture(page);
    await page.goto('/governance?domain=privacy');
    await page.getByRole('button', { name: 'แก้ไข DPIA', exact: true }).click();
    const editor = page.getByRole('dialog', { name: 'แก้ไข DPIA', exact: true });
    await expect(editor.getByText('เหตุผลที่ส่งกลับ: เพิ่มรายละเอียดมาตรการคุ้มครอง')).toBeVisible();
    await editor.getByRole('textbox', { name: 'รายละเอียดการประมวลผล', exact: true }).fill('รายละเอียดและมาตรการหลังแก้ไข');
    await editor.getByRole('button', { name: 'บันทึก', exact: true }).click();
    await expect(editor).toBeHidden();
    await expect(page.getByText('รายละเอียดและมาตรการหลังแก้ไข', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'ส่ง DPIA ให้ตรวจ', exact: true }).click();
    await page.getByRole('button', { name: 'ยืนยันดำเนินการ' }).click();
    await expect(page.getByText('รอตรวจ', { exact: true })).toBeVisible();
    expect(calls.filter((call) => call.path.endsWith(`/dpia/${recordId}`))).toHaveLength(1);
    await page.screenshot({ path: testInfo.outputPath(`dpia-resubmitted-${width}.png`), fullPage: true });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });

  test(`shows the scheduled personnel result from Governance at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    const calls = await fixture(page);
    await page.goto('/governance?domain=operations');
    await page.getByRole('button', { name: 'เริ่ม JML Checklist' }).click();
    const dialog = page.getByRole('dialog', { name: 'เริ่ม JML Checklist', exact: true });
    await dialog.getByRole('combobox', { name: /พนักงาน/ }).fill('พนักงานทดสอบ');
    await page.getByRole('option', { name: /พนักงานทดสอบ/ }).click();
    await dialog.getByRole('combobox', { name: 'เหตุการณ์', exact: true }).selectOption('LEAVER');
    await dialog.getByLabel('วันที่มีผล', { exact: true }).fill('2099-12-31');
    await dialog.getByLabel('เหตุผล', { exact: true }).fill('พ้นสภาพตามกำหนดในอนาคต');
    await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click();
    await expect(dialog.getByText('ตั้งเวลาดำเนินการวันที่ 2099-12-31 แล้ว (เวลาไทย)')).toBeVisible();
    await expect(dialog.getByText('ทรัพย์สิน · 0 รายการ')).toBeVisible();
    expect(calls.filter((call) => call.path.endsWith('/operations/employee-lifecycle'))).toHaveLength(1);
    await dialog.screenshot({ path: testInfo.outputPath(`governance-jml-${width}.png`), animations: 'disabled' });
    await dialog.getByRole('button', { name: 'ปิดหน้าต่าง', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('alertdialog')).toBeHidden();
  });
}
