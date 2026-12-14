import { DetailLink as Link } from '../../components/ui/DetailLink';
import { useTableParams } from '../../hooks/useTableParams';
import { DataTable, TablePagination } from '../../components/table/DataTable';
import { QueryError } from '../../components/ui/QueryError';
import { RowActions } from '../../components/table/RowActions';
import { FormModal } from '../../components/ui/Modal';
import { SearchableMultiSelect } from '../../components/forms/SearchableMultiSelect';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookMarked, Bug, Hourglass, Loader2, Plus, Send } from 'lucide-react';
import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { RequirePermission } from '../../components/RequirePermission';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { StatCard } from '../../components/ui/Card';
import { PageTitle } from '../../components/ui/PageTitle';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { ApiError, apiFetch } from '../../services/apiClient';
import { useAuth } from '../../stores/authContext';
import type { PaginatedResult } from '../../types/admin';
import {
  KNOWN_ERROR_STATUSES,
  PROBLEM_PRIORITIES,
  PROBLEM_STATUSES,
  RCA_METHODS,
  type KnownError,
  type Problem,
  type ProblemReferences,
} from '../../types/problems';
import { formatThaiDate } from '../../utils/date';
import { knownErrorStatusTone, priorityTone, problemStatusTone } from './problemDisplay';

const fieldClass = 'mt-1.5 h-11 w-full rounded-xl border border-hairline-control bg-surface px-3 text-sm text-ink shadow-sm transition placeholder:text-ink-muted focus:border-primary-500 focus:ring-2 focus:ring-primary-100 dark:border-hairline-control dark:bg-surface-page dark:text-ink dark:focus:ring-primary-900/40';
const textAreaClass = `${fieldClass} h-auto min-h-[88px] py-2`;
const labelClass = 'block text-[13px] font-semibold text-ink dark:text-ink';

function RequiredMark() {
  return <span className="text-red-500" aria-hidden="true"> *</span>;
}

function FormError({ message }: { message: string | null }) {
  return message ? <p className="text-sm text-red-600 dark:text-red-400" role="alert">{message}</p> : null;
}

