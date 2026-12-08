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
