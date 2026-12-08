import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';

const TURNSTILE_SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

type TurnstileWidgetId = string;

type TurnstileApi = {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      action: string;
      theme: 'auto';
      appearance?: 'interaction-only';
      size?: 'compact';
      callback: (token: string) => void;
      'expired-callback': () => void;
      'error-callback': () => void;
      'before-interactive-callback'?: () => void;
      'after-interactive-callback'?: () => void;
    },
  ) => TurnstileWidgetId;
  reset: (widgetId: TurnstileWidgetId) => void;
  remove: (widgetId: TurnstileWidgetId) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let turnstileScriptPromise: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (turnstileScriptPromise) return turnstileScriptPromise;

  turnstileScriptPromise = new Promise<TurnstileApi>((resolve, reject) => {
    const existingScript = document.querySelector<HTMLScriptElement>(`script[src="${TURNSTILE_SCRIPT_URL}"]`);
    const script = existingScript ?? document.createElement('script');

    const handleLoad = () => {
      if (window.turnstile) resolve(window.turnstile);
      else reject(new Error('Turnstile API did not initialize'));
    };
    const handleError = () => reject(new Error('Turnstile script failed to load'));

    script.addEventListener('load', handleLoad, { once: true });
    script.addEventListener('error', handleError, { once: true });

    if (!existingScript) {
      script.src = TURNSTILE_SCRIPT_URL;
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
  }).catch((error) => {
    turnstileScriptPromise = null;
    throw error;
  });

  return turnstileScriptPromise;
}

export type TurnstileWidgetHandle = {
  reset: () => void;
  refresh: () => Promise<string>;
};

type TurnstileWidgetProps = {
  action: 'login' | 'password_reset' | 'public_ticket' | 'site_entry';
  onTokenChange: (token: string) => void;
  display?: 'embedded' | 'interaction-dialog';
  size?: 'compact';
};

export const TurnstileWidget = forwardRef<TurnstileWidgetHandle, TurnstileWidgetProps>(
  function TurnstileWidget({ action, onTokenChange, display = 'embedded', size }, ref) {
    const containerRef = useRef<HTMLDivElement>(null);
    const dialogRef = useRef<HTMLDivElement>(null);
    const widgetIdRef = useRef<TurnstileWidgetId | null>(null);
    const refreshResolverRef = useRef<{ resolve: (token: string) => void; reject: (error: Error) => void } | null>(null);
    const [loadFailed, setLoadFailed] = useState(false);
    const [interactive, setInteractive] = useState(false);
    const sitekey = import.meta.env.VITE_TURNSTILE_SITE_KEY;
    const widgetSize = size ?? (display === 'interaction-dialog' && window.innerWidth < 360 ? 'compact' : undefined);

    useEffect(() => {
      if (display === 'interaction-dialog' && (interactive || loadFailed)) dialogRef.current?.focus();
    }, [display, interactive, loadFailed]);

    useImperativeHandle(ref, () => ({
      reset() {
        onTokenChange('');
        if (widgetIdRef.current && window.turnstile) {
          window.turnstile.reset(widgetIdRef.current);
        }
      },
      refresh() {
        if (!widgetIdRef.current || !window.turnstile) {
          return Promise.reject(new Error('Turnstile is not ready'));
        }
        const refreshed = new Promise<string>((resolve, reject) => {
          refreshResolverRef.current = { resolve, reject };
        });
        onTokenChange('');
        window.turnstile.reset(widgetIdRef.current);
        return refreshed;
      },
    }));

    useEffect(() => {
      let cancelled = false;

      if (!sitekey) {
        setLoadFailed(true);
        return;
      }

      void loadTurnstile()
        .then((turnstile) => {
          if (cancelled || !containerRef.current || widgetIdRef.current) return;
          widgetIdRef.current = turnstile.render(containerRef.current, {
            sitekey,
            action,
            theme: 'auto',
            ...(widgetSize ? { size: widgetSize } : {}),
            ...(display === 'interaction-dialog' ? {
              appearance: 'interaction-only' as const,
              'before-interactive-callback': () => setInteractive(true),
              'after-interactive-callback': () => setInteractive(false),
            } : {}),
            callback: (token) => {
              setLoadFailed(false);
              setInteractive(false);
              onTokenChange(token);
              refreshResolverRef.current?.resolve(token);
              refreshResolverRef.current = null;
            },
            'expired-callback': () => {
              onTokenChange('');
              refreshResolverRef.current?.reject(new Error('Turnstile token expired'));
              refreshResolverRef.current = null;
              if (widgetIdRef.current && window.turnstile) window.turnstile.reset(widgetIdRef.current);
            },
            'error-callback': () => {
              setLoadFailed(true);
              onTokenChange('');
              refreshResolverRef.current?.reject(new Error('Turnstile failed'));
              refreshResolverRef.current = null;
            },
          });
        })
        .catch(() => {
          if (!cancelled) setLoadFailed(true);
        });

      return () => {
        cancelled = true;
        if (widgetIdRef.current && window.turnstile) {
          window.turnstile.remove(widgetIdRef.current);
          widgetIdRef.current = null;
        }
        refreshResolverRef.current?.reject(new Error('Turnstile widget unmounted'));
        refreshResolverRef.current = null;
      };
    }, [action, display, onTokenChange, sitekey, widgetSize]);

    if (display === 'interaction-dialog') {
      const visible = interactive || loadFailed;
      return (
        <div
          ref={dialogRef}
          className={visible ? 'fixed inset-0 z-[1000] flex items-center justify-center bg-black/60 p-4' : 'relative'}
          role={visible ? 'dialog' : undefined}
          aria-modal={visible ? true : undefined}
          aria-label={visible ? 'ยืนยันความปลอดภัย' : undefined}
          tabIndex={visible ? -1 : undefined}
          onKeyDown={(event) => {
            if (!visible || event.key !== 'Tab') return;
            const focusable = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('iframe, button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'));
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (!first || !last) {
              event.preventDefault();
              return;
            }
            if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget)) {
              event.preventDefault();
              last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault();
              first.focus();
            }
          }}
        >
          <div className={visible ? 'public-auth-panel w-full max-w-sm p-4 text-center' : undefined}>
            {visible && <p className="mb-3 text-sm font-medium text-ink">กรุณายืนยันความปลอดภัยเพื่อดำเนินการต่อ</p>}
            <div ref={containerRef} />
            {loadFailed && <p role="alert" className="mt-3 text-sm text-red-600">ไม่สามารถโหลดระบบยืนยันความปลอดภัยได้ กรุณารีเฟรชหน้าแล้วลองใหม่</p>}
          </div>
        </div>
      );
    }

    return (
      <div className="flex min-h-[65px] flex-col items-center justify-center" aria-live="polite">
        <div ref={containerRef} />
        {loadFailed && (
          <p className="text-center text-xs text-red-600 dark:text-red-300">
            ไม่สามารถโหลดระบบยืนยันความปลอดภัยได้ กรุณารีเฟรชหน้าแล้วลองใหม่
          </p>
        )}
      </div>
    );
  },
);
