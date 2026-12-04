/** Keep image previews in image URL contexts; reject executable and document schemes. */
export function safeImagePreviewUrl(value: string | null | undefined): string {
  const url = value?.trim() ?? '';
  if (url.startsWith('https://') || url.startsWith('http://') || url.startsWith('blob:')) return url;
  if (url.startsWith('/') && !url.startsWith('//') && !url.startsWith('/\\')) return url;
  return '';
}
