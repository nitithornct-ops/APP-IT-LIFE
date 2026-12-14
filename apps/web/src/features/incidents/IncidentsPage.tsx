import { DetailLink as Link } from '../../components/ui/DetailLink';
import { DataTable, TablePagination } from '../../components/table/DataTable';
import { useTableParams } from '../../hooks/useTableParams';
import { ExportAllButton } from '../../components/table/ExportAllButton';
import { RowActions } from '../../components/table/RowActions';
import { FormModal } from '../../components/ui/Modal';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight, GitPullRequestArrow, Grid3X3, Lightbulb, Loader2, Network, Plus, ShieldAlert, Siren, X } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useLocation } from 'react-router-dom';
import { z } from 'zod';
import { RequirePermission } from '../../components/RequirePermission';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardBody, CardHeader, StatCard } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { PageTitle } from '../../components/ui/PageTitle';
import { QueryError } from '../../components/ui/QueryError';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { ApiError, apiFetch } from '../../services/apiClient';
import { useAuth } from '../../stores/authContext';
import type { PaginatedResult } from '../../types/admin';
import type { ChangeRequest } from '../../types/changes';
import { INCIDENT_CATEGORIES, INCIDENT_SEVERITIES, INCIDENT_STATUSES, type Incident, type IncidentReferences, type RiskMatrixCell } from '../../types/incidents';
import type { Problem } from '../../types/problems';
import { formatThaiDate } from '../../utils/date';
import { incidentStatusTone, riskCellClass, riskTone } from './incidentDisplay';

const createSchema = z.object({
  title: z.string().trim().min(1, 'กรุณากรอกหัวข้อ').max(200),
  description: z.string().trim().min(1, 'กรุณากรอกรายละเอียด').max(3000),
  category: z.enum(INCIDENT_CATEGORIES),
  affectedCiId: z.union([z.string().guid(), z.literal('')]).optional(),
  detectionSource: z.string().trim().max(150).optional(),
  containsPersonalData: z.boolean().optional(),
  majorIncident: z.boolean().optional(),
  incidentCommanderId: z.union([z.string().guid(), z.literal('')]).optional(),
  evidenceUrl: z.union([z.string().trim().url('URL ไม่ถูกต้อง'), z.literal('')]).optional(),
});
type CreateForm = z.infer<typeof createSchema>;

