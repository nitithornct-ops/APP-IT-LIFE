import { describe, expect, it } from 'vitest';
import { safeImagePreviewUrl } from './imagePreview';

describe('safeImagePreviewUrl', () => {
  it.each([
    'https://images.example.test/logo.png',
    'http://localhost:5173/logo.png',
    'blob:https://example.test/a7fa3204-48b7-4e16-8c4b-c010a8077250',
    '/images/logo.png',
  ])('preserves an image URL: %s', (url) => {
    expect(safeImagePreviewUrl(url)).toBe(url);
  });

  it('encodes raw markup characters while preserving existing URL escapes and query separators', () => {
    expect(safeImagePreviewUrl('https://images.example.test/logo%20<"\'>.png?v=1&width=80'))
      .toBe('https://images.example.test/logo%20%3C%22%27%3E.png?v=1&width=80');
  });

  it.each([
    'javascript:alert(1)',
    'java\nscript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'data:image/svg+xml,<svg onload="alert(1)" />',
    'file:///C:/private.png',
    '//untrusted.example.test/image.png',
    '/\\untrusted.example.test/image.png',
    '<img src=x onerror=alert(1)>',
    '',
    null,
    undefined,
  ])('rejects executable or unsupported input: %s', (url) => {
    expect(safeImagePreviewUrl(url)).toBe('');
  });
});
