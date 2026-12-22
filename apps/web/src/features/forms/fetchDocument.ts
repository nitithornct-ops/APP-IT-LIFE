import type { Template } from '@pdfme/common';
import { apiFetch } from '../../services/apiClient';
import type { PdfDocumentResult } from './PdfDocumentPreview';

export const documentHeaders = { Accept: 'application/vnd.itlife.pdf-layout+json' };
type Prepared = Omit<PdfDocumentResult, 'pdfBase64'> & { prepared: { webpLogo?: string; template: Template; inputs: Record<string, string>[] } };

/** The API resolves permissions, snapshots, embedded images and inputs. Generate once for display and download. */
export async function fetchDocument<T = PdfDocumentResult>(path: string, init: RequestInit = {}, options?: Parameters<typeof apiFetch>[2]): Promise<T> {
  const result = await apiFetch<T | Prepared>(path, { ...init, headers: documentHeaders }, options);
  if (!result || typeof result !== 'object' || !('prepared' in result)) return result as T;
  const { prepared, ...metadata } = result as Prepared;
  const [{ generate }, { loadPdfmeFonts, loadPdfmePlugins, organizationLogoData }] = await Promise.all([
    import('@pdfme/generator'), import('./pdfmePlugins'),
  ]);
  const [font, plugins] = await Promise.all([loadPdfmeFonts(), loadPdfmePlugins()]);
  if (prepared.webpLogo?.startsWith('data:image/webp;base64,')) {
    const bytes = Uint8Array.from(atob(prepared.webpLogo.split(',')[1]), ch => ch.charCodeAt(0));
    const logo = await organizationLogoData(new Blob([bytes], { type: 'image/webp' }));
    for (const field of prepared.template.schemas.flat()) {
      if (field.type === 'image' && !field.readOnly && (field.dataKey ?? field.name) === 'org_logo') {
        for (const input of prepared.inputs) input[field.name] = logo;
      }
    }
  }
  const bytes = await generate({ template: prepared.template, inputs: prepared.inputs, options: { font }, plugins });
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 16384) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
  }
  return { ...metadata, pdfBase64: btoa(binary) } as T;
}
