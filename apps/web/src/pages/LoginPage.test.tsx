import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoginPage } from './LoginPage';
import { ApiError } from '../services/apiClient';

const apiFetchMock = vi.fn();
const { setSessionMock, lineApiFetchMock, prepareProofMock } = vi.hoisted(() => ({ setSessionMock: vi.fn(), lineApiFetchMock: vi.fn(), prepareProofMock: vi.fn() }));
let turnstileCallback: ((token: string) => void) | undefined;

vi.mock('../lib/supabase', () => ({
  supabase: { auth: { setSession: (...args: unknown[]) => setSessionMock(...args) } },
}));

vi.mock('../services/lineApiClient', () => ({ lineApiFetch: lineApiFetchMock, prepareLineBrowserProof: prepareProofMock }));

vi.mock('../services/apiClient', async () => {
  const actual = await vi.importActual<typeof import('../services/apiClient')>('../services/apiClient');
  return {
    ...actual,
    apiFetch: (...args: unknown[]) => apiFetchMock(...args),
    showToast: vi.fn(),
  };
});

beforeEach(() => {
  apiFetchMock.mockReset();
  setSessionMock.mockReset();
  lineApiFetchMock.mockReset();
  prepareProofMock.mockResolvedValue('d'.repeat(64));
  turnstileCallback = undefined;
  window.turnstile = {
    render: vi.fn((_container, options) => {
      turnstileCallback = options.callback;
      options.callback('login-captcha-token');
      return 'login-test-widget';
    }),
    reset: vi.fn((_widgetId) => turnstileCallback?.('fresh-login-captcha-token')),
    remove: vi.fn(),
  };
});

afterEach(() => {
  cleanup();
  delete window.turnstile;
  vi.unstubAllGlobals();
});

