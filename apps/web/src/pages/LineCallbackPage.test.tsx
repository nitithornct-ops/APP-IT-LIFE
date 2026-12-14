import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { BrowserRouter, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LineCallbackPage } from './LineCallbackPage';

const { setLineSessionTokenMock, clearLineSessionTokenMock, lineApiFetchMock, apiFetchMock, setSessionMock } = vi.hoisted(() => ({
  setLineSessionTokenMock: vi.fn(),
  clearLineSessionTokenMock: vi.fn(),
  lineApiFetchMock: vi.fn(),
  apiFetchMock: vi.fn(),
  setSessionMock: vi.fn(),
}));

vi.mock('../services/lineApiClient', () => ({
  setLineSessionToken: setLineSessionTokenMock,
  clearLineSessionToken: clearLineSessionTokenMock,
  getLineBrowserProof: () => 'browser-proof',
  lineApiFetch: lineApiFetchMock,
}));
vi.mock('../services/apiClient', () => ({ apiFetch: apiFetchMock }));
vi.mock('../lib/supabase', () => ({ supabase: { auth: { setSession: setSessionMock } } }));

beforeEach(() => {
  lineApiFetchMock.mockReset();
  lineApiFetchMock.mockResolvedValue({ status: 'existing_link' });
  setSessionMock.mockResolvedValue({ error: null });
});

afterEach(() => {
  cleanup();
  window.history.replaceState({}, '', '/');
  sessionStorage.clear();
  vi.clearAllMocks();
});

function ProfileProbe() {
  const location = useLocation();
  return <p>{`profile${location.search}`}</p>;
}

function LocationProbe() {
  const location = useLocation();
  return <p>{`${location.pathname}${location.search}`}</p>;
}

