import { expect } from '@playwright/test';
import { test } from './fixtures';
import { readFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import { installTicketUxFixture } from './helpers/ticketUxFixture';

const template = {
  id: 'template-1', template_code: 'IT-ERP-ISSUE', name: 'ใบรายงานการแจ้งซ่อม',
  category: 'IT Support', module_key: 'ticket', status: 'Published', current_version: 2,
  field_schema: [], content_html: '<h1>ใบรายงานการแจ้งซ่อม</h1><p>{{ticket_no}}</p>',
  page_settings: {}, updated_at: '2026-10-22T03:00:00Z',
};

for (const width of [390, 1440]) {
  test.describe(`Ticket form UX at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });
    test.beforeEach(async ({ page }) => {
      await installTicketUxFixture(page);
      await page.route('**/api/v1/auth/me', async (route) => route.fulfill({ json: { success: true, data: {
        profile: { id: 'staff-1', full_name: 'เจ้าหน้าที่ IT', status: 'active' }, roles: [],
        permissions: ['ticket.view', 'ticket.update', 'ticket.view_all', 'form.view', 'form.manage', 'form.export'],
      } } }));
      await page.route('**/api/v1/forms/**', async (route) => {
        const path = new URL(route.request().url()).pathname;
        const data = path.endsWith('/templates') ? [template] : path.endsWith('/references') ? { tickets: [], vendors: [] } : [];
        await route.fulfill({ json: { success: true, data } });
      });
      await page.route('**/api/v1/tickets/ticket-1/form-document', async (route) => route.fulfill({ json: { success: true, data: {
        ticketId: 'ticket-1', ticketNo: 'TCK-001', ticketStatus: 'กำลังดำเนินการ',
        template: { id: 'template-1', code: 'IT-ERP-ISSUE', name: template.name, version: 2, source: 'template', updatedAt: template.updated_at },
        issueForm: null, pageSettings: { size: 'A4', orientation: 'portrait', marginMm: 20 },
        contentHtml: '<h1>ใบรายงานการแจ้งซ่อม</h1><p>TCK-001 · ผู้แจ้ง สมชาย</p><h2>อาการที่แจ้ง</h2><p>เครื่องพิมพ์ไม่ทำงาน</p>',
        checkmarks: [], textValues: {}, canEditCheckmarks: false, canEditContent: true, isCustomized: false,
        flow: [1, 2, 3, 4, 5].map((section) => ({ section, title: `ส่วนที่ ${section}`, state: section < 3 ? 'complete' : 'not_required', detail: section < 3 ? 'ข้อมูลจาก Ticket' : 'ไม่เกี่ยวข้องกับงานนี้' })),
      } } }));
    });

    test('separates field, print, governance and version editing', async ({ page }, testInfo) => {
      await page.goto('/forms?template=template-1');
      await expect(page.getByTestId('field-schema-builder')).toBeVisible();
      await page.getByRole('button', { name: 'การตรวจรับและเลขเอกสาร', exact: true }).click();
      await expect(page.getByTestId('template-governance-panel')).toBeVisible();
      await page.getByRole('button', { name: 'ประวัติเวอร์ชัน', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Compare Version' })).toBeVisible();
      await page.getByRole('button', { name: 'รูปแบบพิมพ์', exact: true }).click();
      await expect(page.getByRole('button', { name: 'เพิ่มข้อความ', exact: true })).toBeEnabled({ timeout: 60_000 });
      const size = await page.evaluate(() => ({ width: document.documentElement.clientWidth, content: document.documentElement.scrollWidth }));
      expect(size.content).toBeLessThanOrEqual(size.width);
      await page.screenshot({ path: testInfo.outputPath(`ticket-template-${width}.png`), fullPage: true });
    });

    test('previews a report from the Ticket and explains its source', async ({ page }, testInfo) => {
      await page.goto('/tickets/ticket-1/form');
      await expect(page.getByText('รายงานเชื่อมกับข้อมูล Ticket อัตโนมัติ')).toBeVisible();
      await expect(page.getByTestId('ticket-form-page')).toContainText('TCK-001');
      await expect(page.getByRole('button', { name: 'พิมพ์ / บันทึก PDF', exact: true })).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath(`ticket-report-${width}.png`), fullPage: true });
    });

    test('opens pdfme and downloads the same PDF shown in its preview', async ({ page }, testInfo) => {
      await page.goto('/tickets/ticket-1/form');
      await page.getByRole('button', { name: 'ทดลอง pdfme', exact: true }).click();
      const previewButton = page.getByRole('button', { name: 'ดูตัวอย่าง PDF', exact: true });
      await expect(previewButton).toBeEnabled({ timeout: 60_000 });
      await page.screenshot({ path: testInfo.outputPath(`pdfme-designer-${width}.png`), fullPage: true });
      await previewButton.click();
      await expect(page.getByRole('img', { name: 'ตัวอย่าง PDF จาก pdfme หน้า 1', exact: true })).toBeVisible({ timeout: 30_000 });
      const downloadPromise = page.waitForEvent('download');
      await page.getByRole('link', { name: 'ดาวน์โหลด PDF ตัวอย่าง', exact: true }).click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toBe('TCK-001-preview.pdf');
      await download.saveAs(testInfo.outputPath('ticket-pdfme-trial.pdf'));
      const pdf = await PDFDocument.load(await readFile(testInfo.outputPath('ticket-pdfme-trial.pdf')));
      expect(pdf.getPageCount()).toBeGreaterThan(0);
      await expect(page.getByRole('alert')).toHaveCount(0);
      await page.screenshot({ path: testInfo.outputPath(`pdfme-trial-${width}.png`), fullPage: true });
    });

    test('saves a module master pdfme layout and reopens it after reload', async ({ page }, testInfo) => {
      let stored = { ...template, module_key: 'ticket', page_settings: {} as Record<string, unknown> };
      await page.route('**/api/v1/forms/templates', async (route) => route.fulfill({ json: { success: true, data: [stored] } }));
      await page.route('**/api/v1/forms/templates/template-1', async (route) => {
        const body = route.request().postDataJSON();
        stored = { ...stored, ...(body.moduleKey ? { module_key: body.moduleKey } : {}), ...(body.pageSettings ? { page_settings: body.pageSettings } : {}) };
        await route.fulfill({ json: { success: true, data: stored } });
      });
      await page.goto('/forms?template=template-1');
      await page.getByRole('combobox', { name: 'ใช้เป็นแบบฟอร์มของโมดูล', exact: true }).selectOption('incident');
      await page.getByRole('button', { name: 'รูปแบบพิมพ์', exact: true }).click();
      const save = page.getByRole('button', { name: 'บันทึกรูปแบบ PDF', exact: true });
      await expect(save).toBeEnabled({ timeout: 60_000 });
      const png = await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 80; canvas.height = 40;
        const context = canvas.getContext('2d')!;
        context.fillStyle = '#d02688'; context.fillRect(0, 0, 80, 40);
        return canvas.toDataURL('image/png').split(',')[1];
      });
      await page.getByLabel('เลือกรูปภาพสำหรับแบบฟอร์ม', { exact: true }).setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
      await expect(page.getByText('เพิ่มรูปภาพแล้ว ลากรูปไปยังตำแหน่งที่ต้องการได้', { exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'เพิ่มตาราง', exact: true }).click();
      await expect(page.getByText('เพิ่มตารางแล้ว เลือกตารางเพื่อแก้หัวตาราง แถว และคอลัมน์', { exact: true })).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath(`pdfme-elements-${width}.png`), fullPage: true });
      await save.click();
      await expect(page.getByText('บันทึกรูปแบบ PDF แล้ว', { exact: true })).toBeVisible();
      expect(stored.module_key).toBe('incident');
      expect(stored.page_settings.pdfmeTemplate).toBeTruthy();
      const schemas = (stored.page_settings.pdfmeTemplate as { schemas: Array<Array<{ type: string }>> }).schemas.flat();
      expect(schemas.some((schema) => schema.type === 'image')).toBe(true);
      expect(schemas.some((schema) => schema.type === 'table')).toBe(true);
      await page.reload();
      await page.getByLabel('ขอบเขตแบบฟอร์ม').selectOption('incident');
      await page.getByRole('button', { name: 'เปิดใน Editor', exact: true }).click();
      await page.getByRole('button', { name: 'รูปแบบพิมพ์', exact: true }).click();
      await expect(page.getByRole('button', { name: 'ดูตัวอย่าง PDF', exact: true })).toBeEnabled({ timeout: 60_000 });
      await page.getByRole('button', { name: 'ดูตัวอย่าง PDF', exact: true }).click();
      await expect(page.getByRole('img', { name: 'ตัวอย่าง PDF จาก pdfme หน้า 1', exact: true })).toBeVisible({ timeout: 30_000 });
      await page.screenshot({ path: testInfo.outputPath(`pdfme-master-${width}.png`), fullPage: true });
    });

    test('opens a saved Base64 PDF background and imports its JSON without URL errors', async ({ page }, testInfo) => {
      const background = await PDFDocument.create();
      background.addPage([595.28, 841.89]).drawText('Legacy PDF background', { x: 40, y: 760, size: 16 });
      const basePdf = await background.saveAsBase64();
      const layout = { basePdf, schemas: [[{
        name: 'document_no', type: 'text', position: { x: 15, y: 40 }, width: 100, height: 12,
        fontName: 'Sarabun', fontSize: 16, content: 'เลขที่เอกสาร',
      }]] };
      await page.route('**/api/v1/forms/templates', async (route) => route.fulfill({ json: { success: true, data: [
        { ...template, page_settings: { pdfmeTemplate: layout } },
      ] } }));
      await page.goto('/forms?template=template-1');
      await page.getByRole('button', { name: 'รูปแบบพิมพ์', exact: true }).click();
      const designer = page.getByTestId('pdfme-designer');
      const previewButton = page.getByRole('button', { name: 'ดูตัวอย่าง PDF', exact: true });
      await expect(previewButton).toBeEnabled({ timeout: 60_000 });
      await expect(designer.getByText('เลขที่เอกสาร', { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(designer).not.toContainText('Invalid or unsafe URL');
      await expect(page.getByRole('note')).toContainText('เอกสารนี้ใช้ PDF เป็นพื้นหลัง');
      await page.getByRole('button', { name: 'แก้ไขข้อความ', exact: true }).click();
      const textPicker = page.getByRole('dialog', { name: 'เลือกข้อความที่ต้องการแก้ไข', exact: true });
      await expect(textPicker.getByRole('button', { name: 'แก้ไข เลขที่เอกสาร หน้า 1', exact: true })).toBeVisible();
      await expect(textPicker).toContainText('ข้อความเดิมใน PDF พื้นหลังไม่อยู่ในรายการ');
      await page.keyboard.press('Escape');
      await expect(textPicker).toHaveCount(0);

      await page.getByText('นำเข้า / ส่งออก / กระดาษ', { exact: true }).click();
      await page.getByLabel('นำเข้าแม่แบบ JSON', { exact: true }).setInputFiles({
        name: 'legacy-template.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(layout)),
      });
      await expect(page.getByText('นำเข้าแม่แบบแล้ว กรุณาบันทึกเพื่อเก็บไว้ในระบบ', { exact: true })).toBeVisible();
      const downloadPromise = page.waitForEvent('download');
      await page.getByRole('button', { name: 'ส่งออกแม่แบบ JSON', exact: true }).click();
      const download = await downloadPromise;
      await download.saveAs(testInfo.outputPath('normalized-pdf-template.json'));
      const exported = JSON.parse(await readFile(testInfo.outputPath('normalized-pdf-template.json'), 'utf8'));
      expect(exported.basePdf).toBe(`data:application/pdf;base64,${basePdf}`);
      await previewButton.click();
      await expect(page.getByRole('img', { name: 'ตัวอย่าง PDF จาก pdfme หน้า 1', exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole('alert')).toHaveCount(0);
      await page.screenshot({ path: testInfo.outputPath(`pdfme-base64-${width}.png`), fullPage: true });
    });

    test('imports a PDF background, binds data and exports a reusable JSON master', async ({ page }, testInfo) => {
      await page.goto('/forms?template=template-1');
      await page.getByRole('button', { name: 'รูปแบบพิมพ์', exact: true }).click();
      await expect(page.getByRole('button', { name: 'ดูตัวอย่าง PDF', exact: true })).toBeEnabled({ timeout: 60_000 });
      await page.getByText('นำเข้า / ส่งออก / กระดาษ', { exact: true }).click();
      const background = await PDFDocument.create();
      background.addPage([595.28, 841.89]).drawText('Original PDF background', { x: 40, y: 760, size: 16 });
      await page.getByLabel('เลือก PDF พื้นหลัง', { exact: true }).setInputFiles({ name: 'original.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await background.save()) });
      await expect(page.getByText('นำเข้า PDF พื้นหลังแล้ว เพิ่มช่องข้อมูลทับตำแหน่งที่ต้องการได้', { exact: true })).toBeVisible();
      await page.getByRole('combobox', { name: 'ช่องข้อมูลที่ต้องการผูก', exact: true }).selectOption('title');
      await page.getByRole('button', { name: 'เพิ่มช่องจากข้อมูล', exact: true }).click();
      await expect(page.getByText('เพิ่มช่องข้อมูล title แล้ว', { exact: true })).toBeVisible();
      const downloadPromise = page.waitForEvent('download');
      await page.getByRole('button', { name: 'ส่งออกแม่แบบ JSON', exact: true }).click();
      const download = await downloadPromise;
      await download.saveAs(testInfo.outputPath('pdf-master.json'));
      const json = JSON.parse(await readFile(testInfo.outputPath('pdf-master.json'), 'utf8'));
      expect(typeof json.basePdf).toBe('string');
      expect(json.schemas.flat().some((field: { dataKey?: string }) => field.dataKey === 'title')).toBe(true);
      await page.getByRole('button', { name: 'ดูตัวอย่าง PDF', exact: true }).click();
      await expect(page.getByRole('img', { name: 'ตัวอย่าง PDF จาก pdfme หน้า 1', exact: true })).toBeVisible({ timeout: 30_000 });
      await page.screenshot({ path: testInfo.outputPath(`pdfme-background-${width}.png`), fullPage: true });
    });

    test('shows and downloads the API generated PDF on a Ticket', async ({ page }, testInfo) => {
      const pdf = await PDFDocument.create(); pdf.addPage().drawText('TCK-001 canonical PDF');
      const pdfBase64 = await pdf.saveAsBase64();
      await page.route('**/api/v1/tickets/ticket-1/form-document', async (route) => route.fulfill({ json: { success: true, data: {
        ticketId: 'ticket-1', ticketNo: 'TCK-001', ticketStatus: 'กำลังดำเนินการ',
        template: { id: 'template-1', code: 'IT-ERP-ISSUE', name: template.name, version: 2, source: 'template' },
        pageSettings: { pdfmeTemplate: { basePdf: { width: 210, height: 297, padding: [15,15,15,15] }, schemas: [[]] } }, contentHtml: '<p>Ticket</p>',
        flow: [], checkmarks: [], textValues: {}, canEditCheckmarks: false, canEditContent: false, isCustomized: false,
      } } }));
      await page.route('**/api/v1/tickets/ticket-1/form-document/pdf', async (route) => route.fulfill({ json: { success: true, data: { filename: 'TCK-001.pdf', pdfBase64 } } }));
      await page.goto('/tickets/ticket-1/form');
      await expect(page.getByRole('img', { name: 'เอกสาร PDF หน้า 1', exact: true })).toBeVisible({ timeout: 30_000 });
      const downloadPromise = page.waitForEvent('download');
      await page.getByRole('link', { name: 'ดาวน์โหลด PDF', exact: true }).click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toBe('TCK-001.pdf');
      await download.saveAs(testInfo.outputPath('canonical-ticket.pdf'));
      expect((await readFile(testInfo.outputPath('canonical-ticket.pdf'))).toString('base64')).toBe(pdfBase64);
    });
  });
}
