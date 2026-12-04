/** Keep image previews in image URL contexts; reject executable and document schemes. */
export function safeImagePreviewUrl(value: string | null | undefined): string {
  const url = value?.trim() ?? '';
  const absoluteImageUrl = url.startsWith('https://') || url.startsWith('http://') || url.startsWith('blob:');
  const localImageUrl = url.startsWith('/') && !url.startsWith('//') && !url.startsWith('/\\');
  if (!absoluteImageUrl && !localImageUrl) return '';
  // Encode raw markup characters as URL bytes without changing existing escapes or query separators.
  const encoded: Record<string, string> = { '<': '%3C', '>': '%3E', '"': '%22', "'": '%27' };
  return url.replace(/[<>"']/g, (character) => encoded[character]);
}
