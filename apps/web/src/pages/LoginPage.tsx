import { zodResolver } from '@hookform/resolvers/zod';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { PublicBrand } from '../components/PublicBrand';
import { TurnstileWidget, type TurnstileWidgetHandle } from '../components/TurnstileWidget';
import { supabase } from '../lib/supabase';
import { ApiError, apiFetch, showToast } from '../services/apiClient';
import { lineApiFetch, prepareLineBrowserProof } from '../services/lineApiClient';
import type { MfaPolicyResponse } from '../stores/authContext';

const loginSchema = z.object({
  // รับได้ทั้งอีเมลและชื่อผู้ใช้ เพราะบัญชีของพนักงานที่ไม่มีอีเมลองค์กรใช้ชื่อผู้ใช้เข้าระบบ
  identifier: z.string().trim().min(1, 'กรุณากรอกอีเมลหรือชื่อผู้ใช้'),
  password: z.string().min(1, 'กรุณากรอกรหัสผ่าน'),
});

type LoginForm = z.infer<typeof loginSchema>;

/**
 * บันทึก Login Log เป็นงานเบื้องหลัง ไม่ใช่การกระทำที่ผู้ใช้กดเอง จึงต้องส่ง silent
 * มิฉะนั้น POST นี้จะไปกระตุ้นข้อความเขียว "บันทึกข้อมูลเรียบร้อยแล้ว" ของ apiFetch
 * ซึ่งจะขึ้นแม้ตอน login ไม่ผ่าน ขัดกับข้อความแดงที่แสดงอยู่พร้อมกัน
 */
