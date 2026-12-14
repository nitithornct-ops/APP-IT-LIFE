import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  Clock3,
  Download,
  Gauge,
  Minus,
  Pin,
  RefreshCw,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BackupHealthCard } from '../features/dashboard/BackupHealthCard';
import { DashboardUrgentItems } from '../features/dashboard/DashboardUrgentItems';
import { OnboardingCard } from '../features/onboarding/OnboardingCard';
import { DetailLink as Link } from '../components/ui/DetailLink';
import { DataTable } from '../components/table/DataTable';
import { Button } from '../components/ui/Button';
import { Card, CardBody, CardHeader } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { KpiStrip } from '../components/ui/KpiStrip';
import { LoadingState } from '../components/ui/AsyncState';
import { QueryError } from '../components/ui/QueryError';
import { StatusBadge, type StatusTone } from '../components/ui/StatusBadge';
import { dashboardDueLabel, dashboardMetricPercent } from '../features/dashboard/dashboardDisplay';
import { ExecutiveServiceAnalytics } from '../features/dashboard/ExecutiveServiceAnalytics';
import { OperationalOverview } from '../features/dashboard/OperationalOverview';
import { apiFetch } from '../services/apiClient';
import { useAuth } from '../stores/authContext';
import type { BackupDashboardSummary } from '../types/backupMonitoring';
import type { DashboardDecision, DashboardMetric, DashboardMode, DashboardSummary, DashboardTone, DashboardTrend } from '../types/dashboard';
import { downloadCsv } from '../utils/csv';
import { formatThaiDate, formatThaiDateTime } from '../utils/date';

const LEAD_OPTIONS = [
  { value: 7, label: '7 วัน' },
  { value: 30, label: '30 วัน' },
  { value: 90, label: '90 วัน' },
];

const MODE_COPY: Record<DashboardMode, { eyebrow: string; title: string; description: string }> = {
  executive: { eyebrow: 'Executive overview', title: 'ภาพรวมการกำกับดูแลและความเสี่ยง', description: 'ติดตามเหตุการณ์สำคัญ งานเกินกำหนด และสุขภาพมาตรการควบคุมจากข้อมูลที่ท่านเข้าถึงได้' },
  privacy: { eyebrow: 'Privacy & DPO overview', title: 'ภาพรวมการคุ้มครองข้อมูลส่วนบุคคล', description: 'จัดลำดับ Incident ข้อมูลส่วนบุคคลและเส้นตายที่ต้องดำเนินการก่อน' },
  operations: { eyebrow: 'IT operations overview', title: 'ศูนย์ควบคุมงานปฏิบัติการไอที', description: 'เห็น Ticket คำขอบริการ งานส่วนตัว และเหตุการณ์ที่ต้องเร่งจัดการในหน้าเดียว' },
  personal: { eyebrow: 'My service overview', title: 'งานและคำขอของฉัน', description: 'ติดตามรายการที่เกี่ยวข้องกับท่าน โดยระบบจำกัดข้อมูลตามสิทธิ์และ RLS อัตโนมัติ' },
};

const TONE = {
  primary: { bar: 'bg-primary-600' },
  teal: { bar: 'bg-success-600' },
  amber: { bar: 'bg-warning-600' },
  danger: { bar: 'bg-danger-700' },
  gray: { bar: 'bg-slate-400' },
} satisfies Record<DashboardTone, { bar: string }>;

const STATUS_TONE: Record<DashboardTone, StatusTone> = {
  primary: 'primary',
  teal: 'success',
  amber: 'warning',
  danger: 'danger',
  gray: 'secondary',
};

const KPI_STORAGE_PREFIX = 'itlife-dashboard-kpis:';

function kpiStorageKey(mode: DashboardMode, userId?: string): string {
  return `${KPI_STORAGE_PREFIX}${userId ?? 'anonymous'}:${mode}`;
}

function metricKey(metric: DashboardMetric, index: number): string {
  return metric.key ?? `${metric.label}-${index}`;
}

function readPinnedKpis(mode: DashboardMode, userId?: string): string[] | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(kpiStorageKey(mode, userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === 'string') : null;
  } catch {
    return null;
  }
}