function CreateProblemForm({ references, onClose }: { references: ProblemReferences; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    title: '',
    category: '',
    affectedSystem: '',
    incidentIds: [] as string[],
    ticketIds: [] as string[],
    configurationItemIds: [] as string[],
    changeIds: [] as string[],
    impact: '',
    rootCause: '',
    workaround: '',
    permanentFix: '',
    rcaMethod: '5 Why' as (typeof RCA_METHODS)[number],
    fiveWhy: Array.from({ length: 5 }, (_, index) => ({ question: `Why ${index + 1}`, answer: '' })),
    fishbone: { people: '', process: '', technology: '', environment: '', materials: '', measurement: '' },
    ownerId: '',
    priority: 'ปานกลาง',
    status: 'เปิด',
    reviewMeetingAt: '',
    reviewMeetingOwnerId: '',
    reviewMeetingNotes: '',
    recurrenceCount: 0,
  });
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: () => apiFetch<Problem>('/api/v1/problems', {
      method: 'POST',
      body: JSON.stringify({
        title: form.title,
        category: form.category,
        affectedSystem: form.affectedSystem,
        impact: form.impact,
        rootCause: form.rootCause,
        workaround: form.workaround,
        permanentFix: form.permanentFix,
        rcaMethod: form.rcaMethod,
        fiveWhy: form.fiveWhy,
        fishbone: form.fishbone,
        ownerId: form.ownerId || null,
        priority: form.priority,
        status: form.status,
        incidentIds: form.incidentIds,
        ticketIds: form.ticketIds,
        configurationItemIds: form.configurationItemIds,
        changeIds: form.changeIds,
        reviewMeetingAt: form.reviewMeetingAt ? new Date(form.reviewMeetingAt).toISOString() : '',
        reviewMeetingOwnerId: form.reviewMeetingOwnerId || null,
        reviewMeetingNotes: form.reviewMeetingNotes,
        recurrenceCount: form.recurrenceCount,
      }),
    }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['problems'] });
      void queryClient.invalidateQueries({ queryKey: ['known-errors'] });
      onClose();
    },
    onError: (reason) => setError(reason instanceof ApiError ? reason.message : 'สร้าง Problem ไม่สำเร็จ'),
  });
  const set = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));

  return (
    <form
      id="create-problem-form"
      data-testid="problem-create-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        if (!form.title.trim()) {
          setError('กรุณากรอกชื่อปัญหา');
          return;
        }
        if (form.permanentFix.trim() && !form.changeIds.length) {
          setError('Permanent Fix ต้องผูกกับ Change อย่างน้อย 1 รายการ');
          return;
        }
        mutation.mutate();
      }}
    >
      <div data-ui="form-grid" className="grid grid-cols-1 gap-x-4 gap-y-4 p-5 sm:grid-cols-4">
        <label className={`${labelClass} sm:col-span-2`}>
          ชื่อปัญหา<RequiredMark />
          <input data-autofocus data-testid="problem-create-title" value={form.title} onChange={(event) => set('title', event.target.value)} maxLength={200} className={fieldClass} />
        </label>
        <label className={labelClass}>
          หมวด
          <input value={form.category} onChange={(event) => set('category', event.target.value)} maxLength={100} className={fieldClass} />
        </label>
        <label className={labelClass}>
          ระบบ
          <input value={form.affectedSystem} onChange={(event) => set('affectedSystem', event.target.value)} maxLength={200} className={fieldClass} />
        </label>

        <SearchableMultiSelect label="Incidents ที่เกี่ยวข้อง" options={references.incidents.map((item) => ({ id: item.id, label: `${item.incident_number} — ${item.title}`, description: item.status }))} value={form.incidentIds} onChange={(value) => setForm((current) => ({ ...current, incidentIds: value }))} className="sm:col-span-2" testId="problem-create-incidents" />
        <SearchableMultiSelect label="Tickets ที่เกี่ยวข้อง" options={references.tickets.map((item) => ({ id: item.id, label: item.title, description: item.status }))} value={form.ticketIds} onChange={(value) => setForm((current) => ({ ...current, ticketIds: value }))} className="sm:col-span-2" testId="problem-create-tickets" />
        <SearchableMultiSelect label="Linked CI" options={references.configurationItems.map((item) => ({ id: item.id, label: `${item.ci_code} — ${item.name}`, description: `${item.ci_type} · ${item.status}` }))} value={form.configurationItemIds} onChange={(value) => setForm((current) => ({ ...current, configurationItemIds: value }))} className="sm:col-span-2" />
        <SearchableMultiSelect label="Change ที่ผูกกับ Permanent Fix" options={references.changes.map((item) => ({ id: item.id, label: `${item.change_number} — ${item.title}`, description: `${item.status}${item.version ? ` · v${item.version}` : ''}` }))} value={form.changeIds} onChange={(value) => setForm((current) => ({ ...current, changeIds: value }))} className="sm:col-span-2" />

        <label className={`${labelClass} sm:col-span-2`}>
          ผลกระทบ
          <textarea value={form.impact} onChange={(event) => set('impact', event.target.value)} rows={3} maxLength={1000} className={textAreaClass} />
        </label>
        <label className={`${labelClass} sm:col-span-2`}>
          Root Cause
          <textarea value={form.rootCause} onChange={(event) => set('rootCause', event.target.value)} rows={3} maxLength={1500} className={textAreaClass} />
        </label>
        <label className={`${labelClass} sm:col-span-2`}>
          Workaround
          <textarea value={form.workaround} onChange={(event) => set('workaround', event.target.value)} rows={3} maxLength={1500} className={textAreaClass} />
        </label>
        <label className={`${labelClass} sm:col-span-2`}>
          Permanent Fix
          <textarea value={form.permanentFix} onChange={(event) => set('permanentFix', event.target.value)} rows={3} maxLength={1500} className={textAreaClass} />
        </label>

        <div className="sm:col-span-4 rounded-xl border border-primary-100 bg-primary-50/50 p-4 dark:border-primary-900/50 dark:bg-primary-950/20">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><div><p className={labelClass}>RCA Template</p><p className="text-xs text-ink-secondary">เลือกวิธีวิเคราะห์และบันทึกหลักฐานให้ตรวจสอบย้อนหลังได้</p></div><select value={form.rcaMethod} onChange={(event) => set('rcaMethod', event.target.value as (typeof RCA_METHODS)[number])} className="h-9 rounded-lg border border-hairline-control bg-surface px-3 text-sm dark:border-hairline-control dark:bg-surface-page">{RCA_METHODS.map((method) => <option key={method}>{method}</option>)}</select></div>
          {form.rcaMethod === '5 Why' && <div className="grid gap-2 sm:grid-cols-2">{form.fiveWhy.map((step, index) => <label key={step.question} className={labelClass}>{step.question}<input value={step.answer} onChange={(event) => setForm((current) => ({ ...current, fiveWhy: current.fiveWhy.map((item, itemIndex) => itemIndex === index ? { ...item, answer: event.target.value } : item) }))} maxLength={1000} className={fieldClass} placeholder="ระบุคำตอบ/หลักฐาน" /></label>)}</div>}
          {form.rcaMethod === 'Fishbone' && <div className="grid gap-2 sm:grid-cols-3">{(['people', 'process', 'technology', 'environment', 'materials', 'measurement'] as const).map((key) => <label key={key} className={labelClass}>{key}<textarea rows={2} value={form.fishbone[key]} onChange={(event) => setForm((current) => ({ ...current, fishbone: { ...current.fishbone, [key]: event.target.value } }))} maxLength={1000} className={textAreaClass} /></label>)}</div>}
        </div>

        <label className={labelClass}>
          Owner
          <select value={form.ownerId} onChange={(event) => set('ownerId', event.target.value)} className={fieldClass}>
            <option value="">ยังไม่มอบหมาย</option>
            {references.owners.map((item) => <option key={item.id} value={item.id}>{item.full_name ?? item.email}</option>)}
          </select>
        </label>
        <label className={labelClass}>
          Priority
          <select data-testid="problem-create-priority" value={form.priority} onChange={(event) => set('priority', event.target.value)} className={fieldClass}>
            {PROBLEM_PRIORITIES.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <label className={`${labelClass} sm:col-span-2`}>
          สถานะ
          <select value={form.status} onChange={(event) => set('status', event.target.value)} className={fieldClass}>
            {PROBLEM_STATUSES.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <label className={labelClass}>Recurrence Count<input type="number" min={0} max={100000} value={form.recurrenceCount} onChange={(event) => setForm((current) => ({ ...current, recurrenceCount: Math.max(0, Number(event.target.value) || 0) }))} className={fieldClass} /></label>
        <label className={labelClass}>Problem Review Meeting<input type="datetime-local" value={form.reviewMeetingAt} onChange={(event) => set('reviewMeetingAt', event.target.value)} className={fieldClass} /></label>
        <label className={labelClass}>Meeting Owner<select value={form.reviewMeetingOwnerId} onChange={(event) => set('reviewMeetingOwnerId', event.target.value)} className={fieldClass}><option value="">ยังไม่ระบุ</option>{references.owners.map((item) => <option key={item.id} value={item.id}>{item.full_name ?? item.email}</option>)}</select></label>
        <label className={`${labelClass} sm:col-span-2`}>Meeting Notes<textarea value={form.reviewMeetingNotes} onChange={(event) => set('reviewMeetingNotes', event.target.value)} rows={2} maxLength={1500} className={textAreaClass} /></label>
        <div className="sm:col-span-4"><FormError message={error} /></div>
      </div>
      <div className="flex justify-end gap-2 border-t border-hairline bg-surface-header px-5 py-4 dark:border-hairline dark:bg-surface-page/50">
        <Button type="button" variant="outline" disabled={mutation.isPending} onClick={onClose}>ยกเลิก</Button>
        <Button type="submit" isLoading={mutation.isPending} data-testid="problem-create-submit">บันทึก</Button>
      </div>
    </form>
  );
}

