import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Link2, Link2Off, Loader2, MessageCircle } from 'lucide-react';
import { useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { TurnstileWidget, type TurnstileWidgetHandle } from '../../components/TurnstileWidget';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import { ApiError, apiFetch } from '../../services/apiClient';
import { prepareLineBrowserProof } from '../../services/lineApiClient';
import { formatThaiDateTime } from '../../utils/date';

export interface LineLinkedAccount {
  id: string;
  displayName: string;
  pictureUrl: string;
  fullName: string;
  linkStatus: string;
  friendStatus: string;
  linkedAt: string | null;
  lastUsedAt?: string | null;
  loginEnabled?: boolean;
}

interface LineNotificationPreferences {
  disabledTypes: string[];
  updatedAt: string | null;
}

interface LineLinkState {
  available: boolean;
  unavailableReason: string;
  loginAvailable?: boolean;
  account: LineLinkedAccount | null;
  notificationPreferences?: LineNotificationPreferences;
}

/** สิ่งที่จะได้รับทาง LINE เมื่อเชื่อมบัญชีแล้ว — เขียนจากมุมผู้ใช้ ไม่ใช่ชื่อ event ในระบบ */
const WHAT_YOU_GET = [
  'งานที่ได้รับมอบหมายและงานที่ถูกส่งต่อมาให้ท่าน',
  'เตือนเมื่องานใกล้ผิด SLA และเมื่อผิด SLA แล้ว',
  'เอกสารและคำขอสิทธิ์ที่รอท่านอนุมัติ',
  'ข้อความใหม่ในใบงานที่ท่านเกี่ยวข้อง',
];

const NOTIFICATION_TYPES = [
  ['ticket_assigned', 'ได้รับมอบหมายงานแจ้งซ่อม'],
  ['ticket_status_changed', 'อัปเดตสถานะใบงาน'],
  ['ticket_comment', 'ข้อความใหม่ในใบงาน'],
  ['ticket_closed', 'ปิดงานเรียบร้อย'],
  ['response_warning', 'ใกล้ผิด Response SLA'],
  ['response_breached', 'ผิด Response SLA แล้ว'],
  ['resolution_warning', 'ใกล้ผิด Resolution SLA'],
  ['resolution_breached', 'ผิด Resolution SLA แล้ว'],
  ['workflow_approval', 'เอกสารหรือคำขอที่รออนุมัติ'],
  ['task_reminder', 'เตือนงานของฉัน'],
  ['incident_assigned', 'ได้รับมอบหมาย Incident'],
  ['vulnerability_status', 'อัปเดตช่องโหว่'],
  ['license_expiry', 'ใบอนุญาตใกล้หมดอายุ'],
  ['contract_expiry', 'สัญญาใกล้หมดอายุ'],
] as const;

function ResultBanner({ result, onDismiss }: { result: 'linked' | 'login-enabled' | 'error'; onDismiss: () => void }) {
  const linked = result !== 'error';
  return (
    <div
      role="status"
      className={`flex items-start gap-2 rounded-lg px-3 py-2 text-xs ${linked
        ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'
        : 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200'}`}
    >
      {linked
        ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
      <span className="min-w-0">
        {linked
          ? result === 'login-enabled' ? 'เปิดใช้ LINE สำหรับเข้าสู่ระบบเรียบร้อยแล้ว' : 'เชื่อมบัญชี LINE เรียบร้อยแล้ว การแจ้งเตือนถัดไปจะส่งเข้าแชท LINE ของท่านด้วย'
          : 'เชื่อมบัญชี LINE ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง หรือติดต่อส่วนงาน IT หากยังไม่ได้'}
      </span>
      <button type="button" onClick={onDismiss} className="ml-auto shrink-0 font-bold hover:underline">ปิด</button>
    </div>
  );
}

/**
 * ผู้ใช้เชื่อมบัญชี LINE ของตัวเองได้จากที่นี่ ไม่ต้องรอผู้ดูแลกดให้
 * ปุ่มพาไปทำ LINE Login แล้วกลับมาผูกที่ /line/callback ซึ่งถือทั้ง session ของแอปและของ LINE
 */
export function LineNotificationCard() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [starting, setStarting] = useState(false);
  const [captchaToken, setCaptchaToken] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const turnstileRef = useRef<TurnstileWidgetHandle>(null);
  const [consentAcknowledged, setConsentAcknowledged] = useState(false);
  const [loginConsentAcknowledged, setLoginConsentAcknowledged] = useState(false);
  const result = searchParams.get('line');

  const { data, isLoading } = useQuery({
    queryKey: ['line-my-link'],
    queryFn: () => apiFetch<LineLinkState>('/api/v1/line/my-link', undefined, { silent: true }),
  });

  const unlink = useMutation({
    mutationFn: () => apiFetch('/api/v1/line/my-link', { method: 'DELETE' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['line-my-link'] }),
  });

  const preferenceMutation = useMutation({
    mutationFn: (disabledTypes: string[]) => apiFetch('/api/v1/line/my-link/preferences', {
      method: 'PATCH', body: JSON.stringify({ disabledTypes }),
    }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['line-my-link'] }),
  });

  async function startLinking(returnMode: 'link' | 'link_login') {
    if (!captchaToken || starting) return;
    setLinkError(null);
    setStarting(true);
    try {
      const browserProofHash = await prepareLineBrowserProof();
      const { url } = await apiFetch<{ url: string }>('/api/v1/line/login-url', {
        method: 'POST', body: JSON.stringify({ returnMode, turnstileToken: captchaToken, browserProofHash }),
      }, { silent: true });
      sessionStorage.setItem('line_link_intent', returnMode);
      window.location.href = url;
    } catch (error) {
      setLinkError(error instanceof ApiError ? error.message : 'เริ่มเชื่อมบัญชี LINE ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      turnstileRef.current?.reset();
      setStarting(false);
    }
  }

  function dismissResult() {
    const next = new URLSearchParams(searchParams);
    next.delete('line');
    setSearchParams(next, { replace: true });
  }

  const account = data?.account ?? null;
  const notFriend = Boolean(account) && account!.friendStatus !== 'Friend';

  return (
    <Card>
      <CardHeader className="flex items-center gap-2">
        <MessageCircle className="h-4 w-4 text-primary-600" aria-hidden="true" />
        <span className="flex-1">บัญชี LINE และการแจ้งเตือน</span>
        {!isLoading && data?.available && <Badge variant={account ? 'success' : 'neutral'}>{account ? 'เชื่อมแล้ว' : 'ยังไม่เชื่อม'}</Badge>}
      </CardHeader>
      <CardBody className="space-y-3 text-sm">
        {(result === 'linked' || result === 'login-enabled' || result === 'error') && <ResultBanner result={result} onDismiss={dismissResult} />}

        {isLoading && (
          <p className="flex items-center gap-2 text-ink-secondary" role="status">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            กำลังตรวจสอบการเชื่อมบัญชี
          </p>
        )}

        {!isLoading && data && !data.available && (
          <p className="rounded-lg bg-surface-header px-3 py-2 text-xs text-ink-secondary dark:bg-surface-page dark:text-ink-muted">
            {data.unavailableReason || 'ระบบยังไม่เปิดการแจ้งเตือนผ่าน LINE'} — เมื่อผู้ดูแลเปิดใช้งานแล้วท่านจะเชื่อมบัญชีได้จากหน้านี้
          </p>
        )}

        {!isLoading && data?.available && !account && (
          <>
            <p className="text-ink-secondary dark:text-ink-muted">
              เชื่อมบัญชี LINE ของท่านกับบัญชีผู้ใช้นี้ เพื่อรับการแจ้งเตือนเข้าแชท LINE ควบคู่กับกระดิ่งในระบบ
            </p>
            <ul className="ml-4 list-disc space-y-1 text-xs text-ink-secondary dark:text-ink-muted">
              {WHAT_YOU_GET.map((item) => <li key={item}>{item}</li>)}
            </ul>
            <p className="rounded-lg bg-surface-header px-3 py-2 text-xs text-ink-secondary dark:bg-surface-page dark:text-ink-muted">
              ก่อนเชื่อม กรุณาเพิ่มเพื่อนกับ LINE Official Account ของส่วนงาน IT ก่อน มิฉะนั้นข้อความจะส่งไปไม่ถึง
            </p>
            <label className="flex items-start gap-2 text-xs text-ink-secondary dark:text-ink-muted">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 rounded border-hairline-control text-primary-600 focus:ring-primary-500"
                checked={consentAcknowledged}
                onChange={(event) => { setConsentAcknowledged(event.target.checked); setLoginConsentAcknowledged(false); setCaptchaToken(''); }}
              />
              <span>ข้าพเจ้ายินยอมให้ระบบเชื่อมบัญชี LINE นี้กับบัญชีผู้ใช้ เพื่อรับการแจ้งเตือนที่เกี่ยวข้อง</span>
            </label>
            {consentAcknowledged && <TurnstileWidget ref={turnstileRef} action="login" onTokenChange={setCaptchaToken} />}
            {linkError && <p className="text-xs text-red-600" role="alert">{linkError}</p>}
            <Button type="button" onClick={() => void startLinking('link')} isLoading={starting} disabled={starting || !consentAcknowledged || !captchaToken}>
              <Link2 className="h-4 w-4" aria-hidden="true" />
              เชื่อมบัญชี LINE ของฉัน
            </Button>
          </>
        )}

        {!isLoading && !account && data?.loginAvailable && (
          <div className="space-y-3 rounded-lg border border-hairline p-3">
            <p className="font-medium text-ink">เชื่อม LINE เพื่อเข้าสู่ระบบ</p>
            <p className="text-xs text-ink-secondary">ยืนยันบัญชี LINE เพื่อใช้เข้าสู่บัญชีผู้ใช้ปัจจุบัน</p>
            <label className="flex items-start gap-2 text-xs text-ink-secondary">
              <input type="checkbox" className="mt-0.5 h-4 w-4" checked={loginConsentAcknowledged}
                onChange={(event) => { setLoginConsentAcknowledged(event.target.checked); setConsentAcknowledged(false); setCaptchaToken(''); }} />
              <span>ข้าพเจ้ายินยอมให้เชื่อม LINE นี้กับบัญชีผู้ใช้เพื่อเข้าสู่ระบบและรับการแจ้งเตือนที่เกี่ยวข้อง</span>
            </label>
            {loginConsentAcknowledged && <TurnstileWidget ref={turnstileRef} action="login" onTokenChange={setCaptchaToken} />}
            {linkError && <p className="text-xs text-red-600" role="alert">{linkError}</p>}
            <Button type="button" onClick={() => void startLinking('link_login')} isLoading={starting} disabled={starting || !loginConsentAcknowledged || !captchaToken}>
              เชื่อม LINE เพื่อเข้าสู่ระบบ
            </Button>
          </div>
        )}

        {!isLoading && account && (
          <>
            <div className="flex items-center gap-3 rounded-lg border border-hairline p-3 dark:border-hairline">
              {account.pictureUrl
                ? <img src={account.pictureUrl} alt="" className="h-11 w-11 shrink-0 rounded-xl object-cover" />
                : (
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-700 text-xs font-bold text-white" aria-hidden="true">
                    LINE
                  </span>
                )}
              <div className="min-w-0">
                <p className="truncate font-semibold text-ink dark:text-ink">{account.displayName || account.fullName || 'บัญชี LINE ของท่าน'}</p>
                <p className="mt-0.5 text-xs text-ink-secondary dark:text-ink-muted">
                  {account.linkedAt ? `เชื่อมเมื่อ ${formatThaiDateTime(account.linkedAt)}` : 'เชื่อมกับบัญชีผู้ใช้นี้แล้ว'}
                </p>
                {account.lastUsedAt && <p className="text-xs text-ink-muted">ใช้ล่าสุด {formatThaiDateTime(account.lastUsedAt)}</p>}
              </div>
            </div>

            {account.loginEnabled ? (
              <p className="text-xs text-ink-secondary">เปิดใช้ LINE สำหรับเข้าสู่ระบบแล้ว หากยกเลิกการเชื่อมจะปิดการเข้าสู่ระบบผ่าน LINE ด้วย</p>
            ) : (data?.loginAvailable ?? data?.available) && account.linkStatus !== 'Suspended' ? (
              <div className="space-y-3 rounded-lg border border-hairline p-3">
                <p className="font-medium text-ink">ใช้ LINE เข้าสู่ระบบ</p>
                <p className="text-xs text-ink-secondary">ยืนยันบัญชี LINE อีกครั้งเพื่อเปิดใช้เข้าสู่ระบบด้วยบัญชีนี้</p>
                <label className="flex items-start gap-2 text-xs text-ink-secondary">
                  <input type="checkbox" className="mt-0.5 h-4 w-4" checked={loginConsentAcknowledged}
                    onChange={(event) => { setLoginConsentAcknowledged(event.target.checked); setCaptchaToken(''); }} />
                  <span>ข้าพเจ้ายินยอมให้ใช้ LINE นี้เข้าสู่บัญชีผู้ใช้ปัจจุบัน</span>
                </label>
                {loginConsentAcknowledged && <TurnstileWidget ref={turnstileRef} action="login" onTokenChange={setCaptchaToken} />}
                {linkError && <p className="text-xs text-red-600" role="alert">{linkError}</p>}
                <Button type="button" onClick={() => void startLinking('link_login')} isLoading={starting} disabled={starting || !loginConsentAcknowledged || !captchaToken}>
                  เปิดใช้ LINE เข้าสู่ระบบ
                </Button>
              </div>
            ) : null}

            {account.linkStatus === 'Suspended' && (
              <p className="flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                บัญชี LINE นี้ถูกระงับ จะยังไม่ได้รับการแจ้งเตือนจนกว่าผู้ดูแลจะปลดระงับ
              </p>
            )}
            {notFriend && account.linkStatus !== 'Suspended' && (
              <p className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                {account.friendStatus === 'Blocked'
                  ? 'ท่านบล็อก LINE Official Account ของส่วนงาน IT อยู่ กรุณาปลดบล็อกเพื่อให้ข้อความส่งถึง'
                  : 'ยังไม่พบว่าท่านเพิ่มเพื่อนกับ LINE Official Account ของส่วนงาน IT ข้อความอาจส่งไปไม่ถึง'}
              </p>
            )}

            <div className="rounded-lg border border-hairline p-3 dark:border-hairline">
              <p className="font-medium text-ink dark:text-ink">เลือกประเภทการแจ้งเตือนทาง LINE</p>
              <p className="mt-1 text-xs text-ink-secondary dark:text-ink-muted">ปิดเฉพาะประเภทที่ไม่ต้องการได้ โดยการแจ้งเตือนในระบบจะยังคงอยู่</p>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {NOTIFICATION_TYPES.map(([type, label]) => {
                  const disabledTypes = data?.notificationPreferences?.disabledTypes ?? [];
                  return (
                    <label key={type} className="flex items-center gap-2 text-xs text-ink-secondary dark:text-ink-muted">
                      <input
                        type="checkbox"
                        className="h-4 w-4 rounded border-hairline-control text-primary-600 focus:ring-primary-500"
                        checked={!disabledTypes.includes(type)}
                        disabled={preferenceMutation.isPending}
                        onChange={(event) => {
                          const next = event.target.checked
                            ? disabledTypes.filter((item) => item !== type)
                            : [...disabledTypes, type];
                          preferenceMutation.mutate(next);
                        }}
                      />
                      {label}
                    </label>
                  );
                })}
              </div>
              {preferenceMutation.isError && <p className="mt-2 text-xs text-red-600">บันทึกการตั้งค่าไม่สำเร็จ กรุณาลองใหม่</p>}
            </div>

            <Button
              type="button"
              variant="outline"
              onClick={() => unlink.mutate()}
              isLoading={unlink.isPending}
              disabled={unlink.isPending}
            >
              <Link2Off className="h-4 w-4" aria-hidden="true" />
              ยกเลิกการเชื่อมบัญชี
            </Button>
          </>
        )}
      </CardBody>
    </Card>
  );
}
