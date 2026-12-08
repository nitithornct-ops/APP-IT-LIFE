import { ShieldCheck } from 'lucide-react';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { requestApiData } from '../services/apiClient';
import { PublicBrand } from './PublicBrand';
import { TurnstileWidget, type TurnstileWidgetHandle } from './TurnstileWidget';

/** A visitor screen only. Backend routes still enforce their own authorization. */
export function SiteVerificationGate({ children }: { children: ReactNode }) {
  const [verified, setVerified] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const checkingRef = useRef(false);
  const widgetRef = useRef<TurnstileWidgetHandle>(null);

  const onTokenChange = useCallback((token: string) => {
    if (!token || checkingRef.current) return;
    checkingRef.current = true;
    setChecking(true);
    setError('');
    void requestApiData<{ verified: boolean }>('/api/v1/auth/verify-site-entry', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ turnstileToken: token }),
    }).then((result) => {
      if (result.verified !== true) throw new Error('Verification was not accepted');
      setVerified(true);
    }).catch(() => {
      setError('ยืนยันความปลอดภัยไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    }).finally(() => {
      checkingRef.current = false;
      setChecking(false);
    });
  }, []);

  if (verified) return <>{children}</>;

  return (
    <main className="life-public public-auth-page flex min-h-screen items-center justify-center p-4">
      <section className="public-auth-panel w-full max-w-sm p-4 sm:p-6" aria-labelledby="site-verification-title">
        <PublicBrand className="mb-6" />
        <ShieldCheck className="mb-3 h-8 w-8 text-primary-700" aria-hidden="true" />
        <h1 id="site-verification-title" className="font-display text-2xl font-semibold text-ink">ตรวจสอบความปลอดภัย</h1>
        <p className="mt-2 text-sm text-ink-secondary">กรุณารอสักครู่ ระบบกำลังตรวจสอบก่อนเข้าสู่เว็บไซต์</p>
        <div className="mt-5 max-w-full overflow-x-auto">
          <TurnstileWidget ref={widgetRef} action="site_entry" onTokenChange={onTokenChange} size={window.innerWidth < 360 ? 'compact' : undefined} />
        </div>
        {checking && <p role="status" className="mt-3 text-center text-sm text-ink-secondary">กำลังตรวจสอบ กรุณารอสักครู่</p>}
        {error && (
          <div className="mt-4 text-center">
            <p role="alert" className="text-sm text-red-600 dark:text-red-300">{error}</p>
            <button type="button" className="public-primary-button mt-3 px-4 py-2 text-sm font-medium text-white" onClick={() => { setError(''); widgetRef.current?.reset(); }}>
              ลองอีกครั้ง
            </button>
          </div>
        )}
      </section>
    </main>
  );
}
