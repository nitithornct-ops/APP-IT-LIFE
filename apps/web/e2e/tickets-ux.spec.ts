import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';
import { installTicketUxFixture, ticket } from './helpers/ticketUxFixture';

test('100 percent uses a smaller baseline and retains a saved font preference', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/tickets');
  const fontSize = page.getByRole('status', { name: 'ขนาดตัวอักษรปัจจุบัน' });
  await expect(fontSize).toHaveText('100%');
  await expect(page.locator('html')).toHaveCSS('font-size', '14.4px');
  await page.getByRole('button', { name: 'เพิ่มขนาดตัวอักษร', exact: true }).click();
  await expect(fontSize).toHaveText('110%');
  await page.reload();
  await expect(fontSize).toHaveText('110%');
  await page.getByRole('button', { name: 'ลดขนาดตัวอักษร', exact: true }).click();
  await expect(fontSize).toHaveText('100%');
  await expect(page.locator('html')).toHaveCSS('font-size', '14.4px');
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'ลดขนาดตัวอักษร', exact: true }).click();
  await expect(fontSize).toHaveText('85%');
  await expect(page.getByRole('button', { name: 'ลดขนาดตัวอักษร', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'เพิ่มขนาดตัวอักษร', exact: true }).click();
  await expect(fontSize).toHaveText('90%');
});

for (const width of [390, 1440]) {
  test(`Ticket secondary actions do not resize the row at ${width}px and keep confirmations usable`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/tickets');
    const row = page.locator(`tr[data-row-id='${ticket.id}']`);
    const trigger = row.getByRole('button', { name: `เพิ่มเติม ${ticket.ticket_no}`, exact: true });
    await trigger.scrollIntoViewIfNeeded();
    const before = await row.boundingBox();
    await trigger.click();
    const panel = page.getByRole('group', { name: `เพิ่มเติมสำหรับ ${ticket.ticket_no}`, exact: true });
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('link', { name: `รายละเอียด ${ticket.ticket_no}`, exact: true })).toBeFocused();
    const after = await row.boundingBox();
    expect(after?.width).toBe(before?.width);
    expect(after?.height).toBe(before?.height);
    const bounds = await panel.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await page.getByRole('heading', { name: 'แจ้งซ่อม / Help Desk', exact: true }).click();
    await expect(panel).toBeHidden();
    await trigger.click();
    await panel.getByRole('button', { name: `ยกเลิก ${ticket.ticket_no}`, exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'ยืนยันยกเลิก', exact: true })).toBeDisabled();
    await dialog.getByRole('button', { name: 'ไม่ใช่ตอนนี้', exact: true }).click();
    await expect(trigger).toBeFocused();
  });
}

async function expectPageFits(page: Page) {
  const size = await page.evaluate(() => ({ width: document.documentElement.clientWidth, content: document.documentElement.scrollWidth }));
  expect(size.content).toBeLessThanOrEqual(size.width);
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await installTicketUxFixture(page);
});

test('global queue cards clear personal scope and unrelated list filters', async ({ page }) => {
  await page.goto('/tickets?scope=assigned&assigneeId=staff-1&priority=สูง&categoryId=old-category&search=printer');
  await page.getByLabel('เลือกคิวงาน').getByRole('button', { name: /^รอรับเรื่อง:/ }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('scope')).toBe('all');
  const params = new URL(page.url()).searchParams;
  expect(params.get('status')).toBe('ใหม่');
  for (const key of ['assigneeId', 'mine', 'priority', 'categoryId', 'search']) expect(params.has(key)).toBe(false);
  await expect(page.getByRole('button', { name: 'รายการทั้งหมด', exact: true })).toHaveAttribute('class', /bg-primary/);
});