function savePinnedKpis(mode: DashboardMode, keys: string[], userId?: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(kpiStorageKey(mode, userId), JSON.stringify(keys));
  } catch {
    // localStorage may be unavailable in private browsing; the in-memory state still works.
  }
}

function withDashboardContext(path: string, leadDays: number): string {
  const [pathname, query = ''] = path.split('?');
  const params = new URLSearchParams(query);
  params.set('fromDashboard', '1');
  params.set('dashboardRange', String(leadDays));
  return `${pathname}?${params.toString()}`;
}

function Freshness({ generatedAt, className = '' }: { generatedAt: string; className?: string }) {
  return <span className={`inline-flex items-center gap-1.5 font-mono text-[10px] text-ink-muted ${className}`} title={`ข้อมูล ณ เวลา ${formatThaiDateTime(generatedAt)}`}>
    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
    ข้อมูล ณ เวลา {formatThaiDateTime(generatedAt)}
  </span>;
}

function TrendCard({ trend, generatedAt }: { trend: DashboardTrend; generatedAt: string }) {
  const isUp = trend.delta > 0;
  const isDown = trend.delta < 0;
  const TrendIcon = isUp ? TrendingUp : isDown ? TrendingDown : Minus;
  const tone = isUp ? 'text-amber-600' : isDown ? 'text-emerald-600' : 'text-ink-secondary';
  const percent = trend.percent === null ? '—' : `${trend.percent > 0 ? '+' : ''}${trend.percent}%`;
  return <Card className="overflow-hidden" data-testid="dashboard-trend">
    <CardHeader className="flex flex-wrap items-center justify-between gap-2">
      <span className="flex items-center gap-2"><BarChart3 className="h-4 w-4 text-primary-600" aria-hidden="true" />แนวโน้มเดือนนี้เทียบเดือนก่อน</span>
      <Freshness generatedAt={generatedAt} />
    </CardHeader>
    <CardBody>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs text-ink-secondary dark:text-ink-muted">{trend.label}</p>
          <p className="mt-1 font-mono text-3xl font-extrabold text-ink-heading dark:text-white">{trend.current.toLocaleString('th-TH')}</p>
          <p className="mt-1 text-xs text-ink-muted">เดือนก่อน {trend.previous.toLocaleString('th-TH')} รายการ</p>
        </div>
        <div className={`flex items-center gap-1.5 font-mono text-sm font-bold ${tone}`}>
          <TrendIcon className="h-4 w-4" aria-hidden="true" />{percent}
          <span className="sr-only">จากเดือนก่อน</span>
        </div>
      </div>
      {trend.sampled && <p className="mt-3 text-[11px] text-amber-700 dark:text-amber-300">ข้อมูลบางแหล่งมีจำนวนมาก จึงคำนวณจากรายการที่สแกนได้</p>}
    </CardBody>
  </Card>;
}

function DecisionCard({ decisions, generatedAt, leadDays }: { decisions: DashboardDecision[]; generatedAt: string; leadDays: number }) {
  return <Card className="overflow-hidden border-amber-200 dark:border-amber-900/70" data-testid="dashboard-decisions">
    <CardHeader className="flex flex-wrap items-center justify-between gap-2 bg-amber-50/70 dark:bg-amber-950/20">
      <span className="flex items-center gap-2 text-amber-900 dark:text-amber-100"><AlertTriangle className="h-4 w-4" aria-hidden="true" />เรื่องที่ต้องตัดสินใจ</span>
      <Freshness generatedAt={generatedAt} />
    </CardHeader>
    {decisions.length > 0 ? <div className="divide-y divide-amber-100 dark:divide-amber-900/40">
      {decisions.map((decision) => <Link key={`${decision.source}-${decision.id}`} to={withDashboardContext(decision.path, leadDays)} className="group flex items-start gap-3 px-4 py-3 transition hover:bg-amber-50 dark:hover:bg-amber-950/20">
        <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-amber-500" aria-hidden="true" />
        <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-ink dark:text-ink">{decision.title}</span><span className="mt-1 block text-xs text-amber-800 dark:text-amber-200">{decision.reason} · {decision.source}</span></span>
        <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-amber-400 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
      </Link>)}
    </div> : <CardBody><p className="text-sm text-ink-secondary dark:text-ink-muted">ยังไม่มีรายการที่ต้องตัดสินใจจากข้อมูลที่เข้าถึงได้</p></CardBody>}
  </Card>;
}

