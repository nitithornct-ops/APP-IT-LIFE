import { ApiError, requestApiData } from './apiClient';
const STORAGE_KEY = 'line_session_token';
const BROWSER_PROOF_KEY = 'line_browser_proof';

/** Keep the verifier in this tab; the OAuth state carries only its SHA-256 hash. */
export async function prepareLineBrowserProof(): Promise<string> {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const proof = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  sessionStorage.setItem(BROWSER_PROOF_KEY, proof);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(proof));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function getLineBrowserProof(): string | null {
  return sessionStorage.getItem(BROWSER_PROOF_KEY);
}

/** The LINE portal/onboarding session is separate from the application session and stays in this tab. */
export function getLineSessionToken(): string | null {
  return sessionStorage.getItem(STORAGE_KEY);
}

export function setLineSessionToken(token: string): void {
  sessionStorage.setItem(STORAGE_KEY, token);
}

export function clearLineSessionToken(): void {
  sessionStorage.removeItem(STORAGE_KEY);
  sessionStorage.removeItem(BROWSER_PROOF_KEY);
}

export async function lineApiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getLineSessionToken();
  const headers = new Headers(init?.headers);
  if (!(init?.body instanceof FormData) && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (token) headers.set('x-line-session', token);
  const proof = getLineBrowserProof();
  if (proof) headers.set('x-line-browser-proof', proof);
  try {
    return await requestApiData<T>(path, { ...init, headers });
  } catch (error) {
    if (error instanceof ApiError && ['LINE_SESSION_REQUIRED', 'LINE_BROWSER_PROOF_REQUIRED'].includes(error.code)) clearLineSessionToken();
    throw error;
  }
}
