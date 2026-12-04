import { PageSections } from '../../components/ui/PageSections';
import { useRef, useState } from 'react';
import { DataTable } from '../../components/table/DataTable';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity, BellRing, CheckCircle2, Clock3, Code2, ExternalLink, Link2, Loader2, Mail,
  MessageCircle, MessageSquare, RefreshCw, RotateCcw, ShieldCheck, TriangleAlert, Webhook, XCircle,
} from 'lucide-react';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardBody, CardHeader, StatCard } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { PageTitle } from '../../components/ui/PageTitle';
import { ApiError, apiFetch } from '../../services/apiClient';
import type { IntegrationCenterResponse, IntegrationChannel, IntegrationEvent, IntegrationStatus } from '../../types/integrations';
import { formatThaiDateTime } from '../../utils/date';
import { NotificationRulesPanel } from './NotificationRulesPanel';
import { LineMessagePreview } from './LineMessagePreview';

const STATUS_COPY: Record<IntegrationStatus, { label: string; badge: 'success' | 'warning' | 'danger' | 'secondary'; dot: string }> = {
  active: { label: 'พร้อมใช้งาน', badge: 'success', dot: 'bg-success-600' },
  disabled: { label: 'ปิดอยู่', badge: 'secondary', dot: 'bg-slate-400' },
  incomplete: { label: 'ตั้งค่าไม่ครบ', badge: 'warning', dot: 'bg-warning-600' },
  unavailable: { label: 'ยังไม่รองรับ', badge: 'secondary', dot: 'bg-slate-300' },
  degraded: { label: 'ต้องตรวจสอบ', badge: 'danger', dot: 'bg-danger-600' },
};

const CHANNEL_ICONS: Record<string, typeof BellRing> = {
  'in-app': BellRing,
  'line-messaging': MessageCircle,
  'line-login': ShieldCheck,
  smtp: Mail,
  teams: MessageSquare,
  webhook: Webhook,
};

function errorText(reason: unknown): string {
  return reason instanceof ApiError || reason instanceof Error ? reason.message : 'โหลดข้อมูลไม่สำเร็จ';
}

function eventBadge(status: string): 'success' | 'warning' | 'danger' | 'secondary' {
  if (status === 'COMPLETED') return 'success';
  if (['ERROR', 'DEAD'].includes(status)) return 'danger';
  if (['PENDING', 'PROCESSING'].includes(status)) return 'warning';
  return 'secondary';
}

interface ConnectionTestResult {
  status: 'PASS' | 'FAIL' | 'UNAVAILABLE';
  message: string;
  error: string | null;
  latencyMs: number | null;
  testedAt: string;
}

interface ConnectionTestState {
  pending: boolean;
  result?: ConnectionTestResult;
  error?: string;
}

