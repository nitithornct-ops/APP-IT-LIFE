import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiFetch, requestApiData } from './apiClient';
import { supabase } from '../lib/supabase';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('requestApiData', () => {
  it('returns data from a valid success envelope', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      success: true,
      data: { id: 'ok' },
      meta: { requestId: 'req-ok', timestamp: new Date().toISOString() },
    }), { status: 200, headers: { 'content-type': 'application/json' } })));

    await expect(requestApiData<{ id: string }>('/ok')).resolves.toEqual({ id: 'ok' });
  });

  it('turns an HTML gateway response into a safe typed error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>bad gateway</html>', {
      status: 502,
      headers: { 'x-request-id': 'edge-123', 'content-type': 'text/html' },
    })));

    await expect(requestApiData('/gateway')).rejects.toMatchObject({
      code: 'INVALID_API_RESPONSE',
      status: 502,
      requestId: 'edge-123',
    });
  });

  it('aborts a request at the configured timeout', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
    })));

    const pending = expect(requestApiData('/slow', undefined, 25)).rejects.toMatchObject({ code: 'REQUEST_TIMEOUT' });
    await vi.advanceTimersByTimeAsync(25);
    await pending;
  });
});

it('describes a snooze removal without implying that the work record was deleted', async () => {
  vi.spyOn(supabase.auth, 'getSession').mockResolvedValue({ data: { session: null }, error: null });
  vi.stubGlobal('fetch', vi.fn().mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ success: true, data: { ok: true } }), { status: 200 }))));
  const messages: string[] = [];
  const listener = (event: Event) => messages.push((event as CustomEvent<{ message: string }>).detail.message);
  window.addEventListener('itlife:toast', listener);
  try {
    await apiFetch('/work/snooze', { method: 'DELETE' }, { successMessage: 'นำรายการกลับมาแสดงแล้ว' });
    await apiFetch('/work', { method: 'DELETE' });
    expect(messages).toEqual(['นำรายการกลับมาแสดงแล้ว', 'ลบข้อมูลเรียบร้อยแล้ว']);
  } finally { window.removeEventListener('itlife:toast', listener); }
});