function CreateKnownErrorForm({ references, onClose }: { references: ProblemReferences; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    problemId: '',
    title: '',
    symptoms: '',
    rootCause: '',
    workaround: '',
    knowledgeArticleRef: '',
    affectedVersions: '',
    fixedVersion: '',
    status: 'เผยแพร่',
  });
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: () => apiFetch<KnownError>('/api/v1/problems/known-errors', { method: 'POST', body: JSON.stringify(form) }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['known-errors'] });
      void queryClient.invalidateQueries({ queryKey: ['problems'] });
      onClose();
    },
    onError: (reason) => setError(reason instanceof ApiError ? reason.message : 'สร้าง Known Error ไม่สำเร็จ'),
  });
  const set = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));

  return (
    <form
      id="create-known-error-form"
      data-testid="known-error-create-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        if (!form.problemId) {
          setError('กรุณาเลือก Problem');
          return;
        }
        if (!form.title.trim()) {
          setError('กรุณากรอกชื่อ Known Error');
          return;
        }
        if (!form.workaround.trim()) {
          setError('กรุณากรอก Workaround');
          return;
        }
        mutation.mutate();
      }}
    >
      <div data-ui="form-grid" className="grid grid-cols-1 gap-x-4 gap-y-4 p-5 sm:grid-cols-4">
        <label className={labelClass}>
          Problem ID<RequiredMark />
          <select data-autofocus required data-testid="known-error-problem" value={form.problemId} onChange={(event) => set('problemId', event.target.value)} className={fieldClass}>
            <option value="">เลือก Problem</option>
            {references.problems.map((item) => <option key={item.id} value={item.id}>{item.problem_number} — {item.title}</option>)}
          </select>
        </label>
        <label className={`${labelClass} sm:col-span-3`}>
          ชื่อ Known Error<RequiredMark />
          <input required data-testid="known-error-title" value={form.title} onChange={(event) => set('title', event.target.value)} maxLength={200} className={fieldClass} />
        </label>

        <label className={`${labelClass} sm:col-span-2`}>
          อาการ
          <textarea value={form.symptoms} onChange={(event) => set('symptoms', event.target.value)} rows={3} maxLength={1500} className={textAreaClass} />
        </label>
        <label className={`${labelClass} sm:col-span-2`}>
          Root Cause
          <textarea value={form.rootCause} onChange={(event) => set('rootCause', event.target.value)} rows={3} maxLength={1500} className={textAreaClass} />
        </label>

        <label className={`${labelClass} sm:col-span-3`}>
          Workaround<RequiredMark />
          <textarea required data-testid="known-error-workaround" value={form.workaround} onChange={(event) => set('workaround', event.target.value)} rows={3} maxLength={1500} className={textAreaClass} />
        </label>
        <label className={labelClass}>
          KB Article ID
          <select value={form.knowledgeArticleRef} onChange={(event) => set('knowledgeArticleRef', event.target.value)} className={fieldClass}>
            <option value="">ไม่เชื่อมบทความ</option>
            {references.knowledgeArticles.map((item) => <option key={item.id} value={item.article_code}>{item.article_code} — {item.title}</option>)}
          </select>
        </label>

        <label className={labelClass}>
          Affected versions
          <input value={form.affectedVersions} onChange={(event) => set('affectedVersions', event.target.value)} maxLength={500} className={fieldClass} />
        </label>
        <label className={labelClass}>
          Fixed version
          <input value={form.fixedVersion} onChange={(event) => set('fixedVersion', event.target.value)} maxLength={200} className={fieldClass} />
        </label>
        <label className={`${labelClass} sm:col-span-2`}>
          สถานะ
          <select value={form.status} onChange={(event) => set('status', event.target.value)} className={fieldClass}>
            {KNOWN_ERROR_STATUSES.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <div className="sm:col-span-4"><FormError message={error} /></div>
      </div>
      <div className="flex justify-end gap-2 border-t border-hairline bg-surface-header px-5 py-4 dark:border-hairline dark:bg-surface-page/50">
        <Button type="button" variant="outline" disabled={mutation.isPending} onClick={onClose}>ยกเลิก</Button>
        <Button type="submit" isLoading={mutation.isPending} data-testid="known-error-create-submit">บันทึก</Button>
      </div>
    </form>
  );
}

