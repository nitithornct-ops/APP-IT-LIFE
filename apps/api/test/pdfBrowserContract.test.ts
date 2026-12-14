import { beforeEach, expect, it, vi } from 'vitest';
import { renderHtmlToPdf } from '../src/lib/pdf';

const mocks = vi.hoisted(() => ({ launch: vi.fn(), page: vi.fn(), content: vi.fn(), pdf: vi.fn(), close: vi.fn() }));
vi.mock('../src/lib/pdfBrowser', () => ({ launchPdfBrowser: mocks.launch }));
beforeEach(() => {
  vi.resetAllMocks();
  mocks.launch.mockResolvedValue({ newPage: mocks.page, close: mocks.close });
  mocks.page.mockResolvedValue({ setContent: mocks.content, pdf: mocks.pdf });
  mocks.pdf.mockResolvedValue(new Uint8Array([37,80,68,70]));
});
it('preserves PDF layout and closes the browser when rendering succeeds', async () => {
  const binding = {} as Fetcher;
  expect(await renderHtmlToPdf(binding, '<p>ทดสอบ</p>')).toEqual(new Uint8Array([37,80,68,70]));
  expect(mocks.launch).toHaveBeenCalledWith(binding);
  expect(mocks.content).toHaveBeenCalledWith('<p>ทดสอบ</p>', { waitUntil: 'networkidle0' });
  expect(mocks.pdf).toHaveBeenCalledWith(expect.objectContaining({ format: 'A4', printBackground: true, margin: { top: '15mm', bottom: '15mm', left: '12mm', right: '12mm' } }));
  expect(mocks.close).toHaveBeenCalledOnce();
});
it('releases the browser after a renderer failure', async () => {
  mocks.pdf.mockRejectedValue(new Error('render failed'));
  await expect(renderHtmlToPdf({} as Fetcher, '<p>test</p>')).rejects.toThrow('render failed');
  expect(mocks.close).toHaveBeenCalledOnce();
});
