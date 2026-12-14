import { describe, expect, it } from 'vitest';
import { PDFDocument, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { backgroundTextSchema, isCoveredByExistingField, removePdfTextOperators } from './pdfBackgroundText';
import { pdfmeTemplateSchema } from '@itlife/shared';

const encode = (value: string) => new TextEncoder().encode(value);
const strip = (value: string) => {
  const result = removePdfTextOperators(encode(value));
  return { text: new TextDecoder().decode(result.bytes), removed: result.removed };
};

describe('PDF background text removal', () => {
  it('removes literal, hex, array and quote text operators but retains images and vector commands', () => {
    const graphics = 'q 0 0 1 rg 20 30 40 50 re f /Logo Do Q';
    const result = strip(`${graphics}\nBT /F1 16 Tf (label \\(with parentheses\\)) Tj [(Thai) -40 <4142>] TJ (next) ' 1 2 (last) " ET`);
    expect(result.removed).toBe(4);
    expect(result.text).toContain(graphics);
    expect(result.text).toContain('BT /F1 16 Tf');
    expect(result.text).not.toMatch(/label|Thai|4142|next|last/);
  });

  it('does not interpret strings, comments, names and marked-content dictionaries as operators', () => {
    const result = strip('% Tj BI\n/NameTj /BI Do /Span << /ActualText (Tj \\(BI\\)) >> BDC BT (nested (text)) Tj ET EMC');
    expect(result.removed).toBe(1);
    expect(result.text).toContain('/NameTj /BI Do');
    expect(result.text).toContain('/ActualText (Tj \\(BI\\))');
    expect(result.text).not.toContain('(nested (text))');
  });

  it('restores text rendering mode across graphics state and rejects hidden/clipping text and inline images', () => {
    expect(strip('0 Tr q 3 Tr Q BT (visible) Tj ET').removed).toBe(1);
    for (const mode of [3, 4, 7]) expect(() => strip(`${mode} Tr BT (hidden) Tj ET`)).toThrow();
    expect(() => strip('q BI /W 1 /H 1 ID raw pixels EI Q')).toThrow();
    expect(() => strip('BT (broken Tj')).toThrow();
  });

  it('handles real compressed PDF content without changing the drawing commands', async () => {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage([300, 400]);
    page.drawRectangle({ x: 20, y: 20, width: 200, height: 100 });
    page.drawText('Original heading', { x: 20, y: 350, size: 16 });
    const loaded = await PDFDocument.load(await pdf.save());
    const streams = loaded.context.enumerateIndirectObjects().map(([, object]) => object).filter((object): object is PDFRawStream => object instanceof PDFRawStream);
    const source = streams.map((stream) => new TextDecoder().decode(decodePDFRawStream(stream).decode())).join('\n');
    const result = strip(source);
    expect(result.removed).toBe(1);
    expect(result.text).toContain('200 0 l');
    expect(result.text).toContain('0 100 l');
    expect(result.text).not.toContain('4F726967696E616C');
  });
});

describe('editable background text geometry', () => {
  const run = { text: 'ชื่อผู้แจ้ง', x: 72, baseline: 100, width: 100, fontSize: 16, fontName: 'Sarabun' as const };
  it('preserves the baseline in millimetres using the bundled Thai font metrics', () => {
    const text = backgroundTextSchema(run, 'label_1');
    expect(text.position.x).toBeCloseTo(25.4);
    expect(text.position.y).toBeCloseTo((100 - 16 * 2619 / 2048) * 25.4 / 72);
    expect(text).toMatchObject({ type: 'text', readOnly: true, content: 'ชื่อผู้แจ้ง', fontSize: 16, textFormat: 'plain' });
    expect(pdfmeTemplateSchema.parse({ basePdf: { width: 210, height: 297, padding: [0, 0, 0, 0] }, schemas: [[text]], backgroundTextConverted: true }).backgroundTextConverted).toBe(true);
  });

  it('omits only duplicate editable text, retaining labels beneath bound fields and images', () => {
    const text = backgroundTextSchema(run, 'label_1');
    expect(isCoveredByExistingField(text, [{ ...text, name: 'duplicate' }])).toBe(true);
    expect(isCoveredByExistingField(text, [{ ...text, name: 'requester_name', dataKey: 'requester_name', readOnly: false, content: '' }])).toBe(false);
    expect(isCoveredByExistingField(text, [{ ...text, type: 'image', name: 'signature' }])).toBe(false);
    expect(isCoveredByExistingField(text, [{ ...text, position: { x: 100, y: 100 } }])).toBe(false);
  });
});