function ChannelCard({ channel, onTestConnection, testState }: { channel: IntegrationChannel; onTestConnection?: (channelId: string) => void; testState?: ConnectionTestState }) {
  const Icon = CHANNEL_ICONS[channel.id] ?? Link2;
  const status = STATUS_COPY[channel.status];
  const canTest = channel.testable === true && Boolean(onTestConnection);
  const testStatus = testState ? testState.result?.status : channel.lastTestStatus;
  const testError = testState?.error ?? testState?.result?.error ?? (!testState ? channel.lastTestError : null);
  const testedAt = testState?.result?.testedAt ?? (!testState ? channel.lastTestedAt : null);
  const latencyMs = testState?.result ? testState.result.latencyMs : channel.latencyMs;
  const hasTestResult = Boolean(testStatus || testError);
  const testFailed = Boolean(testState?.error) || testStatus === 'FAIL';
  const hasTechnicalDetails = channel.rateLimitPerMinute != null || channel.secretReference || channel.webhookSigningEnabled || channel.idempotencyEnabled !== undefined || channel.lastSuccessfulDeliveryAt;
  return (
    <article aria-label={channel.name} className={`flex min-w-0 flex-col rounded-xl border bg-surface p-4 dark:bg-surface-page/50 ${channel.status === 'degraded' ? 'border-danger-300 dark:border-danger-700' : 'border-hairline dark:border-white/[.08]'}`}>
      <div className="flex items-start gap-3">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-primary-50 text-primary-700 dark:bg-primary-950/50 dark:text-primary-300"><Icon className="h-5 w-5" aria-hidden="true" /></div>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-bold leading-6 text-ink-heading dark:text-white">{channel.name}</h3>
          <div className="mt-1"><Badge variant={status.badge}><span className={`h-1.5 w-1.5 rounded-full ${status.dot}`} />{status.label}</Badge></div>
        </div>
      </div>
      <p className="mt-3 text-sm leading-6 text-ink-secondary dark:text-ink-muted">{channel.description}</p>
      <p className="mt-1 text-xs leading-5 text-ink-muted">{channel.detail}</p>
      <dl className="mt-4 grid grid-cols-2 gap-3 rounded-lg bg-surface-header p-3 text-xs dark:bg-surface">
        <div><dt className="text-ink-secondary">ส่งสำเร็จใน 24 ชม.</dt><dd className="mt-1 font-mono text-sm font-semibold text-ink-heading">{channel.delivered24h == null ? '—' : channel.delivered24h.toLocaleString('th-TH')}</dd></div>
        <div><dt className="text-ink-secondary">เวลาตอบสนอง</dt><dd className="mt-1 font-mono text-sm font-semibold text-ink-heading">{latencyMs == null ? '—' : `${latencyMs.toLocaleString('th-TH')} ms`}</dd></div>
      </dl>
      {hasTechnicalDetails && <details className="mt-3 text-xs text-ink-secondary">
        <summary className="w-fit cursor-pointer rounded py-1 font-semibold text-primary-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 dark:text-primary-300">รายละเอียดทางเทคนิค</summary>
        <dl className="mt-2 space-y-2 break-words rounded-lg border border-hairline-row p-3 leading-5 dark:border-white/[.07]">
          {channel.rateLimitPerMinute != null && <div><dt className="text-ink-muted">จำกัดการส่ง</dt><dd>{channel.rateLimitPerMinute.toLocaleString('th-TH')} ครั้ง/นาที</dd></div>}
          {channel.idempotencyEnabled !== undefined && <div><dt className="text-ink-muted">ป้องกันการส่งซ้ำ</dt><dd>{channel.idempotencyEnabled ? 'เปิดใช้งาน' : 'ปิดอยู่'}</dd></div>}
          {channel.webhookSigningEnabled && <div><dt className="text-ink-muted">ตรวจสอบลายเซ็น Webhook</dt><dd>เปิดใช้งาน</dd></div>}
          {channel.secretReference && <div><dt className="text-ink-muted">แหล่งอ้างอิง Secret</dt><dd className="font-mono [overflow-wrap:anywhere]">{channel.secretReference}</dd></div>}
          {channel.lastSuccessfulDeliveryAt && <div><dt className="text-ink-muted">ส่งสำเร็จล่าสุด</dt><dd>{formatThaiDateTime(channel.lastSuccessfulDeliveryAt)}</dd></div>}
        </dl>
      </details>}
      <div className="mt-auto pt-4">
        <div className="border-t border-hairline-row pt-3 dark:border-white/[.07]">
          {(testState?.pending || hasTestResult) && <div role={testFailed ? 'alert' : 'status'} className={`mb-3 rounded-lg px-3 py-2 text-xs leading-5 ${testState?.pending ? 'bg-primary-50 text-primary-800 dark:bg-primary-950/30 dark:text-primary-200' : testFailed ? 'bg-danger-50 text-danger-700 dark:bg-danger-950/30 dark:text-danger-200' : testStatus === 'PASS' ? 'bg-success-50 text-success-700 dark:bg-success-700/20 dark:text-success-100' : 'bg-surface-header text-ink-secondary'}`}>
            <p className="flex items-center gap-1.5 font-semibold">{!testState?.pending && (testStatus === 'PASS' ? <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" /> : <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />)}{testState?.pending ? 'กำลังตรวจสอบการเชื่อมต่อ…' : testFailed ? 'ทดสอบไม่ผ่าน' : testStatus === 'PASS' ? 'ทดสอบผ่าน' : 'ยังไม่พร้อมทดสอบ'}</p>
            {!testState?.pending && testError && <p className="mt-1 [overflow-wrap:anywhere]">{testError}</p>}
            {!testState?.pending && testedAt && <p className="mt-1">ทดสอบล่าสุด {formatThaiDateTime(testedAt)}</p>}
          </div>}
          {canTest ? <Button className="w-full" size="sm" variant="outline" aria-label={`ทดสอบ ${channel.name}`} isLoading={testState?.pending} onClick={() => onTestConnection?.(channel.id)}>{!testState?.pending && <RefreshCw className="h-4 w-4" aria-hidden="true" />}{testState?.pending ? 'กำลังทดสอบ…' : 'ทดสอบการเชื่อมต่อ'}</Button> : <p className="py-2 text-xs text-ink-muted">{channel.testable ? 'ดูสถานะการเชื่อมต่อ' : 'ช่องทางนี้ยังไม่รองรับการทดสอบ'}</p>}
        </div>
      </div>
    </article>
  );
}

function RecentEventRow({ event, onAction, pending }: { event: IntegrationEvent; onAction: (event: IntegrationEvent, action: string) => void; pending: boolean }) {
  return (
    <div className="grid gap-2 border-b border-hairline-row px-3 py-3 last:border-b-0 dark:border-white/[.07] lg:grid-cols-[minmax(0,1.4fr)_110px_90px_130px] lg:items-center">
      <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="truncate font-mono text-[11px] font-semibold text-primary-700 dark:text-primary-300">{event.code}</span><Badge variant={eventBadge(event.status)}>{event.status}</Badge></div><p className="mt-1 truncate text-xs text-ink-secondary dark:text-ink-muted">{event.eventType} → {event.channel}</p>{event.error && <p className="mt-1 line-clamp-2 text-[11px] text-danger-600 dark:text-danger-300">{event.error}</p>}</div>
      <div className="text-[11px] text-ink-secondary"><span className="lg:hidden">พยายาม: </span><span className="font-mono">{event.attempt}</span></div>
      <div><span className="font-mono text-[10px] text-ink-muted">{formatThaiDateTime(event.occurredAt)}</span></div>
      <div className="flex justify-start gap-1 lg:justify-end">{event.actions.map((action) => <Button key={action} size="sm" variant={action === 'cancel' ? 'danger' : 'outline'} disabled={pending} onClick={() => onAction(event, action)}>{action === 'retry' ? <RotateCcw className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}{action === 'retry' ? 'Retry' : 'ยกเลิก'}</Button>)}</div>
    </div>
  );
}

export function IntegrationCenterPanel({ data, onAction, actionPending = false, onTestConnection, connectionTests = {} }: { data: IntegrationCenterResponse; onAction?: (event: IntegrationEvent, action: string) => void; actionPending?: boolean; onTestConnection?: (channelId: string) => void; connectionTests?: Record<string, ConnectionTestState> }) {
  const testableChannels = data.canManage && onTestConnection ? data.channels.filter(channel => channel.testable === true) : [];
  const pendingTests = Object.values(connectionTests).filter(test => test.pending).length;
  return (
    <div className="space-y-4" data-testid="integration-center-panel">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-5">
        <StatCard icon={<Link2 className="h-5 w-5" />} label="ช่องทางพร้อมใช้" value={data.summary.activeChannels} tone="primary" />
        <StatCard icon={<CheckCircle2 className="h-5 w-5" />} label="ส่งสำเร็จ 24 ชม." value={data.summary.delivered24h} tone="teal" />
        <StatCard icon={<TriangleAlert className="h-5 w-5" />} label="ส่งล้มเหลว 24 ชม." value={data.summary.failed24h} tone={data.summary.failed24h ? 'danger' : 'gray'} />
        <StatCard icon={<Clock3 className="h-5 w-5" />} label="รอใน Outbox" value={data.summary.outboxWaiting} tone={data.summary.outboxWaiting ? 'amber' : 'gray'} />
        <StatCard icon={<Activity className="h-5 w-5" />} label="Outbox ผิดพลาด" value={data.summary.outboxFailed} tone={data.summary.outboxFailed ? 'danger' : 'gray'} />
      </div>

      <PageSections label="หมวดการเชื่อมต่อ" sections={[
 { id: "channels", label: "ช่องทาง", content: (<div className="min-w-0 space-y-4"><Card className="h-fit"><CardHeader className="flex flex-wrap items-center justify-between gap-3"><div><div className="flex items-center gap-2"><Link2 className="h-4 w-4 text-primary-600" />ช่องทางเชื่อมต่อ <span className="text-sm font-normal text-ink-muted">{data.channels.length} ช่องทาง</span></div><p className="mt-1 text-sm font-normal leading-6 text-ink-secondary">ดูสถานะและผลทดสอบแยกตามช่องทาง</p></div>{testableChannels.length > 0 && <Button className="w-full sm:w-auto" size="sm" variant="outline" disabled={pendingTests > 0} onClick={() => testableChannels.forEach(channel => onTestConnection?.(channel.id))}><RefreshCw className={`h-4 w-4 ${pendingTests > 0 ? 'animate-spin' : ''}`} aria-hidden="true" />{pendingTests > 0 ? `กำลังทดสอบ ${pendingTests} ช่องทาง` : 'ทดสอบทั้งหมด'}</Button>}</CardHeader><CardBody className="grid items-stretch gap-4 md:grid-cols-2 2xl:grid-cols-3">{data.channels.map((channel) => <ChannelCard key={channel.id} channel={channel} onTestConnection={data.canManage ? onTestConnection : undefined} testState={connectionTests[channel.id]} />)}</CardBody></Card></div>) },
 { id: "rules", label: "กฎและแม่แบบ", content: (<div className="min-w-0 space-y-4"><Card className="min-w-0 overflow-hidden">
          <CardHeader className="flex flex-wrap items-center justify-between gap-2"><span className="flex items-center gap-2"><BellRing className="h-4 w-4 text-primary-600" />กติกาแจ้งเตือน</span><Badge variant="secondary">{data.templates ? 'ข้อมูลตั้งค่าในฐานข้อมูล' : <><Code2 className="h-3 w-3" />จัดการจาก Source Code</>}</Badge></CardHeader>
          <div className="overflow-x-auto">
            <DataTable mode="server" toolbar={false} pagination={false} showAllColumnsButton={false} containerClassName="border-0 shadow-none" className="min-w-[620px] w-full text-left">
              <thead className="bg-surface-header font-mono text-[10px] uppercase tracking-wider text-ink-muted dark:bg-surface-page/50"><tr><th className="px-4 py-2.5">เหตุการณ์</th><th className="px-3 py-2.5">ช่องทาง</th><th className="px-3 py-2.5">ผู้รับ</th><th className="px-3 py-2.5">สถานะ</th></tr></thead>
              <tbody>{data.rules.map((rule) => <tr key={rule.id} className="border-t border-hairline-row text-xs dark:border-white/[.07]"><td className="px-4 py-3 font-semibold text-ink dark:text-ink">{rule.event}</td><td className="px-3 py-3 text-ink-secondary dark:text-ink-muted">{rule.channel}</td><td className="px-3 py-3 text-ink-secondary">{rule.recipients}</td><td className="px-3 py-3">{rule.managedBy === 'database' ? <Badge variant="secondary">ตั้งค่าไว้ · ยังไม่ทำงาน</Badge> : <Badge variant={STATUS_COPY[rule.status].badge}>{STATUS_COPY[rule.status].label}</Badge>}</td></tr>)}</tbody>
            </DataTable>
          </div>
          <div className="flex gap-2 border-t border-primary-100 bg-primary-50 px-4 py-3 text-[11px] leading-5 text-primary-800 dark:border-primary-900 dark:bg-primary-950/30 dark:text-primary-200"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" /><p>{data.templates ? 'กฎและ Template ในฐานข้อมูลยังไม่เชื่อมกับการส่งจริง การแก้ไขหรือเปิดปิดกฎจึงยังไม่เปลี่ยนการแจ้งเตือนที่ส่ง' : 'กฎเหล่านี้สะท้อน flow ที่มีในระบบจริง ปัจจุบันยังไม่มีตาราง Notification Rule จึงไม่แสดง toggle ที่กดแล้วไม่เกิดผล'}</p></div>
        </Card>{data.templates !== undefined && <NotificationRulesPanel data={data} />}</div>) },
 { id: "outbox", label: "คิวและประวัติ", content: (<div className="min-w-0 space-y-4"><Card><CardHeader className="flex items-center gap-2"><Activity className="h-4 w-4 text-primary-600" />สถานะ Integration Outbox</CardHeader><CardBody className="grid grid-cols-2 gap-2 text-xs">{Object.entries(data.outbox).map(([key, value]) => <div key={key} className="rounded-lg bg-surface-header px-3 py-2 dark:bg-surface-page"><p className="font-mono text-[10px] uppercase text-ink-muted">{key}</p><p className="mt-1 font-mono text-lg font-bold text-ink dark:text-ink">{value}</p></div>)}</CardBody></Card><Card className="overflow-hidden">
        <CardHeader className="flex flex-wrap items-center justify-between gap-2"><span className="flex items-center gap-2"><Activity className="h-4 w-4 text-primary-600" />เหตุการณ์ล่าสุด</span><div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] font-normal text-ink-muted"><span>เก็บ {data.retention.days} วัน · ลบงานที่จบแล้วอัตโนมัติ</span><span>อัปเดต {formatThaiDateTime(data.generatedAt)}</span></div></CardHeader>
        <div className="border-b border-primary-100 bg-primary-50 px-4 py-2 text-[11px] leading-5 text-primary-800 dark:border-primary-900 dark:bg-primary-950/30 dark:text-primary-200">{data.retention.scope}</div>
        {data.recentEvents.length ? <div>{data.recentEvents.map((event) => <RecentEventRow key={`${event.source}-${event.id}`} event={event} pending={actionPending} onAction={(row, action) => onAction?.(row, action)} />)}</div> : <EmptyState icon={<CheckCircle2 className="h-9 w-9" />} title="ยังไม่มีประวัติการส่ง" message="เมื่อระบบส่งแจ้งเตือนหรือมีรายการใน Integration Outbox ประวัติจะแสดงที่นี่" />}
      </Card></div>) },
 { id: "preview", label: "ตัวอย่างข้อความ", content: (<div className="min-w-0 space-y-4"><LineMessagePreview /></div>) },
]} />
    </div>
  );
}

export function IntegrationCenterPage() {
  const queryClient = useQueryClient();
  const [connectionTests, setConnectionTests] = useState<Record<string, ConnectionTestState>>({});
  const pendingChannels = useRef(new Set<string>());
  const overviewQuery = useQuery({ queryKey: ['admin', 'integration-center'], queryFn: () => apiFetch<IntegrationCenterResponse>('/api/v1/integrations/overview'), refetchInterval: 30_000 });
  const actionMutation = useMutation({
    mutationFn: ({ event, action }: { event: IntegrationEvent; action: string }) => apiFetch(`/api/v1/governance/integrations/outbox/${event.id}/actions/${action}`, { method: 'POST', body: '{}' }),
    onSuccess: async () => { await Promise.all([queryClient.invalidateQueries({ queryKey: ['admin', 'integration-center'] }), queryClient.invalidateQueries({ queryKey: ['governance', 'integrations'] })]); },
  });
  const connectionTestMutation = useMutation({
    mutationFn: (channel: string) => apiFetch<ConnectionTestResult>(`/api/v1/integrations/channels/${encodeURIComponent(channel)}/test`, { method: 'POST', body: '{}' }, { silent: true }),
    onSuccess: (result, channel) => { setConnectionTests(previous => ({ ...previous, [channel]: { pending: false, result } })); },
    onError: (error, channel) => { setConnectionTests(previous => ({ ...previous, [channel]: { pending: false, error: errorText(error) } })); },
    onSettled: (_result, _error, channel) => {
      pendingChannels.current.delete(channel);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'integration-center'] });
    },
  });
  function testConnection(channel: string) {
    if (pendingChannels.current.has(channel) || !overviewQuery.data?.canManage || !overviewQuery.data.channels.some(item => item.id === channel && item.testable)) return;
    pendingChannels.current.add(channel);
    setConnectionTests(previous => ({ ...previous, [channel]: { pending: true } }));
    connectionTestMutation.mutate(channel);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3"><PageTitle eyebrow="ตั้งค่าและบัญชี / การเชื่อมต่อ" title="การเชื่อมต่อและแจ้งเตือน" description="ดูสถานะช่องทาง กฎที่ระบบใช้งานจริง และคิวส่งซ้ำ โดยไม่เปิดเผย token หรือ secret" /><Button variant="outline" disabled={overviewQuery.isFetching} onClick={() => void overviewQuery.refetch()}>{overviewQuery.isFetching ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}รีเฟรช</Button></div>
      {overviewQuery.isLoading && <div className="flex justify-center py-24" role="status"><Loader2 className="h-8 w-8 animate-spin text-primary-600" /></div>}
      {overviewQuery.isError && <EmptyState icon={<ExternalLink className="h-10 w-10" />} title="โหลด Integration Center ไม่สำเร็จ" message={errorText(overviewQuery.error)} action={<Button onClick={() => void overviewQuery.refetch()}>ลองอีกครั้ง</Button>} />}
      {actionMutation.isError && <p className="rounded-lg bg-danger-50 px-4 py-3 text-sm text-danger-700 dark:bg-danger-950/30 dark:text-danger-200" role="alert">{errorText(actionMutation.error)}</p>}
      {overviewQuery.data && <IntegrationCenterPanel data={overviewQuery.data} actionPending={actionMutation.isPending} onAction={(event, action) => actionMutation.mutate({ event, action })} connectionTests={connectionTests} onTestConnection={testConnection} />}
    </div>
  );
}