function CreateIncidentForm({ references, onClose }: { references: IncidentReferences; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState<string | null>(null);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<CreateForm>({
    resolver: zodResolver(createSchema),
    defaultValues: { category: INCIDENT_CATEGORIES[0], affectedCiId: '', detectionSource: '', containsPersonalData: false, majorIncident: false, incidentCommanderId: '' },
  });
  const mutation = useMutation({
    mutationFn: (values: CreateForm) => apiFetch<Incident>('/api/v1/incidents', { method: 'POST', body: JSON.stringify({ ...values, affectedCiId: values.affectedCiId || null, incidentCommanderId: values.incidentCommanderId || null }) }),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['incidents'] }); onClose(); },
    onError: (error) => setServerError(error instanceof ApiError ? error.message : 'บันทึก Incident ไม่สำเร็จ'),
  });
  const fieldClass = 'w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page';
  return (
    <form data-ui="form-grid" onSubmit={handleSubmit((values) => mutation.mutate(values))} className="grid grid-cols-1 gap-3 rounded-xl border border-hairline bg-surface-header p-4 sm:grid-cols-2 dark:border-hairline dark:bg-surface-page/40" noValidate data-testid="incident-create-form">
      <div className="flex items-center justify-between sm:col-span-2">
        <h3 className="font-bold text-ink dark:text-ink">รับแจ้งเหตุการณ์</h3>
        <button type="button" onClick={onClose} aria-label="ปิด"><X className="h-4 w-4" /></button>
      </div>
      <div className="sm:col-span-2">
        <label htmlFor="incident-title" className="mb-1 block text-xs font-semibold">หัวข้อ</label>
        <input id="incident-title" data-testid="incident-create-title" className={fieldClass} {...register('title')} />
        {errors.title && <p className="mt-1 text-xs text-red-600">{errors.title.message}</p>}
      </div>
      <div>
        <label htmlFor="incident-category" className="mb-1 block text-xs font-semibold">ประเภทเหตุการณ์</label>
        <select id="incident-category" data-testid="incident-create-category" className={fieldClass} {...register('category')}>
          {INCIDENT_CATEGORIES.map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="incident-ci" className="mb-1 block text-xs font-semibold">Affected System / CI</label>
        <select id="incident-ci" data-testid="incident-create-ci" className={fieldClass} {...register('affectedCiId')}>
          <option value="">— เลือก Configuration Item —</option>
          {references.configurationItems.map((item) => <option key={item.id} value={item.id}>{item.ci_code} · {item.name} · {item.criticality}</option>)}
        </select>
        <p className="mt-1 text-[11px] text-ink-secondary">ระบบจะดึง Owner, Criticality, Vendor, Contract, Backup และ dependency จาก CMDB</p>
      </div>
      <div className="sm:col-span-2">
        <label htmlFor="incident-description" className="mb-1 block text-xs font-semibold">รายละเอียด</label>
        <textarea id="incident-description" data-testid="incident-create-description" rows={4} className={fieldClass} {...register('description')} />
        {errors.description && <p className="mt-1 text-xs text-red-600">{errors.description.message}</p>}
      </div>
      <div>
        <label htmlFor="incident-evidence" className="mb-1 block text-xs font-semibold">ลิงก์หลักฐาน (ถ้ามี)</label>
        <input id="incident-evidence" type="url" className={fieldClass} {...register('evidenceUrl')} />
      </div>
      <div>
        <label htmlFor="incident-detection-source" className="mb-1 block text-xs font-semibold">Detection Source</label>
        <input id="incident-detection-source" placeholder="เช่น SIEM, Monitoring, User report" className={fieldClass} {...register('detectionSource')} />
      </div>
      <label className="text-xs font-semibold">Incident Commander<select data-testid="incident-create-commander" className={fieldClass} {...register('incidentCommanderId')}><option value="">— ยังไม่กำหนด —</option>{references.commanders.map((item) => <option key={item.id} value={item.id}>{item.full_name} ({item.email})</option>)}</select></label>
      <label className="flex items-center gap-2 self-end rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">
        <input type="checkbox" data-testid="incident-create-pii" {...register('containsPersonalData')} />
        เกี่ยวข้องกับข้อมูลส่วนบุคคล
      </label>
      <label className="flex items-center gap-2 self-end rounded-lg border border-orange-200 bg-orange-50 px-3 py-2 text-sm text-orange-800 dark:border-orange-900 dark:bg-orange-950/30 dark:text-orange-200"><input type="checkbox" data-testid="incident-create-major" {...register('majorIncident')} /><Siren className="h-4 w-4" /> Major Incident</label>
      {serverError && <p className="text-sm text-red-600 sm:col-span-2">{serverError}</p>}
      <div className="sm:col-span-2"><Button type="submit" size="sm" isLoading={isSubmitting || mutation.isPending} data-testid="incident-create-submit">บันทึกการแจ้งเหตุ</Button></div>
    </form>
  );
}
function RiskMatrix() {
  const query = useQuery({ queryKey: ['incidents', 'matrix'], queryFn: () => apiFetch<RiskMatrixCell[]>('/api/v1/incidents/matrix') });
  if (!query.data) return <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin" /></div>;
  const byCell = new Map(query.data.map((cell) => [`${cell.likelihood}-${cell.impact}`, cell]));
  return (
    <Card data-testid="incident-risk-matrix">
      <CardHeader className="flex items-center gap-2"><Grid3X3 className="h-4 w-4" /> Risk Matrix 5×5 — เคสที่ยังเปิด</CardHeader>
      <CardBody className="overflow-x-auto">
        <div className="grid min-w-[520px] grid-cols-6 gap-1 text-center text-xs">
          <div className="p-2 font-bold">L \ I</div>
          {[1, 2, 3, 4, 5].map((impact) => <div key={impact} className="p-2 font-bold">{impact}</div>)}
          {[5, 4, 3, 2, 1].map((likelihood) => [
            <div key={`l-${likelihood}`} className="p-2 font-bold">{likelihood}</div>,
            ...[1, 2, 3, 4, 5].map((impact) => {
              const cell = byCell.get(`${likelihood}-${impact}`)!;
              return <div key={`${likelihood}-${impact}`} className={`rounded p-2 ${riskCellClass(cell.score)}`} title={`${cell.riskLevel}: ${cell.score}`}><b>{cell.score}</b><span className="ml-1 opacity-70">({cell.count})</span></div>;
            }),
          ])}
        </div>
      </CardBody>
    </Card>
  );
}