async function recordLoginAttempt(identifier: string, success: boolean, failureReason?: string) {
  try {
    await apiFetch(
      '/api/v1/auth/login-log',
      { method: 'POST', body: JSON.stringify({ identifier, success, failureReason }) },
      { silent: true },
    );
  } catch {
    // การบันทึก Login Log ล้มเหลวต้องไม่ขวางผู้ใช้ที่ login สำเร็จอยู่แล้ว
  }
}

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lineErrorMessage, setLineErrorMessage] = useState<string | null>(() => new URLSearchParams(location.search).get('error'));
  const [isLineSubmitting, setIsLineSubmitting] = useState(false);
  const [captchaToken, setCaptchaToken] = useState('');
  const turnstileRef = useRef<TurnstileWidgetHandle>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginForm>({ resolver: zodResolver(loginSchema) });

  async function startLineLogin() {
    if (isLineSubmitting) return;
    setErrorMessage(null);
    setLineErrorMessage(null);
    if (!captchaToken) {
      setLineErrorMessage('กรุณายืนยันความปลอดภัยก่อนเข้าสู่ระบบ');
      return;
    }
    setIsLineSubmitting(true);
    try {
      const status = await lineApiFetch<{ configured: boolean; message: string }>('/api/v1/line/bootstrap');
      if (!status.configured) {
        setLineErrorMessage(status.message || 'ระบบ LINE Login ยังไม่พร้อมใช้งาน กรุณาติดต่อส่วนงาน IT');
        return;
      }

      const mode = new URLSearchParams(location.search).get('mode');
      const returnMode = mode === 'status' || mode === 'kb' ? mode : 'report';
      const browserProofHash = await prepareLineBrowserProof();
      const { url } = await lineApiFetch<{ url: string }>('/api/v1/line/login-url', {
        method: 'POST', body: JSON.stringify({ returnMode, turnstileToken: captchaToken, browserProofHash }),
      });
      sessionStorage.removeItem('line_link_intent');
      window.location.href = url;
    } catch (error) {
      setLineErrorMessage(error instanceof ApiError ? error.message : 'เริ่ม LINE Login ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      turnstileRef.current?.reset();
      setIsLineSubmitting(false);
    }
  }

  async function onSubmit(values: LoginForm) {
    setErrorMessage(null);
    setLineErrorMessage(null);
    if (!captchaToken) {
      setErrorMessage('กรุณายืนยันความปลอดภัยก่อนเข้าสู่ระบบ');
      return;
    }

    let brokerAuthenticated = false;
    try {
      // Backend คืน one-time challenge แบบ opaque และส่ง Turnstile ต่อให้ Supabase Auth
      // ตรวจพร้อมรหัสผ่าน เพื่อไม่ใช้ token แบบ one-time ซ้ำสองครั้ง
      // อีเมลจริงถูก resolve ฝั่ง API และไม่เคยถูกส่งกลับมาให้ browser
      const { challenge } = await apiFetch<{ challenge: string }>(
        '/api/v1/auth/resolve-login',
        { method: 'POST', body: JSON.stringify({ identifier: values.identifier, turnstileToken: captchaToken }) },
        { silent: true },
      );

      const loginCaptchaToken = await turnstileRef.current?.refresh();
      if (!loginCaptchaToken) throw new Error('Turnstile is not ready');

      const brokerResult = await apiFetch<{ session: { access_token: string; refresh_token: string } }>(
        '/api/v1/auth/login',
        { method: 'POST', body: JSON.stringify({ identifier: values.identifier, password: values.password, challenge, turnstileToken: loginCaptchaToken }) },
        { silent: true },
      );
      const { error } = await supabase.auth.setSession(brokerResult.session);

      if (error) {
        await recordLoginAttempt(values.identifier, false, 'login_failed');
        setErrorMessage('สร้างเซสชันเข้าสู่ระบบไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
        return;
      }

      brokerAuthenticated = true;
      const redirectTo = (location.state as { from?: string } | null)?.from ?? '/';
      const policy = await apiFetch<MfaPolicyResponse>('/api/v1/auth/mfa-policy', undefined, { silent: true });
      if (policy.required && policy.currentLevel !== 'aal2') {
        navigate('/mfa', { replace: true, state: { from: redirectTo } });
        return;
      }

      await recordLoginAttempt(values.identifier, true);
      showToast('success', 'เข้าสู่ระบบสำเร็จ');
      navigate(redirectTo, { replace: true });
    } catch (error) {
      if (!brokerAuthenticated) await recordLoginAttempt(values.identifier, false, 'login_failed');
      // ครอบทั้งการค้นหาบัญชีและการตรวจนโยบาย MFA — ทั้งสองอย่างเป็นการเรียก API ที่ล้มได้
      const loginErrors = ['LOGIN_UNAVAILABLE', 'LOGIN_CAPTCHA_FAILED', 'LOGIN_RATE_LIMITED'];
      setErrorMessage(error instanceof ApiError && error.code === 'LOGIN_FAILED'
        ? 'อีเมล/ชื่อผู้ใช้ หรือรหัสผ่านไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง'
        : error instanceof ApiError && loginErrors.includes(error.code)
          ? error.message
          : 'เชื่อมต่อระบบไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      turnstileRef.current?.reset();
    }
  }

  return (
    <main className="life-public public-auth-page flex min-h-screen items-center justify-center p-6">
      <div className="public-auth-panel w-full max-w-sm p-6">
        <PublicBrand className="mb-6" />
        <h1 className="mb-1 font-display text-2xl font-semibold text-ink dark:text-ink">เข้าสู่ระบบ</h1>
        <p className="mb-6 text-sm text-ink-secondary dark:text-ink-muted">LIFE IT Smart Service Center</p>

        <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4" noValidate>
          <div>
            <label htmlFor="identifier" className="mb-1 block text-sm font-medium text-ink dark:text-ink-muted">
              อีเมล หรือ ชื่อผู้ใช้
            </label>
            <input
              id="identifier"
              // ไม่ใช้ type="email" แล้ว เพราะช่องนี้รับชื่อผู้ใช้ที่ไม่มี @ ได้ด้วย
              type="text"
              autoComplete="username"
              aria-invalid={Boolean(errors.identifier)}
              aria-describedby={errors.identifier ? 'identifier-error' : undefined}
              className="public-field w-full px-3 py-2 text-sm"
              {...register('identifier')}
            />
            {errors.identifier && <p id="identifier-error" className="mt-1 text-xs text-[var(--color-danger)]">{errors.identifier.message}</p>}
          </div>

          <div>
            <label htmlFor="password" className="mb-1 block text-sm font-medium text-ink dark:text-ink-muted">
              รหัสผ่าน
            </label>
            <input
              id="password"
              type="password"
              autoComplete="current-password"
              aria-invalid={Boolean(errors.password)}
              aria-describedby={errors.password ? 'password-error' : undefined}
              className="public-field w-full px-3 py-2 text-sm"
              {...register('password')}
            />
            {errors.password && <p id="password-error" className="mt-1 text-xs text-[var(--color-danger)]">{errors.password.message}</p>}
          </div>

          {errorMessage && (
            <div role="alert" className="public-notice flex items-center gap-2 px-3 py-2 text-sm">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={isSubmitting || isLineSubmitting || !captchaToken}
            className="public-primary-button flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
          >
            {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            เข้าสู่ระบบ
          </button>

          <Link to="/forgot-password" className="public-link text-center text-sm">
            ลืมรหัสผ่าน?
          </Link>
        </form>

        <TurnstileWidget ref={turnstileRef} action="login" onTokenChange={setCaptchaToken} display="interaction-dialog" />

        <div className="my-5 flex items-center gap-3 text-xs text-ink-secondary" aria-hidden="true">
          <span className="h-px flex-1 bg-hairline" />
          <span>หรือ</span>
          <span className="h-px flex-1 bg-hairline" />
        </div>

        {lineErrorMessage && (
          <div role="alert" className="public-notice mb-3 flex items-center gap-2 px-3 py-2 text-sm">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{lineErrorMessage}</span>
          </div>
        )}

        <button
          type="button"
          onClick={() => void startLineLogin()}
          disabled={isLineSubmitting || isSubmitting || !captchaToken}
          className="public-line-button flex w-full items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold disabled:opacity-60"
        >
          {isLineSubmitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          เข้าสู่ระบบด้วย LINE
        </button>
        <p className="mt-2 text-center text-xs text-ink-secondary">สำหรับแจ้งซ่อมและติดตามงาน IT</p>
      </div>
    </main>
  );
}
