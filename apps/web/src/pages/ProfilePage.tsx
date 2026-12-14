import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  Clock3,
  KeyRound,
  Layers,
  Loader2,
  LogIn,
  LogOut,
  Monitor,
  RefreshCw,
  ShieldCheck,
  UserRound,
} from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { ConfirmModal } from '../components/ui/Modal';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardBody, CardHeader } from '../components/ui/Card';
import { PageHeader } from '../components/ui/PageHeader';
import { LineNotificationCard } from '../features/profile/LineNotificationCard';
import { TechnicianSkillPanel } from '../features/technicianSkills/TechnicianSkillPanel';
import { supabase } from '../lib/supabase';
import { ApiError, apiFetch } from '../services/apiClient';
import { useAuth, type MeResponse } from '../stores/authContext';
import { formatThaiDateTime } from '../utils/date';

const profileFormSchema = z.object({
  fullName: z.string().trim().min(1, 'กรุณากรอกชื่อ-สกุล'),
  phone: z
    .string()
    .trim()
    .regex(/^[0-9+\-() ]*$/, 'รูปแบบเบอร์โทรศัพท์ไม่ถูกต้อง')
    .optional()
    .or(z.literal('')),
});

type ProfileForm = z.infer<typeof profileFormSchema>;

const PROFILE_TABS = [
  { key: 'profile', label: 'ข้อมูลส่วนตัว', icon: UserRound },
  { key: 'notifications', label: 'การแจ้งเตือน', icon: Bell },
  { key: 'security', label: 'ความปลอดภัย', icon: ShieldCheck },
  { key: 'skills', label: 'ทักษะและผลงาน', icon: Layers },
] as const;
type ProfileTab = typeof PROFILE_TABS[number]['key'];

interface SecurityActivity {
  id: string;
  source: 'login' | 'audit';
  action: string;
  result: 'success' | 'fail' | 'denied';
  detail: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
}

interface MfaFactors {
  totp: Array<{ id: string; status: string }>;
}

