import { webcrypto } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearLineSessionToken, getLineBrowserProof, lineApiFetch, prepareLineBrowserProof, setLineSessionToken } from './lineApiClient';

const { requestMock } = vi.hoisted(() => ({ requestMock: vi.fn() }));
vi.mock('./apiClient', async (original) => ({
  ...(await original<typeof import('./apiClient')>()), requestApiData: requestMock,
}));

afterEach(() => { sessionStorage.clear(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe('LINE browser binding', () => {
  it('sends the tab-held verifier alongside its LINE session and clears both on logout', async () => {
    vi.stubGlobal('crypto', webcrypto);
    requestMock.mockResolvedValue({ ok: true });
    const hash = await prepareLineBrowserProof();
    const proof = getLineBrowserProof()!;
    const expected = Buffer.from(await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(proof))).toString('hex');
    expect(hash).toBe(expected);
    setLineSessionToken('line-token');
    await lineApiFetch('/api/v1/line/system-session', { method: 'POST' });
    const [, options] = requestMock.mock.calls[0]!;
    expect(options.headers.get('x-line-session')).toBe('line-token');
    expect(options.headers.get('x-line-browser-proof')).toBe(proof);
    clearLineSessionToken();
    expect(getLineBrowserProof()).toBeNull();
    expect(sessionStorage.getItem('line_session_token')).toBeNull();
  });
});
