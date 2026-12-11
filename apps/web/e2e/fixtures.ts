import { test as base } from '@playwright/test';

// Static UI tests do not depend on Cloudflare or the API. Live E2E journeys
// continue to use the real widget and backend verification.
export const test = base.extend<{ siteEntryFixture: void }>({
  siteEntryFixture: [async ({ context }, use, testInfo) => {
    // The live job also runs static UI specs. Only .live.spec.ts journeys should
    // depend on Cloudflare and the real entry-verification endpoint.
    if (!testInfo.file.endsWith('.live.spec.ts')) {
      await context.addInitScript(() => {
        const originalFetch = window.fetch.bind(window);
        window.fetch = (input, init) => {
          const address = typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
          if (new URL(address, window.location.origin).pathname === '/api/v1/auth/verify-site-entry') {
            return Promise.resolve(new Response(JSON.stringify({ success: true, data: { verified: true } }), {
              status: 200, headers: { 'content-type': 'application/json' },
            }));
          }
          return originalFetch(input, init);
        };

        const callbacks = new Map<string, () => void>();
        let nextId = 0;
        window.turnstile = {
          render: (_element, options) => {
            const id = `e2e-widget-${++nextId}`;
            if (options.action === 'site_entry') {
              const complete = () => options.callback('site-entry-e2e-token');
              callbacks.set(id, complete);
              queueMicrotask(complete);
            }
            return id;
          },
          reset: (id) => { const complete = callbacks.get(id); if (complete) queueMicrotask(complete); },
          remove: (id) => { callbacks.delete(id); },
        };
      });
    }
    await use();
  }, { auto: true }],
});
