import { describe, expect, it } from 'vitest';
import { pdfmeTemplateSchema } from '@itlife/shared';
import { pdfEditorText, pdfInlineToHtml, pdfListItems, pdfListToHtml } from './pdfTextFormatting';
import { importHtmlPdfLayout } from './pdfmeHtmlImport';

const holder = (html: string) => { const element = document.createElement('div'); element.innerHTML = html; return element; };
const tableDefault = { name: '', type: 'table', position: { x: 0, y: 0 }, width: 100, height: 30, tableStyles: { borderColor: '#000000', borderWidth: 0.1 }, headStyles: {}, bodyStyles: {}, columnStyles: {} };

describe('editable PDF content', () => {
  it('keeps inline formatting, Thai text, punctuation and field placeholders through editing', () => {
    const html = '<strong>ผู้แจ้ง</strong> {{requester_name}} <em>ข้อมูล</em><br>server_a * ข้อความ';
    const authored = pdfEditorText(holder(html));
    expect(authored).toContain('**ผู้แจ้ง** {{requester_name}} *ข้อมูล*');
    expect(holder(pdfInlineToHtml(authored)).textContent).toBe('ผู้แจ้ง {{requester_name}} ข้อมูลserver_a * ข้อความ');
    expect(pdfEditorText(holder(pdfInlineToHtml(authored)))).toBe(authored);
  });
  it('round-trips nested ordered and bullet list items without losing levels or emphasis', () => {
    const items = ['**ตรวจสอบ** เครื่องพิมพ์', '\tสายเชื่อมต่อ', '\t\tสายสำรอง', 'แก้ไข {{ticket_no}}'];
    expect(pdfListItems(holder(pdfListToHtml(items, 'ordered')))).toEqual(items);
    expect(pdfListItems(holder(pdfListToHtml(items, 'bullet')))).toEqual(items);
  });
  it('retains every item in the HTML produced by Chromium indent and outdent', () => {
    expect(pdfListItems(holder('<ol><li>ตรวจสอบ</li><ol><li>สายสำรอง</li></ol></ol>'))).toEqual(['ตรวจสอบ', '\tสายสำรอง']);
    expect(pdfListItems(holder('ตรวจสอบ<ol><li>สายสำรอง</li></ol>'))).toEqual(['ตรวจสอบ', 'สายสำรอง']);
    expect(pdfListItems(holder('<ol><li>ตรวจสอบ</li></ol><ol><li>สายสำรอง</li></ol>'))).toEqual(['ตรวจสอบ', 'สายสำรอง']);
  });
  it('keeps paragraph and blank-line boundaries after native browser formatting', () => {
    expect(pdfEditorText(holder('<b>หัวข้อ</b><div>รายละเอียด {{requester_name}}</div>'))).toBe('**หัวข้อ**\nรายละเอียด {{requester_name}}');
    expect(pdfEditorText(holder('<div>หนึ่ง</div><div><br></div><div><br></div><div>สอง</div>'))).toBe('หนึ่ง\n\n\nสอง');
  });
  it.each(['<em>หนึ่ง <strong>สอง</strong> สาม</em>', '<strong>หนึ่ง <em>สอง</em></strong>', '<strong>หนึ่ง</strong><em>สอง</em>'])('preserves overlapping and adjacent inline emphasis: %s', (html) => {
    const authored = pdfEditorText(holder(html));
    expect(pdfEditorText(holder(pdfInlineToHtml(authored)))).toBe(authored);
  });
  it('imports editable headings, lists and tables and retains the legacy HTML', () => {
    const html = '<h1 style="text-align:center">แจ้งซ่อม</h1><p><strong>ผู้แจ้ง:</strong> {{requester_name}}</p><ol><li>ตรวจสอบ</li><li>แก้ไข</li></ol><table><tr><th>อุปกรณ์</th><th>จำนวน</th></tr><tr><td>เครื่องพิมพ์</td><td>1</td></tr></table>';
    const { template, warnings } = importHtmlPdfLayout(html, 'แม่แบบ', tableDefault, { orientation: 'landscape', marginMm: 15 });
    expect(pdfmeTemplateSchema.safeParse(template).success).toBe(true);
    expect(template.basePdf).toEqual({ width: 297, height: 210, padding: [15, 15, 15, 15] });
    expect(template.schemas.flat().map((block) => block.type)).toEqual(['text', 'text', 'list', 'table']);
    expect(template.schemas[0][1].content).toContain('{{requester_name}}');
    expect(template.schemas[0][2].content).toBe('["ตรวจสอบ","แก้ไข"]');
    expect(template.schemas[0][3].content).toBe('[["เครื่องพิมพ์","1"]]');
    expect(warnings).toEqual([]);
    expect(html).toContain('<strong>ผู้แจ้ง:</strong>');
  });
  it('keeps unsafe HTML out of the rich editor and reports external images during import', () => {
    expect(pdfInlineToHtml('<img src=x onerror=alert(1)>')).toBe('&lt;img src=x onerror=alert(1)&gt;');
    const result = importHtmlPdfLayout('<script>secret()</script><p>ข้อมูล</p><img src="https://example.test/logo.png">', 'แม่แบบ', tableDefault);
    expect(result.template.schemas.flat()).toHaveLength(1);
    expect(result.template.schemas[0][0].content).toBe('ข้อมูล');
    expect(result.warnings).toHaveLength(1);
  });
  it('keeps legacy checkbox choices readable with the bundled PDF font', () => {
    const result = importHtmlPdfLayout('<p>□ งาน IT Support ☑ ระบบ ERP</p>', 'แม่แบบ', tableDefault);
    const text = holder(pdfInlineToHtml(result.template.schemas[0][0].content!)).textContent;
    expect(text).toBe('[ ] งาน IT Support [x] ระบบ ERP');
    expect(result.warnings).toHaveLength(1);
    expect(pdfmeTemplateSchema.safeParse(result.template).success).toBe(true);
  });
});
