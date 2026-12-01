import { brotliDecompressSync } from 'node:zlib';

// fontkit's browser build otherwise embeds a JavaScript Brotli decoder and its
// dictionary. Workers already provides the native decoder through nodejs_compat.
export default function decompressFont(buffer: Uint8Array, expectedSize?: number): Uint8Array {
  const maxOutputLength = expectedSize ?? 16 * 1024 * 1024;
  if (!Number.isSafeInteger(maxOutputLength) || maxOutputLength < 1 || maxOutputLength > 64 * 1024 * 1024) throw new Error('Invalid decompressed font size');
  const result = brotliDecompressSync(buffer, { maxOutputLength });
  if (expectedSize !== undefined && result.byteLength !== expectedSize) throw new Error('Invalid decompressed font length');
  return result;
}