for (const width of [390, 768, 1440, 1920]) {
  test.describe(`ticket UX at ${width}px`, () => {
    test.use({ viewport: { width, height: width === 1920 ? 1080 : 900 } });

    test('keeps list data readable and returns to the same filters and page', async ({ page }, testInfo) => {
      await page.goto('/tickets?status=ใหม่&page=2&sort=due_at&order=asc');
      await expect(page.getByRole('link', { name: ticket.title, exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'รายการที่ฉันแจ้ง', exact: true })).toBeVisible();
      await expect(page.getByLabel('เลือกคิวงาน').getByRole('button')).toHaveCount(4);
      await expectPageFits(page);
      if (width >= 1280) {
        const status = page.locator('td[data-label="สถานะ/SLA"]').first().getByText('กำลังดำเนินการ', { exact: true });
        const text = await status.evaluate(element => {
          const range = document.createRange();
          range.selectNodeContents(element);
          return { height: range.getBoundingClientRect().height, lineHeight: parseFloat(getComputedStyle(element).lineHeight) };
        });
        expect(text.height).toBeLessThanOrEqual(text.lineHeight + 1);
      }
      // Clicking ordinary data must not open an unexpected preview.
      await page.locator('td[data-label="ผู้แจ้ง"]').first().click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page).toHaveURL(/\/tickets\?/);
      await page.screenshot({ path: testInfo.outputPath(`ticket-list-${width}.png`), fullPage: true });

      await page.getByRole('link', { name: ticket.title, exact: true }).click();
      await expect(page.getByRole('heading', { name: ticket.title, exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: ticket.title, exact: true })).toBeInViewport();
      await expect(page.getByRole('dialog')).toBeVisible();
      const detailDialog = page.getByRole('dialog');
      await expect(detailDialog.getByRole('link', { name: 'กลับไปรายการ', exact: true })).toHaveCount(0);
      const progress = detailDialog.getByRole('region', { name: 'ความคืบหน้าการแจ้งซ่อม' });
      const steps = progress.getByRole('list');
      if (width < 640) {
        const toggle = progress.getByRole('button', { name: /ดูทุกขั้นตอน/ });
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await expect(steps).toBeHidden();
        await toggle.focus();
        await page.keyboard.press('Enter');
        await expect(progress.getByRole('button')).toHaveAttribute('aria-expanded', 'true');
        await expect(steps.getByRole('listitem')).toHaveCount(5);
        await expect(steps.locator('[aria-current="step"]')).toHaveText('3. กำลังแก้ไข');
        await page.keyboard.press('Enter');
        await expect(steps).toBeHidden();
      } else {
        await expect(steps).toBeVisible();
        await expect(progress.getByRole('button')).toBeHidden();
      }
      expect((await detailDialog.boundingBox())!.width).toBeLessThanOrEqual(Math.min(1088, width - 24));
      const layout = detailDialog.locator('.detail-layout');
      const main = (await layout.locator('.detail-layout-main').boundingBox())!;
      const aside = (await layout.locator('.detail-layout-aside').boundingBox())!;
      if (width >= 1440) expect(main.x + main.width).toBeLessThanOrEqual(aside.x);
      else expect(aside.y + aside.height).toBeLessThanOrEqual(main.y);
      await expect(page.getByRole('heading', { name: 'แจ้งซ่อม / Help Desk', exact: true })).toBeAttached();
      await expect(page.getByTestId('ticket-work-panel')).toBeVisible();
      await expectPageFits(page);
      await page.screenshot({ path: testInfo.outputPath(`ticket-detail-${width}.png`) });
      await detailDialog.getByRole('button', { name: 'ปิดหน้าต่าง', exact: true }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      const url = new URL(page.url());
      expect(url.pathname).toBe('/tickets');
      expect(url.searchParams.get('status')).toBe('ใหม่');
      expect(url.searchParams.get('page')).toBe('2');
      expect(url.searchParams.get('sort')).toBe('due_at');
      await expect(page.getByLabel('กรองตามสถานะ')).toHaveValue('ใหม่');
      await page.getByRole('link', { name: 'เปิดรายละเอียด', exact: true }).first().click();
      await expect(page.getByRole('heading', { name: ticket.title, exact: true })).toBeInViewport();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect.poll(() => new URL(page.url()).searchParams.get('page')).toBe('2');
    });

    test('keeps submit reachable, focuses the problem and validates without losing input', async ({ page }, testInfo) => {
      await page.goto('/tickets');
      const open = page.getByRole('button', { name: 'แจ้งซ่อมใหม่', exact: true });
      await open.click();
      const dialog = page.getByRole('dialog', { name: 'เปิด Ticket แจ้งซ่อม' });
      const title = dialog.getByLabel(/หัวข้อปัญหา/);
      const submit = dialog.getByRole('button', { name: 'เปิด Ticket', exact: true });
      await expect(title).toBeFocused();
      await expect(submit).toBeInViewport();
      expect((await submit.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expectPageFits(page);
      await page.screenshot({ path: testInfo.outputPath(`ticket-create-${width}.png`) });
      await submit.click();
      await expect(title).toHaveAttribute('aria-invalid', 'true');
      await title.fill('เครื่องพิมพ์ไม่ทำงาน');
      await page.keyboard.press('Escape');
      await expect(page.getByRole('alertdialog')).toBeVisible();
      await page.getByRole('button', { name: 'กลับไปแก้ไข' }).click();
      await expect(title).toHaveValue('เครื่องพิมพ์ไม่ทำงาน');
      await dialog.getByLabel(/ประเภทงานที่ขอรับบริการ/).selectOption('11111111-1111-4111-8111-111111111111');
      await dialog.getByLabel(/รายละเอียดปัญหา/).fill('ลองเชื่อมต่อใหม่แล้วแต่ยังพิมพ์ไม่ได้');
      await submit.click();
      await expect(dialog).toHaveCount(0);
      await expect(open).toBeFocused();
    });
  });
}

test('full page ticket details keep list navigation and mobile progress controls', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/tickets?status=ใหม่&page=2');
  await page.getByRole('link', { name: ticket.title, exact: true }).click();
  await page.getByRole('link', { name: 'เปิดเต็มหน้า', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: ticket.title, exact: true })).toBeVisible();
  await page.getByRole('button', { name: /ดูทุกขั้นตอน/ }).click();
  await expect(page.getByRole('region', { name: 'ความคืบหน้าการแจ้งซ่อม' }).getByRole('list')).toBeVisible();
  await page.getByRole('link', { name: 'กลับไปรายการ', exact: true }).click();
  expect(new URL(page.url()).searchParams.get('page')).toBe('2');
  expect(new URL(page.url()).searchParams.get('status')).toBe('ใหม่');
});
