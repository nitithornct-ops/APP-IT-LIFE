import { describe, expect, it } from 'vitest';
import { createPdfmeMasterTemplate, insertPdfmeSchema, pdfmeInputs, ticketTextForPdfme } from './pdfmeTicketTemplate';
import { pdfmeTemplateSchema } from '@itlife/shared';

describe('pdfme Ticket text import', () => {
  it('inserts images/tables in free space without covering a full existing page', () => {
    const original = createPdfmeMasterTemplate('แม่แบบ');
    const image = { name: '', type: 'image', width: 45, height: 35, position: { x: 0, y: 0 } };
    const first = insertPdfmeSchema(original, image, 0);
    expect(first.page).toBe(1);
    expect(original.schemas).toHaveLength(1);
    const second = insertPdfmeSchema(first.template, { ...image, type: 'table', width: 150, height: 45 }, 1);
    expect(second.page).toBe(1);
    const [a, b] = second.template.schemas[1];
    expect(b.position.y).toBeGreaterThanOrEqual(a.position.y + a.height);
    const third = insertPdfmeSchema(second.template, image, 1);
    expect(third.name).toBe('image_2');
  });
  it('creates a portable master layout and binds the current record values', () => {
    const template = createPdfmeMasterTemplate('แบบฟอร์ม Incident');
    expect(pdfmeTemplateSchema.safeParse(template).success).toBe(true);
    expect(pdfmeInputs(template, { document_no: 'INC-001', title: 'ระบบขัดข้อง', content: 'รายละเอียดจริง' })).toEqual({ document_no: 'INC-001', title: 'ระบบขัดข้อง', content: 'รายละเอียดจริง' });
  });
  it('keeps Thai text, checkbox values, line breaks and table cell boundaries', () => {
    const text = ticketTextForPdfme('<h1>แจ้งซ่อม</h1><p>สมชาย<br>☑ เครื่องพิมพ์</p><table><tr><td>อาการ</td><td>เปิดไม่ติด</td></tr></table>');
    expect(text).toContain('แจ้งซ่อม\nสมชาย\n☑ เครื่องพิมพ์\n');
    expect(text).toContain('อาการ | เปิดไม่ติด |');
  });

  it('excludes styles and scripts from the document text', () => {
    expect(ticketTextForPdfme('<style>body{color:red}</style><script>secret()</script><p>ข้อมูล Ticket</p>')).toBe('ข้อมูล Ticket');
  });
});
