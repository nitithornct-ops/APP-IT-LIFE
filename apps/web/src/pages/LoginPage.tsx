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
  const [captchaToken, setCaptchaToken] = useState('');
  const turnstileRef = useRef<TurnstileWidgetHandle>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginForm>({ resolver: zodResolver(loginSchema) });

  async function onSubmit(values: LoginForm) {
    setErrorMessage(null);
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
        <h1 className="mb-1 font-display text-2xl font-semibold text-slate-800 dark:text-slate-100">เข้าสู่ระบบ</h1>
        <p className="mb-6 text-sm text-slate-500 dark:text-slate-400">สำหรับเจ้าหน้าที่ LIFE IT Smart Service Center</p>

        <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4" noValidate>
          <div>
            <label htmlFor="identifier" className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300">
              อีเมล หรือ ชื่อผู้ใช้
            </label>
            <input
              id="identifier"
              // ไม่ใช้ type="email" แล้ว เพราะช่องนี้รับชื่อผู้ใช้ที่ไม่มี @ ได้ด้วย
              type="text"
              autoComplete="username"
              className="public-field w-full px-3 py-2 text-sm"
              {...register('identifier')}
            />
            {errors.identifier && <p className="mt-1 text-xs text-red-600">{errors.identifier.message}</p>}
          </div>

          <div>
            <label htmlFor="password" className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300">
              รหัสผ่าน
            </label>
            <input
              id="password"
              type="password"
              autoComplete="current-password"
              className="public-field w-full px-3 py-2 text-sm"
              {...register('password')}
            />
            {errors.password && <p className="mt-1 text-xs text-red-600">{errors.password.message}</p>}
          </div>

          {errorMessage && (
            <div className="public-notice flex items-center gap-2 px-3 py-2 text-sm text-red-700 dark:text-red-300">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={isSubmitting || !captchaToken}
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
      </div>
    </main>
  );
}
