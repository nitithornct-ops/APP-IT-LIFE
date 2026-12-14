import type { Font, Template } from '@pdfme/common';
import { bindPdfmeCaptions, pdfmeTemplateSchema } from '@itlife/shared';
import { pdfmeInputs } from './pdfmeTicketTemplate';
import { loadPdfmePlugins } from './pdfmePlugins';

export async function renderPdfmePreview(template: Template, values: Record<string, unknown>, font: Font, active: () => boolean): Promise<{ bytes: Uint8Array; images: string[] }> {
  const [{ generate }, plugins, { PDFDocument }, { createThumbnailRenderer }] = await Promise.all([
    import('@pdfme/generator'), loadPdfmePlugins(), import('pdf-lib'), import('../pdfTools/pdfThumbnails'),
  ]);
  const bound = bindPdfmeCaptions(pdfmeTemplateSchema.parse(template), values);
  const bytes = await generate({ template: bound, inputs: [pdfmeInputs(bound, values)], options: { font }, plugins });
  const document = await PDFDocument.load(bytes);
  const renderer = await createThumbnailRenderer(bytes);
  const images: string[] = [];
  try {
    for (let index = 0; index < document.getPageCount(); index += 1) {
      if (!active()) throw new DOMException('ยกเลิกตัวอย่าง PDF', 'AbortError');
      images.push(await renderer.render(index, 794));
    }
  } finally { renderer.destroy(); }
  return { bytes, images };
}
