import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDownUp,
  CalendarDays,
  CheckSquare2,
  ClipboardCheck,
  Clock3,
  Inbox,
  Layers3,
  ListFilter,
  RefreshCw,
  Save,
  ShieldAlert,
  UserRoundCheck,
  UserRoundPlus,
  X,
} from 'lucide-react';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { DataTable, TablePagination } from '../../components/table/DataTable';
import { MyWorkActions, MyWorkCards, MyWorkLink as Link } from './MyWorkCards';
import { approvalKinds, assignedKinds, compareBySort, countdownLabel, isDueToday, isDateOnly, myWorkDue, type SortBy } from './myWorkDisplay';
import { useMyWorkParams } from './useMyWorkParams';
import { FormModal } from '../../components/ui/Modal';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { KpiStrip } from '../../components/ui/KpiStrip';
import { LoadingState } from '../../components/ui/AsyncState';
import { PageHeader } from '../../components/ui/PageHeader';
import { QueryError } from '../../components/ui/QueryError';
import { apiFetch } from '../../services/apiClient';
import type { MyWorkItem, MyWorkQueueItem, MyWorkResponse, MyWorkSavedView } from '../../types/dashboard';
import { formatThaiDate, formatThaiDateTime } from '../../utils/date';
import { cn } from '../../utils/cn';

const snoozeOptions = [
  { minutes: 15, label: '15 นาที' },
  { minutes: 30, label: '30 นาที' },
  { minutes: 60, label: '1 ชั่วโมง' },
  { minutes: 180, label: '3 ชั่วโมง' },
  { minutes: 1440, label: '24 ชั่วโมง' },
];

const MyWorkApproval = lazy(() => import('./MyWorkApproval'));

function itemTone(item: MyWorkItem): 'warning' | 'info' | 'secondary' | 'purple' | 'danger' | 'teal' {
  if (item.isOverdue) return 'danger';
  if (approvalKinds.has(item.kind)) return 'warning';
  if (item.kind === 'task') return 'secondary';
  if (item.kind === 'risk_treatment' || item.kind === 'vulnerability' || item.kind === 'audit_finding') return 'danger';
  if (item.kind === 'access_fulfillment') return 'purple';
  if (item.kind === 'contract_renewal' || item.kind === 'license_renewal') return 'teal';
  return 'info';
}

function priorityLabel(item: MyWorkItem): string {
  if (item.kind === 'risk_treatment' && item.riskScore) return `Risk score ${item.riskScore}`;
  return item.priority ? `ระดับ ${item.priority}` : 'งานในระบบ';
}

function QueueRow({ item, onClaim, isPending }: { item: MyWorkQueueItem; onClaim: () => void; isPending: boolean }) {
  const due = myWorkDue(item, Date.now());
  return (
    <div className="flex items-start gap-3 border-b border-hairline-row py-3 last:border-0 last:pb-0 dark:border-white/[.07]">
      <span className="mt-1 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-primary-50 text-primary-700 dark:bg-primary-900/40 dark:text-primary-300"><Layers3 className="h-4 w-4" /></span>
      <div className="min-w-0 flex-1">
        <Link to={item.path} className="block break-words text-sm font-semibold text-ink hover:underline">{item.title}</Link>
        <p className="mt-1 text-[10px] text-ink-secondary">{item.source} · {due.label}{due.overdue && <span className="ml-1 font-bold text-red-600">เกินกำหนด</span>}</p>
      </div>
      <Button size="sm" variant="outline" isLoading={isPending} onClick={onClaim} aria-label={`รับงาน ${item.title}`}>
        <UserRoundPlus className="h-3.5 w-3.5" />รับงานนี้
      </Button>
    </div>
  );
}

