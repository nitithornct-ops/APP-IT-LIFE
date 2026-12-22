import { signatureDataUrl, preparePdfmeDocument, embedPdfmeAssets } from '../src/services/pdfmeDocumentService';
import { describe, expect, it, vi } from 'vitest';
import { renderPdfmeDocument, issuedPdfmeValues, publishedPdfmeLayout } from '../src/services/pdfmeDocumentService';
import { PDFDocument } from 'pdf-lib';

const layout = { basePdf: { width: 210, height: 297, padding: [15, 15, 15, 15] as [number, number, number, number] }, schemas: [[{ name: 'title', type: 'text', position: { x: 15, y: 15 }, width: 180, height: 20, fontName: 'Sarabun', fontSize: 16 }]] };
describe('canonical PDF documents', () => {
  it('renders formatted Thai text and long ordered lists across pages with embedded font variants', async () => {
    const formatted = { ...layout.schemas[0][0], name: 'caption', readOnly: true, textFormat: 'inline-markdown', overflow: 'expand', fontVariants: { bold: 'SarabunBold', italic: 'SarabunItalic', boldItalic: 'SarabunBoldItalic' }, content: '**ผู้แจ้ง:** {{requester_name}} *รายละเอียดปัญหา*' };
    const list = { ...formatted, name: 'steps', type: 'list', position: { x: 15, y: 42 }, height: 20, content: JSON.stringify(Array.from({ length: 80 }, (_, index) => `รายการที่ ${index + 1}: **ตรวจสอบ** และแก้ไขเครื่องพิมพ์`)), listStyle: 'ordered', markerWidth: 6, markerGap: 2, indentSize: 6, itemSpacing: 1 };
    const bytes = await renderPdfmeDocument({ ...layout, schemas: [[formatted, list]] }, { requester_name: 'สมชาย *ฝ่าย IT*' });
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBeGreaterThan(1);
    expect(bytes.length).toBeGreaterThan(3000);
  }, 30_000);
  it('generates a real PDF with Thai text without Browser Rendering', async () => {
    const bytes = await renderPdfmeDocument(layout, { title: 'เอกสารทดสอบภาษาไทย น้ำ ผู้แจ้ง' });
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    expect(bytes.byteLength).toBeGreaterThan(1000);
  }, 30_000);
  it('uses immutable metadata instead of conflicting user fields', () => {
    const values = issuedPdfmeValues({ document_number: 'FRM-001', title: 'เอกสารจริง', content_html: '<p>ผู้แจ้ง &amp; ผู้รับ</p>', form_data: { document_no: 'FAKE', title: 'แก้ชื่อ' } });
    expect(values.document_no).toBe('FRM-001');
    expect(values.title).toBe('เอกสารจริง');
    expect(values.content).toBe('ผู้แจ้ง & ผู้รับ');
    expect(publishedPdfmeLayout({ page_settings: { pdfmeTemplate: layout } })?.schemas).toHaveLength(1);
    expect(publishedPdfmeLayout(null)).toBeNull();
    const signed = issuedPdfmeValues({ document_number: 'FRM-001', title: 'Signed', signature_evidence: [{ role: 'IT Owner', signer_name: 'สมชาย', signature_type: 'typed', signature_value: 'สมชาย ลงนามแล้ว' }] });
    expect(signed.signer_it_owner).toBe('สมชาย');
    expect(signed.signature_text_it_owner).toBe('สมชาย ลงนามแล้ว');
  });
  it.each(['Base64', 'data URI'])('supports an existing PDF background in %s form with data overlays', async (encoding) => {
    const background = await renderPdfmeDocument(layout, { title: 'Background' });
    const base64 = Buffer.from(background).toString('base64');
    const basePdf = encoding === 'Base64' ? base64 : `data:application/pdf;base64,${base64}`;
    const bytes = await renderPdfmeDocument({ ...layout, basePdf }, { title: 'ข้อมูลจริง' });
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    expect(bytes.length).toBeGreaterThan(background.length);
  }, 30_000);
});

it('embeds validated ticket signatures without forwarding signed storage URLs', () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  expect(signatureDataUrl(Buffer.from(png, 'base64'))).toBe('data:image/png;base64,' + png);
  expect(() => signatureDataUrl(new TextEncoder().encode('<html>'))).toThrow();
  expect(() => signatureDataUrl(new Uint8Array(1500001))).toThrow();
});

describe('ticket logo binding', () => {
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const image = { name: 'ฟิลด์130', type: 'image', position: { x: 20, y: 20 }, height: 12, width: 12, content: png };
  const slot = { ...image, name: 'logo_1', dataKey: 'org_logo', content: '', position: { x: 45, y: 20 } };
  const template = publishedPdfmeLayout({ page_settings: { pdfmeTemplate: { ...layout, schemas: [[image, slot], [{ ...slot, name: 'logo_2' }]] } } })!;
  it('keeps the uploaded image when central branding is empty, including on issued exports', async () => {
    const values = await embedPdfmeAssets(template, {}, { org_logo: '' }, 'https://storage.example');
    const issued = issuedPdfmeValues({ title: 'งาน', document_number: '001', form_data: values });
    const output = preparePdfmeDocument(template, issued);
    expect(output.inputs[0]).toEqual({ ฟิลด์130: png, logo_1: '', logo_2: '' });
    const pdf = await PDFDocument.load(await renderPdfmeDocument(template, issued));
    expect(pdf.getPage(0).node.Resources()?.toString()).toContain('/Image');
  });
  it('loads the configured logo once for both pages and retains the separate fixed image', async () => {
    const fetchLogo = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(Buffer.from(png.split(',')[1], 'base64'), { headers: { 'content-type': 'image/png' } }));
    try {
      const data = await embedPdfmeAssets(template, {}, { org_logo: 'https://storage.example/logo.png' }, 'https://storage.example');
      expect(preparePdfmeDocument(template, data).inputs[0]).toEqual({ ฟิลด์130: png, logo_1: png, logo_2: png });
      expect(fetchLogo).toHaveBeenCalledTimes(1);
    } finally { fetchLogo.mockRestore(); }
  });
});
