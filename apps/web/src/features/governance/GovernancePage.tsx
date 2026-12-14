import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { TablePagination } from '../../components/table/DataTable';
import { Activity, CalendarDays, ChevronLeft, ChevronRight, Download, FileCheck2, Loader2, Plus, RefreshCw, Search, ShieldCheck, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardBody, CardHeader, StatCard } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { DetailModal, FormModal, StatusModal } from '../../components/ui/Modal';
import { QueryError } from '../../components/ui/QueryError';
import { SearchableSelect } from '../../components/forms/SearchableSelect';
import { PageTitle } from '../../components/ui/PageTitle';
import { ApiError, apiFetch } from '../../services/apiClient';
import { useAuth } from '../../stores/authContext';
import type { GovernanceDomain, GovernanceDomainData, GovernanceRecord, GovernanceReferences } from '../../types/governance';
import { formatThaiDate } from '../../utils/date';
import { GOVERNANCE_DOMAINS, type GovernanceDomainConfig, type GovernanceField, type GovernanceForm } from './governanceConfig';
import { governanceFormBody, governanceStatusTone } from './governanceForms';
import { LifecycleResultPanel } from '../admin/LifecycleResultPanel';
import type { EmployeeLifecycleResult } from '../../types/admin';

const fieldClass = 'mt-1 w-full rounded-lg border border-hairline-control px-3 py-2 text-sm dark:border-hairline-control dark:bg-surface-page';
const actionLabels: Record<string, string> = {
  'request-destruction': 'ขอทำลาย', approve: 'อนุมัติ', reject: 'ปฏิเสธ', 'confirm-destroyed': 'ยืนยันทำลายแล้ว',
  complete: 'เสร็จสิ้น', withdraw: 'ถอนความยินยอม', verify: 'ตรวจยืนยันปิด', retry: 'Retry', cancel: 'ยกเลิก',
  'approve-acceptance': 'อนุมัติ Risk Acceptance', 'reject-acceptance': 'ปฏิเสธ Risk Acceptance',
  'submit-dpia': 'ส่ง DPIA ให้ตรวจ', 'approve-dpia': 'อนุมัติ DPIA', 'reject-dpia': 'ส่งกลับแก้ไข DPIA',
  'verify-test': 'ตรวจยืนยัน Control Test', 'submit-attestation': 'ส่ง Annual Attestation',
  'approve-attestation': 'อนุมัติ Annual Attestation', 'reject-attestation': 'ปฏิเสธ Annual Attestation',
  'retention-preview': 'Preview Retention', 'retention-apply': 'Run Retention', 'health-check': 'ตรวจสุขภาพระบบ',
  'edit-dpia': 'แก้ไข DPIA',
};

function errorText(reason: unknown, fallback: string) { return reason instanceof ApiError || reason instanceof Error ? reason.message : fallback; }

function Field({ field, value, set, references }: { field: GovernanceField; value: string | boolean; set: (value: string | boolean) => void; references: GovernanceReferences }) {
  if (field.type === 'checkbox') return <label className="flex items-center gap-2 rounded-lg border border-hairline px-3 py-2 text-xs font-semibold dark:border-hairline"><input type="checkbox" checked={Boolean(value)} onChange={(event) => set(event.target.checked)} />{field.label}</label>;
  if (field.type === 'picker' && field.reference) return <SearchableSelect label={field.label} options={references[field.reference]} value={String(value)} onChange={set} required={field.required} placeholder="ค้นหาจากทะเบียนกลาง" testId={`governance-picker-${field.key}`} />;
  if (field.type === 'select') return <label className="text-xs font-semibold">{field.label}<select required={field.required} value={String(value)} onChange={(event) => set(event.target.value)} className={fieldClass}><option value="">— เลือก —</option>{field.options?.map((option) => <option key={option}>{option}</option>)}</select></label>;
  if (field.type === 'textarea') return <label className="text-xs font-semibold sm:col-span-2">{field.label}<textarea required={field.required} rows={3} value={String(value)} onChange={(event) => set(event.target.value)} placeholder={field.placeholder} className={fieldClass} /></label>;
  return <label className="text-xs font-semibold">{field.label}<input required={field.required} type={field.type ?? 'text'} min={field.min} max={field.max} value={String(value)} onChange={(event) => set(event.target.value)} placeholder={field.placeholder} className={fieldClass} /></label>;
}

