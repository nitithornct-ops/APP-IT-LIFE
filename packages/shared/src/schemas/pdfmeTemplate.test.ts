import { describe, expect, it } from 'vitest';
import { pdfmeTemplateSchema } from './pdfmeTemplate';

const base64 = 'JVBERi0xLjc=';
const dataUri = `data:application/pdf;base64,${base64}`;

describe('PDF background templates', () => {
  it('opens legacy text with auto-sizing disabled and retains configured font ranges', () => {
    const field = { name: 'caption', type: 'text', position: { x: 15, y: 15 }, width: 180, height: 20 };
    const range = { min: 10, max: 22, fit: 'vertical' };
    const parsed = pdfmeTemplateSchema.parse({ basePdf: dataUri, schemas: [[
      { ...field, dynamicFontSize: null }, { ...field, name: 'title', dynamicFontSize: range },
    ]] });
    expect(parsed.schemas[0][0].dynamicFontSize).toBeUndefined();
    expect(parsed.schemas[0][1].dynamicFontSize).toEqual(range);
  });
  it('keeps conversion metadata across JSON storage', () => {
    const converted = { basePdf: dataUri, schemas: [[]], backgroundTextConverted: true };
    expect(pdfmeTemplateSchema.parse(JSON.parse(JSON.stringify(converted)))).toEqual(converted);
    expect(pdfmeTemplateSchema.safeParse({ ...converted, backgroundTextConverted: 'true' }).success).toBe(false);
  });
  it('persists formatted text and list blocks with only registered font variants', () => {
    const text = { name: 'caption', type: 'text', position: { x: 15, y: 15 }, width: 180, height: 20, content: '**ผู้แจ้ง:** {{requester_name}}', textFormat: 'inline-markdown', fontName: 'Sarabun', fontVariants: { bold: 'SarabunBold' } };
    const list = { ...text, name: 'steps', type: 'list', content: '["ตรวจสอบ","\\tสายสำรอง"]', listStyle: 'ordered', markerWidth: 6, markerGap: 2, indentSize: 6, itemSpacing: 1 };
    const template = { basePdf: { width: 210, height: 297, padding: [15, 15, 15, 15] }, schemas: [[text, list]] };
    expect(pdfmeTemplateSchema.parse(JSON.parse(JSON.stringify(template)))).toEqual(template);
    expect(pdfmeTemplateSchema.safeParse({ ...template, schemas: [[{ ...text, fontVariants: { bold: 'Unknown' } }]] }).success).toBe(false);
    expect(pdfmeTemplateSchema.safeParse({ ...template, schemas: [[{ ...list, content: '{"invalid":true}' }]] }).success).toBe(false);
  });
  it('normalizes legacy Base64 backgrounds to a portable PDF data URI', () => {
    const original = { basePdf: base64, schemas: [[]] };
    const parsed = pdfmeTemplateSchema.parse(original);

    expect(parsed.basePdf).toBe(dataUri);
    expect(original.basePdf).toBe(base64);
    expect(pdfmeTemplateSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
  });

  it('retains PDF data URIs and blank paper settings', () => {
    expect(pdfmeTemplateSchema.parse({ basePdf: dataUri, schemas: [[]] }).basePdf).toBe(dataUri);
    const paper = { width: 210, height: 297, padding: [15, 15, 15, 15] };
    expect(pdfmeTemplateSchema.parse({ basePdf: paper, schemas: [[]] }).basePdf).toEqual(paper);
  });

  it.each([
    'blob:http://localhost:5173/background',
    'http://localhost:5173/background.pdf',
    'http://192.168.1.1/background.pdf',
    'https://example.com/background.pdf',
    'file:///background.pdf',
    '/background.pdf',
    'data:application/pdf;base64,not-a-pdf',
    'data:image/png;base64,JVBERi0xLjc=',
  ])('rejects non-embedded or invalid background data: %s', (basePdf) => {
    expect(pdfmeTemplateSchema.safeParse({ basePdf, schemas: [[]] }).success).toBe(false);
  });
});
