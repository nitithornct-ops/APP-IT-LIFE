import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { EmptyState } from './ui/EmptyState';
import { ErrorState } from './ui/AsyncState';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SiteVerificationGate } from './SiteVerificationGate';

const { requestApiDataMock } = vi.hoisted(() => ({ requestApiDataMock: vi.fn() }));
vi.mock('../services/apiClient', () => ({ requestApiData: requestApiDataMock }));

let callback: ((token: string) => void) | undefined;
beforeEach(() => {
  requestApiDataMock.mockReset();
  callback = undefined;
  window.turnstile = {
    render: vi.fn((_element, options) => { callback = options.callback; return 'entry-widget'; }),
    reset: vi.fn(),
    remove: vi.fn(),
  };
});
afterEach(() => { cleanup(); delete window.turnstile; });

describe('SiteVerificationGate', () => {
  it.each(['empty', 'error'])('keeps the verified session when navigating home from %s', async (state) => {
    requestApiDataMock.mockResolvedValueOnce({ verified: true });
    render(
      <MemoryRouter initialEntries={['/governance']}>
        <SiteVerificationGate>
          <Routes>
            <Route path="/governance" element={state === 'empty' ? <EmptyState icon={null} title="Empty" /> : <ErrorState />} />
            <Route path="/" element={<h1>Home</h1>} />
          </Routes>
        </SiteVerificationGate>
      </MemoryRouter>,
    );
    await waitFor(() => expect(callback).toBeDefined());
    await act(async () => callback?.('entry-token'));
    fireEvent.click(await screen.findByRole('link', { name: 'กลับไปหน้าหลัก' }));
    expect(await screen.findByRole('heading', { name: 'Home' })).toBeVisible();
    expect(window.turnstile?.render).toHaveBeenCalledTimes(1);
    expect(requestApiDataMock).toHaveBeenCalledTimes(1);
  });

  it('opens the requested page only after the API accepts the token', async () => {
    let accept!: (value: { verified: boolean }) => void;
    requestApiDataMock.mockReturnValue(new Promise((resolve) => { accept = resolve; }));
    render(<SiteVerificationGate><p>หน้าเว็บจริง</p></SiteVerificationGate>);
    await waitFor(() => expect(callback).toBeDefined());
    expect(screen.queryByText('หน้าเว็บจริง')).not.toBeInTheDocument();
    act(() => callback?.('entry-token'));
    expect(screen.getByRole('status')).toHaveTextContent('กำลังตรวจสอบ');
    expect(screen.queryByText('หน้าเว็บจริง')).not.toBeInTheDocument();
    expect(requestApiDataMock).toHaveBeenCalledWith('/api/v1/auth/verify-site-entry', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ turnstileToken: 'entry-token' }),
    });
    await act(async () => accept({ verified: true }));
    expect(screen.getByText('หน้าเว็บจริง')).toBeVisible();
  });

  it('keeps the site closed after a failed check and lets the visitor retry', async () => {
    requestApiDataMock.mockRejectedValueOnce(new Error('verification failed')).mockResolvedValueOnce({ verified: true });
    render(<SiteVerificationGate><p>หน้าเว็บจริง</p></SiteVerificationGate>);
    await waitFor(() => expect(callback).toBeDefined());
    act(() => callback?.('first-token'));
    expect(await screen.findByRole('alert')).toHaveTextContent('ยืนยันความปลอดภัยไม่สำเร็จ');
    expect(screen.queryByText('หน้าเว็บจริง')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'ลองอีกครั้ง' }));
    expect(window.turnstile?.reset).toHaveBeenCalledWith('entry-widget');
    act(() => callback?.('retry-token'));
    expect(await screen.findByText('หน้าเว็บจริง')).toBeVisible();
  });
});