export function MyWorkPage() {
  const queryClient = useQueryClient();
  const params = useMyWorkParams();
  const { scope, source: sourceKind, sort: sortBy, page, teamPage, snoozedPage, panel, patch, filter } = params;
  const setScope = (value: typeof scope) => filter({ scope: value });
  const setSourceKind = (value: string) => filter({ source: value });
  const setSortBy = (value: SortBy) => filter({ sort: value });
  const setPage = (value: number) => patch({ page: value });
  const setTeamPage = (value: number) => patch({ teamPage: value });
  const setSnoozedPage = (value: number) => patch({ snoozedPage: value });
  const setSelectedViewId = (value: string) => patch({ view: value }, true);
  const [viewName, setViewName] = useState('');
  const [snoozeItem, setSnoozeItem] = useState<MyWorkItem | null>(null);
  const [snoozeMinutes, setSnoozeMinutes] = useState(30);
  const [now, setNow] = useState(() => Date.now());
  const [queueVisible, setQueueVisible] = useState(6);
  const [notice, setNotice] = useState('');
  const scopeGroup = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const query = useQuery({
    queryKey: ['my-work', page, scope, sourceKind, sortBy, teamPage, snoozedPage],
    queryFn: () => apiFetch<MyWorkResponse>(`/api/v1/dashboard/my-work/page?${new URLSearchParams({ page: String(page), scope, source: sourceKind, sort: sortBy, teamPage: String(teamPage), snoozedPage: String(snoozedPage) })}`),
    refetchInterval: 60_000,
  });
  const hasData = Boolean(query.data);
  useEffect(() => {
    const group = scopeGroup.current;
    const selected = group?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if (!hasData || !group || !selected) return;
    const bounds = group.getBoundingClientRect();
    const button = selected.getBoundingClientRect();
    if (button.left < bounds.left) group.scrollLeft += button.left - bounds.left;
    else if (button.right > bounds.right) group.scrollLeft += button.right - bounds.right;
  }, [scope, hasData]);
  useEffect(() => {
    const data = query.data;
    if (!data || query.isFetching) return;
    const changes: Record<string, number> = {};
    const bound = (current: number, total: number, size: number) => Math.min(current, Math.max(1, Math.ceil(total / size)));
    const totalItems = data.pagination?.total ?? data.items.length;
    if (bound(page, totalItems, 20) !== page) changes.page = bound(page, totalItems, 20);
    if (data.pagination && bound(teamPage, data.summary.teamQueue, 6) !== teamPage) changes.teamPage = bound(teamPage, data.summary.teamQueue, 6);
    if (data.pagination && bound(snoozedPage, data.summary.snoozed, 25) !== snoozedPage) changes.snoozedPage = bound(snoozedPage, data.summary.snoozed, 25);
    if (Object.keys(changes).length) patch(changes, true);
  }, [query.data, query.isFetching, page, teamPage, snoozedPage, patch]);
  const snoozeMutation = useMutation({
    mutationFn: ({ item, minutes }: { item: MyWorkItem; minutes: number }) => apiFetch<{ snoozedUntil: string }>(`/api/v1/dashboard/my-work/${item.kind}/${item.id}/snooze`, { method: 'POST', body: JSON.stringify({ minutes }) }, { successMessage: 'พักรายการไว้แล้ว' }),
    onSuccess: async (result, variables) => { setNotice(`พัก “${variables.item.title}” จนถึง ${formatThaiDateTime(result.snoozedUntil)}`); setSnoozeItem(null); patch({ page: 1, snoozedPage: 1 }, true); await queryClient.invalidateQueries({ queryKey: ['my-work'] }); },
  });
  const unsnoozeMutation = useMutation({
    mutationFn: (item: MyWorkResponse['snoozedItems'][number]) => apiFetch(`/api/v1/dashboard/my-work/${item.kind}/${item.id}/snooze`, { method: 'DELETE' }, { successMessage: 'นำรายการกลับมาแสดงแล้ว' }),
    onSuccess: async (_result, item) => { setNotice(`นำ “${item.title}” กลับเข้ารายการงานแล้ว`); patch({ page: 1, teamPage: 1, snoozedPage: 1 }, true); await queryClient.invalidateQueries({ queryKey: ['my-work'] }); },
  });
  const claimMutation = useMutation({
    mutationFn: (item: MyWorkQueueItem) => apiFetch(`/api/v1/dashboard/my-work/team-queue/${item.kind}/${item.id}/claim`, { method: 'POST', body: '{}' }, { successMessage: 'รับงานเรียบร้อยแล้ว' }),
    onSuccess: async (_result, item) => { setNotice(`รับ “${item.title}” เข้างานที่รับผิดชอบแล้ว`); patch({ page: 1, teamPage: 1, snoozedPage: 1 }, true); await queryClient.invalidateQueries({ queryKey: ['my-work'] }); },
  });
  const saveViewMutation = useMutation({
    mutationFn: () => apiFetch<MyWorkSavedView>('/api/v1/dashboard/my-work/saved-views', { method: 'POST', body: JSON.stringify({ name: viewName, scope, sourceKind: sourceKind || null, sortBy }) }),
    onSuccess: (saved) => { setViewName(''); setSelectedViewId(saved.id); void queryClient.invalidateQueries({ queryKey: ['my-work'] }); },
  });
  const deleteViewMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/dashboard/my-work/saved-views/${id}`, { method: 'DELETE' }),
    onSuccess: () => { setSelectedViewId(''); void queryClient.invalidateQueries({ queryKey: ['my-work'] }); },
  });

  const allItems = useMemo(() => query.data?.items ?? [], [query.data?.items]);
  const sourceOptions = useMemo(() => query.data?.sourceOptions ?? [...new Set(allItems.map((item) => item.source))].sort((a, b) => a.localeCompare(b, 'th')), [allItems, query.data?.sourceOptions]);
  const items = useMemo(() => query.data?.pagination ? allItems : allItems
    .filter((item) => {
      if (scope === 'approval') return approvalKinds.has(item.kind);
      if (scope === 'assigned') return assignedKinds.has(item.kind);
      if (scope === 'personal') return item.kind === 'task';
      if (scope === 'today') return isDueToday(item, now);
      if (scope === 'overdue') return item.isOverdue;
      return true;
    })
    .filter((item) => !sourceKind || item.source === sourceKind)
    .sort((left, right) => compareBySort(left, right, sortBy)), [allItems, scope, sourceKind, sortBy, query.data?.pagination, now]);
  const todayItems = useMemo(() => query.data?.todayItems ?? allItems.filter((item) => item.dueAt && isDueToday(item, now)).slice(0, 4), [allItems, query.data?.todayItems, now]);
  const delegatedItems = useMemo(() => query.data?.delegatedItems ?? allItems.filter((item) => assignedKinds.has(item.kind)).slice(0, 3), [allItems, query.data?.delegatedItems]);
  const views = query.data?.savedViews ?? [];
  const selectedView = views.find((view) => view.id === params.view && view.scope === scope && (view.sourceKind ?? '') === sourceKind && view.sortBy === sortBy);
  const selectedViewId = selectedView?.id ?? '';
  const total = query.data?.pagination?.total ?? items.length;
  const displayedItems = query.data?.pagination ? items : items.slice((page - 1) * 20, page * 20);
  const todayTotal = query.data?.summary.today ?? todayItems.length;
  const openSnooze = (item: MyWorkItem) => { snoozeMutation.reset(); setNow(Date.now()); setSnoozeItem(item); };

  const applyView = (view: MyWorkSavedView | undefined) => {
    if (!view) return;
    filter({ scope: view.scope, source: view.sourceKind ?? '', sort: view.sortBy }, view.id);
  };

  return (
    <div className="space-y-4" data-testid="my-work-page">
      <PageHeader
        eyebrow="พื้นที่ทำงาน / Unified inbox"
        title="ศูนย์งานของฉัน"
        description="จัดการงานที่รับผิดชอบ งานอนุมัติ และงานส่วนตัว"
        leading={<Inbox className="h-5 w-5" />}
        primaryAction={<Button variant="outline" size="sm" onClick={() => { setNow(Date.now()); void query.refetch(); }} disabled={query.isFetching}><RefreshCw className={cn('h-4 w-4', query.isFetching && 'animate-spin')} />รีเฟรช</Button>}
      />

      {notice && <p role="status" className="rounded-life border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-900">{notice}</p>}
      {query.isLoading && <Card><LoadingState label="กำลังรวบรวมงานของคุณ..." rows={6} /></Card>}
      {query.isError && <QueryError title="โหลดศูนย์งานไม่สำเร็จ" error={query.error} onRetry={() => void query.refetch()} isRetrying={query.isFetching} />}
      {query.data && <>
        <KpiStrip
          label="สรุปงานที่ต้องดำเนินการ"
          items={[
            { key: 'all', label: 'ทั้งหมด', value: query.data.summary.total, note: 'งานที่ยังแสดงอยู่', icon: <Inbox className="h-4 w-4" />, active: scope === 'all', onClick: () => filter({ scope: 'all', source: '' }), tone: 'primary' },
            { key: 'overdue', label: 'เกินกำหนด', value: query.data.summary.overdue, note: query.data.summary.overdueSnoozed ? `พักไว้อีก ${query.data.summary.overdueSnoozed} รายการ` : 'งานที่แสดงอยู่', icon: <AlertTriangle className="h-4 w-4" />, active: scope === 'overdue', onClick: () => filter({ scope: 'overdue', source: '' }), tone: query.data.summary.overdue ? 'danger' : 'teal' },
            { key: 'approval', label: 'รอพิจารณา', value: query.data.summary.approvals, note: 'อนุมัติ/ทดสอบ Change', icon: <ClipboardCheck className="h-4 w-4" />, active: scope === 'approval', onClick: () => filter({ scope: 'approval', source: '' }), tone: 'amber' },
            { key: 'assigned', label: 'งานที่รับผิดชอบ', value: query.data.summary.assigned, note: 'งานปฏิบัติการและควบคุม', icon: <CheckSquare2 className="h-4 w-4" />, active: scope === 'assigned', onClick: () => filter({ scope: 'assigned', source: '' }), tone: 'teal' },
            { key: 'today', label: 'กำหนดวันนี้', value: todayTotal, note: 'ตามวันและเวลาประเทศไทย', icon: <CalendarDays className="h-4 w-4" />, active: scope === 'today', onClick: () => filter({ scope: 'today', source: '' }), tone: 'amber' },
            { key: 'queue', label: 'คิวทีม', value: query.data.summary.teamQueue, note: 'พร้อมรับงาน', icon: <UserRoundCheck className="h-4 w-4" />, onClick: () => patch({ panel: 'team' }), tone: 'primary' },
          ]}
        />

        <nav aria-label="ส่วนศูนย์งาน" className="grid grid-cols-3 gap-2 xl:hidden">{([['work', 'งานของฉัน'], ['team', `คิวทีม (${query.data.summary.teamQueue})`], ['snoozed', `พักไว้ (${query.data.summary.snoozed})`]] as const).map(([value, label]) => <Button key={value} size="sm" variant={panel === value ? 'primary' : 'outline'} aria-pressed={panel === value} onClick={() => patch({ panel: value })}>{label}</Button>)}</nav>
        <details data-testid="my-work-filters" className="rounded-card border border-hairline bg-surface p-3 shadow-card">
          <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-2 text-sm font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400"><ListFilter className="h-4 w-4" aria-hidden="true" />ตัวกรองและมุมมองที่บันทึกไว้ <span className="text-xs font-normal text-ink-secondary">{selectedView?.name ?? 'มุมมองปัจจุบัน'}{sourceKind ? ` · ${sourceKind}` : ''}</span></summary>
          <CardBody className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
            <div className="flex min-w-0 flex-1 flex-wrap items-end gap-3">
              <label className="text-xs font-semibold text-ink-secondary dark:text-ink-muted">มุมมองที่บันทึกไว้
                <select aria-label="มุมมองที่บันทึกไว้" value={selectedViewId} onChange={(event) => { const view = views.find((entry) => entry.id === event.target.value); if (view) applyView(view); else setSelectedViewId(''); }} className="mt-1 block min-h-11 min-w-[180px] rounded-[7px] border border-hairline-control bg-surface px-3 text-xs dark:border-hairline-control dark:bg-surface">
                  <option value="">มุมมองปัจจุบัน</option>
                  {views.map((view) => <option key={view.id} value={view.id}>{view.name}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-ink-secondary dark:text-ink-muted">แหล่งงาน
                <select aria-label="กรองตามแหล่งงาน" value={sourceKind} onChange={(event) => { setSourceKind(event.target.value); }} className="mt-1 block min-h-11 min-w-[180px] rounded-[7px] border border-hairline-control bg-surface px-3 text-xs dark:border-hairline-control dark:bg-surface">
                  <option value="">ทุกแหล่งงาน</option>
                  {sourceOptions.map((source) => <option key={source} value={source}>{source}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-ink-secondary dark:text-ink-muted">เรียงตาม
                <select aria-label="ลำดับงาน" value={sortBy} onChange={(event) => { setSortBy(event.target.value as SortBy); }} className="mt-1 block min-h-11 min-w-[220px] rounded-[7px] border border-hairline-control bg-surface px-3 text-xs dark:border-hairline-control dark:bg-surface">
                  <option value="risk_sla_due">Risk สูง → SLA เร่งด่วน → Due Date</option>
                  <option value="due_date">Due Date ใกล้สุด</option>
                </select>
              </label>
              <span className="inline-flex min-h-11 items-center gap-2 rounded-[7px] bg-primary-50 px-3 text-xs text-primary-800 dark:bg-primary-900/30 dark:text-primary-200"><ListFilter className="h-3.5 w-3.5" />{query.data?.pagination?.total ?? items.length} รายการในมุมมองนี้</span>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <label className="text-xs font-semibold text-ink-secondary dark:text-ink-muted">ชื่อมุมมอง
                <input value={viewName} maxLength={80} onChange={(event) => setViewName(event.target.value)} placeholder="เช่น งานเสี่ยงสูงของฉัน" className="mt-1 block min-h-11 w-full min-w-0 rounded-[7px] border border-hairline-control px-3 text-xs dark:border-hairline-control dark:bg-surface" />
              </label>
              <Button size="sm" onClick={() => saveViewMutation.mutate()} disabled={!viewName.trim()} isLoading={saveViewMutation.isPending}><Save className="h-3.5 w-3.5" />บันทึกมุมมอง</Button>
              {selectedView && <Button size="sm" variant="ghost" onClick={() => deleteViewMutation.mutate(selectedView.id)} disabled={deleteViewMutation.isPending} aria-label={`ลบมุมมอง ${selectedView.name}`}><X className="h-3.5 w-3.5" />ลบมุมมอง</Button>}
            </div>
          </CardBody>
        </details>

        <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_340px]">
          <Card className={cn("min-w-0 overflow-hidden", panel !== 'work' && 'hidden xl:block')} data-testid="my-work-list">
            <CardHeader className="flex flex-wrap items-center justify-between gap-3">
              <span className="flex items-center gap-2"><ArrowDownUp className="h-4 w-4 text-primary-700" />งานที่ควรทำก่อน</span>
              <div ref={scopeGroup} className="flex max-w-full gap-1 overflow-x-auto rounded-life bg-surface-muted p-1" role="group" aria-label="กรองหมวดงาน">
                {([
                  ['all', 'ทั้งหมด'], ['today', 'กำหนดวันนี้'], ['approval', 'อนุมัติ/ทดสอบ'], ['assigned', 'งานรับผิดชอบ'], ['personal', 'ส่วนตัว'], ['overdue', 'เกินกำหนด'],
                ] as Array<[typeof scope, string]>).map(([value, label]) => <button key={value} type="button" onClick={() => setScope(value)} className={cn('min-h-11 shrink-0 whitespace-nowrap rounded-life px-3 py-2 text-sm font-medium text-ink-secondary', scope === value && 'bg-surface font-bold text-primary-700 shadow-sm dark:bg-white/[.1] dark:text-primary-300')} aria-pressed={scope === value}>{label}</button>)}
              </div>
            </CardHeader>
            {items.length ? (
              <>
              <MyWorkCards items={displayedItems} now={now} onSnooze={openSnooze} />
              <div className="hidden lg:block"><DataTable tableId="my-work" rowNumberStart={(page - 1) * 20 + 1} toolbar={false} showAllColumnsButton={false} mode="server" pagination={false} className="w-full text-left text-sm">
                <thead><tr><th className="w-[110px]">แหล่งงาน</th><th>รายการ</th><th className="w-[170px]">SLA / กำหนด</th><th className="w-[150px] text-right">ดำเนินการ</th></tr></thead>
                <tbody>{displayedItems.map((item) => {
                  const due = myWorkDue(item, now);
                  const countdown = countdownLabel(item, now);
                  return (
                    <tr key={`${item.kind}-${item.id}`} className={cn(item.isOverdue ? 'shadow-[inset_3px_0_0_var(--color-danger)]' : approvalKinds.has(item.kind) ? 'shadow-[inset_3px_0_0_var(--color-warning)]' : 'shadow-[inset_3px_0_0_var(--color-action)]')}>
                      <td className="whitespace-nowrap"><Badge variant={itemTone(item)}>{item.source}</Badge></td>
                      <td className="min-w-[180px]"><p className="break-words font-semibold text-ink">{item.title}</p><p className="mt-1 text-xs text-ink-muted">{priorityLabel(item)} · {item.status}</p>{item.riskScore !== null && <span className="mt-1 inline-block"><Badge variant={item.riskScore >= 16 ? 'danger' : item.riskScore >= 10 ? 'warning' : 'secondary'}><ShieldAlert className="h-3 w-3" aria-hidden="true" />Risk {item.riskScore}</Badge></span>}</td>
                      <td><Badge variant={countdown.tone}><Clock3 className="h-3 w-3" aria-hidden="true" />{countdown.label}</Badge><p className={cn('mt-1 text-xs', due.overdue ? 'font-bold text-danger-700 dark:text-red-300' : 'text-ink-secondary')}>{due.label}</p></td>
                      <td><MyWorkActions item={item} onSnooze={() => openSnooze(item)} /></td>
                    </tr>
                  );
                })}</tbody>
              </DataTable></div>
              </>
            ) : <EmptyState icon={<Inbox className="h-9 w-9" />} title="ไม่มีงานในมุมมองนี้" message={scope === 'overdue' && query.data.summary.overdueSnoozed ? `มีงานเกินกำหนดที่พักไว้ ${query.data.summary.overdueSnoozed} รายการ เปิดส่วนพักรายการเพื่อดูหรือนำกลับ` : "เลือกมุมมองอื่น หรือไปดูคิวของทีมเพื่อรับงานเพิ่ม"} action={<Button variant="outline" onClick={() => filter({ scope: 'all', source: '' })}>ดูงานทั้งหมด</Button>} />}
            <div className="px-3 pb-3"><TablePagination page={page} pageSize={20} totalItems={total} onPageChange={setPage} /></div>
          </Card>

          <aside className={cn("min-w-0 space-y-3", panel === 'work' && 'hidden xl:block')}>
            <Card className={cn(panel !== 'team' && 'hidden xl:block')} data-testid="my-work-team">
              <CardHeader className="flex items-center justify-between"><span className="flex items-center gap-2"><UserRoundCheck className="h-4 w-4 text-primary-700 dark:text-primary-300" />คิวทีม</span><Badge variant="primary">{query.data.summary.teamQueue}</Badge></CardHeader>
              <CardBody>
                {query.data.teamQueue.length ? <div>{query.data.teamQueue.slice(0, queueVisible).map((item) => <QueueRow key={`${item.kind}-${item.id}`} item={item} onClaim={() => claimMutation.mutate(item)} isPending={claimMutation.isPending && claimMutation.variables?.id === item.id} />)}</div> : <p className="text-xs text-ink-secondary dark:text-ink-muted">ยังไม่มีงานว่างในคิวทีม</p>}
                {query.data.pagination ? <TablePagination page={teamPage} pageSize={6} totalItems={query.data.summary.teamQueue} onPageChange={setTeamPage} /> : query.data.teamQueue.length > queueVisible && <Button size="sm" variant="outline" className="mt-3" onClick={() => setQueueVisible((value) => value + 6)}>โหลดคิวทีมเพิ่ม ({query.data.teamQueue.length - queueVisible} รายการ)</Button>}
              </CardBody>
            </Card>

            <Card className="hidden xl:block">
              <CardHeader className="flex items-center justify-between gap-2"><span className="flex items-center gap-2"><CalendarDays className="h-4 w-4 text-primary-700" />กำหนดวันนี้</span><Badge variant="secondary">{todayTotal}</Badge></CardHeader>
              <CardBody className="space-y-3">
                {todayItems.length ? todayItems.map((item) => <Link key={`${item.kind}-${item.id}`} to={item.path} className="block border-l-2 border-primary-400 pl-3"><p className="line-clamp-2 text-xs font-semibold text-ink dark:text-white/80">{item.title}</p><p className="mt-1 font-mono text-[9px] text-ink-muted">{isDateOnly(item) ? 'ภายในวันนี้' : item.dueAt ? formatThaiDate(item.dueAt, 'HH:mm') : 'ไม่ระบุเวลา'} · {item.source}</p></Link>) : <p className="text-xs text-ink-muted">วันนี้ยังไม่มีงานที่กำหนดเวลาไว้</p>}
                {todayTotal > 0 && <Button size="sm" variant="outline" onClick={() => filter({ scope: 'today', source: '' })}>ดูงานวันนี้ทั้งหมด</Button>}
              </CardBody>
            </Card>

            <Card className="hidden xl:block">
              <CardHeader className="flex items-center gap-2"><UserRoundCheck className="h-4 w-4 text-primary-700" />งานที่ฉันรับผิดชอบ</CardHeader>
              <CardBody className="space-y-3">
                {delegatedItems.length ? delegatedItems.map((item) => <Link key={`${item.kind}-${item.id}`} to={item.path} className="flex items-start gap-2 border-b border-hairline-row pb-3 last:border-0 last:pb-0 dark:border-white/[.07]"><span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-primary-700" /><span className="min-w-0"><span className="block truncate text-xs font-semibold text-ink dark:text-white/70">{item.title}</span><span className="font-mono text-[9px] text-ink-muted">{item.source} · {item.status}</span></span></Link>) : <p className="text-xs text-ink-muted">ยังไม่มีงานที่รับผิดชอบ</p>}
              </CardBody>
            </Card>

            <Card className={cn(panel !== 'snoozed' && 'hidden xl:block')} data-testid="my-work-snoozed">
              <CardHeader className="flex items-center justify-between gap-2"><span>พักรายการไว้</span><Badge variant="warning">{query.data.summary.snoozed}</Badge></CardHeader>
              <CardBody className="space-y-3">
                <p className="text-xs leading-5 text-ink-secondary">รายการจะกลับมาแสดงเมื่อครบเวลาที่เลือก{query.data.summary.overdueSnoozed ? ` · เกินกำหนดที่พักไว้ ${query.data.summary.overdueSnoozed} รายการ` : ''}</p>
                {query.data.snoozedItems.map((item) => <div key={`${item.kind}-${item.id}`} className="rounded-life border border-hairline p-3"><p className="break-words text-sm font-semibold">{item.title}</p><p className="mt-1 text-xs text-ink-secondary">กลับมาแสดง {item.snoozedUntil ? formatThaiDateTime(item.snoozedUntil) : 'ไม่ระบุเวลา'}</p>{item.isOverdue && <p className="mt-1 text-xs text-danger-700">เกินกำหนด</p>}<Button size="sm" variant="outline" className="mt-2" onClick={() => unsnoozeMutation.mutate(item)} disabled={unsnoozeMutation.isPending}>นำกลับ</Button></div>)}
                {!query.data.snoozedItems.length && <p className="text-sm text-ink-secondary">ไม่มีรายการที่พักไว้</p>}
                {query.data.pagination && query.data.summary.snoozed > 0 && <TablePagination page={snoozedPage} pageSize={25} totalItems={query.data.summary.snoozed} onPageChange={setSnoozedPage} />}
              </CardBody>
            </Card>

            <div className="rounded-card border border-primary-200 bg-primary-50 px-4 py-3 text-xs text-primary-900 dark:border-primary-700 dark:bg-primary-900/30 dark:text-primary-200">รีเฟรชคิวทุก 60 วินาที · งานที่พักไว้ยังนับกำหนดต่อไป และแสดงยอดเกินกำหนดแยกจากงานที่กำลังแสดง</div>
          </aside>
        </div>
        <p className="text-right font-mono text-[9px] text-ink-muted">อัปเดตล่าสุด {formatThaiDate(query.data.generatedAt, 'd MMM yyyy HH:mm')}</p>
      </>}
      {snoozeItem && <FormModal title="พักรายการ" description={snoozeItem.title} isDirty={false} closeDisabled={snoozeMutation.isPending} onClose={() => { if (!snoozeMutation.isPending) setSnoozeItem(null); }}>
        <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); snoozeMutation.mutate({ item: snoozeItem, minutes: snoozeMinutes }); }}>
          <label className="block text-sm font-semibold">ระยะเวลาพัก<select aria-label="ระยะเวลาพักรายการ" value={snoozeMinutes} onChange={(event) => setSnoozeMinutes(Number(event.target.value))} className="mt-1 min-h-11 w-full rounded-life border border-hairline-control bg-surface px-3" disabled={snoozeMutation.isPending}>{snoozeOptions.map((option) => <option key={option.minutes} value={option.minutes}>{option.label}</option>)}</select></label>
          <p className="text-sm leading-6 text-ink-secondary">ซ่อนชั่วคราว แล้วกลับมาแสดงในศูนย์งานประมาณ {formatThaiDateTime(now + snoozeMinutes * 60_000)} การพักรายการยังคงนับวันครบกำหนดต่อไป</p>
          {snoozeMutation.isError && <p role="alert" className="text-sm text-danger-700">{snoozeMutation.error instanceof Error ? snoozeMutation.error.message : 'พักรายการไม่สำเร็จ กรุณาลองใหม่'}</p>}
          <div className="flex justify-end gap-2"><Button size="sm" variant="outline" onClick={() => setSnoozeItem(null)} disabled={snoozeMutation.isPending}>ยกเลิก</Button><Button type="submit" size="sm" isLoading={snoozeMutation.isPending}>พักรายการ</Button></div>
        </form>
      </FormModal>}
      {params.approval && <Suspense fallback={<LoadingState label="กำลังเปิดงานอนุมัติ" rows={2} />}><MyWorkApproval id={params.approval} onClose={() => patch({ approval: '' }, true)} /></Suspense>}
    </div>
  );
}
