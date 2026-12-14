import type { Schema, Template } from '@pdfme/common';
import { pdfmeDocumentInputs } from '@itlife/shared';

/** Find an unoccupied area; never cover existing form content when inserting an element. */
export function insertPdfmeSchema(template: Template, schema: Schema, preferredPage: number): { template: Template; page: number; name: string } {
  const importedSize = (template as Template & { pageSizes?: Array<{ width: number; height: number }> }).pageSizes?.[preferredPage];
  const base = typeof template.basePdf === 'object' && 'width' in template.basePdf ? template.basePdf : { width: importedSize?.width ?? 210, height: importedSize?.height ?? 297, padding: [10, 10, 10, 10] };
  const [top, right, bottom, left] = base.padding;
  const width = Math.min(schema.width, base.width - left - right);
  const height = Math.min(schema.height, base.height - top - bottom);
  const names = new Set(template.schemas.flat().map((field) => field.name));
  let suffix = 1;
  while (names.has(`${schema.type}_${suffix}`)) suffix += 1;
  const name = `${schema.type}_${suffix}`;
  const pages = template.schemas.map((page) => [...page]);
  const availablePages = [preferredPage, ...pages.map((_, index) => index).filter((index) => index !== preferredPage)];
  for (const page of typeof template.basePdf === 'string' ? availablePages : [...availablePages, pages.length]) {
    if (page >= 20) throw new Error('แม่แบบรองรับไม่เกิน 20 หน้า กรุณาจัดพื้นที่ในหน้าเดิมก่อนเพิ่ม');
    const fields = pages[page] ?? [];
    const xs = [left, ...fields.map((field) => field.position.x + field.width + 4)].sort((a, b) => a - b);
    const ys = [top, ...fields.map((field) => field.position.y + field.height + 4)].sort((a, b) => a - b);
    for (const y of ys) for (const x of xs) {
      if (x + width > base.width - right || y + height > base.height - bottom) continue;
      if (fields.some((field) => x < field.position.x + field.width + 2 && x + width + 2 > field.position.x && y < field.position.y + field.height + 2 && y + height + 2 > field.position.y)) continue;
      pages[page] = [...fields, { ...schema, name, width, height, position: { x, y }, readOnly: schema.readOnly ?? true }];
      return { template: { ...template, schemas: pages }, page, name };
    }
  }
  throw new Error('ไม่มีพื้นที่สำหรับองค์ประกอบนี้');
}

export function createPdfmeMasterTemplate(title: string): Template {
  const field = (name: string, y: number, height: number, content: string) => ({
    name, type: 'text', position: { x: 15, y }, width: 180, height,
    fontName: 'Sarabun', fontSize: 16, lineHeight: 1.3, overflow: 'expand', content,
  });
  return {
    basePdf: { width: 210, height: 297, padding: [15, 15, 15, 15] },
    schemas: [[
      { ...field('heading', 15, 12, title), readOnly: true, fontSize: 22 },
      field('document_no', 32, 10, 'เลขที่เอกสาร'),
      field('title', 47, 14, 'ชื่อเรื่อง'),
      field('content', 66, 200, 'รายละเอียดเอกสาร'),
    ]],
  };
}

/** Supply only named dynamic fields; retain designer examples for unmapped fields. */
export function pdfmeInputs(template: Template, values: Record<string, unknown>): Record<string, string> {
  return pdfmeDocumentInputs(template, values);
}

/** Text-only trial: preserve block/cell boundaries without importing executable HTML. */
export function ticketTextForPdfme(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, img').forEach((node) => node.remove());
  doc.querySelectorAll('br').forEach((node) => node.replaceWith('\n'));
  doc.querySelectorAll('td, th').forEach((node) => node.append(' | '));
  doc.querySelectorAll('p, div, h1, h2, h3, tr, li').forEach((node) => node.append('\n'));
  return (doc.body.textContent ?? '').replace(/[\t ]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function createPdfmeTicketTemplate(ticketNo: string, html: string): Template {
  return {
    basePdf: { width: 210, height: 297, padding: [15, 15, 15, 15] },
    schemas: [[{
      name: 'ticket_text', type: 'text', position: { x: 15, y: 15 },
      width: 180, height: 260, fontName: 'Sarabun', fontSize: 16,
      lineHeight: 1.3, overflow: 'expand', readOnly: true,
      content: `${ticketNo}\n\n${ticketTextForPdfme(html)}`,
    }]],
  };
}
