import { Loader2 } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { apiFetch } from '../services/apiClient';
import { clearLineSessionToken, getLineBrowserProof, lineApiFetch, setLineSessionToken } from '../services/lineApiClient';

/** Backend returns the app session in the URL fragment, which is never sent in HTTP requests or referrers. */
export function LineCallbackPage() {
  const navigate = useNavigate();
  const handled = useRef(false);

  useEffect(() => {
    // Strict Mode may replay this effect after navigation has already cleared the fragment.
    if (handled.current) return;
    handled.current = true;
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const token = params.get('token');
    const error = params.get('error');
    const linkIntent = sessionStorage.getItem('line_link_intent');
    sessionStorage.removeItem('line_link_intent');
    const mode = params.get('mode') ?? (error ? linkIntent : null);
    if ((mode === 'link' || mode === 'link_login') && linkIntent !== mode) {
      navigate('/profile?line=error', { replace: true });
      return;
    }
    if (token) setLineSessionToken(token);

    // โหมด link มาจากผู้ใช้ที่ล็อกอินแอปอยู่แล้วและเพิ่งพิสูจน์ตัวตนกับ LINE เสร็จ
    // จังหวะนี้เบราว์เซอร์ถือหลักฐานครบทั้งสองฝั่ง จึงเป็นจุดเดียวที่ผูกบัญชีให้ตัวเองได้
    if (mode === 'link' || mode === 'link_login') {
      if (!token) {
        navigate('/profile?line=error', { replace: true });
        return;
      }
      void apiFetch(mode === 'link_login' ? '/api/v1/line/my-link/login' : '/api/v1/line/my-link', {
        method: 'POST',
        headers: { 'x-line-session': token, 'x-line-browser-proof': getLineBrowserProof() ?? '' },
        body: JSON.stringify({ acknowledged: true }),
      }, { silent: true })
        .then(() => {
          // การเชื่อมไม่ได้ต้องการ session ของพอร์ทัล LINE ต่อ — ปล่อยทิ้งไว้จะสับสนกับบัญชีผู้ใช้ในแอป
          clearLineSessionToken();
          navigate(mode === 'link_login' ? '/profile?line=login-enabled' : '/profile?line=linked', { replace: true });
        })
        .catch(() => navigate('/profile?line=error', { replace: true }));
      return;
    }

    if (!token) {
      const message = error || 'เข้าสู่ระบบ LINE ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง';
      navigate(`/login?error=${encodeURIComponent(message)}`, { replace: true });
      return;
    }

    const search = mode === 'status' || mode === 'kb' ? `?mode=${mode}` : '';
    void lineApiFetch<{
      status: 'ready' | 'registration_required' | 'existing_link';
      session?: { access_token: string; refresh_token: string };
    }>('/api/v1/line/system-session', { method: 'POST' }).then(async (result) => {
      if (result.status === 'registration_required') {
        navigate(`/line/register${search}`, { replace: true });
        return;
      }
      if (result.status === 'existing_link') {
        navigate(`/line${search ? `${search}&` : '?'}login=existing`, { replace: true });
        return;
      }
      if (!result.session) throw new Error('ไม่สามารถสร้างเซสชันเข้าสู่ระบบ');
      const { error: sessionError } = await supabase.auth.setSession(result.session);
      if (sessionError) throw sessionError;
      navigate(search ? `/line${search}` : '/', { replace: true });
    }).catch((sessionError: unknown) => {
      const message = sessionError instanceof Error ? sessionError.message : 'เข้าสู่ระบบ LINE ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง';
      navigate(`/login?error=${encodeURIComponent(message)}`, { replace: true });
    });
  }, [navigate]);

  return (
    <main className="life-public flex min-h-screen items-center justify-center">
      <Loader2 className="h-6 w-6 animate-spin text-ink-muted" aria-hidden="true" />
      <span className="sr-only">กำลังดำเนินการเชื่อมบัญชี LINE</span>
    </main>
  );
}
