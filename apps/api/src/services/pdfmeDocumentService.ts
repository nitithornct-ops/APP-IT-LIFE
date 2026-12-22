import { Buffer } from 'node:buffer';
import { bindPdfmeCaptions, FORM_FONT_CSS, pdfmeDocumentInputs, pdfmeTemplateSchema } from '@itlife/shared';
import type { PdfmeTemplate } from '@itlife/shared';
import sanitizeHtml from 'sanitize-html';
import { generate } from '@pdfme/generator';
import { text, list, image, table, signature, checkbox, line, rectangle, ellipse, barcodes } from '@pdfme/schemas';

export function plainFormText(html: string): string {
  return sanitizeHtml(html.replace(/<br\s*\/?\s*>/gi, '\n').replace(/<\/(p|div|h[1-6]|tr|li)>/gi, '\n').replace(/<\/(td|th)>/gi, ' | '), { allowedTags: [], allowedAttributes: {} })
    .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, name: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' })[name] ?? '')
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (_, value: string) => {
      const code = value[0].toLowerCase() === 'x' ? parseInt(value.slice(1), 16) : Number(value);
      return code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }).replace(/\n{3,}/g, '\n\n').trim();
}

// Only send the resolved layout and its inputs. Never send the source record or storage credentials.
export function preparePdfmeDocument(layout: unknown, values: Record<string, unknown>) {
  const template = bindPdfmeCaptions(pdfmeTemplateSchema.parse(layout), values, true);
  const webp = typeof values.org_logo === 'string' && /^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(values.org_logo)
    && template.schemas.flat().some(field => field.type === 'image' && !field.readOnly && (field.dataKey ?? field.name) === 'org_logo')
    ? values.org_logo : undefined;
  const inputs = [pdfmeDocumentInputs(template, webp ? { ...values, org_logo: '' } : values, true)];
  return { template, inputs, ...(webp && { webpLogo: webp }) };
}

export const pdfLayoutMediaType = 'application/vnd.itlife.pdf-layout+json';

export async function renderPdfmeDocument(layout: unknown, values: Record<string, unknown>): Promise<Uint8Array> {
  const prepared = preparePdfmeDocument(layout, values);
  if (prepared.webpLogo) throw new Error('WebP logos require browser rendering');
  const fontData = [...FORM_FONT_CSS.matchAll(/data:font\/woff;base64,([A-Za-z0-9+/=]+)/g)].map((match) => Uint8Array.from(atob(match[1]), (character) => character.charCodeAt(0)));
  if (!fontData.length) throw new Error('Document font is unavailable');
  const names = ['Sarabun', 'SarabunBold', 'SarabunItalic', 'SarabunBoldItalic'];
  const font = Object.fromEntries(fontData.map((data, index) => [names[index], { data, fallback: index === 0 }]));
  return generate({ ...prepared, options: { font }, plugins: { Text: text, List: list, Image: image, Table: table, Signature: signature, Checkbox: checkbox, Line: line, Rectangle: rectangle, Ellipse: ellipse, QR: barcodes.qrcode } });
}

export function issuedPdfmeValues(snapshot: {
  document_number: string; title: string; source_module?: string; source_record_id?: string | null;
  content_html?: string; snapshot_hash?: string; issued_at?: string; template_version?: number;
  form_data?: Record<string, unknown>; signature_evidence?: Array<Record<string, unknown>>;
}): Record<string, unknown> {
  const values: Record<string, unknown> = {
    content: plainFormText(snapshot.content_html ?? ''),
    ...(snapshot.form_data ?? {}), document_no: snapshot.document_number,
    title: snapshot.title, source_module: snapshot.source_module ?? '', source_record_id: snapshot.source_record_id ?? '',
    snapshot_hash: snapshot.snapshot_hash ?? '', issued_at: snapshot.issued_at ?? '', template_version: snapshot.template_version ?? '',
  };
  for (const signature of snapshot.signature_evidence ?? []) {
    const role = String(signature.role ?? '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,80}$/.test(role)) continue;
    values[`signer_${role}`] = signature.signer_name ?? '';
    values[`signed_at_${role}`] = signature.signed_at ?? '';
    values[`signature_text_${role}`] = signature.signature_type === 'typed' ? signature.signature_value ?? '' : '';
    const data = String(signature.signature_value ?? '');
    if (/^data:image\/(png|jpeg);base64,/.test(data)) values[`signature_${role}`] = data;
  }
  return values;
}

/** Never use the mutable master for an issued document. */
export function publishedPdfmeLayout(version: { page_settings?: { pdfmeTemplate?: unknown } } | null): PdfmeTemplate | null {
  const layout = version?.page_settings?.pdfmeTemplate;
  return layout == null ? null : pdfmeTemplateSchema.parse(layout);
}

export function signatureDataUrl(bytes: Uint8Array): string {
  if (bytes.byteLength > 1_500_000) throw new Error('Signature exceeds 1.5 MB');
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => bytes[i] === b);
  const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (!png && !jpeg) throw new Error('Invalid signature image');
  return 'data:image/' + (png ? 'png' : 'jpeg') + ';base64,' + Buffer.from(bytes).toString('base64');
}

export async function embedPdfmeAssets(layout: PdfmeTemplate, values: Record<string, unknown>, assets: Record<string, string | null | undefined>, storageUrl: string): Promise<Record<string, unknown>> {
  const result = { ...values };
  const resolved = new Set<string>();
  for (const field of layout.schemas.flat()) {
    const key = field.dataKey ?? field.name;
    if (field.readOnly || !['image', 'signature'].includes(field.type) || !Object.hasOwn(assets, key)) continue;
    if (resolved.has(key)) continue;
    resolved.add(key);
    const url = assets[key];
    result[key] = '';
    if (!url) continue;
    const source = new URL(url);
    if (source.protocol !== 'https:' || source.origin !== new URL(storageUrl).origin) throw new Error('Document images must be stored in application storage');
    const response = await fetch(source, { signal: AbortSignal.timeout(8000), redirect: 'error' });
    const mime = response.headers.get('content-type')?.split(';')[0];
    const logo = key === 'org_logo';
    if (!response.ok || !(logo ? ['image/png', 'image/jpeg', 'image/webp'] : ['image/png', 'image/jpeg']).includes(mime ?? '')) throw new Error('Cannot read document image');
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Empty document image');
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 1_500_000) { await reader.cancel(); throw new Error('Document image exceeds 1.5 MB'); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    result[key] = `data:${mime};base64,${Buffer.concat(chunks).toString('base64')}`;
  }
  return result;
}