export function IncidentsPage() {
  const location = useLocation();
  const { hasPermission } = useAuth();
  const [showCreate, setShowCreate] = useState(false);
  const [showMatrix, setShowMatrix] = useState(false);
  const table = useTableParams<'search' | 'status' | 'severity' | 'personalData'>({ filters: ['search', 'status', 'severity', 'personalData'] });
  const { page, pageSize, sort } = table;
  const { search, status, severity, personalData } = table.filters;
  const debouncedSearch = useDebouncedValue(search);
  const referencesQuery = useQuery({ queryKey: ['incidents', 'references'], queryFn: () => apiFetch<IncidentReferences>('/api/v1/incidents/references'), enabled: hasPermission('incident.create') && showCreate });
  // query string ตัวเดียวกันทั้งรายการบนหน้าจอและไฟล์ที่ส่งออก (ฝั่ง api มองข้าม page/pageSize
  // ตอนส่งออก) — ถ้าประกอบแยกกัน ไฟล์จะมีข้อมูลไม่ตรงกับที่ผู้ใช้เห็นโดยไม่มีใครสังเกต
  const incidentListParams = `page=${page}&pageSize=${pageSize}${sort ? `&sort=${sort.key}&order=${sort.order}` : ''}${status ? `&status=${encodeURIComponent(status)}` : ''}${severity ? `&severity=${encodeURIComponent(severity)}` : ''}${personalData ? `&personalData=${personalData}` : ''}${debouncedSearch ? `&search=${encodeURIComponent(debouncedSearch)}` : ''}`;

  const query = useQuery({
    queryKey: ['incidents', incidentListParams],
    queryFn: () => apiFetch<PaginatedResult<Incident>>(`/api/v1/incidents?${incidentListParams}`),
  });
  const problemsQuery = useQuery({ queryKey: ['itil-flow', 'problems'], enabled: hasPermission('problem.view'), queryFn: () => apiFetch<PaginatedResult<Problem>>('/api/v1/problems?page=1&pageSize=6') });
  const changesQuery = useQuery({ queryKey: ['itil-flow', 'changes'], enabled: hasPermission('change.view'), queryFn: () => apiFetch<PaginatedResult<ChangeRequest>>('/api/v1/changes?page=1&pageSize=6') });
  const items = query.data?.items ?? [];
  const flowColumns = [
    { key: 'incident', label: 'INCIDENT', description: 'รับเหตุและควบคุมผลกระทบ', icon: AlertTriangle, tone: 'text-red-700 bg-red-50 dark:bg-red-950/30', rows: items.slice(0, 4).map((item) => ({ id: item.id, code: item.incident_number, title: item.title, status: item.status, to: `/incidents/${item.id}` })) },
    { key: 'problem', label: 'PROBLEM', description: 'วิเคราะห์สาเหตุและ Known Error', icon: Lightbulb, tone: 'text-amber-700 bg-amber-50 dark:bg-amber-950/30', rows: (problemsQuery.data?.items ?? []).slice(0, 4).map((item) => ({ id: item.id, code: item.problem_number, title: item.title, status: item.status, to: `/problems/${item.id}` })) },
    { key: 'change', label: 'CHANGE', description: 'ทดสอบ อนุมัติ และนำขึ้นใช้งาน', icon: GitPullRequestArrow, tone: 'text-purple-700 bg-purple-50 dark:bg-purple-950/30', rows: (changesQuery.data?.items ?? []).slice(0, 4).map((item) => ({ id: item.id, code: item.change_number, title: item.title, status: item.status, to: `/changes/${item.id}` })) },
  ];
  return (
    <div className="flex flex-col gap-4" data-testid="incidents-page">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageTitle eyebrow="บริการและกระบวนการ IT / Incident" title="Incident Management" description="รับแจ้ง ประเมินความเสี่ยง ตอบสนอง และกำกับการแจ้งภายนอก" />
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => setShowMatrix((value) => !value)}><Grid3X3 className="h-4 w-4" /> Risk Matrix</Button>
          <RequirePermission permission="incident.create"><Button size="sm" onClick={() => setShowCreate((value) => !value)} data-testid="incident-create-toggle"><Plus className="h-4 w-4" /> แจ้งเหตุ</Button></RequirePermission>
        </div>
      </div>
      {showCreate && <FormModal title="แจ้ง Incident" description="บันทึกเหตุการณ์พร้อมผูกระบบจาก CMDB และกำหนดผู้บัญชาการเหตุการณ์" size="lg" onClose={() => setShowCreate(false)}>{referencesQuery.isLoading ? <div className="flex justify-center py-12"><Loader2 className="h-5 w-5 animate-spin" /></div> : referencesQuery.data ? <CreateIncidentForm references={referencesQuery.data} onClose={() => setShowCreate(false)} /> : <p className="p-4 text-sm text-red-600">โหลดข้อมูล CMDB/ผู้เกี่ยวข้องไม่สำเร็จ</p>}</FormModal>}
      {showMatrix && <RiskMatrix />}
      <Card className="overflow-hidden">
        <CardHeader className="flex flex-wrap items-center justify-between gap-2"><span>ITIL Flow Board</span><span className="text-xs font-normal text-ink-secondary">Incident → Problem → Change</span></CardHeader>
        <CardBody className="grid gap-3 lg:grid-cols-3">
          {flowColumns.map((column, index) => <section key={column.key} className="relative min-w-0 rounded-lg border border-hairline bg-surface-header/70 p-3 dark:border-hairline dark:bg-slate-950/20">
            {index < 2 && <ArrowRight className="absolute -right-5 top-6 z-content hidden h-4 w-4 text-ink-muted lg:block" />}
            <div className="flex items-center gap-2"><span className={`flex h-8 w-8 items-center justify-center rounded-lg ${column.tone}`}><column.icon className="h-4 w-4" /></span><div><p className="font-mono text-[10px] font-bold tracking-wider text-ink-secondary dark:text-ink-muted">{column.label}</p><p className="text-xs text-ink-secondary">{column.description}</p></div></div>
            <div className="mt-3 space-y-2">{column.rows.map((row) => <Link key={row.id} to={row.to} state={{ listReturnTo: `${location.pathname}${location.search}` }} className="block rounded-lg border border-hairline bg-surface p-2.5 transition hover:border-primary-300 hover:shadow-sm dark:border-hairline dark:bg-surface-page"><div className="flex items-center justify-between gap-2"><span className="font-mono text-[10px] font-semibold text-primary-700 dark:text-primary-300">{row.code}</span><span className="truncate text-[10px] text-ink-muted">{row.status}</span></div><p className="mt-1 truncate text-xs font-semibold">{row.title}</p></Link>)}{column.rows.length === 0 && <p className="rounded-lg border border-dashed border-hairline py-6 text-center text-xs text-ink-muted dark:border-hairline">ไม่มีรายการหรือไม่มีสิทธิ์เข้าถึง</p>}</div>
          </section>)}
        </CardBody>
      </Card>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard icon={<AlertTriangle className="h-5 w-5" />} label="ทั้งหมด" value={query.data?.pagination.totalItems ?? 0} tone="primary" />
        <StatCard icon={<AlertTriangle className="h-5 w-5" />} label="เปิด (หน้านี้)" value={items.filter((item) => item.status === 'เปิด').length} tone="danger" />
        <StatCard icon={<ShieldAlert className="h-5 w-5" />} label="เกี่ยวข้อง PDPA" value={items.filter((item) => item.contains_personal_data).length} tone="amber" />
        <StatCard icon={<AlertTriangle className="h-5 w-5" />} label="Risk สูง/วิกฤต" value={items.filter((item) => item.risk_level === 'สูง' || item.risk_level === 'วิกฤต').length} tone="gray" />
      </div>
      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-2"><span>รายการ Incident</span><div className="flex flex-wrap gap-2 text-xs font-normal">
          <select value={status} onChange={(e) => table.setFilter('status', e.target.value)} className="rounded-full border px-3 py-1 dark:bg-surface-page"><option value="">ทุกสถานะ</option>{INCIDENT_STATUSES.map((value) => <option key={value}>{value}</option>)}</select>
          <select value={severity} onChange={(e) => table.setFilter('severity', e.target.value)} className="rounded-full border px-3 py-1 dark:bg-surface-page"><option value="">ทุกความรุนแรง</option>{INCIDENT_SEVERITIES.map((value) => <option key={value}>{value}</option>)}</select>
          <select value={personalData} onChange={(e) => table.setFilter('personalData', e.target.value)} className="rounded-full border px-3 py-1 dark:bg-surface-page"><option value="">ทุกประเภทข้อมูล</option><option value="true">ข้อมูลส่วนบุคคล</option><option value="false">ไม่ใช่ข้อมูลส่วนบุคคล</option></select>
        </div></CardHeader>
        <CardBody>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <input type="search" value={search} onChange={(e) => table.setFilter('search', e.target.value, { replace: true })} placeholder="ค้นหาเลข Incident หรือหัวข้อ..." className="w-full max-w-sm rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page" />
            <ExportAllButton disabled={!items.length} url={`/api/v1/incidents/export?${incidentListParams}`} />
          </div>
          {query.isLoading && <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin" /></div>}
          {query.isError && (
            <QueryError title="โหลดรายการ Incident ไม่สำเร็จ" error={query.error} onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
          )}
          {!query.isError && query.data && items.length === 0 && <EmptyState icon={<AlertTriangle className="h-10 w-10" />} title="ไม่พบ Incident" />}
          {items.length > 0 && <div className="overflow-x-auto"><DataTable mode="server" sort={sort} onSortChange={table.setSort} rowNumberStart={(page - 1) * pageSize + 1} className="w-full text-left text-sm"><thead className="text-xs uppercase text-ink-secondary"><tr><th className="px-2 py-2" data-sort-key="incident_number">เลขที่</th><th className="px-2 py-2" data-sort-key="title">เหตุการณ์</th><th className="px-2 py-2" data-sort-key="risk_score" data-sort-label="เรียงตามคะแนนความเสี่ยง">ความรุนแรง/Risk</th><th className="px-2 py-2">PDPA</th><th className="px-2 py-2">ผู้รับผิดชอบ</th><th className="px-2 py-2">สถานะ</th><th className="px-2 py-2 text-right">ดำเนินการ</th></tr></thead><tbody>
            {items.map((item) => <tr key={item.id} data-testid={`incident-row-${item.id}`} className="border-t border-hairline-row dark:border-hairline"><td className="px-2 py-2"><Link to={`/incidents/${item.id}`} state={{ listReturnTo: `${location.pathname}${location.search}` }} className="font-mono text-xs text-primary-700 hover:underline dark:text-primary-300">{item.incident_number}</Link><p className="text-xs text-ink-muted">{formatThaiDate(item.report_date, 'd MMM yyyy HH:mm')}</p></td><td className="px-2 py-2"><Link to={`/incidents/${item.id}`} state={{ listReturnTo: `${location.pathname}${location.search}` }} className="font-medium hover:underline">{item.title}</Link><p className="text-xs text-ink-muted">{item.category}</p>{item.affected_system && <p className="mt-1 text-xs text-ink-muted">{item.affected_system}</p>}{item.major_incident && <Badge variant="danger"><Siren className="h-3 w-3" /> Major</Badge>}{item.affected_ci_id && <p className="mt-1 flex items-center gap-1 text-xs text-ink-muted"><Network className="h-3 w-3" /> CI linked</p>}</td><td className="px-2 py-2"><div className="flex gap-1"><Badge variant={item.severity ? riskTone[item.severity] : 'secondary'}>{item.severity ?? 'ยังไม่จำแนก'}</Badge>{item.risk_level && <Badge variant={riskTone[item.risk_level]}>Risk {item.risk_level} ({item.risk_score})</Badge>}</div></td><td className="px-2 py-2">{item.contains_personal_data ? <Badge variant="danger">PII</Badge> : '—'}</td><td className="px-2 py-2 text-ink-secondary">{item.incident_commander?.full_name ?? item.assignee?.full_name ?? '—'}</td><td className="px-2 py-2"><Badge variant={incidentStatusTone[item.status]}>{item.status}</Badge></td><td className="px-2 py-2 text-right"><RowActions recordLabel={item.incident_number} actions={[{ kind: 'view', to: `/incidents/${item.id}` }, { kind: 'archive', permission: 'incident.manage', archiveEndpoint: `/api/v1/record-deletions/incidents/${item.id}` }]} /></td></tr>)}
          </tbody></DataTable></div>}
          {query.data && <TablePagination page={query.data.pagination.page} pageSize={pageSize} totalItems={query.data.pagination.totalItems} totalPages={query.data.pagination.totalPages} onPageChange={table.setPage} onPageSizeChange={table.setPageSize} />}
        </CardBody>
      </Card>
    </div>
  );
}
