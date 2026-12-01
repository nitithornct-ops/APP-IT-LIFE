import { describe, expect, it } from 'vitest';
import {
  createFormTemplateSchema,
  updateFormTemplateSchema,
  sendIssueFormToVendorSchema,
  submitVendorFormSchema,
  vendorTokenParamSchema,
} from '../src/validators/forms';

describe('Form Studio validators', () => {
  const layout = {
    basePdf: { width: 210, height: 297, padding: [15, 15, 15, 15] },
    schemas: [[{ name: 'content', type: 'text', position: { x: 15, y: 15 }, width: 180, height: 260, fontName: 'Sarabun' }]],
  };

  it('retains a pdfme master layout when saving page settings', () => {
    const parsed = updateFormTemplateSchema.parse({ pageSettings: { size: 'A4', pdfmeTemplate: layout } });
    expect(parsed.pageSettings?.pdfmeTemplate).toEqual(layout);
  });

  it('retains embedded images and table layout/data when saving a master', () => {
    const image = { name: 'logo', type: 'image', position: { x: 15, y: 15 }, width: 30, height: 20, content: 'data:image/png;base64,aGVsbG8=', readOnly: true };
    const table = { name: 'items', type: 'table', position: { x: 15, y: 40 }, width: 180, height: 25, content: '[["เครื่องพิมพ์","1"]]', showHead: true, head: ['รายการ', 'จำนวน'], headWidthPercentages: [70, 30], repeatHead: true, tableStyles: { borderColor: '#000000', borderWidth: 0.3 }, headStyles: { fontName: 'Sarabun' }, bodyStyles: { fontName: 'Sarabun' }, columnStyles: {}, readOnly: true };
    const template = { ...layout, schemas: [[image, table]] };
    expect(updateFormTemplateSchema.parse({ pageSettings: { pdfmeTemplate: template } }).pageSettings?.pdfmeTemplate).toEqual(template);
    expect(updateFormTemplateSchema.safeParse({ pageSettings: { pdfmeTemplate: { ...layout, schemas: [[{ ...image, content: 'javascript:alert(1)' }]] } } }).success).toBe(false);
    expect(updateFormTemplateSchema.safeParse({ pageSettings: { pdfmeTemplate: { ...layout, schemas: [[{ ...table, content: 'not a table' }]] } } }).success).toBe(false);
  });

  it('rejects unsupported plugins and duplicate field names', () => {
    expect(updateFormTemplateSchema.safeParse({ pageSettings: { pdfmeTemplate: { ...layout, schemas: [[{ ...layout.schemas[0][0], type: 'custom-code' }]] } } }).success).toBe(false);
    expect(updateFormTemplateSchema.safeParse({ pageSettings: { pdfmeTemplate: { ...layout, schemas: [[layout.schemas[0][0], layout.schemas[0][0]]] } } }).success).toBe(false);
  });
  it('accepts a rich-text template within the size limit', () => {
    const result = createFormTemplateSchema.safeParse({
      name: 'IT / ERP Issue',
      category: 'IT Support',
      contentHtml: '<h1>แบบฟอร์ม</h1><p>{{ticket_no}}</p>',
    });
    expect(result.success).toBe(true);
  });

  it('requires a strong opaque Vendor token', () => {
    expect(vendorTokenParamSchema.safeParse({ token: 'short' }).success).toBe(false);
    expect(vendorTokenParamSchema.safeParse({ token: 'a'.repeat(64) }).success).toBe(true);
  });

  it('limits Vendor link lifetime', () => {
    const result = sendIssueFormToVendorSchema.safeParse({ vendorId: crypto.randomUUID(), expiresInDays: 61 });
    expect(result.success).toBe(false);
  });

  it('requires root cause, resolution, and assessor name in a Vendor reply', () => {
    const result = submitVendorFormSchema.safeParse({
      slaCategory: 'Minor Case',
      rootCause: 'Configuration mismatch',
      resolution: 'Corrected configuration and tested',
      prevention: 'Added deployment checklist',
      creditType: 'none',
      changeTypes: [],
      assessorName: 'Vendor Engineer',
    });
    expect(result.success).toBe(true);
  });
});

