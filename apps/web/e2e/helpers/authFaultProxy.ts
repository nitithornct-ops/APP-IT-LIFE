import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HOP_HEADERS = ['connection', 'content-length', 'content-encoding', 'host', 'keep-alive', 'transfer-encoding'];

async function bodyOf(request: IncomingMessage): Promise<ArrayBuffer | undefined> {
  if (request.method === 'GET' || request.method === 'HEAD') return undefined;
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request) {
    const buffer = Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > 1024 * 1024) throw new Error('TEST_PROXY_BODY_TOO_LARGE');
    chunks.push(buffer);
  }
  return new Uint8Array(Buffer.concat(chunks)).buffer;
}

/** Test process only: no test switches or failure endpoints in application code. */
export async function startAuthFaultProxy(upstreamUrl: string, fixtureUserIds: ReadonlySet<string>) {
  const upstream = new URL(upstreamUrl);
  if (upstream.protocol !== 'https:' && !(upstream.protocol === 'http:' && upstream.hostname === '127.0.0.1')) {
    throw new Error('TEST_PROXY_UPSTREAM_INVALID');
  }
  const blocked = new Set<string>();
  let failures = 0;
  const server = createServer(async (request, response) => {
    const path = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (!path.pathname.startsWith('/auth/v1/') && !path.pathname.startsWith('/rest/v1/')) {
      response.writeHead(404).end();
      return;
    }
    const target = /^\/auth\/v1\/admin\/users\/([^/]+)$/.exec(path.pathname)?.[1];
    if (request.method === 'PUT' && target && blocked.has(target) && fixtureUserIds.has(target)) {
      failures += 1;
      response.writeHead(503, { 'content-type': 'application/json' }).end(JSON.stringify({ message: 'Synthetic test Auth outage' }));
      return;
    }
    try {
      const headers = new Headers();
      for (const [name, value] of Object.entries(request.headers)) {
        if (value && !HOP_HEADERS.includes(name)) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
      }
      const result = await fetch(new URL(path.pathname + path.search, upstream), {
        method: request.method, headers, body: await bodyOf(request), redirect: 'manual', signal: AbortSignal.timeout(30_000),
      });
      const responseHeaders = new Headers(result.headers);
      for (const name of HOP_HEADERS) responseHeaders.delete(name);
      response.writeHead(result.status, Object.fromEntries(responseHeaders));
      if (result.body) {
        const reader = result.body.getReader();
        try {
          for (;;) { const chunk = await reader.read(); if (chunk.done) break; response.write(chunk.value); }
        } finally { reader.releaseLock(); }
      }
      response.end();
    } catch {
      if (!response.headersSent) response.writeHead(502, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ message: 'Test proxy upstream unavailable' }));
    }
  });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    blockAuthUpdates(userId: string) {
      if (!UUID.test(userId) || !fixtureUserIds.has(userId)) throw new Error('TEST_PROXY_FIXTURE_USER_REQUIRED');
      blocked.add(userId);
    },
    allowAuthUpdates(userId: string) { blocked.delete(userId); },
    failedAuthUpdates: () => failures,
    close: () => new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    }),
  };
}
