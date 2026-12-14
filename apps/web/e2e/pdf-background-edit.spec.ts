import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { generate } from '@pdfme/generator';
import { text } from '@pdfme/schemas';
import { PDFDocument, rgb } from 'pdf-lib';
import type { PdfmeTemplate } from '@itlife/shared';
import { installTicketUxFixture } from './helpers/ticketUxFixture';

const require = createRequire(import.meta.url);
test.use({ serviceWorkers: 'block' });
const field = { name: 'requester_copy', dataKey: 'requester_name', type: 'text' as const, position: { x: 55, y: 65 }, width: 95, height: 10, fontName: 'Sarabun' as const, fontSize: 16, content: 'ข้อมูลผู้แจ้ง', readOnly: false, alignment: 'left' as const };

async function backgroundTemplate(imageOnly = false): Promise<PdfmeTemplate> {
  const pdf = await PDFDocument.create();
  const logo = await pdf.embedPng(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z0vAAAAAASUVORK5CYII=', 'base64'));
  const page = pdf.addPage([595.28, 841.89]);
  page.drawCircle({ x: 298, y: 775, size: 25, borderColor: rgb(0.8, 0.65, 0), borderWidth: 2, color: rgb(0.04, 0.15, 0.5) });
  page.drawImage(logo, { x: 288, y: 765, width: 20, height: 20 });
  page.drawRectangle({ x: 55, y: 460, width: 485, height: 225, borderColor: rgb(0.1, 0.3, 0.7), borderWidth: 1 });
  page.drawLine({ start: { x: 60, y: 640 }, end: { x: 535, y: 640 }, thickness: 0.5 });
  if (!imageOnly) {
    const font = {
      Sarabun: { data: await readFile(fileURLToPath(new URL('../src/assets/fonts/th-sarabun-new-regular.woff', import.meta.url))), fallback: true },
      SarabunBold: { data: await readFile(fileURLToPath(new URL('../src/assets/fonts/th-sarabun-new-bold.woff', import.meta.url))) },
    };
    const lines = [
      { content: 'แบบฟอร์ม IT-SUPPORT-ORIGINAL', x: 55, y: 35, fontSize: 22, fontName: 'SarabunBold' },
      { content: 'ส่วนที่ 1: ข้อมูลผู้แจ้งและรายละเอียดปัญหา', x: 25, y: 55, fontSize: 18, fontName: 'SarabunBold' },
      { content: 'ชื่อผู้แจ้ง', x: 25, y: 65, fontSize: 16, fontName: 'Sarabun' },
      { content: 'ส่วนงาน: เทคโนโลยีสารสนเทศ', x: 25, y: 75, fontSize: 16, fontName: 'Sarabun' },
      { content: '1. ตรวจสอบอุปกรณ์ IT Support', x: 25, y: 87, fontSize: 16, fontName: 'Sarabun' },
      { content: '2. ระบบ ERP และโปรแกรมสำนักงาน', x: 25, y: 97, fontSize: 16, fontName: 'Sarabun' },
    ];
    const typography = await generate({ template: { basePdf: { width: 210, height: 297, padding: [0, 0, 0, 0] }, schemas: [lines.map(({ x, y, ...line }, index) => ({ ...line, type: 'text', name: `source_${index}`, readOnly: true, position: { x, y }, width: 155, height: 12 }))] }, inputs: [{}], options: { font }, plugins: { text } });
    const [sourceText] = await pdf.embedPdf(typography);
    page.drawPage(sourceText);
    const nested = await PDFDocument.create();
    nested.addPage([595.28, 841.89]).drawText('Nested form text', { x: 70, y: 730, size: 16 });
    const [embedded] = await pdf.embedPdf(await nested.save());
    pdf.addPage([595.28, 841.89]).drawPage(embedded);
    pdf.addPage([595.28, 841.89]); // Empty PDF page must survive conversion too.
  }
  return { basePdf: await pdf.saveAsBase64({ dataUri: true }), schemas: imageOnly ? [[field]] : [[field], [{ name: 'keep_checkbox', dataKey: 'confirmed', type: 'checkbox', position: { x: 25, y: 50 }, width: 5, height: 5, content: 'false' }], []] };
}

async function install(page: Page, template: PdfmeTemplate) {
  await installTicketUxFixture(page);
  let stored = { id: 'template-1', template_code: 'IT-ERP-ISSUE', name: 'แบบฟอร์มแจ้งซ่อม', category: 'IT Support', module_key: 'ticket', status: 'Published', current_version: 2, field_schema: [], content_html: '<p>ต้นฉบับ</p>', page_settings: { pdfmeTemplate: template }, updated_at: '2026-11-23T03:00:00Z' };
  let writes = 0;
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: { success: true, data: { profile: { id: 'staff-1', full_name: 'เจ้าหน้าที่ IT', status: 'active' }, roles: [], permissions: ['ticket.view', 'form.view', 'form.manage', 'form.export'] } } }));
  await page.route('**/api/v1/forms/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === 'PATCH') {
      writes += 1;
      const payload = route.request().postDataJSON();
      stored = { ...stored, page_settings: payload.pageSettings ?? stored.page_settings };
      await route.fulfill({ json: { success: true, data: stored } }); return;
    }
    const data = path.endsWith('/templates') ? [stored] : path.endsWith('/references') ? { tickets: [], vendors: [] } : [];
    await route.fulfill({ json: { success: true, data } });
  });
  await page.route('**/__test__/pdf.mjs', (route) => route.fulfill({ path: require.resolve('pdfjs-dist/build/pdf.mjs'), contentType: 'text/javascript' }));
  await page.route('**/__test__/pdf.worker.mjs', (route) => route.fulfill({ path: require.resolve('pdfjs-dist/build/pdf.worker.mjs'), contentType: 'text/javascript' }));
  await page.goto('/forms?template=template-1');
  await page.getByRole('button', { name: 'รูปแบบพิมพ์', exact: true }).click();
  await expect(page.getByRole('button', { name: 'เพิ่มข้อความ', exact: true })).toBeEnabled({ timeout: 60_000 });
  return { current: () => stored.page_settings.pdfmeTemplate, writes: () => writes };
}