function metricIcon(tone: DashboardTone): ReactNode {
  if (tone === 'danger') return <AlertTriangle className="h-3.5 w-3.5" />;
  if (tone === 'teal') return <CheckCircle2 className="h-3.5 w-3.5" />;
  if (tone === 'amber') return <Clock3 className="h-3.5 w-3.5" />;
  return <Gauge className="h-3.5 w-3.5" />;
}

function metricVisual(metric: DashboardMetric): ReactNode {
  const percent = dashboardMetricPercent(metric.value);
  if (percent === null) return null;
  return <span data-ui="metric-progress" className="block h-1.5 overflow-hidden rounded-full bg-surface-header" title={`${percent}% จาก 100%`}>
    <span className={`block h-full ${TONE[metric.tone].bar}`} style={{ width: `${percent}%` }} />
  </span>;
}

export function HomePage() {
  const { me, hasPermission } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const rangeParam = Number(searchParams.get('dashboardRange'));
  const leadDays = LEAD_OPTIONS.some((option) => option.value === rangeParam) ? rangeParam : 30;
  const setLeadDays = (days: number) => {
    const next = new URLSearchParams(searchParams);
    next.set('dashboardRange', String(days));
    setSearchParams(next, { replace: true });
  };
  const [analyticsExpanded, setAnalyticsExpanded] = useState(() => typeof window.matchMedia !== 'function' || window.matchMedia('(min-width: 640px)').matches);
  const canViewBackup = hasPermission('backup.view');
  const [pinnedKpiKeys, setPinnedKpiKeys] = useState<string[] | null>(null);
  const [showKpiPicker, setShowKpiPicker] = useState(false);
  const dashboard = useQuery({
    queryKey: ['dashboard', leadDays],
    queryFn: () => apiFetch<DashboardSummary>(`/api/v1/dashboard/summary?leadDays=${leadDays}`),
    enabled: hasPermission('dashboard.view'),
  });
  const backupMonitoring = useQuery({
    queryKey: ['backup-monitoring-dashboard'],
    queryFn: () => apiFetch<BackupDashboardSummary>('/api/v1/backup-monitoring/dashboard'),
    enabled: hasPermission('dashboard.view') && canViewBackup,
    staleTime: 30_000,
  });

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(min-width: 640px)');
    const onChange = () => setAnalyticsExpanded(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (dashboard.data?.mode) setPinnedKpiKeys(readPinnedKpis(dashboard.data.mode, me?.profile.id));
  }, [dashboard.data?.mode, me?.profile.id]);

  if (!hasPermission('dashboard.view')) {
    return <EmptyState icon={<ShieldCheck className="h-10 w-10" />} title="ไม่มีสิทธิ์ดู Dashboard" message="ติดต่อผู้ดูแลระบบหากต้องการเข้าถึงภาพรวมการทำงาน" action={null} />;
  }

  const copy = MODE_COPY[dashboard.data?.mode ?? 'personal'];
  const dashboardMode = dashboard.data?.mode ?? 'personal';
  const metricEntries = (dashboard.data?.metrics ?? []).map((metric, index) => ({ metric, index, key: metricKey(metric, index) }));
  const configuredKpiKeys = pinnedKpiKeys?.filter((key) => metricEntries.some((entry) => entry.key === key)) ?? [];
  const selectedKpiKeys = configuredKpiKeys.length > 0 ? configuredKpiKeys : metricEntries.map((entry) => entry.key);
  const visibleMetrics = metricEntries.filter((entry) => selectedKpiKeys.includes(entry.key));
  const toggleKpi = (key: string) => {
    const next = selectedKpiKeys.includes(key)
      ? selectedKpiKeys.filter((entry) => entry !== key)
      : [...selectedKpiKeys, key];
    if (next.length === 0) return;
    setPinnedKpiKeys(next);
    savePinnedKpis(dashboardMode, next, me?.profile.id);
  };
  const refreshAll = () => {
    void dashboard.refetch();
    if (canViewBackup) void backupMonitoring.refetch();
  };
  const isRefreshing = dashboard.isFetching || (canViewBackup && backupMonitoring.isFetching);
  const exportDashboard = () => {
    if (!dashboard.data) return;
    downloadCsv([
      ['แหล่งข้อมูล', 'รายการ', 'สถานะ', 'ครบกำหนด', 'คงเหลือ'],
      ...dashboard.data.upcoming.map((item) => [
        item.source,
        item.title,
        item.status,
        item.dueAt.length === 10 ? formatThaiDate(item.dueAt, 'd MMM yyyy') : formatThaiDate(item.dueAt, 'd MMM yyyy HH:mm'),
        dashboardDueLabel(item.daysRemaining, item.isOverdue),
      ]),
    ], `dashboard-follow-up-${dashboard.data.generatedAt.slice(0, 10)}.csv`);
  };

  return (
    <div className="space-y-3" data-testid="dashboard-page">
      {/* แสดงเหนือทุกอย่างเฉพาะบัญชีที่ยังไม่เคยปิด — ตัวการ์ดเป็นผู้ตัดสินใจเองว่าจะแสดงหรือไม่ */}
      <OnboardingCard />
      <section className="life-page-header dashboard-overview life-highlight">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <div className="max-w-4xl min-w-0">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-semibold">{copy.eyebrow} · {formatThaiDate(new Date().toISOString(), 'd MMM yyyy')} {dashboard.data && <Freshness generatedAt={dashboard.data.generatedAt} className="life-highlight-copy font-normal" />}</p>
            <h1 className="life-highlight-title mt-2 text-[22px] font-semibold leading-[1.5] [text-wrap:pretty] sm:text-[26px]">
              วันนี้มี <span className="rounded-lg bg-white px-2 py-0.5 text-primary-900">{dashboard.data?.alertCount ?? '—'} เรื่อง</span> ที่ควรจัดการก่อนงานอื่น
            </h1>
            <p className="life-highlight-copy mt-1 text-sm leading-6">สวัสดี {me?.profile.full_name?.split(' ')[0] ?? 'ผู้ใช้งาน'} · {copy.title}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link to="/my-work" data-ui="button" data-variant="primary" className="inline-flex min-h-11 items-center justify-center rounded-life border px-3 py-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">เปิดศูนย์งาน</Link>
            {hasPermission('ticket.view') && <Link to="/tickets" data-ui="button" data-variant="secondary" className="inline-flex min-h-11 items-center justify-center rounded-life border px-3 py-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">ดูคิว Ticket</Link>}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-hairline-row pt-3 dark:border-white/[.07]">
          <span className="text-xs font-semibold">ติดตามล่วงหน้า</span>
          <div className="flex rounded-life bg-white/10 p-1" role="group" aria-label="ช่วงติดตามล่วงหน้า">
            {LEAD_OPTIONS.map((option) => (
              <button key={option.value} type="button" onClick={() => setLeadDays(option.value)} aria-pressed={leadDays === option.value} className={`min-h-11 min-w-14 rounded-life px-3 text-sm font-semibold ${leadDays === option.value ? 'bg-white text-primary-900 shadow-sm' : 'text-white hover:bg-white/10'}`}>{option.label}</button>
            ))}
          </div>
          <Button size="sm" variant="ghost" onClick={refreshAll} disabled={isRefreshing}><RefreshCw className={`h-4 w-4 ${isRefreshing ? 'animate-spin' : ''}`} aria-hidden="true" />รีเฟรช</Button>
          <span className="life-highlight-copy ml-auto hidden text-xs sm:inline">ข้อมูลตามสิทธิ์ของ {me?.profile.full_name ?? 'ผู้ใช้งาน'}</span>
        </div>
      </section>

      {dashboard.isLoading && <LoadingState label="กำลังโหลด Dashboard" rows={7} />}
      {dashboard.isError && (
        <QueryError
          title="โหลด Dashboard ไม่สำเร็จ"
          error={dashboard.error}
          onRetry={() => void dashboard.refetch()}
          isRetrying={dashboard.isFetching}
        />
      )}

      {dashboard.data && (
        <>
          <DashboardUrgentItems items={dashboard.data.urgentItems ?? []} total={dashboard.data.alertCount} leadDays={dashboard.data.leadDays} />

          <div data-testid="dashboard-kpis">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
              <div>
                <h2 id="dashboard-kpi-title" className="text-sm font-extrabold text-ink dark:text-ink">ตัวชี้วัดสำคัญ</h2>
                <p className="mt-0.5 text-xs text-ink-secondary dark:text-ink-muted">ปักหมุดเฉพาะ KPI ที่ต้องการเห็นเป็นประจำ</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Freshness generatedAt={dashboard.data.generatedAt} />
                <Button size="sm" variant="outline" onClick={() => setShowKpiPicker((value) => !value)} aria-expanded={showKpiPicker} aria-controls="dashboard-kpi-picker">
                  <Pin className="h-3.5 w-3.5" aria-hidden="true" />จัดการ KPI
                </Button>
              </div>
            </div>
            {showKpiPicker && <div id="dashboard-kpi-picker" className="mb-3 rounded-card border border-primary-200 bg-primary-50/60 p-3 dark:border-primary-800 dark:bg-primary-950/20">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-primary-900 dark:text-primary-100">เลือก KPI ที่จะปักหมุดบน Dashboard</p>
                <span className="text-[11px] text-primary-700 dark:text-primary-300">เลือกไว้ {selectedKpiKeys.length} / {metricEntries.length}</span>
              </div>
              <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4" role="group" aria-label="เลือก KPI ที่ปักหมุด">
                {metricEntries.map(({ metric, key }) => {
                  const checked = selectedKpiKeys.includes(key);
                  return <label key={key} className="flex cursor-pointer items-start gap-2 rounded-lg border border-primary-100 bg-surface px-3 py-2 text-xs text-ink hover:border-primary-300 dark:border-primary-900/70 dark:bg-white/[.04] dark:text-ink">
                    <input type="checkbox" checked={checked} disabled={checked && selectedKpiKeys.length === 1} onChange={() => toggleKpi(key)} className="mt-0.5 h-4 w-4 rounded border-hairline-control text-primary-600 focus:ring-primary-500" />
                    <span className="min-w-0"><span className="block truncate font-semibold">{metric.label}</span><span className="mt-0.5 block text-[10px] text-ink-muted">{metric.note}</span></span>
                  </label>;
                })}
              </div>
            </div>}
            <KpiStrip
              label="ตัวชี้วัดสำคัญ"
              variant="executive"
              items={visibleMetrics.map(({ metric, key }) => ({
                key,
                label: metric.label,
                value: metric.value,
                note: metric.note,
                icon: metricIcon(metric.tone),
                href: metric.path ? withDashboardContext(metric.path, dashboard.data.leadDays) : undefined,
                visual: metricVisual(metric),
                tone: metric.tone,
              }))}
            />
          </div>

          <Card id="dashboard-follow-up" className="scroll-mt-20 overflow-hidden">
            <CardHeader className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold">กำหนดการที่ต้องติดตาม</h2>
              <span className="flex flex-wrap items-center gap-3 text-xs font-normal text-ink-muted"><span>เกินกำหนดก่อน · ล่วงหน้า {dashboard.data.leadDays} วัน · สูงสุด 30 รายการ</span><Button size="sm" variant="outline" onClick={exportDashboard} disabled={dashboard.data.upcoming.length === 0}><Download className="h-4 w-4" aria-hidden="true" />ส่งออกกำหนดการ</Button></span>
            </CardHeader>
            {dashboard.data.upcoming.length > 0 ? (
              <DataTable tableId="dashboard-upcoming" toolbar={false} pagination={false} showAllColumnsButton={false} cardOnMobile className="min-w-full text-left text-sm">
                <thead className="bg-surface-header text-xs text-ink-secondary dark:bg-surface-page/40">
                  <tr>
                    <th className="px-4 py-3 font-semibold">แหล่งข้อมูล/รายการ</th>
                    <th className="px-4 py-3 font-semibold">สถานะ</th>
                    <th className="px-4 py-3 font-semibold">ครบกำหนด</th>
                    <th className="px-4 py-3 text-right font-semibold">คงเหลือ</th>
                    <th className="px-4 py-3 text-right font-semibold">เปิด</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                  {dashboard.data.upcoming.map((item) => (
                    <tr key={`${item.source}-${item.id}`} className="hover:bg-surface-header dark:hover:bg-slate-700/30">
                      <td className="px-4 py-3">
                        <span className="block font-semibold text-ink dark:text-ink">{item.title}</span>
                        <span className="mt-0.5 block text-xs text-primary-700 dark:text-primary-300">{item.source}</span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-ink-secondary dark:text-ink-muted">{item.status || '—'}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-ink-secondary dark:text-ink-muted">
                        <span className="inline-flex items-center gap-1" title="วันและเวลาประเทศไทย"><CalendarClock className="h-4 w-4" aria-hidden="true" />{formatThaiDate(item.dueAt, item.dueAt.length === 10 ? 'd MMM yyyy' : 'd MMM yyyy HH:mm')}</span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <StatusBadge display={{ label: dashboardDueLabel(item.daysRemaining, item.isOverdue), tone: STATUS_TONE[item.tone] }} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link to={withDashboardContext(item.path, dashboard.data.leadDays)} className="inline-flex min-h-10 items-center gap-1 px-2 text-xs font-semibold text-primary-700 hover:bg-primary-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 dark:text-primary-300 dark:hover:bg-slate-700">
                          {item.actionLabel ?? 'ดูรายการ'}<ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            ) : (
              <CardBody>
                <EmptyState
                  icon={<ClipboardList className="h-9 w-9" />}
                  title="ไม่มีรายการใกล้หรือเกินกำหนด"
                  message={`ไม่พบกำหนดการภายในช่วง ${dashboard.data.leadDays} วันที่เลือก`}
                  action={null}
                />
              </CardBody>
            )}
          </Card>

          {canViewBackup && <section aria-label="สถานะ Backup">
            {backupMonitoring.isLoading && <LoadingState label="กำลังโหลดสถานะ Backup" rows={2} />}
            {backupMonitoring.isError && <QueryError title="โหลดสถานะ Backup ไม่สำเร็จ" error={backupMonitoring.error} onRetry={() => void backupMonitoring.refetch()} isRetrying={backupMonitoring.isFetching} />}
            {backupMonitoring.data && <BackupHealthCard summary={backupMonitoring.data} />}
          </section>}

          <details data-testid="dashboard-analytics" open={analyticsExpanded} onToggle={(event) => setAnalyticsExpanded(event.currentTarget.open)} className="group rounded-card border border-hairline bg-surface p-3 shadow-card">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-life px-1 text-base font-bold text-ink-heading focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 [&::-webkit-details-marker]:hidden">
              <span>ภาพรวมและการวิเคราะห์</span><ChevronDown className={`h-5 w-5 shrink-0 transition-transform motion-reduce:transition-none ${analyticsExpanded ? 'rotate-180' : ''}`} aria-hidden="true" />
            </summary>
            <div className="space-y-3 pt-3">
          {dashboard.data.executiveAnalytics && <ExecutiveServiceAnalytics data={dashboard.data.executiveAnalytics} generatedAt={dashboard.data.generatedAt} />}

          {(dashboard.data.trend || (dashboard.data.mode === 'executive' && dashboard.data.decisions)) && <div className={`grid gap-3 ${dashboard.data.mode === 'executive' ? 'xl:grid-cols-2' : ''}`}>
            {dashboard.data.trend && <TrendCard trend={dashboard.data.trend} generatedAt={dashboard.data.generatedAt} />}
            {dashboard.data.mode === 'executive' && dashboard.data.decisions && <DecisionCard decisions={dashboard.data.decisions} generatedAt={dashboard.data.generatedAt} leadDays={dashboard.data.leadDays} />}
          </div>}

          <OperationalOverview
            cards={dashboard.data.cards}
            breakdowns={dashboard.data.breakdowns}
            freshness={<Freshness generatedAt={dashboard.data.generatedAt} />}
            linkTo={path => withDashboardContext(path, dashboard.data.leadDays)}
          />

            </div>
          </details>

          <p className="text-right text-xs text-ink-muted">
            <BarChart3 className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
            อัปเดตล่าสุด {formatThaiDateTime(dashboard.data.generatedAt)}
          </p>
        </>
      )}
    </div>
  );
}