function CreateRecordForm({ domain, form, references, record, onClose, onBusyChange, onDirtyChange }: { domain: GovernanceDomain; form: GovernanceForm; references: GovernanceReferences; record?: GovernanceRecord; onClose: () => void; onBusyChange: (busy: boolean) => void; onDirtyChange: (dirty: boolean) => void }) {
  const queryClient = useQueryClient();
  const initial = Object.fromEntries(form.fields.map((field) => [field.key, field.type === 'checkbox' ? Boolean(record?.editValues?.[field.key]) : String(record?.editValues?.[field.key] ?? (field.key === 'year' ? new Date().getFullYear() : ''))]));
  const [values, setValues] = useState<Record<string, string | boolean>>(initial);
  const [error, setError] = useState<string | null>(null);
  const [lifecycleResult, setLifecycleResult] = useState<EmployeeLifecycleResult | null>(null);
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['governance', domain] });
    void queryClient.invalidateQueries({ queryKey: ['governance-record', domain] });
    if (form.entity === 'employee-lifecycle') {
      void queryClient.invalidateQueries({ queryKey: ['employees'] });
      void queryClient.invalidateQueries({ queryKey: ['employee-lifecycle'] });
    }
  };
  const mutation = useMutation({
    mutationFn: () => {
      const body = { ...governanceFormBody(form, values), ...(record ? { expectedUpdatedAt: record.updatedAt } : {}) };
      return apiFetch<GovernanceRecord | EmployeeLifecycleResult>(`/api/v1/governance/${domain}/${form.entity}${record ? `/${record.id}` : ''}`, { method: record ? 'PATCH' : 'POST', body: JSON.stringify(body) }, { silent: true });
    },
    onSuccess: (result) => { refresh(); onDirtyChange(false); if ('event' in result) setLifecycleResult(result); else onClose(); },
    onError: (reason) => setError(errorText(reason, 'บันทึกรายการไม่สำเร็จ')),
  });
  const retry = useMutation({
    mutationFn: () => apiFetch<EmployeeLifecycleResult>(`/api/v1/employees/${lifecycleResult!.event.employee_id}/lifecycle/${lifecycleResult!.event.id}/retry`, { method: 'POST' }, { silent: true }),
    onSuccess: (result) => { setError(null); setLifecycleResult(result); refresh(); },
    onError: (reason) => setError(errorText(reason, 'ลองดำเนินการอีกครั้งไม่สำเร็จ')),
  });
  const busy = mutation.isPending || retry.isPending;
  useEffect(() => { onBusyChange(busy); return () => onBusyChange(false); }, [busy, onBusyChange]);
  if (lifecycleResult) return <div className="space-y-4"><LifecycleResultPanel result={lifecycleResult} />{error && <p role="alert" className="text-sm text-red-600">{error}</p>}<div className="flex flex-wrap gap-2">{!lifecycleResult.scheduled && ['FAILED', 'PROCESSING'].includes(lifecycleResult.event.status) && <Button isLoading={retry.isPending} onClick={() => retry.mutate()}>ลองดำเนินการอีกครั้ง</Button>}<Button variant="outline" disabled={busy} onClick={onClose}>ปิดผลการดำเนินการ</Button></div></div>;
  return <Card className="border-primary-200 dark:border-primary-900" data-testid="governance-create-form"><CardHeader className="flex items-center justify-between"><span>{record ? 'แก้ไข DPIA' : form.label}</span><button aria-label="ปิดแบบฟอร์ม" disabled={busy} onClick={onClose}><X className="h-4 w-4" /></button></CardHeader><CardBody><form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(event) => { event.preventDefault(); setError(null); mutation.mutate(); }}>
    {record?.reviewComment && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800 sm:col-span-2 lg:col-span-3">เหตุผลที่ส่งกลับ: {record.reviewComment}</p>}
    <fieldset disabled={busy} className="contents">{form.fields.map((field) => <Field key={field.key} field={field} references={references} value={values[field.key] ?? ''} set={(value) => { onDirtyChange(true); setValues((current) => ({ ...current, [field.key]: value })); }} />)}</fieldset>
    {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700 sm:col-span-2 lg:col-span-3 dark:bg-red-950/30 dark:text-red-300">{error}</p>}
    <div className="flex gap-2 sm:col-span-2 lg:col-span-3"><Button type="submit" size="sm" isLoading={mutation.isPending}>บันทึก</Button><Button size="sm" variant="ghost" disabled={busy} onClick={onClose}>ยกเลิก</Button></div>
  </form></CardBody></Card>;
}

function GovernanceRecordCard({ domain, record, onEdit }: { domain: GovernanceDomain; record: GovernanceRecord; onEdit?: (record: GovernanceRecord) => void }) {
  const queryClient = useQueryClient(); const [error, setError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [comment, setComment] = useState(''); const [method, setMethod] = useState(''); const [evidenceUrl, setEvidenceUrl] = useState('');
  const mutation = useMutation({
    mutationFn: ({ action, body }: { action: string; body: Record<string, string> }) => apiFetch(`/api/v1/governance/${domain}/${record.entity}/${record.id}/actions/${action}`, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => { setError(null); setPendingAction(null); setComment(''); setMethod(''); setEvidenceUrl(''); void queryClient.invalidateQueries({ queryKey: ['governance', domain] }); },
    onError: (reason) => setError(errorText(reason, 'ดำเนินการไม่สำเร็จ')),
  });
  const submitAction = () => {
    if (!pendingAction) return;
    const body: Record<string, string> = record.updatedAt ? { expectedUpdatedAt: record.updatedAt } : {};
    if (pendingAction.includes('reject') || pendingAction === 'reject') body.comment = comment;
    if (pendingAction === 'confirm-destroyed') { body.method = method; body.evidenceUrl = evidenceUrl; }
    if (pendingAction === 'verify' || pendingAction === 'verify-test') body.evidenceUrl = evidenceUrl;
    mutation.mutate({ action: pendingAction, body });
  };
  const requiresComment = Boolean(pendingAction?.includes('reject')); const requiresMethod = pendingAction === 'confirm-destroyed'; const requiresEvidence = pendingAction === 'verify-test';
  return <Card data-testid={`governance-record-${record.id}`} className="h-full"><CardBody className="space-y-3">
    <div className="flex items-start gap-2"><FileCheck2 className="mt-0.5 h-5 w-5 shrink-0 text-primary-600" /><div className="min-w-0 flex-1"><p className="font-bold text-ink dark:text-ink">{record.title}</p><p className="text-xs text-ink-muted">{record.code} · {record.entity}</p></div><Badge variant={governanceStatusTone(record.status)}>{record.status}</Badge></div>
    {record.reviewComment && <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800">ส่งกลับแก้ไข: {record.reviewComment}</p>}
    {record.subtitle && <p className="text-sm text-ink-secondary">{record.subtitle}</p>}
    <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">{record.details.slice(0, 8).map((detail) => <div key={detail.label}><dt className="text-ink-muted">{detail.label}</dt><dd className="break-words font-medium text-ink dark:text-ink">{detail.value === null || detail.value === '' ? '—' : typeof detail.value === 'boolean' ? (detail.value ? 'ใช่' : 'ไม่ใช่') : String(detail.value)}</dd></div>)}</dl>
    <div className="flex flex-wrap items-center gap-2 border-t border-hairline-row pt-3 dark:border-hairline">{record.owner && <span className="text-xs text-ink-muted">Owner: {record.owner}</span>}{record.due_date && <span className="text-xs text-ink-muted">Due: {formatThaiDate(record.due_date, 'd MMM yyyy')}</span>}{record.score !== null && record.score !== undefined && <Badge variant={record.score >= 16 ? 'danger' : record.score >= 10 ? 'warning' : 'success'}>Score {record.score}</Badge>}<div className="ml-auto flex flex-wrap gap-1">{record.actions?.filter((action) => action !== 'edit-dpia' || onEdit).map((action) => <Button key={action} size="sm" variant={action === 'reject' || action === 'cancel' ? 'danger' : 'outline'} disabled={mutation.isPending} onClick={() => action === 'edit-dpia' ? onEdit?.(record) : setPendingAction(action)}>{actionLabels[action] ?? action}</Button>)}</div></div>
    {error && <p className="text-sm text-red-600">{error}</p>}
    {pendingAction && <StatusModal title={actionLabels[pendingAction] ?? pendingAction} description={`${record.code} — ${record.title}`} closeDisabled={mutation.isPending} onClose={() => setPendingAction(null)} footer={<><Button variant="outline" disabled={mutation.isPending} onClick={() => setPendingAction(null)}>ยกเลิก</Button><Button variant={pendingAction.includes('reject') || pendingAction === 'cancel' || pendingAction === 'retention-apply' ? 'danger' : 'primary'} isLoading={mutation.isPending} disabled={(requiresComment && !comment.trim()) || (requiresMethod && !method.trim()) || (requiresEvidence && !evidenceUrl.trim())} onClick={submitAction}>ยืนยันดำเนินการ</Button></>}><div className="space-y-3 p-5">{requiresComment && <label className="block text-sm font-semibold">เหตุผลที่ปฏิเสธ/ส่งกลับ<textarea data-autofocus rows={4} value={comment} onChange={(event) => setComment(event.target.value)} className={fieldClass} /></label>}{requiresMethod && <label className="block text-sm font-semibold">วิธีทำลายข้อมูล<input data-autofocus value={method} onChange={(event) => setMethod(event.target.value)} className={fieldClass} /></label>}{(requiresMethod || pendingAction === 'verify' || requiresEvidence) && <label className="block text-sm font-semibold">Evidence URL (HTTPS)<input type="url" required={requiresEvidence} value={evidenceUrl} onChange={(event) => setEvidenceUrl(event.target.value)} className={fieldClass} /></label>}{!requiresComment && !requiresMethod && pendingAction !== 'verify' && !requiresEvidence && <p className="text-sm text-ink-secondary dark:text-ink-muted">ยืนยันดำเนินการ “{actionLabels[pendingAction] ?? pendingAction}” กับรายการนี้ การเปลี่ยนแปลงจะถูกบันทึกใน Audit Log</p>}{pendingAction === 'retention-apply' && <p className="text-xs font-semibold text-red-600">ระบบจะรัน Retention จริงตามรายการ Preview ล่าสุด</p>}{error && <p className="text-sm text-red-600">{error}</p>}</div></StatusModal>}
  </CardBody></Card>;
}

const CHAIN: Array<{ key: string; domain?: GovernanceDomain; href?: string }> = [
  { key: 'Risk', domain: 'risk' as GovernanceDomain },
  { key: 'Control', domain: 'evidence' as GovernanceDomain },
  { key: 'Evidence', domain: 'evidence' as GovernanceDomain },
  { key: 'Finding', domain: 'audit-management' as GovernanceDomain },
  { key: 'CAPA', domain: 'compliance' as GovernanceDomain },
  { key: 'Change', href: '/changes' },
  { key: 'Verification', domain: 'audit-management' as GovernanceDomain },
];

function GovernanceChain({ available, active, onSelect }: { available: GovernanceDomainConfig[]; active: GovernanceDomain; onSelect: (domain: GovernanceDomain) => void }) {
  return <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-primary-100 bg-primary-50/60 p-3 dark:border-primary-900/60 dark:bg-primary-950/20" aria-label="Governance relationship chain"><span className="mr-1 text-xs font-bold text-primary-800 dark:text-primary-200">Evidence chain</span>{CHAIN.map((item, index) => <div key={item.key} className="flex items-center gap-1.5">{item.href ? <a href={item.href} className="rounded-full border border-primary-200 bg-surface px-3 py-1.5 text-xs font-semibold text-primary-700 hover:bg-primary-100 dark:border-primary-800 dark:bg-surface-page dark:text-primary-200">{item.key}</a> : item.domain && available.some((domain) => domain.domain === item.domain) ? <button type="button" onClick={() => onSelect(item.domain!)} className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${active === item.domain ? 'border-primary-700 bg-primary-700 text-white' : 'border-primary-200 bg-surface text-primary-700 hover:bg-primary-100 dark:border-primary-800 dark:bg-surface-page dark:text-primary-200'}`}>{item.key}</button> : null}{index < CHAIN.length - 1 && <span className="text-primary-300" aria-hidden="true">→</span>}</div>)}</div>;
}

function GovernanceCalendar({ records, month, setMonth }: { records: GovernanceRecord[]; month: Date; setMonth: (month: Date) => void }) {
  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const firstDay = new Date(year, monthIndex, 1).getDay();
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const cells = Array.from({ length: Math.ceil((firstDay + daysInMonth) / 7) * 7 }, (_, index) => index - firstDay + 1);
  const events = records.filter((record) => record.entity === 'calendar-events');
  const byDay = new Map<number, GovernanceRecord[]>();
  for (const event of events) {
    if (!event.due_date) continue;
    const date = new Date(`${event.due_date.slice(0, 10)}T00:00:00`);
    if (date.getFullYear() === year && date.getMonth() === monthIndex) byDay.set(date.getDate(), [...(byDay.get(date.getDate()) ?? []), event]);
  }
  return <Card data-testid="governance-calendar"><CardHeader className="flex items-center justify-between gap-2"><div><h3 className="font-bold">Governance Calendar</h3><p className="text-xs text-ink-secondary">กำหนดการทบทวน Control, Evidence, Risk, DPIA, DSR และ Audit</p></div><div className="flex items-center gap-1"><Button size="sm" variant="ghost" aria-label="เดือนก่อนหน้า" onClick={() => setMonth(new Date(year, monthIndex - 1, 1))}><ChevronLeft className="h-4 w-4" /></Button><span className="min-w-28 text-center text-sm font-semibold">{month.toLocaleDateString('th-TH', { month: 'long', year: 'numeric' })}</span><Button size="sm" variant="ghost" aria-label="เดือนถัดไป" onClick={() => setMonth(new Date(year, monthIndex + 1, 1))}><ChevronRight className="h-4 w-4" /></Button></div></CardHeader><CardBody><div className="grid grid-cols-7 overflow-hidden rounded-lg border border-hairline dark:border-hairline"><div className="contents">{['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'].map((day) => <div key={day} className="border-b border-hairline bg-surface-header px-2 py-2 text-center text-xs font-bold text-ink-secondary dark:border-hairline dark:bg-surface">{day}</div>)}</div>{cells.map((day, index) => <div key={`${year}-${monthIndex}-${index}`} className={`min-h-24 border-b border-r border-hairline p-1.5 last:border-r-0 dark:border-hairline ${day > 0 && day <= daysInMonth ? 'bg-surface dark:bg-surface-page' : 'bg-surface-header/70 dark:bg-slate-950/40'}`}>{day > 0 && day <= daysInMonth && <><span className="text-xs font-semibold text-ink-muted">{day}</span><div className="mt-1 space-y-1">{(byDay.get(day) ?? []).map((event) => <div key={event.id} className="truncate rounded bg-primary-50 px-1.5 py-1 text-[11px] font-semibold text-primary-800 dark:bg-primary-900/40 dark:text-primary-200" title={event.title}>{event.title}</div>)}</div></>}</div>)}</div>{events.length === 0 && <p className="mt-3 text-center text-sm text-ink-secondary">ยังไม่มี Event ใน Governance Calendar</p>}</CardBody></Card>;
}

export function GovernancePage() {
  const { hasPermission } = useAuth();
  const available = useMemo(() => GOVERNANCE_DOMAINS.filter((domain) => hasPermission(domain.viewPermission)), [hasPermission]);
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedDomain = searchParams.get('domain');
  const domain = available.find((item) => item.domain === requestedDomain)?.domain ?? available[0]?.domain ?? 'data-classification';
  const recordId = searchParams.get('record');
  const recordEntity = searchParams.get('entity');
  const setDomain = (next: GovernanceDomain) => setSearchParams((current) => { const params = new URLSearchParams(current); params.set('domain', next); params.delete('record'); params.delete('entity'); return params; });
  const closeRecord = () => setSearchParams((current) => { const params = new URLSearchParams(current); params.delete('record'); params.delete('entity'); return params; }, { replace: true });
  const [search, setSearch] = useState(''); const [form, setForm] = useState<GovernanceForm>(); const [operationsView, setOperationsView] = useState<'list' | 'calendar'>('list');
  const [editingRecord, setEditingRecord] = useState<GovernanceRecord>();
  const [formBusy, setFormBusy] = useState(false);
  const [formDirty, setFormDirty] = useState(false);
  const closeForm = () => { setForm(undefined); setEditingRecord(undefined); setFormDirty(false); };
  const editRecord = (record: GovernanceRecord) => { setEditingRecord(record); setForm(GOVERNANCE_DOMAINS.find((item) => item.domain === domain)?.forms.find((item) => item.entity === record.entity)); };
  const [page, setPage] = useState(1);
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const calendarMonth = domain === 'operations' && operationsView === 'calendar' ? `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}` : '';
  useEffect(() => { setPage(1); }, [calendarMonth]);
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => { if (search.trim() === debouncedSearch) return; const timer = window.setTimeout(() => { setDebouncedSearch(search.trim()); setPage(1); }, 250); return () => window.clearTimeout(timer); }, [search, debouncedSearch]);
  useEffect(() => { setPage(1); }, [domain]);
  const config = GOVERNANCE_DOMAINS.find((item) => item.domain === domain) ?? GOVERNANCE_DOMAINS[0];
  const canLoadRecord = Boolean(recordId && requestedDomain === domain && config.forms.some((item) => item.entity === recordEntity));
  const query = useQuery({ queryKey: ['governance', domain, page, debouncedSearch, calendarMonth], queryFn: () => apiFetch<GovernanceDomainData>(`/api/v1/governance/${domain}?page=${page}&search=${encodeURIComponent(debouncedSearch)}${calendarMonth ? `&calendarMonth=${calendarMonth}` : ''}`), enabled: available.length > 0 });
  const recordQuery = useQuery({
    queryKey: ['governance-record', domain, recordEntity, recordId],
    queryFn: () => apiFetch<GovernanceDomainData>(`/api/v1/governance/${domain}?record=${encodeURIComponent(recordId!)}&entity=${encodeURIComponent(recordEntity!)}`),
    enabled: canLoadRecord,
  });
  const selectedRecord = recordQuery.data?.records.find((record) => record.id === recordId && record.entity === recordEntity);
  const referencesQuery = useQuery({ queryKey: ['governance', 'references'], queryFn: () => apiFetch<GovernanceReferences>('/api/v1/governance/references'), enabled: Boolean(form) });
  const records = useMemo(() => query.data?.records ?? [], [query.data?.records]);
  const exportMutation = useMutation({ mutationFn: () => apiFetch<{ filename: string; csv: string }>(`/api/v1/governance/${domain}/exports/csv`, { method: 'POST' }), onSuccess: ({ filename, csv }) => { const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' })); const link = document.createElement('a'); link.href = url; link.download = filename; link.click(); URL.revokeObjectURL(url); } });
  if (!available.length) return <EmptyState icon={<ShieldCheck className="h-10 w-10" />} title="ไม่มีสิทธิ์เข้าถึง Governance Center" />;
  return <div className="space-y-5" data-testid="governance-page">
    <PageTitle eyebrow="ธรรมาภิบาลและรายงาน / Governance Center" title="Governance, Risk & Compliance Center" description="ISMS · PDPA · Legal Compliance · Audit · Operational Governance" />
    <GovernanceChain available={available} active={domain} onSelect={(nextDomain) => { setDomain(nextDomain); setForm(undefined); setSearch(''); }} />
    <div className="flex gap-2 overflow-x-auto pb-1">{available.map((item) => <button key={item.domain} onClick={() => { setDomain(item.domain); setForm(undefined); setSearch(''); }} className={`whitespace-nowrap rounded-full border px-3 py-2 text-xs font-semibold ${domain === item.domain ? 'border-primary-700 bg-primary-700 text-white' : 'border-hairline bg-surface text-ink-secondary dark:border-hairline dark:bg-surface dark:text-ink-muted'}`}>{item.shortLabel}</button>)}</div>
    <Card><CardBody className="flex flex-wrap items-start gap-3"><div className="min-w-[240px] flex-1"><h2 className="font-bold">{config.label}</h2><p className="mt-1 text-sm text-ink-secondary">{config.description}</p></div>{domain === 'evidence' && hasPermission('evidence.export') && <Button size="sm" variant="outline" isLoading={exportMutation.isPending} onClick={() => exportMutation.mutate()}><Download className="h-4 w-4" />Export CSV</Button>}{domain === 'operations' && <div className="flex rounded-lg border border-hairline p-1 dark:border-hairline" aria-label="มุมมอง Operations"><button type="button" onClick={() => setOperationsView('list')} className={`rounded px-2 py-1 text-xs font-semibold ${operationsView === 'list' ? 'bg-primary-700 text-white' : 'text-ink-secondary'}`}>รายการ</button><button type="button" onClick={() => setOperationsView('calendar')} className={`rounded px-2 py-1 text-xs font-semibold ${operationsView === 'calendar' ? 'bg-primary-700 text-white' : 'text-ink-secondary'}`}><CalendarDays className="mr-1 inline h-3.5 w-3.5" />ปฏิทิน</button></div>}{config.forms.filter((item) => item.entity === 'employee-lifecycle' ? hasPermission('employee.manage') : query.data?.canManage || (domain === 'awareness' && item.entity === 'acknowledgements' && query.data?.canAct)).map((item) => <Button key={item.entity} size="sm" variant="outline" onClick={() => { setEditingRecord(undefined); setForm(item); }}><Plus className="h-4 w-4" />{item.label}</Button>)}<Button size="sm" variant="ghost" onClick={() => void query.refetch()}><RefreshCw className="h-4 w-4" />รีเฟรช</Button></CardBody></Card>
    {(domain === 'evidence' || domain === 'documents') && <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">Field Designer และ PDF Designer แบบลากวางถูกเลื่อนไปหลัง Go-live ตามมติ Owner; metadata, CSV export และโครงสร้างรองรับ template version ยังคงอยู่ครบ</div>}
    {recordId && <DetailModal title="รายละเอียดรายการ Governance" description={selectedRecord?.code ?? config.label} onClose={closeRecord}>
      {recordQuery.isLoading ? <p role="status" className="py-8 text-center text-sm text-ink-secondary">กำลังโหลดรายละเอียดรายการ</p> : recordQuery.isError ? <QueryError title="โหลดรายละเอียดรายการไม่สำเร็จ" error={recordQuery.error} onRetry={() => void recordQuery.refetch()} isRetrying={recordQuery.isFetching} /> : canLoadRecord && selectedRecord ? <GovernanceRecordCard domain={domain} record={{ ...selectedRecord, actions: [] }} /> : <EmptyState icon={<Search className="h-8 w-8" />} title="ไม่พบรายการหรือไม่มีสิทธิ์เข้าถึง" message="รายการอาจถูกเก็บเข้าคลังหรือสิทธิ์เข้าถึงเปลี่ยนไป" action={null} />}
    </DetailModal>}
    {form && <FormModal title={editingRecord ? 'แก้ไข DPIA' : form.label} description={config.label} size="xl" closeDisabled={formBusy} isDirty={formDirty} onClose={closeForm}>{referencesQuery.isLoading ? <div className="flex justify-center p-8"><Loader2 className="h-6 w-6 animate-spin text-primary-600" /></div> : referencesQuery.data ? <CreateRecordForm key={`${domain}-${form.entity}-${editingRecord?.id ?? 'new'}`} domain={domain} form={form} record={editingRecord} references={referencesQuery.data} onClose={closeForm} onBusyChange={setFormBusy} onDirtyChange={setFormDirty} /> : <QueryError title="โหลดทะเบียนกลางสำหรับ Picker ไม่สำเร็จ" error={referencesQuery.error} onRetry={() => void referencesQuery.refetch()} isRetrying={referencesQuery.isFetching} />}</FormModal>}
    {query.isLoading && <div className="flex justify-center py-20"><Loader2 className="h-7 w-7 animate-spin text-primary-600" /></div>}
    {query.isError && <EmptyState icon={<Activity className="h-10 w-10" />} title="โหลดข้อมูล Governance ไม่สำเร็จ" message={errorText(query.error, 'กรุณาลองใหม่')} />}
    {query.data && <><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{query.data.metrics.map((metric) => <StatCard key={metric.label} icon={<ShieldCheck className="h-5 w-5" />} label={metric.label} value={metric.value} tone={metric.tone ?? 'gray'} />)}</div><Card><CardBody className="flex items-center gap-2"><Search className="h-4 w-4 text-ink-muted" /><input aria-label="ค้นหารายการ Governance" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="ค้นหารหัส ชื่อ สถานะ หรือรายละเอียด..." className="w-full bg-transparent text-sm outline-none" /><span className="whitespace-nowrap text-xs text-ink-muted">{query.data.pagination?.total ?? records.length} รายการ</span></CardBody></Card>{operationsView === 'calendar' && domain === 'operations' ? <GovernanceCalendar records={records} month={month} setMonth={setMonth} /> : records.length ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{records.map((record) => <GovernanceRecordCard key={`${record.entity}-${record.id}`} domain={domain} record={record} onEdit={editRecord} />)}</div> : <EmptyState icon={<Search className="h-10 w-10" />} title="ยังไม่มีรายการในส่วนนี้" />}{query.data.pagination && <TablePagination page={page} pageSize={25} totalItems={query.data.pagination.total} onPageChange={setPage} />}</>}
  </div>;
}