function ReferencesState({ isError, onRetry }: { isError: boolean; onRetry: () => void }) {
  if (isError) {
    return <div className="flex min-h-44 flex-col items-center justify-center gap-3 p-5 text-sm text-red-600"><p>โหลดข้อมูลสำหรับแบบฟอร์มไม่สำเร็จ</p><Button type="button" size="sm" variant="outline" onClick={onRetry}>ลองใหม่</Button></div>;
  }
  return <div className="flex min-h-44 items-center justify-center gap-2 p-5 text-sm text-ink-secondary" role="status"><Loader2 className="h-5 w-5 animate-spin" />กำลังเตรียมแบบฟอร์ม</div>;
}

function PublishKnownErrorButton({ item, canManage }: { item: KnownError; canManage: boolean }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: () => apiFetch<{ article: { article_code: string } }>(`/api/v1/problems/known-errors/${item.id}/publish-to-kb`, { method: 'POST' }),
    onSuccess: () => { setError(null); void queryClient.invalidateQueries({ queryKey: ['known-errors'] }); void queryClient.invalidateQueries({ queryKey: ['knowledge'] }); },
    onError: (reason) => setError(reason instanceof ApiError ? reason.message : 'เผยแพร่ไป Knowledge Base ไม่สำเร็จ'),
  });
  if (item.knowledge_article_ref) return <Link to="/knowledge" className="text-xs text-primary-700 hover:underline dark:text-primary-300">{item.knowledge_article_ref}</Link>;
  if (!canManage) return <span className="text-xs text-ink-muted">ยังไม่เผยแพร่</span>;
  return <span className="inline-flex flex-col items-end gap-1"><Button size="sm" variant="outline" isLoading={mutation.isPending} onClick={() => mutation.mutate()} data-testid={`known-error-publish-${item.id}`}><Send className="h-3.5 w-3.5" />Publish ไป KB</Button>{error && <span className="max-w-48 text-right text-[11px] text-red-600">{error}</span>}</span>;
}

