import { expect } from '@playwright/test';
import { test } from './fixtures';
import { readFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import { installTicketUxFixture } from './helpers/ticketUxFixture';

for (const width of [390, 1440]) {
  test(`edits and reopens a formatted PDF layout at ${width}px`, async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 900 });
    await installTicketUxFixture(page);
    let stored = {
      id: 'template-1', template_code: 'IT-ERP-ISSUE', name: 'แบบฟอร์มแจ้งซ่อม', category: 'IT Support', module_key: 'ticket',
      status: 'Published', current_version: 2, field_schema: [], content_html: '<h1 style="text-align:center">แบบฟอร์มแจ้งซ่อม</h1><p>ผู้แจ้ง {{requester_name}}</p><p>□ งาน IT Support ☑ ระบบ ERP</p>',
      page_settings: {} as Record<string, unknown>, updated_at: '2026-11-19T03:00:00Z',
    };
    await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: { success: true, data: { profile: { id: 'staff-1', full_name: 'เจ้าหน้าที่ IT', status: 'active' }, roles: [], permissions: ['ticket.view', 'form.view', 'form.manage', 'form.export'] } } }));
    await page.route('**/api/v1/forms/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (route.request().method() === 'PATCH') {
        const payload = route.request().postDataJSON();
        stored = { ...stored, page_settings: payload.pageSettings ?? stored.page_settings };
        await route.fulfill({ json: { success: true, data: stored } }); return;
      }
      const data = path.endsWith('/templates') ? [stored] : path.endsWith('/references') ? { tickets: [], vendors: [] } : [];
      await route.fulfill({ json: { success: true, data } });
    });
    await page.goto('/forms?template=template-1');
    await page.getByRole('button', { name: 'รูปแบบพิมพ์', exact: true }).click();
    await expect(page.getByRole('button', { name: 'เพิ่มข้อความ', exact: true })).toBeEnabled({ timeout: 60_000 });
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('button', { name: 'ออกแบบ', exact: true }).click();
    await expect(page.getByRole('button', { name: 'ออกแบบ', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('อยู่ในโหมดออกแบบแล้ว', { exact: false })).toBeVisible();
    await page.getByRole('button', { name: 'แก้ไขข้อความ', exact: true }).click();
    const picker = page.getByRole('dialog', { name: 'เลือกข้อความที่ต้องการแก้ไข', exact: true });
    await expect(picker).toBeVisible();
    await picker.screenshot({ path: testInfo.outputPath(`text-picker-${width}.png`), animations: 'disabled' });
    await picker.getByRole('button', { name: 'แก้ไข แบบฟอร์มแจ้งซ่อม หน้า 1', exact: true }).click();
    const headingDialog = page.getByRole('dialog', { name: 'แก้ไขข้อความและรายการ', exact: true });
    await expect(headingDialog.getByRole('textbox', { name: 'เนื้อหาข้อความ PDF' })).toHaveText('แบบฟอร์มแจ้งซ่อม');
    await headingDialog.getByRole('button', { name: 'ยกเลิก', exact: true }).click();
    await page.getByRole('button', { name: 'เพิ่มข้อความ', exact: true }).click();
    const designer = page.getByTestId('pdfme-designer');
    await designer.getByText('พิมพ์ข้อความที่นี่', { exact: true }).click();
    await page.getByRole('button', { name: 'แก้ไขข้อความ', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'แก้ไขข้อความและรายการ', exact: true });
    const editor = dialog.getByRole('textbox', { name: 'เนื้อหาข้อความ PDF' });
    await expect(editor).toBeVisible();
    await editor.fill('หัวข้อแจ้งซ่อม\nรายละเอียด {{requester_name}}');
    await editor.evaluate((element) => {
      const selection = window.getSelection()!;
      const range = document.createRange();
      range.setStart(element.firstChild!, 0); range.setEnd(element.firstChild!, 'หัวข้อแจ้งซ่อม'.length);
      selection.removeAllRanges(); selection.addRange(range);
      element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    await dialog.getByRole('button', { name: 'ตัวหนา', exact: true }).click();
    await dialog.getByLabel('ขนาดอักษร PDF', { exact: true }).selectOption('18');
    await dialog.getByRole('button', { name: 'กึ่งกลาง', exact: true }).click();
    await page.screenshot({ path: testInfo.outputPath(`unified-text-${width}.png`), fullPage: true });
    await dialog.getByRole('button', { name: 'นำข้อความไปใช้', exact: true }).click();
    await expect(dialog).toHaveCount(0);

    await page.getByRole('button', { name: 'เพิ่มรายการ', exact: true }).click();
    await designer.getByText('รายการที่ 1', { exact: true }).dblclick();
    const listDialog = page.getByRole('dialog', { name: 'แก้ไขข้อความและรายการ', exact: true });
    const listEditor = listDialog.getByRole('textbox', { name: 'เนื้อหาข้อความ PDF' });
    await listEditor.fill('ตรวจสอบอุปกรณ์\nแก้ไขปัญหา');
    await listDialog.getByLabel('ชนิดข้อความ PDF', { exact: true }).selectOption('ordered');
    await listEditor.evaluate((element) => {
      const selection = window.getSelection()!;
      const range = document.createRange(); range.selectNodeContents(element.querySelectorAll('li')[1]); range.collapse(true);
      selection.removeAllRanges(); selection.addRange(range);
      element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    await listDialog.getByRole('button', { name: 'เพิ่มระดับรายการ', exact: true }).click();
    await listDialog.getByRole('button', { name: 'นำข้อความไปใช้', exact: true }).click();
    await page.getByRole('button', { name: 'บันทึกรูปแบบ PDF', exact: true }).click();
    await expect(page.getByText('บันทึกรูปแบบ PDF แล้ว', { exact: true })).toBeVisible();
    type Block = { type: string; content: string; width: number; fontSize?: number; alignment?: string; listStyle?: string };
    const blocks = (stored.page_settings.pdfmeTemplate as { schemas: Block[][] }).schemas.flat();
    expect(blocks.find((block) => block.content.includes('**หัวข้อแจ้งซ่อม**'))).toMatchObject({ type: 'text', width: 120, fontSize: 18, alignment: 'center', content: '**หัวข้อแจ้งซ่อม**\nรายละเอียด {{requester_name}}' });
    expect(blocks.find((block) => block.type === 'list')).toMatchObject({ width: 120, listStyle: 'ordered', content: '["ตรวจสอบอุปกรณ์","\\tแก้ไขปัญหา"]' });
    expect(stored.content_html).toContain('<h1');
    const pageSize = await page.evaluate(() => ({ width: document.documentElement.clientWidth, content: document.documentElement.scrollWidth }));
    expect(pageSize.content).toBeLessThanOrEqual(pageSize.width);
    await page.screenshot({ path: testInfo.outputPath(`unified-layout-${width}.png`), fullPage: true });

    await page.reload();
    await page.getByRole('button', { name: 'เปิดใน Editor', exact: true }).click();
    await page.getByRole('button', { name: 'รูปแบบพิมพ์', exact: true }).click();
    await expect(page.getByRole('button', { name: 'ดูตัวอย่าง PDF', exact: true })).toBeEnabled({ timeout: 60_000 });
    await page.getByRole('button', { name: 'ดูตัวอย่าง PDF', exact: true }).click();
    await expect(page.getByRole('img', { name: 'ตัวอย่าง PDF จาก pdfme หน้า 1', exact: true })).toBeVisible({ timeout: 30_000 });
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('link', { name: 'ดาวน์โหลด PDF ตัวอย่าง', exact: true }).click();
    const downloaded = await downloadPromise;
    await downloaded.saveAs(testInfo.outputPath('unified-form.pdf'));
    const pdf = await PDFDocument.load(await readFile(testInfo.outputPath('unified-form.pdf')));
    expect(pdf.getPageCount()).toBeGreaterThan(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath(`unified-preview-${width}.png`), fullPage: true });
    await page.getByRole('button', { name: 'ออกแบบ', exact: true }).click();
    await expect(designer).toBeVisible();
    await expect(page.getByRole('button', { name: 'ออกแบบ', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'แก้ไขข้อความ', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'เลือกข้อความที่ต้องการแก้ไข', exact: true })).toBeVisible();
  });
}
