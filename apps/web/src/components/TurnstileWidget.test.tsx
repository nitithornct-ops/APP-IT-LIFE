import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TurnstileWidget, type TurnstileWidgetHandle } from './TurnstileWidget';

describe('TurnstileWidget', () => {
  afterEach(() => {
    cleanup();
    delete window.turnstile;
    vi.unstubAllGlobals();
  });

  it('returns the token and resets the same rendered widget', async () => {
    let callback: ((token: string) => void) | undefined;
    const reset = vi.fn();
    const remove = vi.fn();
    window.turnstile = {
      render: vi.fn((_container, options) => {
        callback = options.callback;
        return 'login-widget';
      }),
      reset,
      remove,
    };
    const onTokenChange = vi.fn();
    const ref = createRef<TurnstileWidgetHandle>();

    const view = render(<TurnstileWidget ref={ref} action="login" onTokenChange={onTokenChange} />);
    await waitFor(() => expect(window.turnstile?.render).toHaveBeenCalledOnce());

    act(() => callback?.('verified-token'));
    expect(onTokenChange).toHaveBeenCalledWith('verified-token');

    act(() => ref.current?.reset());
    expect(reset).toHaveBeenCalledWith('login-widget');
    expect(onTokenChange).toHaveBeenLastCalledWith('');

    view.unmount();
    expect(remove).toHaveBeenCalledWith('login-widget');
  });

  it('shows a separate dialog only when Cloudflare requires interaction', async () => {
    vi.stubGlobal('innerWidth', 320);
    let options: Parameters<NonNullable<typeof window.turnstile>['render']>[1] | undefined;
    window.turnstile = {
      render: vi.fn((_container, received) => { options = received; return 'login-widget'; }),
      reset: vi.fn(),
      remove: vi.fn(),
    };
    render(<TurnstileWidget action="login" display="interaction-dialog" onTokenChange={vi.fn()} />);
    await waitFor(() => expect(options).toBeDefined());
    expect(options?.appearance).toBe('interaction-only');
    expect(options?.size).toBe('compact');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    act(() => options?.['before-interactive-callback']?.());
    expect(screen.getByRole('dialog', { name: 'ยืนยันความปลอดภัย' })).toBeVisible();
    expect(screen.getByRole('dialog', { name: 'ยืนยันความปลอดภัย' })).toHaveFocus();
    act(() => options?.['after-interactive-callback']?.());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('requests a new token when the existing one expires', async () => {
    let options: Parameters<NonNullable<typeof window.turnstile>['render']>[1] | undefined;
    const onTokenChange = vi.fn();
    window.turnstile = {
      render: vi.fn((_container, received) => { options = received; return 'expiring-widget'; }),
      reset: vi.fn(),
      remove: vi.fn(),
    };
    render(<TurnstileWidget action="login" onTokenChange={onTokenChange} />);
    await waitFor(() => expect(options).toBeDefined());
    act(() => options?.['expired-callback']());
    expect(onTokenChange).toHaveBeenLastCalledWith('');
    expect(window.turnstile.reset).toHaveBeenCalledWith('expiring-widget');
  });
});