describe('LoginPage', () => {
  it('starts LINE login with Turnstile and preserves a status link without requiring a password', async () => {
    vi.stubGlobal('location', { href: 'http://localhost/login?mode=status' });
    lineApiFetchMock.mockImplementation((path: string) => path.endsWith('/bootstrap')
      ? Promise.resolve({ configured: true, message: '' })
      : Promise.resolve({ url: 'http://localhost:8787/api/v1/line/login-start?returnMode=status' }));
    render(<MemoryRouter initialEntries={['/login?mode=status']}><LoginPage /></MemoryRouter>);

    const button = screen.getByRole('button', { name: 'เข้าสู่ระบบด้วย LINE' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);

    await waitFor(() => expect(window.location.href).toBe('http://localhost:8787/api/v1/line/login-start?returnMode=status'));
    expect(lineApiFetchMock).toHaveBeenCalledWith('/api/v1/line/login-url', {
      method: 'POST', body: JSON.stringify({ returnMode: 'status', turnstileToken: 'login-captcha-token', browserProofHash: 'd'.repeat(64) }),
    });
    expect(apiFetchMock).not.toHaveBeenCalled();
  });

  it('explains when LINE login is not configured and keeps password login available', async () => {
    lineApiFetchMock.mockResolvedValue({ configured: false, message: 'LINE Login ยังไม่เปิดใช้งาน' });
    render(<MemoryRouter><LoginPage /></MemoryRouter>);

    const button = screen.getByRole('button', { name: 'เข้าสู่ระบบด้วย LINE' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);

    expect(await screen.findByRole('alert')).toHaveTextContent('LINE Login ยังไม่เปิดใช้งาน');
    expect(screen.getByLabelText('อีเมล หรือ ชื่อผู้ใช้')).toBeVisible();
    await waitFor(() => expect(button).toBeEnabled());
    expect(lineApiFetchMock).toHaveBeenCalledTimes(1);
  });

  it('shows a LINE service error and allows the user to retry', async () => {
    lineApiFetchMock.mockRejectedValue(new ApiError('NETWORK_ERROR', 'เชื่อมต่อระบบไม่สำเร็จ', 503));
    render(<MemoryRouter><LoginPage /></MemoryRouter>);

    const button = screen.getByRole('button', { name: 'เข้าสู่ระบบด้วย LINE' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);

    expect(await screen.findByRole('alert')).toHaveTextContent('เชื่อมต่อระบบไม่สำเร็จ');
    await waitFor(() => expect(button).toBeEnabled());
  });

  it('shows LINE callback errors on the shared login page', () => {
    render(<MemoryRouter initialEntries={['/login?error=LINE%20login%20failed']}><LoginPage /></MemoryRouter>);
    expect(screen.getByRole('alert')).toHaveTextContent('LINE login failed');
  });

  it.each([
    ['LOGIN_UNAVAILABLE', 'ระบบเข้าสู่ระบบยังไม่พร้อมใช้งาน กรุณาติดต่อผู้ดูแลระบบ', 503],
    ['LOGIN_CAPTCHA_FAILED', 'ยืนยันความปลอดภัยไม่สำเร็จ กรุณาลองใหม่อีกครั้ง', 400],
    ['LOGIN_RATE_LIMITED', 'เข้าสู่ระบบถี่เกินไป กรุณารอสักครู่แล้วลองใหม่', 429],
    ['LOGIN_FAILED', 'อีเมล/ชื่อผู้ใช้ หรือรหัสผ่านไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง', 401],
  ])('shows the appropriate message for %s', async (code, message, status) => {
    apiFetchMock.mockImplementation(async (path: string) => {
      if (path.endsWith('/resolve-login')) throw new ApiError(code, message, status);
      if (path.endsWith('/login-log')) return { recorded: true };
      throw new Error(`Unexpected path ${path}`);
    });
    render(<MemoryRouter><LoginPage /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText('อีเมล หรือ ชื่อผู้ใช้'), { target: { value: 'somchai.j' } });
    fireEvent.change(screen.getByLabelText('รหัสผ่าน'), { target: { value: 'password' } });
    const submit = screen.getByRole('button', { name: 'เข้าสู่ระบบ' });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(setSessionMock).not.toHaveBeenCalled();
  });

  it('forwards Turnstile to the request that verifies the password', async () => {
    apiFetchMock.mockImplementation(async (path: string) => {
      if (path.endsWith('/resolve-login')) return { challenge: 'a'.repeat(64) };
      if (path.endsWith('/login')) return { session: { access_token: 'access-token', refresh_token: 'refresh-token' } };
      if (path.endsWith('/mfa-policy')) return { required: false, reason: null, enrolled: false, currentLevel: 'aal1', needsEnrollment: false };
      if (path.endsWith('/login-log')) return { recorded: true };
      throw new Error(`Unexpected path ${path}`);
    });
    setSessionMock.mockResolvedValue({ error: null });

    render(<MemoryRouter><LoginPage /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText('อีเมล หรือ ชื่อผู้ใช้'), { target: { value: 'somchai.j' } });
    fireEvent.change(screen.getByLabelText('รหัสผ่าน'), { target: { value: 'correct-password' } });
    const submit = screen.getByRole('button', { name: 'เข้าสู่ระบบ' });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);

    await waitFor(() => expect(setSessionMock).toHaveBeenCalledWith({ access_token: 'access-token', refresh_token: 'refresh-token' }));
    const resolveCall = apiFetchMock.mock.calls.find(([path]) => path.endsWith('/resolve-login'));
    expect(JSON.parse(resolveCall?.[1]?.body)).toEqual({ identifier: 'somchai.j', turnstileToken: 'login-captcha-token' });
    const loginCall = apiFetchMock.mock.calls.find(([path]) => path.endsWith('/login'));
    expect(JSON.parse(loginCall?.[1]?.body)).toEqual({
      identifier: 'somchai.j',
      password: 'correct-password',
      challenge: 'a'.repeat(64),
      turnstileToken: 'fresh-login-captcha-token',
    });
  });
});