function CompactEmpty({ children }: { children: string }) {
  return <div data-ui="card" className="rounded-2xl border border-hairline bg-surface px-4 py-3 text-sm text-ink-secondary shadow-card dark:border-hairline dark:bg-surface dark:text-ink-muted">{children}</div>;
}

export function ProblemsPage() {
  const location = useLocation();
  const table = useTableParams<'search' | 'status' | 'priority'>({ filters: ['search', 'status', 'priority'] });
  const { search, status, priority } = table.filters;
  const { page, pageSize } = table;
  const knownTable = useTableParams<'search' | 'status'>({ filters: ['search', 'status'], prefix: 'known' });
  const knownSearch = useDebouncedValue(knownTable.filters.search);
  const { hasPermission } = useAuth();
  const canManage = hasPermission('problem.manage');
  const [problemForm, setProblemForm] = useState(false);
  const [knownForm, setKnownForm] = useState(false);
  const debouncedSearch = useDebouncedValue(search);
  const references = useQuery({
    queryKey: ['problems', 'references'],
    queryFn: () => apiFetch<ProblemReferences>('/api/v1/problems/references'),
    enabled: canManage && (problemForm || knownForm),
  });
  const problems = useQuery({
    queryKey: ['problems', 'list', page, pageSize, debouncedSearch, status, priority],
    queryFn: () => apiFetch<PaginatedResult<Problem>>(`/api/v1/problems?page=${page}&pageSize=${pageSize}${debouncedSearch ? `&search=${encodeURIComponent(debouncedSearch)}` : ''}${status ? `&status=${encodeURIComponent(status)}` : ''}${priority ? `&priority=${encodeURIComponent(priority)}` : ''}`),
  });
  const knownErrors = useQuery({
    queryKey: ['known-errors', knownTable.page, knownTable.pageSize, knownSearch, knownTable.filters.status],
    queryFn: () => apiFetch<PaginatedResult<KnownError>>(`/api/v1/problems/known-errors?${new URLSearchParams({ page: String(knownTable.page), pageSize: String(knownTable.pageSize), ...(knownSearch ? { search: knownSearch } : {}), ...(knownTable.filters.status ? { status: knownTable.filters.status } : {}) })}`),
  });
  const summaryQuery = useQuery({
    queryKey: ['problems', 'summary', debouncedSearch, status, priority],
    queryFn: () => apiFetch<{ total: number; open: number }>(`/api/v1/problems/summary?${new URLSearchParams({ ...(debouncedSearch ? { search: debouncedSearch } : {}), ...(status ? { status } : {}), ...(priority ? { priority } : {}) })}`),
  });
  const items = problems.data?.items ?? [];
  const knownItems = knownErrors.data?.items ?? [];

  return (
    <div className="flex flex-col gap-5" data-testid="problems-page">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTitle eyebrow="บริการและกระบวนการ IT / Problem" title="Problem / Known Error" description="RCA · Workaround · Permanent fix · เชื่อม Ticket/Incident/KB" />
        <RequirePermission permission="problem.manage">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => { setKnownForm(false); setProblemForm(true); }} data-testid="problem-create-toggle"><Plus className="h-4 w-4" /> เพิ่ม Problem</Button>
            <Button size="sm" variant="outline" onClick={() => { setProblemForm(false); setKnownForm(true); }} data-testid="known-error-create-toggle"><Plus className="h-4 w-4" /> เพิ่ม Known Error</Button>
          </div>
        </RequirePermission>
      </div>

      {problemForm && (
        <FormModal title="เพิ่ม Problem" size="lg" closeDisabled={false} onClose={() => setProblemForm(false)}>
          {references.data
            ? <CreateProblemForm references={references.data} onClose={() => setProblemForm(false)} />
            : <ReferencesState isError={references.isError} onRetry={() => { void references.refetch(); }} />}
        </FormModal>
      )}
      {knownForm && (
        <FormModal title="เพิ่ม Known Error" size="lg" closeDisabled={false} onClose={() => setKnownForm(false)}>
          {references.data
            ? <CreateKnownErrorForm references={references.data} onClose={() => setKnownForm(false)} />
            : <ReferencesState isError={references.isError} onRetry={() => { void references.refetch(); }} />}
        </FormModal>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 xl:grid-cols-4">
        <StatCard icon={<Bug className="h-5 w-5" />} label="Problem" value={summaryQuery.data?.total ?? '—'} tone="primary" />
        <StatCard icon={<Hourglass className="h-5 w-5" />} label="ยังเปิด" value={summaryQuery.data?.open ?? '—'} tone="amber" />
        <StatCard icon={<BookMarked className="h-5 w-5" />} label="Known Error" value={knownErrors.data?.pagination.totalItems ?? '—'} tone="teal" />
      </div>

      {summaryQuery.isError && <QueryError title="โหลดสรุป Problem ไม่สำเร็จ" error={summaryQuery.error} onRetry={() => void summaryQuery.refetch()} isRetrying={summaryQuery.isFetching} />}
      <section aria-labelledby="problems-heading">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 id="problems-heading" className="text-lg font-semibold text-ink dark:text-ink">Problems</h2>
          {(items.length > 0 || search || status || priority) && (
            <div className="flex flex-wrap gap-2 text-xs">
              <input aria-label="ค้นหารายการ" type="search" value={search} onChange={(event) => table.setFilter('search', event.target.value, { replace: true })} placeholder="ค้นหา Problem..." className="h-9 rounded-full border border-hairline-control bg-surface px-3 dark:border-hairline-control dark:bg-surface-page" />
              <select aria-label="กรองสถานะ" value={status} onChange={(event) => table.setFilter('status', event.target.value)} className="h-9 rounded-full border border-hairline-control bg-surface px-3 dark:border-hairline-control dark:bg-surface-page"><option value="">ทุกสถานะ</option>{PROBLEM_STATUSES.map((value) => <option key={value} value={value}>{value}</option>)}</select>
              <select aria-label="กรองความเร่งด่วน" value={priority} onChange={(event) => table.setFilter('priority', event.target.value)} className="h-9 rounded-full border border-hairline-control bg-surface px-3 dark:border-hairline-control dark:bg-surface-page"><option value="">ทุก Priority</option>{PROBLEM_PRIORITIES.map((value) => <option key={value} value={value}>{value}</option>)}</select>
            </div>
          )}
        </div>
        {problems.isError && <QueryError title="โหลดรายการ Problem ไม่สำเร็จ" error={problems.error} onRetry={() => void problems.refetch()} isRetrying={problems.isFetching} />}
        {problems.isLoading && <div className="flex justify-center py-8" role="status"><Loader2 className="h-5 w-5 animate-spin" /></div>}
        {problems.data && items.length === 0 && <CompactEmpty>ยังไม่มี Problem</CompactEmpty>}
        {items.length > 0 && (
          <DataTable mode="server" rowNumberStart={(page - 1) * pageSize + 1} itemLabel="Problem">
            <thead><tr><th>เลขที่</th><th>ปัญหา</th><th>เชื่อมโยง</th><th>Owner</th><th>Priority</th><th>สถานะ</th><th className="text-right">ดำเนินการ</th></tr></thead>
            <tbody>{items.map((item) => (
              <tr key={item.id}>
                <td><Link to={`/problems/${item.id}`} state={{ listReturnTo: `${location.pathname}${location.search}` }} className="font-mono text-xs text-primary-700 hover:underline dark:text-primary-300">{item.problem_number}</Link><p className="text-xs text-ink-muted">{formatThaiDate(item.created_at, 'd MMM yyyy')}</p></td>
                <td><Link to={`/problems/${item.id}`} state={{ listReturnTo: `${location.pathname}${location.search}` }} className="font-semibold hover:underline">{item.title}</Link><p className="text-xs text-ink-muted">{item.affected_system ?? '—'}</p></td>
                <td className="text-xs">Incident {item.problem_incidents.length} · Ticket {item.problem_tickets.length}</td>
                <td className="text-ink-secondary">{item.owner?.full_name ?? '—'}</td>
                <td><Badge variant={priorityTone[item.priority]}>{item.priority}</Badge></td>
                <td><Badge variant={problemStatusTone[item.status]}>{item.status}</Badge></td>
                <td className="text-right"><RowActions recordLabel={item.problem_number} actions={[{ kind: 'view', to: `/problems/${item.id}` }, { kind: 'delete', permission: 'problem.manage', deleteEndpoint: `/api/v1/record-deletions/problems/${item.id}` }]} /></td>
              </tr>
            ))}</tbody>
          </DataTable>
        )}
        {problems.data && <TablePagination page={problems.data.pagination.page} pageSize={pageSize} totalItems={problems.data.pagination.totalItems} totalPages={problems.data.pagination.totalPages} onPageChange={table.setPage} onPageSizeChange={table.setPageSize} />}
      </section>

      <section aria-labelledby="known-errors-heading">
        <h2 id="known-errors-heading" className="mb-2 text-lg font-semibold text-ink dark:text-ink">Known Error Database</h2>
        <div className="mb-3 flex flex-wrap gap-2">
          <input type="search" aria-label="ค้นหา Known Error" placeholder="ค้นหา Known Error หรือวิธีแก้ชั่วคราว..." value={knownTable.filters.search} onChange={(event) => knownTable.setFilter('search', event.target.value, { replace: true })} className="min-h-11 min-w-0 flex-1 rounded-xl border border-hairline-control bg-surface px-3 text-sm" />
          <select aria-label="กรองสถานะ Known Error" value={knownTable.filters.status} onChange={(event) => knownTable.setFilter('status', event.target.value)} className="min-h-11 rounded-xl border border-hairline-control bg-surface px-3 text-sm"><option value="">ทุกสถานะ</option>{KNOWN_ERROR_STATUSES.map((value) => <option key={value}>{value}</option>)}</select>
        </div>
        {knownErrors.isError && <QueryError title="โหลด Known Error ไม่สำเร็จ" error={knownErrors.error} onRetry={() => void knownErrors.refetch()} isRetrying={knownErrors.isFetching} />}
        {knownErrors.isLoading && <div className="flex justify-center py-8" role="status"><Loader2 className="h-5 w-5 animate-spin" /></div>}
        {knownErrors.data && knownItems.length === 0 && <CompactEmpty>ยังไม่มี Known Error</CompactEmpty>}
        {knownItems.length > 0 && (
          <DataTable mode="server" rowNumberStart={(knownTable.page - 1) * knownTable.pageSize + 1} itemLabel="Known Error">
            <thead><tr><th>เลขที่</th><th>Problem</th><th>Known Error / อาการ</th><th>Workaround</th><th>KB</th><th>สถานะ</th><th className="text-right">ดำเนินการ</th></tr></thead>
            <tbody>{knownItems.map((item) => (
              <tr key={item.id} data-testid={`known-error-row-${item.id}`}>
                <td className="font-mono text-xs">{item.known_error_number}</td>
                <td><Link to={`/problems/${item.problem_id}`} state={{ listReturnTo: `${location.pathname}${location.search}` }} className="text-primary-700 hover:underline dark:text-primary-300">{item.problem?.problem_number}</Link></td>
                <td><b>{item.title}</b><p className="text-xs text-ink-secondary">{item.symptoms ?? '—'}</p></td>
                <td className="max-w-sm whitespace-pre-wrap text-xs">{item.workaround}</td>
                <td className="text-xs"><PublishKnownErrorButton item={item} canManage={canManage} /></td>
                <td><Badge variant={knownErrorStatusTone[item.status]}>{item.status}</Badge></td>
                <td className="text-right"><RowActions recordLabel={item.known_error_number} actions={[{ kind: 'view', to: `/problems/${item.problem_id}`, label: 'ดู Problem' }, { kind: 'delete', permission: 'problem.manage', deleteEndpoint: `/api/v1/record-deletions/known-errors/${item.id}` }]} /></td>
              </tr>
            ))}</tbody>
          </DataTable>
        )}
        {knownErrors.data && <TablePagination page={knownErrors.data.pagination.page} pageSize={knownTable.pageSize} totalItems={knownErrors.data.pagination.totalItems} totalPages={knownErrors.data.pagination.totalPages} onPageChange={knownTable.setPage} onPageSizeChange={knownTable.setPageSize} />}
      </section>
    </div>
  );
}