function renderCallback(hash: string) {
  window.history.replaceState({}, '', `/line/callback${hash}`);
  const mode = new URLSearchParams(hash.replace(/^#/, '')).get('mode');
  if (mode === 'link' || mode === 'link_login') sessionStorage.setItem('line_link_intent', mode);

  render(
    <MemoryRouter initialEntries={['/line/callback']}>
      <Routes>
        <Route path="/line/callback" element={<LineCallbackPage />} />
        <Route path="/line" element={<LocationProbe />} />
        <Route path="/line/register" element={<LocationProbe />} />
        <Route path="/login" element={<LocationProbe />} />
        <Route path="/" element={<LocationProbe />} />
        <Route path="/profile" element={<ProfileProbe />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('LineCallbackPage', () => {
  // mode=report มาจากลิงก์รุ่นเก่าที่ยังค้างอยู่ — ต้องจบที่พอร์ทัล LINE ไม่ใช่ค้างหน้าเปล่า
  it('returns a legacy report-mode login to the LINE portal', async () => {
    renderCallback('#token=session-token&mode=report');

    expect(await screen.findByText('/line?login=existing')).toBeVisible();
    await waitFor(() => expect(setLineSessionTokenMock).toHaveBeenCalledWith('session-token'));
  });

  it('keeps the requested tab in the query so the portal can open it', async () => {
    renderCallback('#token=session-token&mode=kb');

    expect(await screen.findByText('/line?mode=kb&login=existing')).toBeVisible();
    await waitFor(() => expect(setLineSessionTokenMock).toHaveBeenCalledWith('session-token'));
  });

  it('returns a failed LINE login to the shared login page with its error', async () => {
    renderCallback('#error=LINE%20login%20failed');

    expect(await screen.findByText('/login?error=LINE%20login%20failed')).toBeVisible();
    expect(setLineSessionTokenMock).not.toHaveBeenCalled();
  });

  it('sends a first-time LINE user to employee registration', async () => {
    lineApiFetchMock.mockResolvedValue({ status: 'registration_required' });
    renderCallback('#token=session-token&mode=status');
    expect(await screen.findByText('/line/register?mode=status')).toBeVisible();
  });

  it('establishes a system session for a LINE account registered for login', async () => {
    lineApiFetchMock.mockResolvedValue({ status: 'ready', session: { access_token: 'access', refresh_token: 'refresh' } });
    renderCallback('#token=session-token&mode=report');
    expect(await screen.findByText('/')).toBeVisible();
    expect(setSessionMock).toHaveBeenCalledWith({ access_token: 'access', refresh_token: 'refresh' });
  });

  it('handles the callback once when Strict Mode replays the effect after the URL changes', async () => {
    window.history.replaceState({}, '', '/line/callback#token=session-token&mode=status');
    render(<StrictMode><BrowserRouter><Routes>
      <Route path="/line/callback" element={<LineCallbackPage />} />
      <Route path="/line" element={<LocationProbe />} />
      <Route path="/login" element={<LocationProbe />} />
    </Routes></BrowserRouter></StrictMode>);

    expect(await screen.findByText('/line?mode=status&login=existing')).toBeVisible();
    expect(setLineSessionTokenMock).toHaveBeenCalledTimes(1);
  });
});

describe('LineCallbackPage · เชื่อมบัญชีด้วยตัวเอง', () => {
  it('rejects an unsolicited account-link callback', async () => {
    window.history.replaceState({}, '', '/line/callback#token=session-token&mode=link_login');
    render(<MemoryRouter initialEntries={['/line/callback']}><Routes>
      <Route path="/line/callback" element={<LineCallbackPage />} />
      <Route path="/profile" element={<ProfileProbe />} />
    </Routes></MemoryRouter>);
    expect(await screen.findByText('profile?line=error')).toBeVisible();
    expect(apiFetchMock).not.toHaveBeenCalled();
    expect(setLineSessionTokenMock).not.toHaveBeenCalled();
  });

  it('links the account with both credentials, then returns to the profile page', async () => {
    apiFetchMock.mockResolvedValue({ account: { id: 'line-1' } });
    renderCallback('#token=session-token&mode=link');

    expect(await screen.findByText('profile?line=linked')).toBeVisible();
    expect(apiFetchMock).toHaveBeenCalledWith(
      '/api/v1/line/my-link',
      expect.objectContaining({ method: 'POST', headers: { 'x-line-session': 'session-token', 'x-line-browser-proof': 'browser-proof' } }),
      { silent: true },
    );
    // พอร์ทัล LINE ไม่ใช่ปลายทางของโหมดนี้ — เก็บ session ไว้ต่อจะสับสนกับบัญชีผู้ใช้ในแอป
    await waitFor(() => expect(clearLineSessionTokenMock).toHaveBeenCalled());
  });

  it('enables system login only after fresh LINE proof and returns to the profile', async () => {
    apiFetchMock.mockResolvedValue({ enabled: true });
    renderCallback('#token=session-token&mode=link_login');

    expect(await screen.findByText('profile?line=login-enabled')).toBeVisible();
    expect(apiFetchMock).toHaveBeenCalledWith(
      '/api/v1/line/my-link/login',
      expect.objectContaining({ method: 'POST', headers: { 'x-line-session': 'session-token', 'x-line-browser-proof': 'browser-proof' } }),
      { silent: true },
    );
  });

  it('reports a rejected link on the profile page instead of failing silently', async () => {
    apiFetchMock.mockRejectedValue(new Error('LINE_ACCOUNT_LINKED_ELSEWHERE'));
    renderCallback('#token=session-token&mode=link');

    expect(await screen.findByText('profile?line=error')).toBeVisible();
    expect(clearLineSessionTokenMock).not.toHaveBeenCalled();
  });

  it('never calls the link endpoint when LINE returned no session at all', async () => {
    renderCallback('#error=%E0%B9%84%E0%B8%A1%E0%B9%88%E0%B8%AA%E0%B8%B3%E0%B9%80%E0%B8%A3%E0%B9%87%E0%B8%88&mode=link');

    expect(await screen.findByText('profile?line=error')).toBeVisible();
    expect(apiFetchMock).not.toHaveBeenCalled();
  });
});