function browserName(): string {
  if (typeof navigator === 'undefined') return 'เบราว์เซอร์ปัจจุบัน';
  const ua = navigator.userAgent;
  if (/Edg\//.test(ua)) return 'Microsoft Edge';
  if (/Chrome\//.test(ua)) return 'Google Chrome';
  if (/Firefox\//.test(ua)) return 'Mozilla Firefox';
  if (/Safari\//.test(ua)) return 'Safari';
  return 'เบราว์เซอร์ปัจจุบัน';
}

function auditActionLabel(action: string): string {
  const labels: Record<string, string> = {
    UPDATE: 'แก้ไขข้อมูล',
    UPDATE_PREFERENCES: 'เปลี่ยนการตั้งค่าโปรไฟล์',
    CHANGE_PASSWORD: 'เปลี่ยนรหัสผ่าน',
    RESET_PASSWORD: 'ผู้ดูแลตั้งรหัสผ่านใหม่',
    UPDATE_MFA: 'เปลี่ยนการตั้งค่า MFA',
  };
  return labels[action] ?? action;
}

function SecurityActivityCard() {
  const [showAll, setShowAll] = useState(false);
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['security-activity'],
    queryFn: () => apiFetch<SecurityActivity[]>('/api/v1/auth/security-activity', undefined, { silent: true }),
  });

  return (
    <Card>
      <CardHeader className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-primary-600" aria-hidden="true" />กิจกรรมความปลอดภัยล่าสุด</CardHeader>
      <CardBody>
        {isLoading && <p className="flex items-center gap-2 text-sm text-ink-secondary"><Loader2 className="h-4 w-4 animate-spin" />กำลังโหลดประวัติความปลอดภัย</p>}
        {isError && <div className="flex items-center justify-between gap-3 text-sm text-red-600"><span>ไม่สามารถโหลดประวัติความปลอดภัยได้</span><button type="button" onClick={() => void refetch()} className="font-semibold underline">ลองใหม่</button></div>}
        {!isLoading && !isError && data?.length === 0 && <p className="text-sm text-ink-secondary">ยังไม่มีรายการกิจกรรม</p>}
        {!isLoading && !isError && data && data.length > 0 && (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {data.slice(0, showAll ? data.length : 5).map((item) => {
              const isSuccess = item.result === 'success';
              const label = item.source === 'login' ? item.action : auditActionLabel(item.action);
              return (
                <div key={item.id} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
                  <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${isSuccess ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40' : 'bg-red-50 text-red-600 dark:bg-red-950/40'}`}>
                    {item.source === 'login' ? <LogIn className="h-4 w-4" aria-hidden="true" /> : <ShieldCheck className="h-4 w-4" aria-hidden="true" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2"><p className="text-sm font-medium text-ink dark:text-ink">{label}</p><Badge variant={isSuccess ? 'success' : 'danger'}>{isSuccess ? 'สำเร็จ' : item.result === 'denied' ? 'ปฏิเสธ' : 'ไม่สำเร็จ'}</Badge></div>
                    <p className="mt-0.5 text-xs text-ink-secondary dark:text-ink-muted">{formatThaiDateTime(item.createdAt)}{item.detail ? ` · ${item.detail}` : ''}</p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {!isLoading && !isError && data && data.length > 5 && (
          <Button variant="ghost" size="sm" className="mt-3" onClick={() => setShowAll(current => !current)}>
            {showAll ? 'แสดงน้อยลง' : `ดูประวัติทั้งหมด (${data.length})`}
          </Button>
        )}
      </CardBody>
    </Card>
  );
}

function ProfilePreferencesCard({ me }: { me: MeResponse }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<boolean>();
  const savedNotifications = me.profile.notification_in_app_enabled ?? true;
  const notificationsEnabled = draft ?? savedNotifications;
  const dirty = notificationsEnabled !== savedNotifications;

  const mutation = useMutation({
    mutationFn: (inAppNotifications: boolean) => apiFetch('/api/v1/auth/preferences', {
      method: 'PATCH',
      body: JSON.stringify({
        timezone: me.profile.timezone ?? 'Asia/Bangkok',
        preferredLanguage: me.profile.preferred_language ?? 'th',
        inAppNotifications,
      }),
    }),
    onSuccess: async (_result, inAppNotifications) => {
      queryClient.setQueryData<MeResponse>(['me'], current => current ? {
        ...current,
        profile: { ...current.profile, notification_in_app_enabled: inAppNotifications },
      } : current);
      setDraft(undefined);
      await queryClient.invalidateQueries({ queryKey: ['me'] });
    },
  });

  return (
    <Card>
      <CardHeader className="flex items-center gap-2"><Bell className="h-4 w-4 text-primary-600" aria-hidden="true" />การแจ้งเตือนและการแสดงผล</CardHeader>
      <CardBody className="space-y-4">
        <div className="rounded-lg bg-surface-header p-3 text-sm dark:bg-surface-page">
          <p className="flex items-center gap-2 font-medium text-ink"><Clock3 className="h-4 w-4 shrink-0 text-primary-600" aria-hidden="true" />ภาษาและเวลาที่ใช้แสดงผล</p>
          <dl className="mt-3 grid gap-3 sm:grid-cols-2">
            <div><dt className="text-xs text-ink-secondary">ภาษา</dt><dd className="mt-1">ไทย</dd></div>
            <div><dt className="text-xs text-ink-secondary">เขตเวลา</dt><dd className="mt-1">กรุงเทพฯ (UTC+07:00)</dd></div>
          </dl>
          <p className="mt-3 text-xs leading-5 text-ink-secondary">ปัจจุบันหน้าจอใช้ภาษาไทย และแสดงวันที่และเวลาตามเวลาประเทศไทย</p>
        </div>

        <label className="flex items-start gap-3 rounded-lg border border-hairline p-3 text-sm dark:border-hairline"><input type="checkbox" role="switch" checked={notificationsEnabled} disabled={mutation.isPending} onChange={(event) => { setDraft(event.target.checked); mutation.reset(); }} className="mt-0.5 h-4 w-4 rounded border-hairline-control text-primary-600 focus:ring-primary-500" /><span><span className="block font-medium text-ink dark:text-ink">แสดงการแจ้งเตือนในระบบ</span><span className="mt-0.5 block text-xs font-normal text-ink-secondary">ตั้งค่าการแจ้งเตือนผ่าน LINE ได้ในส่วนบัญชี LINE</span></span></label>

        <div className="flex flex-wrap items-center gap-3"><Button type="button" size="sm" onClick={() => mutation.mutate(notificationsEnabled)} disabled={!dirty || mutation.isPending} isLoading={mutation.isPending}>{mutation.isPending ? 'กำลังบันทึก' : 'บันทึกการตั้งค่า'}</Button>{mutation.isSuccess && !dirty && <span role="status" className="flex items-center gap-1 text-sm text-emerald-600"><CheckCircle2 className="h-4 w-4" aria-hidden="true" />บันทึกแล้ว</span>}{mutation.isError && <span role="alert" className="text-sm text-red-600">{mutation.error instanceof ApiError ? mutation.error.message : 'บันทึกการตั้งค่าไม่สำเร็จ'}</span>}</div>
      </CardBody>
    </Card>
  );
}

function SecurityControlsCard({ session, signOut }: { session: NonNullable<ReturnType<typeof useAuth>['session']>; signOut: () => Promise<void> }) {
  const [signingOut, setSigningOut] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const mfaQuery = useQuery({
    queryKey: ['mfa-factors'],
    queryFn: async () => {
      const { data, error } = await supabase.auth.mfa.listFactors();
      if (error) throw error;
      return data as MfaFactors;
    },
    enabled: Boolean(session),
    retry: false,
  });
  const mfaEnabled = mfaQuery.data?.totp.some((factor) => factor.status === 'verified') ?? false;
  const expiresAt = session.expires_at ? new Date(session.expires_at * 1000) : null;

  async function logoutAllDevices() {
    setShowLogoutConfirm(false);
    setSigningOut(true);
    try {
      // Supabase signOut() defaults to the global scope and revokes all sessions.
      await signOut();
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <>
    <Card>
      <CardHeader className="flex items-center gap-2"><KeyRound className="h-4 w-4 text-primary-600" aria-hidden="true" />ความปลอดภัยของบัญชี</CardHeader>
      <CardBody className="space-y-4">
        <div className="rounded-lg border border-hairline p-3 dark:border-hairline">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-50 text-primary-700 dark:bg-primary-950/40 dark:text-primary-300"><KeyRound className="h-4 w-4" aria-hidden="true" /></span><div className="min-w-0"><p className="font-semibold text-ink dark:text-ink">ยืนยันตัวตนสองขั้นตอน (MFA)</p><p className="text-xs text-ink-secondary">ใช้แอป Authenticator เพื่อเพิ่มความปลอดภัย</p></div></div>
            {mfaQuery.isFetching ? <span role="status" className="flex items-center gap-2 text-xs text-ink-secondary"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />กำลังตรวจสอบ MFA</span> : mfaQuery.isError ? null : mfaEnabled ? <Badge variant="success">เปิดใช้งานแล้ว</Badge> : <Link to="/mfa?setup=1" className="rounded-lg border border-primary-700 px-3 py-2 text-xs font-semibold text-primary-700 hover:bg-primary-50 dark:text-primary-300">ตั้งค่า MFA</Link>}
          </div>
          {mfaQuery.isError && !mfaQuery.isFetching && <div role="alert" className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-200"><p>ตรวจสอบสถานะ MFA ไม่สำเร็จ กรุณาลองใหม่</p><Button size="sm" variant="outline" onClick={() => void mfaQuery.refetch()}>ตรวจสอบ MFA อีกครั้ง</Button></div>}
        </div>

        <div className="rounded-lg border border-hairline p-3 dark:border-hairline"><div className="flex flex-wrap items-start justify-between gap-3"><div className="flex min-w-0 items-start gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"><Monitor className="h-4 w-4" /></span><div className="min-w-0"><p className="font-semibold text-ink dark:text-ink">การเข้าสู่ระบบบนอุปกรณ์นี้</p><p className="mt-0.5 truncate text-sm text-ink-secondary dark:text-ink-muted">{browserName()} · อุปกรณ์นี้</p><p className="mt-1 text-xs text-ink-secondary">เข้าสู่ระบบล่าสุด {session.user.last_sign_in_at ? formatThaiDateTime(session.user.last_sign_in_at) : 'ไม่ทราบเวลา'}</p></div></div><Badge variant="success">กำลังใช้งาน</Badge></div>{expiresAt && <p className="mt-3 text-xs text-ink-secondary">รอบการเข้าสู่ระบบนี้หมดอายุโดยประมาณ {formatThaiDateTime(expiresAt)}</p>}</div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline-row pt-4 dark:border-slate-800"><p className="text-xs text-ink-secondary">ออกจากระบบทุกอุปกรณ์ที่เคยเข้าสู่ระบบด้วยบัญชีนี้</p><Button type="button" size="sm" variant="danger" onClick={() => setShowLogoutConfirm(true)} disabled={signingOut} isLoading={signingOut}><LogOut className="h-4 w-4" aria-hidden="true" />ออกจากระบบทุกอุปกรณ์</Button></div>
      </CardBody>
    </Card>
    {showLogoutConfirm && <ConfirmModal title="ออกจากระบบทุกอุปกรณ์?" description="ระบบจะออกจากบัญชีนี้ทุกอุปกรณ์ และท่านจะต้องเข้าสู่ระบบใหม่" confirmLabel="ออกจากระบบทุกอุปกรณ์" tone="danger" isPending={signingOut} onClose={() => setShowLogoutConfirm(false)} onConfirm={() => void logoutAllDevices()} />}
    </>
  );
}

export function ProfilePage() {
  const { me, session, isMeLoading, meError, refetchMe, hasPermission, signOut } = useAuth();
  const queryClient = useQueryClient();
  const [saved, setSaved] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const tabsRef = useRef<HTMLDivElement>(null);
  const tabsId = useId();
  const requestedTab = searchParams.get('tab');
  const hasLineResult = ['linked', 'error'].includes(searchParams.get('line') ?? '');
  const activeTab = PROFILE_TABS.find(tab => tab.key === requestedTab)?.key ?? (hasLineResult ? 'notifications' : 'profile');

  useEffect(() => {
    if (!hasLineResult || searchParams.has('tab')) return;
    setSearchParams(current => {
      const next = new URLSearchParams(current);
      next.set('tab', 'notifications');
      return next;
    }, { replace: true, preventScrollReset: true });
  }, [hasLineResult, searchParams, setSearchParams]);

  function selectTab(tab: ProfileTab) {
    setSearchParams(current => {
      const next = new URLSearchParams(current);
      next.set('tab', tab);
      return next;
    }, { preventScrollReset: true });
  }

  const { register, handleSubmit, reset, formState: { errors, dirtyFields } } = useForm<ProfileForm>({
    resolver: zodResolver(profileFormSchema),
    defaultValues: { fullName: '', phone: '' },
  });
  const isDirty = Object.keys(dirtyFields).length > 0;

  useEffect(() => {
    if (me) reset({ fullName: me.profile.full_name, phone: me.profile.phone ?? '' }, { keepDirtyValues: true });
  }, [me, reset]);

  const mutation = useMutation({
    mutationFn: (values: ProfileForm) => apiFetch('/api/v1/auth/profile', { method: 'PATCH', body: JSON.stringify(values) }),
    onMutate: () => setSaved(false),
    onSuccess: async (_result, values) => {
      reset(values);
      setSaved(true);
      await queryClient.invalidateQueries({ queryKey: ['me'] });
    },
  });

  if (isMeLoading) return <div className="flex items-center justify-center py-20" role="status"><Loader2 className="h-6 w-6 animate-spin text-ink-muted" aria-hidden="true" /><span className="sr-only">กำลังโหลดข้อมูลโปรไฟล์</span></div>;

  if (!me || !session) {
    return <div className="mx-auto flex max-w-lg flex-col items-center rounded-xl border border-amber-200 bg-amber-50 px-6 py-10 text-center dark:border-amber-900/60 dark:bg-amber-950/30" role="alert"><AlertCircle className="h-8 w-8 text-amber-600 dark:text-amber-400" aria-hidden="true" /><h1 className="mt-3 text-lg font-semibold text-ink dark:text-ink">โหลดข้อมูลโปรไฟล์ไม่สำเร็จ</h1><p className="mt-1 text-sm text-ink-secondary dark:text-ink-muted">{meError ? 'ไม่สามารถเชื่อมต่อบริการข้อมูลผู้ใช้ได้ กรุณาลองใหม่' : 'ไม่พบข้อมูลผู้ใช้สำหรับบัญชีนี้'}</p><button type="button" onClick={refetchMe} className="mt-5 flex items-center gap-2 rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700"><RefreshCw className="h-4 w-4" aria-hidden="true" />ลองใหม่</button></div>;
  }

  const initials = me.profile.full_name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('') || 'IT';
  const permissionModules = new Set(me.permissions.map((permission) => permission.split('.')[0])).size;
  const department = me.employeeDirectory?.department?.name_th ?? 'ยังไม่ได้ระบุใน Employee Master';
  const position = me.employeeDirectory?.position?.name_th ?? 'ยังไม่ได้ระบุใน Employee Master';

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader eyebrow="ตั้งค่าและบัญชี / โปรไฟล์" title="โปรไฟล์ของฉัน" description="ข้อมูลส่วนตัว การแจ้งเตือน และความปลอดภัย เลือกดูเฉพาะหมวดที่ต้องการ" leading={<UserRound className="h-4 w-4" aria-hidden="true" />} />

      <div ref={tabsRef} role="tablist" aria-label="หมวดโปรไฟล์" className="grid grid-cols-2 gap-2 rounded-card border border-hairline bg-surface p-2 shadow-card sm:grid-cols-4">
        {PROFILE_TABS.map((tab, index) => {
          const selected = activeTab === tab.key;
          const Icon = tab.icon;
          return <button
            key={tab.key}
            id={`${tabsId}-tab-${tab.key}`}
            type="button"
            role="tab"
            aria-controls={`${tabsId}-panel-${tab.key}`}
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => selectTab(tab.key)}
            onKeyDown={event => {
              let nextIndex: number;
              if (event.key === 'ArrowRight') nextIndex = (index + 1) % PROFILE_TABS.length;
              else if (event.key === 'ArrowLeft') nextIndex = (index + PROFILE_TABS.length - 1) % PROFILE_TABS.length;
              else if (event.key === 'Home') nextIndex = 0;
              else if (event.key === 'End') nextIndex = PROFILE_TABS.length - 1;
              else return;
              event.preventDefault();
              selectTab(PROFILE_TABS[nextIndex].key);
              tabsRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIndex]?.focus();
            }}
            className={`flex min-h-[44px] min-w-0 items-center justify-center gap-2 rounded-life px-3 py-2 text-sm font-semibold transition-colors ${selected ? 'bg-primary-600 text-white shadow-action' : 'text-ink-secondary hover:bg-surface-header hover:text-ink'}`}
          >
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" /><span>{tab.label}</span>
          </button>;
        })}
      </div>

      <section role="tabpanel" id={`${tabsId}-panel-profile`} aria-labelledby={`${tabsId}-tab-profile`} hidden={activeTab !== 'profile'} tabIndex={0}>

      <div className="space-y-4">
        <div className="life-highlight flex flex-wrap items-center justify-between gap-4 rounded-card p-4 text-white shadow-card">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white/15 text-lg font-bold" aria-hidden="true">{initials}</span>
            <div className="min-w-0"><p className="break-words text-base font-bold">{me.profile.full_name}</p><p className="mt-0.5 break-all text-xs">{me.profile.employee_code ?? me.profile.username ?? me.profile.email}</p></div>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="inline-flex items-center gap-2 rounded-life bg-white/10 px-3 py-2"><span className={me.profile.status === 'active' ? 'h-2 w-2 rounded-full bg-green-400' : 'h-2 w-2 rounded-full bg-slate-400'} aria-hidden="true" />{me.profile.status === 'active' ? 'บัญชีพร้อมใช้งาน' : 'บัญชีถูกระงับ'}</span>
            <span>{me.roles.length} บทบาท · {me.permissions.length} สิทธิ์ · {permissionModules} โมดูล</span>
          </div>
        </div>
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(260px,1fr)]">
          <Card><CardHeader>แก้ไขข้อมูลส่วนตัว</CardHeader><CardBody>
            <form data-ui="form-grid" onSubmit={handleSubmit((values) => { if (!mutation.isPending) mutation.mutate(values); })} onChange={() => { setSaved(false); if (mutation.isError) mutation.reset(); }} className="space-y-4" noValidate>
              <fieldset disabled={mutation.isPending} className="grid min-w-0 gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2"><span className="mb-1 block text-sm font-medium text-ink-secondary dark:text-ink-muted">{me.profile.username ? 'ชื่อผู้ใช้เข้าสู่ระบบ' : 'อีเมล'}</span><p className="text-sm text-ink dark:text-ink">{me.profile.username ?? me.profile.email}</p></div>
                <div>
                  <label htmlFor="fullName" className="mb-1 block text-sm font-medium text-ink dark:text-ink-muted">ชื่อ-สกุล</label>
                  <input id="fullName" aria-invalid={Boolean(errors.fullName)} aria-describedby={errors.fullName ? 'fullName-error' : undefined} className="w-full rounded-lg border border-hairline-control px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500 disabled:opacity-60 dark:border-hairline-control dark:bg-surface-page dark:text-ink" {...register('fullName')} />
                  {errors.fullName && <p id="fullName-error" className="mt-1 text-xs text-red-600">{errors.fullName.message}</p>}
                </div>
                <div>
                  <label htmlFor="phone" className="mb-1 block text-sm font-medium text-ink dark:text-ink-muted">เบอร์โทรศัพท์</label>
                  <input id="phone" type="tel" aria-invalid={Boolean(errors.phone)} aria-describedby={errors.phone ? 'phone-error' : undefined} className="w-full rounded-lg border border-hairline-control px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500 disabled:opacity-60 dark:border-hairline-control dark:bg-surface-page dark:text-ink" {...register('phone')} />
                  {errors.phone && <p id="phone-error" className="mt-1 text-xs text-red-600">{errors.phone.message}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
                  <Button type="submit" disabled={!isDirty || mutation.isPending} isLoading={mutation.isPending}>{mutation.isPending ? 'กำลังบันทึก' : 'บันทึก'}</Button>
                  {saved && !isDirty && <span role="status" className="flex items-center gap-1 text-sm text-emerald-600"><CheckCircle2 className="h-4 w-4" aria-hidden="true" />บันทึกแล้ว</span>}
                </div>
              </fieldset>
              {mutation.isError && <p role="alert" className="text-sm text-red-600">{mutation.error instanceof ApiError ? mutation.error.message : 'บันทึกข้อมูลส่วนตัวไม่สำเร็จ กรุณาลองใหม่'}</p>}
            </form>
            <div className="mt-5 border-t border-hairline-row pt-4">
              <p className="text-sm font-semibold text-ink">ข้อมูลจาก Employee Master</p>
              <dl className="mt-3 grid grid-cols-2 gap-4 text-sm">
                <div className="min-w-0"><dt className="text-xs text-ink-secondary">หน่วยงาน</dt><dd className="mt-1 break-words font-medium">{department}</dd></div>
                <div className="min-w-0"><dt className="text-xs text-ink-secondary">ตำแหน่ง</dt><dd className="mt-1 break-words font-medium">{position}</dd></div>
              </dl>
              <p className="mt-3 text-xs text-ink-secondary">ข้อมูลหน่วยงานและตำแหน่งแก้ไขได้โดยผู้ดูแล Employee Master</p>
            </div>
          </CardBody></Card>
          <Card><CardHeader className="flex items-center gap-2"><KeyRound className="h-4 w-4 text-primary-600" />บทบาทและขอบเขตสิทธิ์</CardHeader><CardBody><div className="flex flex-wrap gap-2">{me.roles.map((role) => <Badge key={role.role_key} variant="info">{role.role_name_th}</Badge>)}{me.roles.length === 0 && <span className="text-sm text-ink-secondary">ยังไม่ได้กำหนดบทบาท</span>}</div><div className="mt-4 flex items-start gap-2 rounded-lg bg-surface-header p-3 text-xs text-ink-secondary dark:bg-surface-page"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary-600" /><span>บัญชีนี้เข้าถึง {permissionModules} โมดูล จากสิทธิ์ที่มีผลจริง {me.permissions.length} รายการ หากต้องการเปลี่ยนสิทธิ์ให้ติดต่อผู้ดูแลระบบ</span></div></CardBody></Card>
        </div>
      </div>
      </section>

      <section role="tabpanel" id={`${tabsId}-panel-notifications`} aria-labelledby={`${tabsId}-tab-notifications`} hidden={activeTab !== 'notifications'} tabIndex={0}>
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(280px,0.9fr)_minmax(0,1.3fr)]">
          <ProfilePreferencesCard me={me} />
          <LineNotificationCard />
        </div>
      </section>

      <section role="tabpanel" id={`${tabsId}-panel-security`} aria-labelledby={`${tabsId}-tab-security`} hidden={activeTab !== 'security'} tabIndex={0}>
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <SecurityControlsCard session={session} signOut={signOut} />
          <SecurityActivityCard />
        </div>
      </section>

      <section role="tabpanel" id={`${tabsId}-panel-skills`} aria-labelledby={`${tabsId}-tab-skills`} hidden={activeTab !== 'skills'} tabIndex={0}>
        <div className="space-y-4">
          {hasPermission('technician_skill.view') && <Card><CardBody className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-sm font-semibold">ตารางทักษะทั้งทีม</p><p className="text-xs text-ink-secondary">เทียบระดับทักษะของเจ้าหน้าที่ทุกคน</p></div><Link to="/admin/technician-skills" className="inline-flex min-h-[44px] items-center rounded-life border border-hairline-control px-3 text-sm font-semibold text-[var(--color-action)]">เปิดตารางทักษะช่าง</Link></CardBody></Card>}
          <TechnicianSkillPanel compact />
        </div>
      </section>
    </div>
  );
}
