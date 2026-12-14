import { beforeEach, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ getDocument: vi.fn() }));
vi.mock('pdfjs-dist', () => ({ getDocument: mock.getDocument, GlobalWorkerOptions: {} }));
import { pdf2img, pdf2size } from './pdfmeConverter';

beforeEach(() => vi.clearAllMocks());
function documentFor(width = 72, height = 144) {
  const cleanup = vi.fn();
  const render = vi.fn(() => ({ promise: Promise.resolve() }));
  const getPage = vi.fn(async () => ({ getViewport: ({ scale }: { scale: number }) => ({ width: width * scale, height: height * scale }), cleanup, render }));
  const destroy = vi.fn(async () => undefined);
  mock.getDocument.mockReturnValue({ promise: Promise.resolve({ numPages: 3, getPage }), destroy });
  return { getPage, cleanup, destroy, render };
}
it('returns millimetres and protects caller bytes from worker transfer', async () => {
  const doc = documentFor();
  const bytes = new Uint8Array([1, 2, 3]);
  expect(await pdf2size(bytes, { scale: 2 })).toEqual(Array(3).fill({ width: 50.8, height: 101.6 }));
  expect(mock.getDocument.mock.calls[0][0].data).not.toBe(bytes);
  expect(bytes).toEqual(new Uint8Array([1, 2, 3]));
  expect(doc.destroy).toHaveBeenCalledOnce();
});
it('uses inclusive zero-based page ranges and releases rendered pages', async () => {
  const doc = documentFor();
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (callback) {
    callback({ arrayBuffer: async () => new ArrayBuffer(8) } as Blob);
  });
  try {
    expect(await pdf2img(new Uint8Array([1]), { range: { start: 1, end: 2 } })).toHaveLength(2);
    expect(doc.getPage.mock.calls).toEqual([[2], [3]]);
    expect(doc.cleanup).toHaveBeenCalledTimes(2);
    expect(doc.destroy).toHaveBeenCalledOnce();
  } finally { vi.restoreAllMocks(); }
});
it('rejects invalid scales and oversized canvases and still destroys the document', async () => {
  await expect(pdf2size(new Uint8Array([1]), { scale: Infinity })).rejects.toThrow('scale');
  const doc = documentFor(10000, 10000);
  await expect(pdf2img(new Uint8Array([1]))).rejects.toThrow('too large');
  expect(doc.destroy).toHaveBeenCalledOnce();
});
