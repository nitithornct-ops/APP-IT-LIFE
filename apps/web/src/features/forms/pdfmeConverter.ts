// pdfme's designer needs these two converter operations only. Reuse the same
// PDF.js worker as PDF Tools instead of shipping a second PDFium/WASM engine.
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

type PdfBytes = ArrayBuffer | Uint8Array;
interface ImageOptions { scale?: number; range?: { start?: number; end?: number } }

function load(pdf: PdfBytes) {
  // PDF.js transfers the supplied buffer to its worker; preserve caller data.
  return pdfjs.getDocument({ data: new Uint8Array(pdf instanceof Uint8Array ? pdf : new Uint8Array(pdf)) });
}

function scaleValue(scale = 1): number {
  if (!Number.isFinite(scale) || scale <= 0 || scale > 10) throw new Error('Invalid PDF preview scale');
  return scale;
}

export async function pdf2size(pdf: PdfBytes, options: { scale?: number } = {}): Promise<Array<{ width: number; height: number }>> {
  const scale = scaleValue(options.scale);
  const task = load(pdf);
  try {
    const document = await task.promise;
    const sizes = [];
    for (let index = 1; index <= document.numPages; index += 1) {
      const page = await document.getPage(index);
      try {
        const viewport = page.getViewport({ scale });
        sizes.push({ width: viewport.width * 25.4 / 72, height: viewport.height * 25.4 / 72 });
      } finally { page.cleanup(); }
    }
    return sizes;
  } finally { await task.destroy(); }
}

export async function pdf2img(pdf: PdfBytes, options: ImageOptions = {}): Promise<ArrayBuffer[]> {
  const scale = scaleValue(options.scale);
  const task = load(pdf);
  try {
    const document = await task.promise;
    const start = Math.max(0, Math.trunc(options.range?.start ?? 0));
    const end = Math.min(document.numPages - 1, Math.trunc(options.range?.end ?? document.numPages - 1));
    const images: ArrayBuffer[] = [];
    for (let index = start; index <= end; index += 1) {
      const page = await document.getPage(index + 1);
      const canvas = window.document.createElement('canvas');
      try {
        const viewport = page.getViewport({ scale });
        if (viewport.width * viewport.height > 32_000_000) throw new Error('PDF preview page is too large');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await page.render({ canvas, viewport }).promise;
        const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => value ? resolve(value) : reject(new Error('Could not render PDF preview')), 'image/png'));
        images.push(await blob.arrayBuffer());
      } finally { canvas.width = 0; canvas.height = 0; page.cleanup(); }
    }
    return images;
  } finally { await task.destroy(); }
}
