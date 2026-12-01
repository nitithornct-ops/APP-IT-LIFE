import { brotliCompressSync } from 'node:zlib';
import { expect, it } from 'vitest';
import decompressFont from '../src/lib/fontBrotli';

it('decodes font data with a bounded native decoder and rejects a corrupt stream or size', () => {
  const source = Buffer.from('font data for a document');
  const compressed = brotliCompressSync(source);
  expect(Buffer.from(decompressFont(compressed, source.length))).toEqual(source);
  expect(() => decompressFont(compressed, source.length - 1)).toThrow();
  expect(() => decompressFont(new Uint8Array([0, 1, 2]), source.length)).toThrow();
});