async function pdfText(page: Page, base64: string) {
  return page.evaluate(async (encoded) => {
    const modulePath = '/__test__/pdf.mjs';
    const pdfjs = await import(modulePath);
    pdfjs.GlobalWorkerOptions.workerSrc = '/__test__/pdf.worker.mjs';
    const task = pdfjs.getDocument({ data: Uint8Array.from(atob(encoded.replace(/^data:application\/pdf;base64,/, '')), (letter) => letter.charCodeAt(0)) });
    try {
      const doc = await task.promise;
      const text: string[] = [];
      for (let index = 1; index <= doc.numPages; index += 1) {
        const page = await doc.getPage(index);
        const content = await page.getTextContent();
        text.push(content.items.map((item: { str?: string }) => item.str ?? '').join(''));
      }
      return text.join('\n');
    } finally { await task.destroy(); }
  }, base64);
}

for (const width of [390, 1440]) {
  test(`converts background text, preserves fields and edits the resulting PDF at ${width}px`, async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 900 });
    const original = await backgroundTemplate();
    const fixture = await install(page, original);
    const convert = page.getByRole('button', { name: 'แปลงพื้นหลังให้แก้ข้อความได้', exact: true });
    await convert.click();
    const review = page.getByRole('dialog', { name: 'ตรวจแม่แบบที่แก้ข้อความได้', exact: true });
    await expect(review).toBeVisible({ timeout: 40_000 });
    await expect(review).toContainText('เก็บองค์ประกอบเดิม 2 รายการ · 3 หน้า');
    expect(fixture.writes()).toBe(0);
    expect(fixture.current()).toEqual(original);
    await review.getByRole('button', { name: 'ยกเลิก', exact: true }).click();
    await expect(convert).toBeVisible();
    expect(fixture.current()).toEqual(original);
    await convert.click();
    await expect(review).toBeVisible({ timeout: 40_000 });
    const convertedImage = await review.getByRole('img', { name: 'แม่แบบที่แปลงแล้ว หน้า 1', exact: true }).getAttribute('src');
    await writeFile(testInfo.outputPath(`converted-form-${width}.png`), Buffer.from(convertedImage!.split(',')[1], 'base64'));
    const backupEvent = page.waitForEvent('download');
    await review.getByRole('button', { name: 'ใช้แม่แบบที่แก้ข้อความได้', exact: true }).click();
    const backup = await backupEvent;
    await backup.saveAs(testInfo.outputPath('before-background-edit.json'));
    expect(JSON.parse(await readFile(testInfo.outputPath('before-background-edit.json'), 'utf8'))).toEqual(original);
    expect(fixture.writes()).toBe(0);
    await page.getByRole('button', { name: 'บันทึกรูปแบบ PDF', exact: true }).click();
    await expect(page.getByText('บันทึกรูปแบบ PDF แล้ว', { exact: true })).toBeVisible();
    const converted = fixture.current();
    expect(converted.backgroundTextConverted).toBe(true);
    expect(converted.schemas[0].find((block) => block.name === field.name)).toEqual(field);
    expect(converted.schemas[1].find((block) => block.name === 'keep_checkbox')).toEqual(original.schemas[1][0]);
    expect(converted.schemas.flat().some((block) => block.content?.includes('ส่วนที่'))).toBe(true);
    expect(converted.schemas.flat().some((block) => block.content === 'Nested form text')).toBe(true);
    expect(await pdfText(page, converted.basePdf as string)).toBe('\n\n');

    await page.getByRole('button', { name: 'คืนแม่แบบก่อนแปลง', exact: true }).click();
    await expect(convert).toBeVisible();
    await page.getByRole('button', { name: 'บันทึกรูปแบบ PDF', exact: true }).click();
    await expect.poll(() => fixture.current()).toEqual(original);
    await convert.click();
    await expect(review).toBeVisible({ timeout: 40_000 });
    await review.getByRole('button', { name: 'ใช้แม่แบบที่แก้ข้อความได้', exact: true }).click();
    await page.getByRole('button', { name: 'แก้ไขข้อความ', exact: true }).click();
    await page.getByRole('dialog', { name: 'เลือกข้อความที่ต้องการแก้ไข', exact: true }).getByRole('button', { name: /IT-SUPPORT-ORIGINAL/ }).click();
    const editor = page.getByRole('dialog', { name: 'แก้ไขข้อความและรายการ', exact: true });
    await editor.getByRole('textbox', { name: 'เนื้อหาข้อความ PDF' }).fill('แบบฟอร์มฉบับแก้ไข REVISED-HEADING');
    await editor.getByRole('button', { name: 'นำข้อความไปใช้', exact: true }).click();
    await page.getByRole('button', { name: 'บันทึกรูปแบบ PDF', exact: true }).click();
    await expect.poll(() => fixture.current().schemas.flat().some((block) => block.content?.includes('REVISED-HEADING'))).toBe(true);
    await page.reload();
    await page.getByRole('button', { name: 'เปิดใน Editor', exact: true }).click();
    await page.getByRole('button', { name: 'รูปแบบพิมพ์', exact: true }).click();
    await expect(page.getByRole('note')).toContainText('แยกข้อความจากพื้นหลังแล้ว');
    await expect(page.getByRole('button', { name: 'ดูตัวอย่าง PDF', exact: true })).toBeEnabled({ timeout: 60_000 });
    await page.getByRole('button', { name: 'ดูตัวอย่าง PDF', exact: true }).click();
    await expect(page.getByRole('img', { name: 'ตัวอย่าง PDF จาก pdfme หน้า 1', exact: true })).toBeVisible({ timeout: 30_000 });
    const outputEvent = page.waitForEvent('download');
    await page.getByRole('link', { name: 'ดาวน์โหลด PDF ตัวอย่าง', exact: true }).click();
    await (await outputEvent).saveAs(testInfo.outputPath('edited-background.pdf'));
    const output = await readFile(testInfo.outputPath('edited-background.pdf'));
    const text = await pdfText(page, output.toString('base64'));
    expect(text).toContain('REVISED-HEADING');
    expect(text).not.toContain('IT-SUPPORT-ORIGINAL');
    expect(text).toContain('Nested form text');
    expect((await PDFDocument.load(output)).getPageCount()).toBe(3);
    await expect(page.getByRole('alert')).toHaveCount(0);
    const editedImage = await page.getByRole('img', { name: 'ตัวอย่าง PDF จาก pdfme หน้า 1', exact: true }).getAttribute('src');
    await writeFile(testInfo.outputPath(`edited-form-${width}.png`), Buffer.from(editedImage!.split(',')[1], 'base64'));
  });
}

test('keeps the original template when no background text can be extracted', async ({ page }) => {
  test.setTimeout(90_000);
  const original = await backgroundTemplate(true);
  const fixture = await install(page, original);
  await page.getByRole('button', { name: 'แปลงพื้นหลังให้แก้ข้อความได้', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('ไม่พบข้อความที่แยกได้', { timeout: 30_000 });
  await expect(page.getByRole('dialog', { name: 'ตรวจแม่แบบที่แก้ข้อความได้', exact: true })).toHaveCount(0);
  expect(fixture.writes()).toBe(0);
  await page.getByRole('button', { name: 'บันทึกรูปแบบ PDF', exact: true }).click();
  await expect(page.getByText('บันทึกรูปแบบ PDF แล้ว', { exact: true })).toBeVisible();
  expect(fixture.current()).toEqual(original);
});
