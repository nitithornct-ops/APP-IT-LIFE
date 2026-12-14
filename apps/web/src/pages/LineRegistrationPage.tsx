import { lineUsernameBase } from '@itlife/shared';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { PublicBrand } from '../components/PublicBrand';
import { supabase } from '../lib/supabase';
import { ApiError } from '../services/apiClient';
import { getLineSessionToken, lineApiFetch } from '../services/lineApiClient';

type SystemSession = {
  status: 'ready' | 'registration_required' | 'existing_link';
  session?: { access_token: string; refresh_token: string };
};

export function LineRegistrationPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [fullName, setFullName] = useState('');
  const [firstNameEn, setFirstNameEn] = useState('');
  const [lastNameEn, setLastNameEn] = useState('');
  const [employeeCode, setEmployeeCode] = useState('');
  const [department, setDepartment] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [consent, setConsent] = useState(false);
  const [pending, setPending] = useState(false);
  const [username, setUsername] = useState<string | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const baseUsername = lineUsernameBase(firstNameEn, lastNameEn);

  if (!getLineSessionToken()) return <Navigate to="/login" replace />;

  async function establishSession() {
    const result = await lineApiFetch<SystemSession>('/api/v1/line/system-session', { method: 'POST' });
    if (result.status !== 'ready' || !result.session) throw new Error('บัญชียังไม่พร้อมเข้าสู่ระบบ');
    const { error: sessionError } = await supabase.auth.setSession(result.session);
    if (sessionError) throw sessionError;
    setSignedIn(true);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (fullName.trim().split(/\s+/).length < 2 || fullName.trim().length < 2) {
      setError('กรุณากรอกชื่อและนามสกุล');
      return;
    }
    if (!/^[A-Za-z]+(?:[ '-][A-Za-z]+)*$/.test(firstNameEn.trim()) || !/^[A-Za-z]+(?:[ '-][A-Za-z]+)*$/.test(lastNameEn.trim())) {
      setError('กรุณากรอกชื่อและนามสกุลภาษาอังกฤษ');
      return;
    }
    if (!/^[0-9+\-() ]*$/.test(phone.trim())) {
      setError('รูปแบบเบอร์โทรศัพท์ไม่ถูกต้อง');
      return;
    }
    if (password.length < 8 || password.length > 128 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
      setError('รหัสผ่านต้องมีอย่างน้อย 8 ตัว และมีตัวพิมพ์เล็ก ตัวพิมพ์ใหญ่ และตัวเลข');
      return;
    }
    if (password !== confirmPassword) {
      setError('รหัสผ่านทั้งสองช่องไม่ตรงกัน');
      return;
    }
    if (!consent) {
      setError('กรุณายืนยันการใช้บัญชี LINE เข้าสู่ระบบ');
      return;
    }
    setPending(true);
    try {
      const result = await lineApiFetch<{ username: string }>('/api/v1/line/register', {
        method: 'POST',
        body: JSON.stringify({ fullName, firstNameEn, lastNameEn, employeeCode, department, phone, password, consent }),
      });
      setUsername(result.username);
      setPassword('');
      setConfirmPassword('');
      await establishSession();
    } catch (submitError) {
      setError(submitError instanceof ApiError ? submitError.message : 'เข้าสู่ระบบไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setPending(false);
    }
  }

  async function retrySession() {
    setError(null);
    setPending(true);
    try {
      await establishSession();
    } catch (sessionError) {
      setError(sessionError instanceof ApiError ? sessionError.message : 'เข้าสู่ระบบไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setPending(false);
    }
  }

  function continueToApp() {
    const mode = new URLSearchParams(location.search).get('mode');
    navigate(mode === 'status' || mode === 'kb' ? `/line?mode=${mode}` : '/', { replace: true });
  }

  const field = 'public-field w-full px-3 py-2 text-sm';
  const label = 'mb-1 block text-sm font-medium text-ink';
  return (
    <main className="life-public public-auth-page flex min-h-screen items-center justify-center p-4 sm:p-6">
      <div className="public-auth-panel w-full max-w-lg p-6">
        <PublicBrand className="mb-5" />
        {username ? (
          <div className="space-y-4">
            <h1 className="font-display text-2xl font-semibold text-ink">สร้างบัญชีเรียบร้อยแล้ว</h1>
            <p className="text-sm text-ink-secondary">ชื่อผู้ใช้สำหรับเข้าสู่ระบบด้วยรหัสผ่าน</p>
            <p className="rounded-lg bg-surface-header px-4 py-3 text-lg font-bold text-ink" data-testid="line-created-username">{username}</p>
            <p className="text-xs text-ink-secondary">ครั้งต่อไปสามารถเข้าสู่ระบบด้วย LINE หรือชื่อผู้ใช้และรหัสผ่านนี้</p>
            {error && <p role="alert" className="public-notice px-3 py-2 text-sm">{error}</p>}
            <button type="button" disabled={pending} onClick={signedIn ? continueToApp : () => void retrySession()} className="public-primary-button flex w-full items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold disabled:opacity-60">
              {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {signedIn ? 'เข้าสู่ระบบ' : 'ลองเข้าสู่ระบบอีกครั้ง'}
            </button>
          </div>
        ) : (
          <>
            <h1 className="font-display text-2xl font-semibold text-ink">ข้อมูลพนักงาน</h1>
            <p className="mt-1 text-sm text-ink-secondary">กรอกข้อมูลครั้งแรกเพื่อสร้างบัญชีและเชื่อม LINE สำหรับเข้าสู่ระบบ</p>
            <p className="mt-2 text-xs text-ink-secondary">มีบัญชีระบบอยู่แล้ว? <Link className="public-link" to="/login">เข้าสู่บัญชีเดิม</Link> แล้วเชื่อม LINE ที่หน้าโปรไฟล์</p>
            <form onSubmit={(event) => void submit(event)} className="mt-5 space-y-4" noValidate>
              <div><label className={label} htmlFor="line-register-name">ชื่อ–นามสกุล</label><input className={field} id="line-register-name" autoComplete="name" maxLength={160} value={fullName} onChange={(e) => setFullName(e.target.value)} required /></div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div><label className={label} htmlFor="line-register-first">ชื่อภาษาอังกฤษ</label><input className={field} id="line-register-first" autoComplete="given-name" maxLength={80} value={firstNameEn} onChange={(e) => setFirstNameEn(e.target.value)} required /></div>
                <div><label className={label} htmlFor="line-register-last">นามสกุลภาษาอังกฤษ</label><input className={field} id="line-register-last" autoComplete="family-name" maxLength={80} value={lastNameEn} onChange={(e) => setLastNameEn(e.target.value)} required /></div>
              </div>
              <p className="rounded-lg bg-surface-header px-3 py-2 text-xs text-ink-secondary">ชื่อผู้ใช้: <strong className="text-ink">{baseUsername || 'name.l'}</strong> · หากซ้ำระบบจะเติมตัวเลขให้</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <div><label className={label} htmlFor="line-register-code">รหัสพนักงาน (ถ้ามี)</label><input className={field} id="line-register-code" maxLength={50} value={employeeCode} onChange={(e) => setEmployeeCode(e.target.value)} /></div>
                <div><label className={label} htmlFor="line-register-department">หน่วยงาน (ถ้ามี)</label><input className={field} id="line-register-department" maxLength={160} value={department} onChange={(e) => setDepartment(e.target.value)} /></div>
              </div>
              <p className="text-xs text-ink-secondary">ข้อมูลพนักงานที่กรอกจะยังไม่เชื่อมกับทะเบียนพนักงานโดยอัตโนมัติ</p>
              <div><label className={label} htmlFor="line-register-phone">เบอร์โทรศัพท์ (ถ้ามี)</label><input className={field} id="line-register-phone" type="tel" autoComplete="tel" maxLength={30} value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
              <div><label className={label} htmlFor="line-register-password">กำหนดรหัสผ่าน</label><input className={field} id="line-register-password" type="password" autoComplete="new-password" maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} required /><p className="mt-1 text-xs text-ink-secondary">อย่างน้อย 8 ตัว มีตัวพิมพ์เล็ก ตัวพิมพ์ใหญ่ และตัวเลข</p></div>
              <div><label className={label} htmlFor="line-register-confirm">ยืนยันรหัสผ่าน</label><input className={field} id="line-register-confirm" type="password" autoComplete="new-password" maxLength={128} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required /></div>
              <label className="flex items-start gap-2 text-sm text-ink-secondary"><input className="mt-1" type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /><span>ข้าพเจ้ายืนยันให้เชื่อมบัญชี LINE นี้กับบัญชีผู้ใช้เพื่อเข้าสู่ระบบและรับการแจ้งเตือน</span></label>
              {error && <div role="alert" className="public-notice flex items-center gap-2 px-3 py-2 text-sm"><AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />{error}</div>}
              <button type="submit" disabled={pending} className="public-primary-button flex w-full items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold disabled:opacity-60">{pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}สร้างบัญชี</button>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
