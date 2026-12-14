import { describe, expect, it } from 'vitest';
import { bindPdfmeCaptions, pdfmeDocumentInputs } from './pdfmeDocument';

describe('PDF field binding', () => {
  it('resolves named aliases and serializes table/checkbox values', () => {
    const template = { schemas: [[{ name: 'a', dataKey: 'name', type: 'text' }, { name: 'b', dataKey: 'ok', type: 'checkbox' }, { name: 'c', dataKey: 'rows', type: 'table' }]] };
    expect(pdfmeDocumentInputs(template, { name: 'สมชาย', ok: true, rows: [['รายการ', 2]] })).toEqual({ a: 'สมชาย', b: 'true', c: '[["รายการ","2"]]' });
  });
  it('resolves static captions without modifying the master and omits designer examples on official files', () => {
    const template = { schemas: [[{ name: 'caption', type: 'text', readOnly: true, content: 'ผู้แจ้ง: {{name}}' }, { name: 'missing', type: 'text', content: 'SAMPLE' }]] };
    expect(bindPdfmeCaptions(template, { name: 'สมชาย' }).schemas[0][0].content).toBe('ผู้แจ้ง: สมชาย');
    expect(template.schemas[0][0].content).toBe('ผู้แจ้ง: {{name}}');
    expect(pdfmeDocumentInputs(template, {}, true).missing).toBe('');
  });
  it('rejects network image URLs as field data', () => {
    expect(() => pdfmeDocumentInputs({ schemas: [[{ name: 'logo', type: 'image' }]] }, { logo: 'https://example.test/private.png' })).toThrow();
  });
  it('binds formatted captions and list data literally in preview and official documents', () => {
    const template = { schemas: [[
      { name: 'caption', type: 'text', textFormat: 'inline-markdown', readOnly: true, content: '**ผู้แจ้ง:** {{requester_name}}' },
      { name: 'steps', type: 'list', textFormat: 'inline-markdown', readOnly: true, content: '["ตรวจสอบ {{asset_name}}"]' },
      { name: 'items', type: 'list', textFormat: 'inline-markdown', dataKey: 'tasks' },
    ]] };
    const values = { requester_name: '*Somchai*', asset_name: 'PC_A', tasks: ['**เครื่องพิมพ์**', 'สายสำรอง'] };
    expect(bindPdfmeCaptions(template, values, true).schemas[0][0].content).toBe('**ผู้แจ้ง:** \\*Somchai\\*');
    expect(JSON.parse(bindPdfmeCaptions(template, values, true).schemas[0][1].content!)).toEqual(['ตรวจสอบ PC_A']);
    expect(JSON.parse(pdfmeDocumentInputs(template, values, true).items)).toEqual(['\\*\\*เครื่องพิมพ์\\*\\*', 'สายสำรอง']);
    expect(template.schemas[0][0].content).toContain('{{requester_name}}');
  });
});
