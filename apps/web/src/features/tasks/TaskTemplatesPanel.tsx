import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FilePlus2, Loader2, Play, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { FormModal } from '../../components/ui/Modal';
import { ApiError, apiFetch } from '../../services/apiClient';
import type { TaskCategory, TaskPriority, TaskRecurrence, TaskTemplate, TaskType } from '../../types/tasks';
import { OFFICE_IT_TASK_TEMPLATES, OFFICE_IT_TEMPLATE_GROUPS, type OfficeItTaskTemplate } from './officeItTemplates';
import { TASK_PRIORITIES, TASK_RECURRENCES } from './taskDisplay';

const inputClass = 'w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page';

function todayDate() {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}`;
}

interface TemplateDraft {
  name: string;
  title: string;
  description: string;
  taskType: TaskType;
  category: TaskCategory;
  priority: TaskPriority;
  recurrence: TaskRecurrence;
  dueOffsetDays: string;
  estimateHours: string;
  checklist: string;
  tags: string;
  notes: string;
}

function createDraft(preset?: OfficeItTaskTemplate): TemplateDraft {
  return {
    name: preset?.name ?? '',
    title: preset?.title ?? '',
    description: preset?.description ?? '',
    taskType: preset?.taskType ?? 'general',
    category: preset?.category ?? 'งานทั่วไป',
    priority: preset?.priority ?? 'ปกติ',
    recurrence: preset?.recurrence ?? 'รายเดือน',
    dueOffsetDays: String(preset?.dueOffsetDays ?? 0),
    estimateHours: '',
    checklist: preset?.checklist.join('\n') ?? '',
    tags: preset ? `office-it ${preset.id}` : '',
    notes: preset?.considerations?.join('\n') ?? '',
  };
}

export function TaskTemplatesPanel({ initialPresetId, onClose, onApplied }: { initialPresetId?: string; onClose: () => void; onApplied: () => void }) {
  const queryClient = useQueryClient();
  const initialPreset = OFFICE_IT_TASK_TEMPLATES.find((preset) => preset.id === initialPresetId);
  const [presetId, setPresetId] = useState(initialPreset?.id ?? '');
  const [draft, setDraft] = useState(() => createDraft(initialPreset));
  const [applyDate, setApplyDate] = useState(todayDate);
  const [error, setError] = useState<string | null>(null);

  const templatesQuery = useQuery({
    queryKey: ['task-templates'],
    queryFn: () => apiFetch<TaskTemplate[]>('/api/v1/tasks/templates'),
  });

  const createMutation = useMutation({
    mutationFn: (checklist: string[]) => apiFetch<TaskTemplate>('/api/v1/tasks/templates', {
      method: 'POST',
      body: JSON.stringify({
        name: draft.name.trim(),
        title: draft.title.trim(),
        description: draft.description.trim(),
        taskType: draft.taskType,
        category: draft.category,
        priority: draft.priority,
        recurrence: draft.recurrence,
        dueOffsetDays: Number(draft.dueOffsetDays || 0),
        estimateHours: draft.estimateHours === '' ? undefined : Number(draft.estimateHours),
        tags: draft.tags,
        notes: draft.notes.trim(),
        checklist,
      }),
    }),
    onSuccess: () => {
      setPresetId('');
      setDraft((current) => ({ ...createDraft(), recurrence: current.recurrence, dueOffsetDays: current.dueOffsetDays, priority: current.priority }));
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['task-templates'] });
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'สร้าง Template ไม่สำเร็จ'),
  });

  const applyMutation = useMutation({
    mutationFn: (template: TaskTemplate) => apiFetch<{ id: string }>(`/api/v1/tasks/templates/${template.id}/apply`, {
      method: 'POST',
      body: JSON.stringify({ startDate: applyDate, status: 'ต้องทำ' }),
    }),
    onSuccess: () => {
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      void queryClient.invalidateQueries({ queryKey: ['task-dashboard'] });
      onApplied();
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'สร้างงานจาก Template ไม่สำเร็จ'),
  });

  const deleteMutation = useMutation({
    mutationFn: (templateId: string) => apiFetch(`/api/v1/tasks/templates/${templateId}`, { method: 'DELETE' }),
    onSuccess: () => { setError(null); void queryClient.invalidateQueries({ queryKey: ['task-templates'] }); },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'ลบ Template ไม่สำเร็จ'),
  });

  const isBusy = createMutation.isPending || applyMutation.isPending || deleteMutation.isPending;
  const canCreate = draft.name.trim().length > 0 && draft.title.trim().length > 0 && !isBusy;

  function selectPreset(id: string) {
    setPresetId(id);
    setDraft(createDraft(OFFICE_IT_TASK_TEMPLATES.find((preset) => preset.id === id)));
    setError(null);
    createMutation.reset();
  }

  function saveTemplate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canCreate) return;
    const checklist = draft.checklist.split('\n').map((item) => item.trim()).filter(Boolean);
    if (checklist.length > 50 || checklist.some((item) => item.length > 300)) {
      setError('Checklist มีได้ไม่เกิน 50 รายการ และแต่ละรายการยาวไม่เกิน 300 ตัวอักษร');
      return;
    }
    setError(null);
    createMutation.mutate(checklist);
  }

  return (
    <FormModal title="แม่แบบงานและแผน IT สำนักงาน" description="เลือกแม่แบบ ปรับรายการ แล้วบันทึกเพื่อสร้างงานของคุณ" icon={<FilePlus2 className="h-5 w-5" />} onClose={onClose} closeDisabled={isBusy} testId="task-templates-panel" closeTestId="task-templates-close">
      <div className="flex flex-col gap-5">
        <form onSubmit={saveTemplate} className="rounded-xl border border-primary-100 bg-primary-50/50 p-4 dark:border-primary-900 dark:bg-primary-950/20">
          <fieldset disabled={isBusy}>
          <label className="block text-xs font-semibold text-ink-secondary dark:text-ink-muted">แม่แบบเริ่มต้น IT สำนักงาน
            <select value={presetId} onChange={(event) => selectPreset(event.target.value)} className={`${inputClass} mt-1`}>
              <option value="">สร้างเอง</option>
              {OFFICE_IT_TEMPLATE_GROUPS.map((group) => (
                <optgroup key={group.value} label={group.label}>
                  {OFFICE_IT_TASK_TEMPLATES.filter((preset) => preset.group === group.value).map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
          <p className="mt-2 text-xs text-ink-secondary dark:text-ink-muted">ปรับรายการและรอบเวลาตามการใช้งานของสำนักงานก่อนบันทึก</p>
          <div className="my-4 border-t border-hairline" />
          <h3 className="text-sm font-bold text-ink dark:text-ink">สร้าง Template ใหม่</h3>
          <div data-ui="form-grid" className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-semibold text-ink-secondary dark:text-ink-muted">ชื่อ Template
              <input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="เช่น ตรวจ Backup ทุกเดือน" className={`${inputClass} mt-1`} maxLength={150} required />
            </label>
            <label className="text-xs font-semibold text-ink-secondary dark:text-ink-muted">ชื่อ Task ที่จะสร้าง
              <input value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} placeholder="เช่น ตรวจสอบ Backup ประจำเดือน" className={`${inputClass} mt-1`} maxLength={300} required />
            </label>
            <label className="text-xs font-semibold text-ink-secondary dark:text-ink-muted sm:col-span-2">รายละเอียดงาน
              <textarea rows={2} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} className={`${inputClass} mt-1`} maxLength={2000} />
            </label>
            <label className="text-xs font-semibold text-ink-secondary dark:text-ink-muted">รอบการทำซ้ำ
              <select value={draft.recurrence} onChange={(event) => setDraft({ ...draft, recurrence: event.target.value as TaskRecurrence })} className={`${inputClass} mt-1`}>
                {TASK_RECURRENCES.filter((item) => item !== 'กำหนดเอง').map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </label>
            <label className="text-xs font-semibold text-ink-secondary dark:text-ink-muted">ครบกำหนดหลังเริ่ม (วัน)
              <input type="number" min={0} max={3650} step={1} value={draft.dueOffsetDays} onChange={(event) => setDraft({ ...draft, dueOffsetDays: event.target.value })} className={`${inputClass} mt-1`} required />
            </label>
            <label className="text-xs font-semibold text-ink-secondary dark:text-ink-muted">ความสำคัญ
              <select value={draft.priority} onChange={(event) => setDraft({ ...draft, priority: event.target.value as TaskPriority })} className={`${inputClass} mt-1`}>
                {TASK_PRIORITIES.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </label>
            <label className="text-xs font-semibold text-ink-secondary dark:text-ink-muted">Estimate Hours
              <input type="number" min={0} max={999999.99} step={0.25} value={draft.estimateHours} onChange={(event) => setDraft({ ...draft, estimateHours: event.target.value })} className={`${inputClass} mt-1`} />
            </label>
            <label className="text-xs font-semibold text-ink-secondary dark:text-ink-muted sm:col-span-2">Checklist (หนึ่งรายการต่อหนึ่งบรรทัด)
              <textarea rows={6} value={draft.checklist} onChange={(event) => setDraft({ ...draft, checklist: event.target.value })} placeholder="ตรวจผลสำรองข้อมูล\nบันทึกผลการตรวจ" className={`${inputClass} mt-1`} />
            </label>
            <label className="text-xs font-semibold text-ink-secondary dark:text-ink-muted sm:col-span-2">หมายเหตุและรายการพิจารณาตามการใช้งาน
              <textarea rows={2} value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} className={`${inputClass} mt-1`} maxLength={1500} />
            </label>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" isLoading={createMutation.isPending} disabled={!canCreate}>บันทึก Template</Button>
            {createMutation.isSuccess && <span role="status" className="text-xs text-emerald-700 dark:text-emerald-300">บันทึกแล้ว เลือกวันที่เริ่มและสร้าง Task ด้านล่าง</span>}
          </div>
          </fieldset>
        </form>

        <section>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-ink dark:text-ink">Template ของฉัน</h3>
              <p className="mt-0.5 text-xs text-ink-secondary dark:text-ink-muted">เลือกวันที่เริ่ม แล้วกดสร้าง Task ได้ทันที</p>
            </div>
            <label className="flex items-center gap-2 text-xs font-semibold text-ink-secondary dark:text-ink-muted">วันที่เริ่ม
              <input type="date" value={applyDate} onChange={(event) => setApplyDate(event.target.value)} disabled={isBusy} className={`${inputClass} w-auto`} />
            </label>
          </div>
          {templatesQuery.isLoading && <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-ink-muted" /></div>}
          {templatesQuery.isError && <div className="mt-3 flex flex-wrap items-center gap-2"><p role="alert" className="text-sm text-red-600">โหลด Template ไม่สำเร็จ</p><Button type="button" size="sm" variant="outline" onClick={() => void templatesQuery.refetch()} disabled={templatesQuery.isFetching}>ลองใหม่</Button></div>}
          {templatesQuery.isSuccess && (templatesQuery.data ?? []).length === 0 && <p className="mt-4 rounded-lg border border-dashed border-hairline-control p-4 text-center text-sm text-ink-secondary dark:border-hairline">ยังไม่มี Template งานประจำ</p>}
          <ul aria-label="Template ของฉัน" className="mt-3 flex flex-col gap-2">
            {(templatesQuery.data ?? []).map((template) => (
              <li key={template.id} className="flex flex-col gap-3 rounded-xl border border-hairline p-3 dark:border-hairline sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2"><span className="font-semibold text-ink dark:text-ink">{template.name}</span><Badge variant="secondary">{template.recurrence}</Badge></div>
                  <p className="mt-1 truncate text-xs text-ink-secondary dark:text-ink-muted">{template.title} · ครบกำหนด +{template.due_offset_days} วัน{template.estimate_hours !== null ? ` · ${template.estimate_hours} ชั่วโมง` : ''}</p>
                  {template.description && <p className="mt-1 text-xs text-ink-secondary dark:text-ink-muted">{template.description}</p>}
                  {template.checklist.length > 0 && <details className="mt-2 text-xs text-ink-secondary dark:text-ink-muted"><summary className="cursor-pointer font-semibold">ดู Checklist {template.checklist.length} รายการ</summary><ul className="mt-2 list-disc space-y-1 pl-4">{template.checklist.map((item, index) => <li key={index}>{item}</li>)}</ul></details>}
                  {template.notes && <p className="mt-2 whitespace-pre-line text-xs text-ink-secondary dark:text-ink-muted">{template.notes}</p>}
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button type="button" size="sm" onClick={() => applyMutation.mutate(template)} isLoading={applyMutation.isPending && applyMutation.variables?.id === template.id} disabled={isBusy || !applyDate}><Play className="h-3.5 w-3.5" /> สร้าง Task</Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => deleteMutation.mutate(template.id)} disabled={isBusy} aria-label={`ลบ Template ${template.name}`}><Trash2 className="h-3.5 w-3.5" /></Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
        {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
      </div>
    </FormModal>
  );
}
