import puppeteer from '@cloudflare/puppeteer';

// A static import inside a deferred, narrow module lets esbuild discard the
// SDK's unrelated public exports, without importing Cloudflare protocols in tests.
export function launchPdfBrowser(binding: Fetcher) {
  return puppeteer.launch(binding);
}
