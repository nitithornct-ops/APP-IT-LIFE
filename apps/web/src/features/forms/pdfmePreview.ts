import { apiFetch } from '../../services/apiClient';
import type { Font, Template } from '@pdfme/common';
import { bindPdfmeCaptions, pdfmeTemplateSchema } from '@itlife/shared';
import { pdfmeInputs } from './pdfmeTicketTemplate';
import { loadPdfmePlugins, organizationLogoData } from './pdfmePlugins';

export async function renderPdfmePreview(template: Template, values: Record<string, unknown>, font: Font, active: () => boolean): Promise<{ bytes: Uint8Array; images: string[] }> {
  const [{ generate }, plugins, { PDFDocument }, { createThumbnailRenderer }] = await Promise.all([
    import('@pdfme/generator'), loadPdfmePlugins(), import('pdf-lib'), import('../pdfTools/pdfThumbnails'),
  ]);
  if (template.schemas.flat().some(field => field.type === 'image' && !field.readOnly && (field.dataKey ?? field.name) === 'org_logo')) {
    const branding = await apiFetch<{ logoUrl?: string }>('/api/v1/settings/branding', {}, { silent: true });
    let logo = '';
    if (branding?.logoUrl) {
      const url = new URL(branding.logoUrl);
      if (url.protocol !== 'https:' || url.origin !== new URL(import.meta.env.VITE_SUPABASE_URL).origin) throw new Error('ที่อยู่โลโก้หน่วยงานไม่ถูกต้อง');
      const response = await fetch(url, { credentials: 'omit', redirect: 'error' });
      if (!response.ok) throw new Error('โหลดโลโก้หน่วยงานไม่สำเร็จ');
      logo = await organizationLogoData(await response.blob());
    }
    values = { ...values, org_logo: logo };
  }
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
