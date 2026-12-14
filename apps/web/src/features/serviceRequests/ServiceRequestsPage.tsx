import { QueryError } from '../../components/ui/QueryError';
import { DetailLink as Link } from '../../components/ui/DetailLink';
import { DataTable, TablePagination } from '../../components/table/DataTable';
import { RowActions } from '../../components/table/RowActions';
import { zodResolver } from '@hookform/resolvers/zod';
import { SERVICE_REQUEST_PRIORITIES, SERVICE_REQUEST_STATUSES, serviceRequestFormSchema, validateServiceRequestAnswers } from '@itlife/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlarmClock,
  BookOpen,
  ClipboardCheck,
  ClipboardList,
  CircleDollarSign,
  Download,
  Eye,
  Folder,
  Grid3X3,
  Loader2,
  Package,
  Paperclip,
  Plus,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  UserRound,
  Users,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useLocation, useSearchParams } from 'react-router-dom';
import { z } from 'zod';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { StatCard } from '../../components/ui/Card';
import { requestPriorityTone, requestStatusTone } from './serviceRequestDisplay';
import { EmptyState } from '../../components/ui/EmptyState';
import { FormModal } from '../../components/ui/Modal';
import { PageTitle } from '../../components/ui/PageTitle';
import { ApiError, apiFetch } from '../../services/apiClient';
import { downloadCsv } from '../../utils/csv';
import { useTableParams } from '../../hooks/useTableParams';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { useAuth } from '../../stores/authContext';
import type { ApprovalGroup, Department, PaginatedResult } from '../../types/admin';
import type { ServiceCatalogItem, ServiceCatalogStatus } from '../../types/serviceCatalog';
import type { AssignableStaff } from '../../types/tickets';
import type { ServiceRequestListItem, ServiceRequestSummary } from '../../types/serviceRequests';
import { formatThaiDate } from '../../utils/date';
import { ServiceCatalogPreview, type ServiceCatalogPreviewData } from './ServiceCatalogPreview';

type WorkspaceTab = 'catalog' | 'mine' | 'action' | 'all' | 'manage';

const catalogStatusLabel: Record<ServiceCatalogStatus, string> = {
  draft: 'Draft / ร่าง',
  active: 'Published / ใช้งาน',
  suspended: 'Suspended / ระงับ',
  retired: 'Retired / ยกเลิก',
};

const catalogStatusTone: Record<ServiceCatalogStatus, 'secondary' | 'success' | 'warning' | 'danger'> = {
  draft: 'secondary',
  active: 'success',
  suspended: 'warning',
  retired: 'danger',
};

const fieldClass =
  'mt-1 min-h-[44px] w-full rounded-xl border border-hairline-control bg-surface px-3 text-sm text-ink outline-none transition focus:border-primary-500 focus:ring-2 focus:ring-primary-100 dark:border-hairline-control dark:bg-surface-page dark:text-ink dark:focus:ring-primary-900/30';
const labelClass = 'block text-sm font-semibold text-ink dark:text-ink';

function errorText(error: unknown, fallback: string) {
  return error instanceof ApiError ? error.message : fallback;
}

const requestSchema = z.object({
  summary: z.string().trim().min(1, 'กรุณาระบุหัวข้อคำขอ').max(300, 'หัวข้อต้องไม่เกิน 300 ตัวอักษร'),
  requestedFor: z.string().trim().max(200, 'ชื่อต้องไม่เกิน 200 ตัวอักษร').optional(),
  businessJustification: z.string().trim().max(2000, 'รายละเอียดต้องไม่เกิน 2,000 ตัวอักษร').optional(),
  priority: z.enum(['ต่ำ', 'ปานกลาง', 'สูง', 'วิกฤต']),
});
type RequestFormValues = z.infer<typeof requestSchema>;

export function RequestDialog({ item, onClose }: { item: ServiceCatalogItem; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [answerErrors, setAnswerErrors] = useState<Record<string, string>>({});
  const [attachment, setAttachment] = useState<File | null>(null);
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const { register, handleSubmit, formState: { errors } } = useForm<RequestFormValues>({
    resolver: zodResolver(requestSchema),
    defaultValues: { summary: item.service_name, priority: 'ปานกลาง' },
  });
  const mutation = useMutation({
    mutationFn: async ({ values, normalizedAnswers }: { values: RequestFormValues; normalizedAnswers: Record<string, unknown> }) => {
      if (item.attachment_required && !attachment) {
        throw new ApiError('SERVICE_REQUEST_ATTACHMENT_REQUIRED', 'บริการนี้บังคับแนบเอกสาร');
      }
      if (attachment && attachment.size > 10 * 1024 * 1024) {
        throw new ApiError('FILE_TOO_LARGE', 'ไฟล์ต้องมีขนาดไม่เกิน 10 MB');
      }
      const request = await apiFetch<{ id: string }>('/api/v1/service-requests', {
        method: 'POST',
        body: JSON.stringify({ catalogId: item.id, ...values, answers: normalizedAnswers, idempotencyKey }),
      });
      if (attachment) {
        const data = new FormData();
        data.append('file', attachment);
        data.append('module', 'service_request');
        data.append('targetTable', 'service_requests');
        data.append('targetId', request.id);
        await apiFetch('/api/v1/files', { method: 'POST', body: data });
      }
      return request;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['service-requests'] });
      onClose();
    },
    onError: (error) => setServerError(errorText(error, 'ยื่นคำขอไม่สำเร็จ')),
  });
  const parsedForm = serviceRequestFormSchema.safeParse(item.form_schema);
  const formFields = parsedForm.success ? parsedForm.data : [];
  const dependencies = Array.isArray(item.dependencies) ? item.dependencies : [];
  function setAnswer(key: string, value: unknown) {
    setAnswers((current) => ({ ...current, [key]: value }));
    setAnswerErrors((current) => ({ ...current, [key]: '' }));
    setServerError(null);
  }
  function submitRequest(values: RequestFormValues) {
    if (!parsedForm.success) return;
    const validated = validateServiceRequestAnswers(formFields, answers);
    setAnswerErrors(Object.fromEntries(validated.errors.map((error) => [error.field, error.message])));
    setServerError(null);
    if (validated.errors.length) {
      document.getElementById(`sr-answer-${formFields.findIndex((field) => field.key === validated.errors[0].field)}`)?.focus();
      return;
    }
    mutation.mutate({ values, normalizedAnswers: validated.answers });
  }

  return (
    <FormModal closeTestId="service-request-close" title={`ขอรับบริการ: ${item.service_name}`} description={`${item.service_code} · SLA ${item.sla_hours} ชั่วโมง · ${item.approval_mode === 'none' ? 'ไม่ต้องอนุมัติ' : 'ต้องผ่านการอนุมัติ'}`} size="md" closeDisabled={mutation.isPending} onClose={onClose}>
      <form onSubmit={handleSubmit(submitRequest)} noValidate>
        <div className="space-y-4 p-5">
          {dependencies.length > 0 && (
            <div className="space-y-3 rounded-xl border border-primary-100 bg-primary-50/60 p-3 text-sm dark:border-primary-900/40 dark:bg-primary-950/20">
              <div><p className="font-bold text-primary-900 dark:text-primary-100">เงื่อนไขก่อนยื่นคำขอ</p><ul className="mt-1 list-disc space-y-1 pl-5 text-primary-800 dark:text-primary-200">{dependencies.map((dependency, index) => <li key={`${dependency.type}-${index}`}>{dependency.label || dependency.value || dependency.type}</li>)}</ul></div>
            </div>
          )}
          <label className={labelClass}>หัวข้อคำขอ<input className={fieldClass} {...register('summary')} /></label>
          {errors.summary && <p role="alert" className="text-sm text-red-600">{errors.summary.message}</p>}
          <div data-ui="form-grid" className="grid gap-4 sm:grid-cols-2">
            <label className={labelClass}>ขอให้ใคร (เว้นว่างหากขอให้ตนเอง)<input className={fieldClass} {...register('requestedFor')} /></label>
            <label className={labelClass}>ความเร่งด่วน<select className={fieldClass} {...register('priority')}><option>ต่ำ</option><option>ปานกลาง</option><option>สูง</option><option>วิกฤต</option></select></label>
          </div>
          {errors.requestedFor && <p role="alert" className="text-sm text-red-600">{errors.requestedFor.message}</p>}
          {formFields.map((field, index) => {
            const controlProps = { id: `sr-answer-${index}`, required: field.required, 'aria-invalid': Boolean(answerErrors[field.key]), 'aria-describedby': answerErrors[field.key] ? `sr-answer-error-${index}` : undefined };
            const value = String(answers[field.key] ?? '');
            const control = field.type === 'textarea'
              ? <textarea {...controlProps} rows={3} className={`${fieldClass} py-3`} value={value} onChange={(event) => setAnswer(field.key, event.target.value)} />
              : field.type === 'select'
                ? <select {...controlProps} className={fieldClass} value={value} onChange={(event) => setAnswer(field.key, event.target.value)}><option value="">— เลือก —</option>{field.options?.map((option) => <option key={option}>{option}</option>)}</select>
                : field.type === 'checkbox'
                  ? <input {...controlProps} type="checkbox" className="mr-2 h-4 w-4 rounded" checked={answers[field.key] === true} onChange={(event) => setAnswer(field.key, event.target.checked)} />
                  : <input {...controlProps} type={field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'} step={field.type === 'number' ? 'any' : undefined} className={fieldClass} value={value} onChange={(event) => setAnswer(field.key, event.target.value)} />;
            return <div key={field.key}>
              <label htmlFor={controlProps.id} className={labelClass}>{field.type === 'checkbox' && control}{field.label}{field.required && <span className="text-red-500"> *</span>}</label>
              {field.type !== 'checkbox' && control}
              {answerErrors[field.key] && <p id={`sr-answer-error-${index}`} role="alert" className="mt-1 text-sm font-normal text-red-600">{answerErrors[field.key]}</p>}
            </div>;
          })}
          <label className={labelClass}>เหตุผล / รายละเอียดเพิ่มเติม<textarea rows={3} className={`${fieldClass} py-3`} {...register('businessJustification')} /></label>
          {errors.businessJustification && <p role="alert" className="text-sm text-red-600">{errors.businessJustification.message}</p>}
          <label className={labelClass}>
            ไฟล์แนบ {item.attachment_required && <span className="text-red-500">*</span>}
            <input
              type="file"
              className={`${fieldClass} py-2`}
              accept=".pdf,.png,.jpg,.jpeg,.doc,.docx,.xls,.xlsx,.txt"
              onChange={(event) => setAttachment(event.target.files?.[0] ?? null)}
            />
            <span className="mt-1 block text-xs font-normal text-ink-muted">PDF, รูปภาพ, Office หรือ TXT ไม่เกิน 10 MB</span>
          </label>
          {item.attachment_required && <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800"><Paperclip className="h-4 w-4" />ต้องแนบเอกสารก่อนยื่นคำขอและก่อนอนุมัติ/เริ่มดำเนินการ</div>}
          {errors.priority && <p className="text-sm text-red-600">{errors.priority.message}</p>}
          {!parsedForm.success && <p role="alert" className="text-sm text-red-600">แบบฟอร์มบริการไม่พร้อมใช้งาน กรุณาติดต่อผู้ดูแล</p>}
          {serverError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{serverError}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-hairline bg-surface-header px-5 py-4 dark:border-hairline dark:bg-surface-page/40">
          <Button variant="outline" disabled={mutation.isPending} onClick={onClose}>ยกเลิก</Button>
          <Button type="submit" disabled={!parsedForm.success} isLoading={mutation.isPending}><Send className="h-4 w-4" />ยื่นคำขอ</Button>
        </div>
      </form>
    </FormModal>
  );
}

const catalogSchema = z.object({
  serviceCode: z.string().trim().min(1, 'กรุณาระบุรหัสบริการ').regex(/^[A-Za-z0-9_-]+$/, 'ใช้ได้เฉพาะ A-Z, 0-9, _ และ -'),
  serviceName: z.string().trim().min(1, 'กรุณาระบุชื่อบริการ'),
  category: z.string().trim().optional(),
  description: z.string().trim().optional(),
  audience: z.string().trim().max(200).optional(),
  eligibilityText: z.string().trim().optional(),
  eligibilityDepartmentIds: z.array(z.string().guid()).optional(),
  slaHours: z.coerce.number<number>().positive('SLA ต้องมากกว่า 0').max(720),
  attachmentRequired: z.boolean(),
  approvalMode: z.enum(['none', 'group']),
  approvalGroupId: z.string().optional(),
  fulfillmentGroupId: z.string().optional(),
  ownerId: z.string().optional(),
  autoAssign: z.boolean(),
  autoCreateTask: z.boolean(),
  estimatedCost: z.coerce.number<number>().min(0).optional(),
  documentationUrl: z.string().trim().optional().refine((value) => !value || /^https?:\/\/\S+$/i.test(value), 'กรุณาระบุ Documentation URL ที่ถูกต้อง'),
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'กรุณาระบุ Effective Date'),
  reviewDate: z.string().optional().refine((value) => !value || /^\d{4}-\d{2}-\d{2}$/.test(value), 'กรุณาระบุ Review Date เป็น YYYY-MM-DD'),
  closeMode: z.enum(['requester_confirms', 'it_closes']),
  formSchemaText: z.string(),
  checklistText: z.string(),
  dependenciesText: z.string(),
  suggestedKnowledgeText: z.string(),
}).refine((value) => value.approvalMode !== 'group' || Boolean(value.approvalGroupId), { message: 'กรุณาเลือกกลุ่มอนุมัติ', path: ['approvalGroupId'] })
  .refine((value) => !value.reviewDate || value.reviewDate >= value.effectiveDate, { message: 'Review Date ต้องไม่ก่อน Effective Date', path: ['reviewDate'] });
type CatalogFormValues = z.infer<typeof catalogSchema>;

function parseJsonArray(value: string, label: string) {
  try {
    const parsed: unknown = JSON.parse(value || '[]');
    if (!Array.isArray(parsed)) throw new Error();
    return parsed;
  } catch {
    throw new Error(`${label} ต้องเป็น JSON Array ที่ถูกต้อง`);
  }
}

function eligibilityToText(value: ServiceCatalogItem['eligibility']) {
  if (!value || !(value.roles ?? []).length) return 'ทั้งหมด';
  return (value.roles ?? []).join(', ');
}

function catalogItemToPreviewData(item: ServiceCatalogItem, approvalGroups: ApprovalGroup[], departments: Department[], owners: AssignableStaff[]): ServiceCatalogPreviewData {
  const eligibility = item.eligibility;
  const eligibilityDepartments = (eligibility?.departmentIds ?? [])
    .map((id) => departments.find((department) => department.id === id)?.name_th ?? id);
  const approvalGroup = approvalGroups.find((group) => group.id === item.approval_group_id);
  const fulfillmentGroup = departments.find((department) => department.id === item.fulfillment_group_id);
  const owner = owners.find((person) => person.id === item.owner_id);
  return {
    serviceCode: item.service_code,
    serviceName: item.service_name,
    category: item.category,
    description: item.description,
    owner: owner?.full_name ?? item.owner_id,
    audience: item.audience,
    eligibilityRoles: eligibility?.roles ?? [],
    eligibilityDepartments,
    slaHours: Number(item.sla_hours),
    fulfillmentGroup: fulfillmentGroup?.name_th ?? item.fulfillment_group_id,
    approvalWorkflow: item.approval_mode === 'none' ? 'ไม่ต้องอนุมัติ' : approvalGroup?.name ?? item.approval_group_id ?? 'กลุ่มอนุมัติ',
    formVersion: item.version ?? 1,
    cost: item.estimated_cost,
    documentationUrl: item.documentation_url,
    knowledge: item.suggested_knowledge ?? [],
    dependencies: item.dependencies ?? [],
    effectiveDate: item.effective_date ?? null,
    reviewDate: item.review_date ?? null,
    status: item.status,
    formSchema: item.form_schema ?? [],
    checklist: item.checklist ?? [],
  };
}

function catalogValuesToPayload(values: CatalogFormValues) {
  const eligibilityText = values.eligibilityText?.trim();
  const eligibilityRoles = !eligibilityText || eligibilityText === 'ทั้งหมด'
    ? []
    : eligibilityText.split(',').map((part) => part.trim()).filter(Boolean);
  const eligibilityDepartmentIds = values.eligibilityDepartmentIds ?? [];
  return {
    serviceCode: values.serviceCode.toUpperCase(),
    serviceName: values.serviceName,
    category: values.category || undefined,
    description: values.description || undefined,
    audience: values.audience || null,
    eligibility: eligibilityRoles.length || eligibilityDepartmentIds.length
      ? {
        ...(eligibilityRoles.length ? { roles: eligibilityRoles } : {}),
        ...(eligibilityDepartmentIds.length ? { departmentIds: eligibilityDepartmentIds } : {}),
      }
      : null,
    slaHours: values.slaHours,
    attachmentRequired: values.attachmentRequired,
    approvalMode: values.approvalMode,
    approvalGroupId: values.approvalMode === 'group' ? values.approvalGroupId : undefined,
    fulfillmentGroupId: values.fulfillmentGroupId || undefined,
    ownerId: values.ownerId || undefined,
    autoAssign: values.autoAssign,
    autoCreateTask: values.autoCreateTask,
    estimatedCost: values.estimatedCost,
    documentationUrl: values.documentationUrl || null,
    effectiveDate: values.effectiveDate,
    reviewDate: values.reviewDate || null,
    closeMode: values.closeMode,
    formSchema: parseJsonArray(values.formSchemaText, 'ฟิลด์แบบฟอร์ม'),
    checklist: parseJsonArray(values.checklistText, 'Checklist'),
    dependencies: parseJsonArray(values.dependenciesText, 'Dependencies'),
    suggestedKnowledge: parseJsonArray(values.suggestedKnowledgeText, 'Suggested Knowledge'),
  };
}

function catalogValuesToPreviewData(values: CatalogFormValues, item: ServiceCatalogItem | undefined, approvalGroups: ApprovalGroup[], departments: Department[], owners: AssignableStaff[]): ServiceCatalogPreviewData {
  const payload = catalogValuesToPayload(values);
  const eligibility = payload.eligibility as { roles?: string[]; departmentIds?: string[] } | null;
  const eligibilityDepartments = (eligibility?.departmentIds ?? [])
    .map((id) => departments.find((department) => department.id === id)?.name_th ?? id);
  const approvalGroup = approvalGroups.find((group) => group.id === values.approvalGroupId);
  const fulfillmentGroup = departments.find((department) => department.id === values.fulfillmentGroupId);
  const owner = owners.find((person) => person.id === values.ownerId);
  return {
    serviceCode: String(payload.serviceCode),
    serviceName: String(payload.serviceName),
    category: values.category || null,
    description: values.description || null,
    owner: owner?.full_name ?? values.ownerId ?? null,
    audience: values.audience || null,
    eligibilityRoles: eligibility?.roles ?? [],
    eligibilityDepartments,
    slaHours: Number(values.slaHours),
    fulfillmentGroup: fulfillmentGroup?.name_th ?? values.fulfillmentGroupId ?? null,
    approvalWorkflow: values.approvalMode === 'none' ? 'ไม่ต้องอนุมัติ' : approvalGroup?.name ?? values.approvalGroupId ?? 'กลุ่มอนุมัติ',
    formVersion: item?.version ?? 1,
    cost: values.estimatedCost == null ? null : Number(values.estimatedCost),
    documentationUrl: values.documentationUrl || null,
    knowledge: payload.suggestedKnowledge as ServiceCatalogPreviewData['knowledge'],
    dependencies: payload.dependencies as ServiceCatalogPreviewData['dependencies'],
    effectiveDate: values.effectiveDate || null,
    reviewDate: values.reviewDate || null,
    status: item?.status ?? 'draft',
    formSchema: payload.formSchema,
    checklist: payload.checklist,
  };
}

function CatalogEditor({ item, approvalGroups, departments, owners, onClose }: { item?: ServiceCatalogItem; approvalGroups: ApprovalGroup[]; departments: Department[]; owners: AssignableStaff[]; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<ServiceCatalogPreviewData | null>(null);
  const { register, handleSubmit, getValues, watch, formState: { errors } } = useForm<CatalogFormValues>({
    resolver: zodResolver(catalogSchema),
    defaultValues: item ? {
      serviceCode: item.service_code,
      serviceName: item.service_name,
      category: item.category ?? '',
      description: item.description ?? '',
      audience: item.audience ?? '',
      eligibilityText: eligibilityToText(item.eligibility),
      eligibilityDepartmentIds: item.eligibility?.departmentIds ?? [],
      slaHours: item.sla_hours,
      attachmentRequired: item.attachment_required,
      approvalMode: item.approval_mode,
      approvalGroupId: item.approval_group_id ?? '',
      fulfillmentGroupId: item.fulfillment_group_id ?? '',
      closeMode: item.close_mode,
      formSchemaText: JSON.stringify(item.form_schema ?? [], null, 2),
      checklistText: JSON.stringify(item.checklist ?? [], null, 2),
      ownerId: item.owner_id ?? '',
      autoAssign: item.auto_assign,
      autoCreateTask: item.auto_create_task,
      estimatedCost: item.estimated_cost ?? undefined,
      documentationUrl: item.documentation_url ?? '',
      effectiveDate: item.effective_date ?? new Date().toISOString().slice(0, 10),
      reviewDate: item.review_date ?? '',
      dependenciesText: JSON.stringify(item.dependencies ?? [], null, 2),
      suggestedKnowledgeText: JSON.stringify(item.suggested_knowledge ?? [], null, 2),
    } : {
      eligibilityText: 'ทั้งหมด', eligibilityDepartmentIds: [], slaHours: 24, attachmentRequired: false, approvalMode: 'none', approvalGroupId: '', fulfillmentGroupId: '', ownerId: '', autoAssign: true, autoCreateTask: false, estimatedCost: undefined, documentationUrl: '', effectiveDate: new Date().toISOString().slice(0, 10), reviewDate: '', closeMode: 'requester_confirms', formSchemaText: '[]', checklistText: '[]', dependenciesText: '[]', suggestedKnowledgeText: '[]',
    },
  });
  const approvalMode = watch('approvalMode');

  const saveCatalog = async (values: CatalogFormValues) => {
    const payload = catalogValuesToPayload(values);
    return apiFetch<ServiceCatalogItem>(item ? '/api/v1/service-catalog/' + item.id : '/api/v1/service-catalog', { method: item ? 'PATCH' : 'POST', body: JSON.stringify(payload) });
  };
  const mutation = useMutation({
    mutationFn: (values: CatalogFormValues) => {
      const eligibilityText = values.eligibilityText?.trim();
      const eligibilityRoles = !eligibilityText || eligibilityText === 'ทั้งหมด'
        ? []
        : eligibilityText.split(',').map((part) => part.trim()).filter(Boolean);
      const eligibilityDepartmentIds = values.eligibilityDepartmentIds ?? [];
      const payload = {
        serviceCode: values.serviceCode.toUpperCase(),
        serviceName: values.serviceName,
        category: values.category || undefined,
        description: values.description || undefined,
        audience: values.audience || null,
        eligibility: eligibilityRoles.length || eligibilityDepartmentIds.length
          ? {
            ...(eligibilityRoles.length ? { roles: eligibilityRoles } : {}),
            ...(eligibilityDepartmentIds.length ? { departmentIds: eligibilityDepartmentIds } : {}),
          }
          : null,
        slaHours: values.slaHours,
        attachmentRequired: values.attachmentRequired,
        approvalMode: values.approvalMode,
        approvalGroupId: values.approvalMode === 'group' ? values.approvalGroupId : undefined,
        fulfillmentGroupId: values.fulfillmentGroupId || undefined,
        ownerId: values.ownerId || undefined,
        autoAssign: values.autoAssign,
        autoCreateTask: values.autoCreateTask,
        estimatedCost: values.estimatedCost,
        documentationUrl: values.documentationUrl || null,
        effectiveDate: values.effectiveDate,
        reviewDate: values.reviewDate || null,
        closeMode: values.closeMode,
        formSchema: parseJsonArray(values.formSchemaText, 'ฟิลด์แบบฟอร์ม'),
        checklist: parseJsonArray(values.checklistText, 'Checklist'),
        dependencies: parseJsonArray(values.dependenciesText, 'Dependencies'),
        suggestedKnowledge: parseJsonArray(values.suggestedKnowledgeText, 'Suggested Knowledge'),
      };
      return apiFetch(item ? `/api/v1/service-catalog/${item.id}` : '/api/v1/service-catalog', { method: item ? 'PATCH' : 'POST', body: JSON.stringify(payload) });
    },
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['service-catalog'] }); void queryClient.invalidateQueries({ queryKey: ['service-requests', 'summary'] }); onClose(); },
    onError: (error) => setServerError(errorText(error, error instanceof Error ? error.message : 'บันทึกบริการไม่สำเร็จ')),
  });

  const publishMutation = useMutation({
    mutationFn: async (values: CatalogFormValues) => {
      const saved = await saveCatalog(values);
      return apiFetch<ServiceCatalogItem>('/api/v1/service-catalog/' + saved.id + '/publish', { method: 'POST' });
    },
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['service-catalog'] }); void queryClient.invalidateQueries({ queryKey: ['service-requests', 'summary'] }); onClose(); },
    onError: (error) => setServerError(errorText(error, error instanceof Error ? error.message : 'Publish บริการไม่สำเร็จ')),
  });
  const handlePreview = () => {
    setPreviewError(null);
    void handleSubmit((values) => {
      try {
        setPreviewData(catalogValuesToPreviewData(values, item, approvalGroups, departments, owners));
      } catch (error) {
        setPreviewError(error instanceof Error ? error.message : 'ข้อมูล Preview ไม่ถูกต้อง');
      }
    })();
  };
  const handlePublish = () => {
    publishMutation.mutate(getValues());
  };

  return (
    <>
      <FormModal title={item ? 'แก้ไขรายการบริการ' : 'เพิ่มรายการบริการ'} description="กำหนด Metadata, SLA, สิทธิ์ และแบบฟอร์มของบริการ" size="xl" closeDisabled={mutation.isPending || publishMutation.isPending} onClose={onClose}>
      <form onSubmit={handleSubmit((values) => mutation.mutate(values))} noValidate>
        <div className="p-5">
          <div data-ui="form-grid" className="grid gap-x-5 gap-y-4 md:grid-cols-6">
            <label className={`${labelClass} md:col-span-2`}>รหัสบริการ <span className="text-red-500">*</span><input className={fieldClass} {...register('serviceCode')} /><span className="mt-1 block text-xs font-normal text-ink-muted">A-Z, 0-9, _ และ -</span>{errors.serviceCode && <span className="mt-1 block text-xs text-red-600">{errors.serviceCode.message}</span>}</label>
            <label className={`${labelClass} md:col-span-2`}>ชื่อบริการ <span className="text-red-500">*</span><input className={fieldClass} {...register('serviceName')} />{errors.serviceName && <span className="mt-1 block text-xs text-red-600">{errors.serviceName.message}</span>}</label>
            <label className={`${labelClass} md:col-span-2`}>หมวดบริการ<input className={fieldClass} {...register('category')} /></label>
            <label className={`${labelClass} md:col-span-2`}>Audience<input className={fieldClass} {...register('audience')} /><span className="mt-1 block text-xs font-normal text-ink-muted">กลุ่มผู้ใช้เป้าหมายของบริการ</span></label>
            <label className={`${labelClass} md:col-span-6`}>คำอธิบาย<textarea rows={3} className={`${fieldClass} py-3`} {...register('description')} /></label>
            <label className={`${labelClass} md:col-span-3`}>ผู้มีสิทธิ์ขอ (Role)<input className={fieldClass} {...register('eligibilityText')} /><span className="mt-1 block text-xs font-normal text-ink-muted">ทั้งหมด หรือ role หลายค่า คั่นด้วย comma</span></label>
            <label className={`${labelClass} md:col-span-3`}>ผู้มีสิทธิ์ขอ (ฝ่าย)<select multiple size={3} className={`${fieldClass} h-auto py-2`} {...register('eligibilityDepartmentIds')}>{departments.map((department) => <option key={department.id} value={department.id}>{department.name_th}</option>)}</select><span className="mt-1 block text-xs font-normal text-ink-muted">เว้นว่าง = ทุกฝ่าย · เลือกหลายฝ่ายด้วย Ctrl/Cmd + คลิก</span></label>
            <label className={`${labelClass} md:col-span-2`}>SLA (ชั่วโมงทำการ) <span className="text-red-500">*</span><input type="number" min={1} max={720} className={fieldClass} {...register('slaHours')} />{errors.slaHours && <span className="mt-1 block text-xs text-red-600">{errors.slaHours.message}</span>}</label>
            <label className="flex items-center gap-2 self-center text-sm font-semibold text-ink dark:text-ink"><input type="checkbox" className="h-4 w-4 rounded border-hairline-control" {...register('attachmentRequired')} />บังคับแนบเอกสาร</label>
            <label className={`${labelClass} md:col-span-2`}>รูปแบบอนุมัติ<select className={fieldClass} {...register('approvalMode')}><option value="none">ไม่ต้องอนุมัติ</option><option value="group">กลุ่มอนุมัติ</option></select></label>
            <label className={`${labelClass} md:col-span-2`}>กลุ่มผู้อนุมัติ{approvalMode === 'group' && <span className="text-red-500"> *</span>}<select className={fieldClass} disabled={approvalMode !== 'group'} {...register('approvalGroupId')}><option value="">— เลือกกลุ่มอนุมัติ —</option>{approvalGroups.map((group) => <option key={group.id} value={group.id}>{group.name} ({group.code})</option>)}</select>{errors.approvalGroupId && <span className="mt-1 block text-xs text-red-600">{errors.approvalGroupId.message}</span>}</label>
            <label className={`${labelClass} md:col-span-2`}>กลุ่มดำเนินการ<select className={fieldClass} {...register('fulfillmentGroupId')}><option value="">— ไม่ระบุ —</option>{departments.map((department) => <option key={department.id} value={department.id}>{department.name_th}</option>)}</select></label>
            <label className={`${labelClass} md:col-span-2`}>Service Owner<select className={fieldClass} {...register('ownerId')}><option value="">— ไม่ระบุ —</option>{owners.map((owner) => <option key={owner.id} value={owner.id}>{owner.full_name}</option>)}</select></label>
            <label className={`${labelClass} md:col-span-2`}>ค่าใช้จ่ายโดยประมาณ<input type="number" min={0} step="0.01" className={fieldClass} {...register('estimatedCost')} /><span className="mt-1 block text-xs font-normal text-ink-muted">เว้นว่างได้ หากยังไม่ประเมิน</span></label>
            <label className={`${labelClass} md:col-span-2`}>Documentation URL<input type="url" className={fieldClass} {...register('documentationUrl')} placeholder="https://..." />{errors.documentationUrl && <span className="mt-1 block text-xs text-red-600">{errors.documentationUrl.message}</span>}</label>
            <label className={`${labelClass} md:col-span-2`}>Effective Date <span className="text-red-500">*</span><input type="date" className={fieldClass} {...register('effectiveDate')} />{errors.effectiveDate && <span className="mt-1 block text-xs text-red-600">{errors.effectiveDate.message}</span>}</label>
            <label className={`${labelClass} md:col-span-2`}>Review Date<input type="date" className={fieldClass} {...register('reviewDate')} />{errors.reviewDate && <span className="mt-1 block text-xs text-red-600">{errors.reviewDate.message}</span>}</label>
            <div className="rounded-xl border border-hairline bg-surface-header p-3 dark:border-hairline dark:bg-surface-page/40"><p className="text-xs font-semibold uppercase tracking-wide text-ink-secondary dark:text-ink-muted">Form Version</p><p className="mt-2 text-sm font-bold text-ink dark:text-ink">v{item?.version ?? 1}</p><p className="mt-1 text-xs text-ink-muted">เพิ่มอัตโนมัติเมื่อแก้ไข Form/SLA/Checklist</p></div>
            <div className="flex flex-wrap items-center gap-4 md:col-span-6">
              <label className="flex items-center gap-2 text-sm font-semibold text-ink dark:text-ink"><input type="checkbox" className="h-4 w-4 rounded border-hairline-control" {...register('autoAssign')} />มอบหมายอัตโนมัติตาม Service</label>
              <label className="flex items-center gap-2 text-sm font-semibold text-ink dark:text-ink"><input type="checkbox" className="h-4 w-4 rounded border-hairline-control" {...register('autoCreateTask')} />สร้างงานใน My Work อัตโนมัติ</label>
            </div>
            <label className={`${labelClass} md:col-span-3`}>Workflow Definition กลาง<select className={fieldClass} disabled><option>ไม่ใช้ Workflow Definition กลาง</option></select><span className="mt-1 block text-xs font-normal text-ink-muted">สร้าง/แก้ไข Definition ได้จากเมนู Workflow</span></label>
            <label className={`${labelClass} md:col-span-3`}>รูปแบบปิดงาน<select className={fieldClass} {...register('closeMode')}><option value="requester_confirms">ผู้ขอยืนยันผลก่อนปิดงาน</option><option value="it_closes">IT ปิดงานโดยตรง</option></select></label>
            <label className={`${labelClass} md:col-span-3`}>ฟิลด์แบบฟอร์ม (JSON)<textarea rows={5} className={`${fieldClass} py-3 font-mono text-xs`} {...register('formSchemaText')} /><span className="mt-1 block text-xs font-normal text-ink-muted">รองรับ text, textarea, number, date, select และ checkbox</span></label>
            <label className={`${labelClass} md:col-span-3`}>Checklist (JSON)<textarea rows={5} className={`${fieldClass} py-3 font-mono text-xs`} {...register('checklistText')} /><span className="mt-1 block text-xs font-normal text-ink-muted">ตัวอย่าง: [{'{'}&quot;name&quot;:&quot;ตรวจสอบข้อมูล&quot;{'}'}]</span></label>
            <label className={`${labelClass} md:col-span-3`}>Dependencies (JSON)<textarea rows={5} className={`${fieldClass} py-3 font-mono text-xs`} {...register('dependenciesText')} /><span className="mt-1 block text-xs font-normal text-ink-muted">เช่น [{'{'}&quot;type&quot;:&quot;requester_employee&quot;,&quot;label&quot;:&quot;ต้องมีพนักงานในระบบ&quot;{'}'}]</span></label>
            <label className={`${labelClass} md:col-span-3`}>Suggested Knowledge (JSON)<textarea rows={5} className={`${fieldClass} py-3 font-mono text-xs`} {...register('suggestedKnowledgeText')} /><span className="mt-1 block text-xs font-normal text-ink-muted">เช่น [{'{'}&quot;title&quot;:&quot;วิธีขอ Account&quot;,&quot;url&quot;:&quot;https://...&quot;{'}'}]</span></label>
            {(serverError || previewError) && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700 md:col-span-6">{previewError ?? serverError}</p>}
          </div>
        </div>
        <div className="flex shrink-0 justify-end gap-2 border-t border-hairline bg-surface-header px-4 py-4 dark:border-hairline dark:bg-surface-page">
          <Button variant="outline" onClick={onClose}>ยกเลิก</Button>
          <Button variant="outline" data-testid="catalog-editor-preview" onClick={handlePreview} disabled={mutation.isPending || publishMutation.isPending}><Eye className="h-4 w-4" />ดู Preview ก่อน Publish</Button>
          <Button type="submit" isLoading={mutation.isPending}>{item ? 'บันทึกการแก้ไข' : 'บันทึกแบบร่าง'}</Button>
        </div>
      </form>
      </FormModal>
      {previewData && <ServiceCatalogPreview data={previewData} onClose={() => { setPreviewData(null); setPreviewError(null); }} onPublish={item?.status === 'active' || item?.status === 'retired' ? undefined : handlePublish} isPublishing={publishMutation.isPending} error={previewError ?? serverError} />}
    </>
  );
}

function SuggestedArticleGate({ item, onContinue, onClose }: { item: ServiceCatalogItem; onContinue: () => void; onClose: () => void }) {
  const suggestions = Array.isArray(item.suggested_knowledge) ? item.suggested_knowledge : [];
  return <FormModal title="ลองแก้ปัญหาด้วยบทความแนะนำก่อน" description={`${item.service_code} · ${item.service_name}`} size="md" onClose={onClose}>
    <div className="space-y-4 p-5"><div className="rounded-xl border border-primary-100 bg-primary-50/70 p-4 text-sm text-primary-900 dark:border-primary-900/40 dark:bg-primary-950/20 dark:text-primary-100"><p className="font-bold">อาจแก้ปัญหาได้ทันทีโดยไม่ต้องเปิดคำขอ</p><p className="mt-1">อ่านบทความที่เกี่ยวข้องก่อน หากยังไม่สำเร็จจึงเปิด Service Request ต่อได้</p></div><div className="space-y-2">{suggestions.map((article, index) => <div key={`${article.articleId ?? article.title}-${index}`} className="rounded-xl border border-hairline p-3 dark:border-hairline"><p className="font-bold text-ink dark:text-ink">{article.url ? <a href={article.url} target="_blank" rel="noreferrer" className="text-primary-700 hover:underline dark:text-primary-300">{article.title}</a> : article.title}</p>{article.summary && <p className="mt-1 text-xs text-ink-secondary">{article.summary}</p>}</div>)}</div><div className="flex justify-end gap-2 border-t border-hairline pt-4 dark:border-hairline"><Button variant="outline" onClick={onClose}>ปิด</Button><Button onClick={onContinue}><Send className="h-4 w-4" />ยังต้องการเปิดคำขอ</Button></div></div>
  </FormModal>;
}

function CatalogCards({ items, canRequest, filtered, onRequest }: { items: ServiceCatalogItem[]; canRequest: boolean; filtered: boolean; onRequest: (item: ServiceCatalogItem) => void }) {
  const grouped = useMemo(() => {
    const result = new Map<string, ServiceCatalogItem[]>();
    items.forEach((item) => {
      const category = item.category?.trim() || 'บริการทั่วไป';
      result.set(category, [...(result.get(category) ?? []), item]);
    });
    return [...result.entries()].sort(([a], [b]) => a.localeCompare(b, 'th'));
  }, [items]);
  if (!items.length) return <EmptyState icon={<Package className="h-10 w-10" />} title={filtered ? 'ไม่พบบริการที่ตรงกับตัวกรอง' : 'ยังไม่มีบริการที่เปิดให้ขอ'} description={filtered ? 'ลองเปลี่ยนคำค้นหาหรือล้างตัวกรอง' : 'ติดต่อผู้ดูแลระบบเพื่อเปิดใช้งาน Service Catalog'} />;
  return (
    <div className="space-y-6">
      {grouped.map(([category, categoryItems]) => (
        <section key={category}>
          <h2 className="mb-3 flex items-center gap-2 text-lg font-extrabold text-ink dark:text-white">
            <Folder className="h-5 w-5 text-primary-600" />{category}
          </h2>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {categoryItems.map((item) => (
              <article data-ui="card" key={item.id} className="flex min-h-[205px] flex-col rounded-2xl border border-hairline bg-surface p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md dark:border-hairline dark:bg-surface">
                <div className="flex items-center gap-2 text-xs font-medium text-ink-secondary"><Package className="h-4 w-4" />{item.service_code}</div>
                <h3 className="mt-1 text-lg font-extrabold text-ink dark:text-white">{item.service_name}</h3>
                <p className="mt-2 line-clamp-2 flex-1 text-sm text-ink-secondary dark:text-ink-muted">{item.description || 'ไม่มีคำอธิบายเพิ่มเติม'}</p>
                <div className="mb-3 mt-3 flex flex-wrap gap-2 text-[11px]">
                  <span className="rounded-full bg-surface-header px-2 py-1 dark:bg-surface"><AlarmClock className="mr-1 inline h-3 w-3" />SLA {item.sla_hours} ชม.</span>
                  <span className="rounded-full bg-surface-header px-2 py-1 dark:bg-surface"><ShieldCheck className="mr-1 inline h-3 w-3" />{item.approval_mode === 'none' ? 'ไม่ต้องอนุมัติ' : 'ต้องอนุมัติ'}</span>
                  <span className="rounded-full bg-surface-header px-2 py-1 dark:bg-surface"><ClipboardCheck className="mr-1 inline h-3 w-3" />{item.checklist.length} ข้อ</span>
                  {item.suggested_knowledge.length > 0 && <span className="rounded-full bg-primary-50 px-2 py-1 text-primary-700 dark:bg-primary-950/30 dark:text-primary-300"><BookOpen className="mr-1 inline h-3 w-3" />บทความแนะนำ {item.suggested_knowledge.length}</span>}
                  {item.auto_assign && <span className="rounded-full bg-primary-50 px-2 py-1 text-primary-700 dark:bg-primary-950/30 dark:text-primary-300"><UserRound className="mr-1 inline h-3 w-3" />Auto assign</span>}
                  {item.auto_create_task && <span className="rounded-full bg-emerald-50 px-2 py-1 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300"><ClipboardList className="mr-1 inline h-3 w-3" />สร้าง Task</span>}
                  {item.estimated_cost != null && <span className="rounded-full bg-amber-50 px-2 py-1 text-amber-700 dark:bg-amber-950/30 dark:text-amber-300"><CircleDollarSign className="mr-1 inline h-3 w-3" />ประมาณ {Number(item.estimated_cost).toLocaleString('th-TH')}</span>}
                </div>
                {canRequest && <Button className="w-full" onClick={() => onRequest(item)}><Send className="h-4 w-4" />ขอรับบริการ</Button>}
              </article>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function RequestTable({ items, page, pageSize }: { items: ServiceRequestListItem[]; page: number; pageSize: number }) {
  const location = useLocation();
  if (!items.length) return <EmptyState icon={<ClipboardList className="h-10 w-10" />} title="ไม่พบคำขอบริการ" description="รายการที่ตรงกับเงื่อนไขจะแสดงที่นี่" />;
  return <div className="overflow-x-auto rounded-2xl border border-hairline bg-surface dark:border-hairline dark:bg-surface">
    <DataTable mode="server" toolbar={false} pagination={false} rowNumberStart={(page - 1) * pageSize + 1} className="w-full min-w-[840px] text-left text-sm">
      <thead><tr><th>รหัสบริการ</th><th>บริการ / หัวข้อคำขอ</th><th>ความเร่งด่วน</th><th>สถานะ</th><th>ครบกำหนด</th><th>ยื่นเมื่อ</th><th className="text-right">ดำเนินการ</th></tr></thead>
      <tbody>{items.map((request) => <tr key={request.id}>
        <td className="font-mono text-xs text-ink-secondary">{request.service_code}</td>
        <td><Link to={`/service-requests/${request.id}`} state={{ listReturnTo: `${location.pathname}${location.search}` }} className="font-bold text-primary-700 hover:underline dark:text-primary-300">{request.service_name}</Link>{request.summary && request.summary !== request.service_name && <p className="mt-1 text-xs text-ink-secondary">{request.summary}</p>}</td>
        <td><Badge variant={requestPriorityTone[request.priority]}>{request.priority}</Badge></td>
        <td><Badge variant={requestStatusTone[request.status]}>{request.status}</Badge></td>
        <td className="text-ink-secondary">{request.due_at ? formatThaiDate(request.due_at, 'd MMM yyyy HH:mm') : '—'}{request.sla_paused_at && !['ปิดงาน', 'ปฏิเสธ', 'ยกเลิก', 'รอยืนยันผล'].includes(request.status) && <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">พัก SLA อยู่</p>}</td>
        <td className="text-ink-secondary">{formatThaiDate(request.created_at, 'd MMM yyyy HH:mm')}</td>
        <td className="text-right"><RowActions recordLabel={request.service_code} actions={[{ kind: 'view', to: `/service-requests/${request.id}`, state: { listReturnTo: `${location.pathname}${location.search}` } }, { kind: 'delete', permission: 'service_request.close', deleteEndpoint: `/api/v1/record-deletions/service-requests/${request.id}` }]} /></td>
      </tr>)}</tbody>
    </DataTable>
  </div>;
}

function CatalogManagement({ items, page, pageSize, onCreate, onEdit, onPreview }: { items: ServiceCatalogItem[]; page: number; pageSize: number; onCreate: () => void; onEdit: (item: ServiceCatalogItem) => void; onPreview: (item: ServiceCatalogItem) => void }) {
  const queryClient = useQueryClient();
  const statusMutation = useMutation({
    mutationFn: ({ id, nextStatus }: { id: string; nextStatus: ServiceCatalogStatus }) => apiFetch(`/api/v1/service-catalog/${id}`, { method: 'PATCH', body: JSON.stringify({ status: nextStatus }) }),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['service-catalog'] }); void queryClient.invalidateQueries({ queryKey: ['service-requests', 'summary'] }); },
  });
  function exportCsv() {
    const rows = [['รหัส', 'บริการ', 'หมวด', 'SLA', 'สถานะ'], ...items.map((item) => [item.service_code, item.service_name, item.category ?? '', String(item.sla_hours), catalogStatusLabel[item.status]])];
    downloadCsv(rows, 'service-catalog.csv');
  }
  return (
    <div data-ui="card" className="rounded-2xl border border-hairline bg-surface p-5 shadow-sm dark:border-hairline dark:bg-surface">
      <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-hairline bg-surface-header p-3 dark:border-hairline dark:bg-surface-page/40">
        <div className="ml-auto flex flex-wrap gap-2"><Button variant="outline" onClick={exportCsv}><Download className="h-4 w-4" />ส่งออกหน้านี้</Button><Button data-testid="catalog-manage-create" onClick={onCreate}><Plus className="h-4 w-4" />เพิ่มบริการ</Button></div>
      </div>
      {statusMutation.isError && <p role="alert" className="mb-3 text-sm text-red-600">{statusMutation.error.message}</p>}
      <div className="overflow-x-auto rounded-xl border border-hairline dark:border-hairline">
        <DataTable mode="server" toolbar={false} pagination={false} rowNumberStart={(page - 1) * pageSize + 1} className="w-full min-w-[1080px] text-left text-sm">
          <thead className="bg-surface-header text-xs font-bold text-ink dark:bg-surface-page/50 dark:text-ink-muted"><tr><th className="px-4 py-3">รหัส</th><th className="px-4 py-3">บริการ</th><th className="px-4 py-3">Workflow</th><th className="px-4 py-3">SLA / Form</th><th className="px-4 py-3">Effective / Review</th><th className="px-4 py-3">สถานะ</th><th className="px-4 py-3">จัดการ</th></tr></thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id} className="border-t border-hairline-row dark:border-hairline">
                <td className="px-4 py-3"><p className="font-bold text-ink dark:text-ink">{item.service_code}</p><p className="text-xs text-ink-muted">v{item.version}</p></td>
                <td className="px-4 py-3"><p className="font-bold text-ink dark:text-white">{item.service_name}</p><p className="text-xs text-ink-muted">{item.category || 'บริการทั่วไป'}{item.audience ? ' · ' + item.audience : ''}</p></td>
                <td className="px-4 py-3"><p>{item.approval_mode === 'none' ? 'ไม่ต้องอนุมัติ' : 'กลุ่มอนุมัติ'}</p><p className="text-xs text-ink-muted">ปิด: {item.close_mode === 'requester_confirms' ? 'ผู้ขอยืนยัน' : 'IT'}</p></td>
                <td className="px-4 py-3">{item.sla_hours} ชม.<p className="text-xs text-ink-muted">{item.form_schema.length} ฟิลด์</p></td>
                <td className="px-4 py-3"><p>{item.effective_date || '—'}</p><p className="text-xs text-ink-muted">ทบทวน {item.review_date || 'ยังไม่กำหนด'}</p></td>
                <td className="px-4 py-3"><Badge variant={catalogStatusTone[item.status]}>{catalogStatusLabel[item.status]}</Badge></td>
                <td className="px-4 py-3"><RowActions recordLabel={item.service_code} actions={[{ kind: 'custom', label: 'Preview', icon: Eye, hidden: item.status !== 'active', onClick: () => onPreview(item) }, { kind: 'edit', onClick: () => onEdit(item) }, item.status === 'active' ? { kind: 'custom', label: 'ระงับ', onClick: () => statusMutation.mutate({ id: item.id, nextStatus: 'suspended' }) } : { kind: 'custom', label: 'Preview & Publish', hidden: item.status === 'retired', onClick: () => onPreview(item) }, { kind: 'cancel', label: 'Retire', hidden: item.status === 'retired' || item.status === 'draft', confirmTitle: 'Retire ' + item.service_code, confirmLabel: 'Retire Service', onConfirm: () => statusMutation.mutate({ id: item.id, nextStatus: 'retired' }) }, { kind: 'delete', permission: 'service_catalog.manage', deleteEndpoint: '/api/v1/record-deletions/service-catalog/' + item.id }]} /></td>
              </tr>
            ))}
          </tbody>
        </DataTable>
        {!items.length && <div className="py-10 text-center text-sm text-ink-secondary">ไม่พบรายการที่ตรงกับตัวกรอง</div>}
      </div>
    </div>
  );
}

export function ServiceRequestsPage({ initialTab = 'catalog' }: { initialTab?: WorkspaceTab }) {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const canManage = hasPermission('service_catalog.manage');
  const canRequest = hasPermission('service_request.create');
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const urlTab: WorkspaceTab | undefined = requestedTab === 'catalog' || requestedTab === 'mine' || requestedTab === 'action' || requestedTab === 'all' || requestedTab === 'manage' ? requestedTab : undefined;
  const selectedTab = urlTab ?? initialTab;
  const tab = selectedTab === 'manage' && !canManage ? 'catalog' : selectedTab;
  const table = useTableParams<'search' | 'status' | 'priority' | 'category'>({ filters: ['search', 'status', 'priority', 'category'], defaultPageSize: 20 });
  const { page, setPage } = table;
  const pageSize = Math.min(table.pageSize, 100);
  const search = useDebouncedValue(table.filters.search.trim(), 250);
  const catalogTab = tab === 'catalog' || tab === 'manage';
  function setTab(nextTab: WorkspaceTab) {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.set('tab', nextTab);
      for (const key of ['page', 'search', 'status', 'priority', 'category']) next.delete(key);
      return next;
    });
  }
  const [requestItem, setRequestItem] = useState<ServiceCatalogItem>();
  const [suggestedRequestItem, setSuggestedRequestItem] = useState<ServiceCatalogItem>();
  const [editingItem, setEditingItem] = useState<ServiceCatalogItem | null>();
  const [showEditor, setShowEditor] = useState(false);
  const [previewItem, setPreviewItem] = useState<ServiceCatalogItem | null>(null);
  const [publishError, setPublishError] = useState<string | null>(null);

  const catalogParams = new URLSearchParams({ page: String(table.page), pageSize: String(pageSize), available: String(tab !== 'manage'), sort: tab === 'manage' ? 'newest' : 'name' });
  if (search) catalogParams.set('search', search);
  if (table.filters.category) catalogParams.set('category', table.filters.category);
  if (tab === 'manage' && table.filters.status) catalogParams.set('status', table.filters.status);
  const requestParams = new URLSearchParams({ page: String(table.page), pageSize: String(pageSize), scope: tab === 'mine' || tab === 'action' ? tab : 'all' });
  if (search) requestParams.set('search', search);
  if (table.filters.status) requestParams.set('status', table.filters.status);
  if (table.filters.priority) requestParams.set('priority', table.filters.priority);
  const catalogQuery = useQuery({ queryKey: ['service-catalog', 'list', catalogParams.toString()], enabled: catalogTab, queryFn: () => apiFetch<PaginatedResult<ServiceCatalogItem>>(`/api/v1/service-catalog?${catalogParams}`) });
  const requestsQuery = useQuery({ queryKey: ['service-requests', 'list', requestParams.toString()], enabled: !catalogTab, queryFn: () => apiFetch<PaginatedResult<ServiceRequestListItem>>(`/api/v1/service-requests?${requestParams}`) });
  const summaryQuery = useQuery({ queryKey: ['service-requests', 'summary'], queryFn: () => apiFetch<ServiceRequestSummary>('/api/v1/service-requests/summary') });
  const categoriesQuery = useQuery({ queryKey: ['service-catalog', 'categories', tab === 'manage'], enabled: catalogTab, queryFn: () => apiFetch<string[]>(`/api/v1/service-catalog/categories?available=${tab !== 'manage'}`) });
  const approvalGroupsQuery = useQuery({ queryKey: ['admin', 'approval-groups'], enabled: canManage && (showEditor || Boolean(previewItem)), queryFn: () => apiFetch<ApprovalGroup[]>('/api/v1/approval-groups') });
  const departmentsQuery = useQuery({ queryKey: ['admin', 'departments'], enabled: canManage && (showEditor || Boolean(previewItem)), queryFn: () => apiFetch<Department[]>('/api/v1/departments') });
  const ownersQuery = useQuery({ queryKey: ['service-catalog', 'owners'], enabled: canManage && (showEditor || Boolean(previewItem)), queryFn: () => apiFetch<AssignableStaff[]>('/api/v1/service-catalog/owners') });

  const publishMutation = useMutation({
    mutationFn: (id: string) => apiFetch<ServiceCatalogItem>('/api/v1/service-catalog/' + id + '/publish', { method: 'POST' }),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['service-catalog'] }); void queryClient.invalidateQueries({ queryKey: ['service-requests', 'summary'] }); setPreviewItem(null); setPublishError(null); },
    onError: (error) => setPublishError(errorText(error, 'Publish บริการไม่สำเร็จ')),
  });

  const catalogItems = catalogQuery.data?.items ?? [];
  const summary = summaryQuery.data;
  const currentQuery = catalogTab ? catalogQuery : requestsQuery;
  const pagination = currentQuery.data?.pagination;
  useEffect(() => {
    if (!currentQuery.isFetching && pagination && page > Math.max(1, pagination.totalPages)) {
      setPage(Math.max(1, pagination.totalPages));
    }
  }, [currentQuery.isFetching, pagination, page, setPage]);
  const tabs: Array<{ key: WorkspaceTab; label: string; count?: number; show: boolean }> = [
    { key: 'catalog', label: 'รายการบริการ', count: summary?.availableCatalog, show: true },
    { key: 'mine', label: 'คำขอของฉัน', count: summary?.mineTotal, show: true },
    { key: 'action', label: 'คิวดำเนินการ', count: summary?.actionTotal, show: true },
    { key: 'all', label: 'คำขอทั้งหมด', count: summary?.visibleTotal, show: true },
    { key: 'manage', label: 'จัดการรายการบริการ', show: canManage },
  ];
  function beginRequest(item: ServiceCatalogItem) {
    if (item.suggested_knowledge?.length) setSuggestedRequestItem(item);
    else setRequestItem(item);
  }

  return <div className="space-y-6" data-testid="service-catalog-workspace">
    <div className="flex flex-wrap items-start justify-between gap-3"><PageTitle eyebrow={tab === 'manage' ? 'ตั้งค่าและบัญชี / จัดการรายการบริการ' : 'บริการและกระบวนการ IT / คำขอบริการ'} title={<><Grid3X3 className="h-6 w-6 text-primary-600" />{tab === 'manage' ? 'จัดการรายการบริการ' : 'Service Catalog / คำขอบริการ'}</>} description={tab === 'manage' ? 'เพิ่มและแก้ไขบริการ ตรวจสอบก่อนเปิดใช้งาน และกำหนดขั้นตอนอนุมัติ' : 'เลือกบริการ ยื่นคำขอ ติดตามการอนุมัติ Checklist และ SLA ในกระบวนการเดียว'} />{canManage && <Button data-testid="catalog-header-create" onClick={() => { setEditingItem(null); setPreviewItem(null); setPublishError(null); setShowEditor(true); }}><Plus className="h-4 w-4" />เพิ่มบริการ</Button>}</div>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><StatCard icon={<Grid3X3 className="h-6 w-6" />} value={summary?.availableCatalog ?? '—'} label="บริการที่เลือกได้" tone="primary" /><StatCard icon={<Users className="h-6 w-6" />} value={summary?.openMine ?? '—'} label="คำขอของฉันที่เปิดอยู่" tone="primary" /><StatCard icon={<ClipboardCheck className="h-6 w-6" />} value={summary?.pendingApproval ?? '—'} label="รอฉันอนุมัติ" tone={summary?.pendingApproval ? 'amber' : 'gray'} /><StatCard icon={<AlarmClock className="h-6 w-6" />} value={summary?.overdue ?? '—'} label="คิวเกิน SLA" tone={summary?.overdue ? 'danger' : 'gray'} /></div>
    {summaryQuery.isError && <QueryError title="โหลดสรุปคำขอบริการไม่สำเร็จ" error={summaryQuery.error} onRetry={() => void summaryQuery.refetch()} isRetrying={summaryQuery.isFetching} />}
    <div className="flex gap-2 overflow-x-auto border-b border-hairline dark:border-hairline">{tabs.filter((item) => item.show).map((item) => <button key={item.key} type="button" aria-current={tab === item.key ? 'page' : undefined} onClick={() => setTab(item.key)} className={`whitespace-nowrap border-b-[3px] px-5 py-3 text-sm font-bold transition ${tab === item.key ? 'border-primary-600 text-primary-700 dark:text-primary-300' : 'border-transparent text-ink-secondary hover:text-ink dark:hover:text-ink-muted'}`}>{item.label}{item.count !== undefined && ` (${item.count})`}</button>)}</div>
    <div className="flex flex-wrap items-end gap-3 rounded-xl border border-hairline bg-surface p-3">
      <label className="min-w-0 flex-[1_1_240px] text-xs font-semibold text-ink-secondary">ค้นหา
        <span className="relative block"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" /><input type="search" aria-label="ค้นหาในตาราง" value={table.filters.search} maxLength={200} onChange={(event) => table.setFilter('search', event.target.value, { replace: true })} placeholder={catalogTab ? 'รหัส ชื่อบริการ หรือคำอธิบาย' : 'รหัสบริการ หัวข้อ หรือผู้รับบริการ'} className={`${fieldClass} pl-10`} /></span>
      </label>
      {(tab !== 'catalog') && <label className="min-w-0 flex-[1_1_150px] text-xs font-semibold text-ink-secondary">สถานะ<select aria-label="กรองสถานะ" value={table.filters.status} onChange={(event) => table.setFilter('status', event.target.value)} className={fieldClass}><option value="">ทั้งหมด</option>{tab === 'manage' ? (Object.keys(catalogStatusLabel) as ServiceCatalogStatus[]).map((status) => <option key={status} value={status}>{catalogStatusLabel[status]}</option>) : SERVICE_REQUEST_STATUSES.map((status) => <option key={status}>{status}</option>)}</select></label>}
      {!catalogTab && <label className="min-w-0 flex-[1_1_150px] text-xs font-semibold text-ink-secondary">ความเร่งด่วน<select aria-label="กรองความเร่งด่วน" value={table.filters.priority} onChange={(event) => table.setFilter('priority', event.target.value)} className={fieldClass}><option value="">ทั้งหมด</option>{SERVICE_REQUEST_PRIORITIES.map((priority) => <option key={priority}>{priority}</option>)}</select></label>}
      {catalogTab && <label className="min-w-0 flex-[1_1_150px] text-xs font-semibold text-ink-secondary">หมวดบริการ<select aria-label="กรองหมวด" value={table.filters.category} onChange={(event) => table.setFilter('category', event.target.value)} className={fieldClass}><option value="">ทั้งหมด</option>{[...new Set([...(categoriesQuery.data ?? []), table.filters.category].filter(Boolean))].map((category) => <option key={category}>{category}</option>)}</select></label>}
      <Button variant="outline" onClick={table.reset}><RotateCcw className="h-4 w-4" />ล้างตัวกรอง</Button>
    </div>
    {catalogTab && categoriesQuery.isError && <QueryError title="โหลดหมวดบริการไม่สำเร็จ" error={categoriesQuery.error} onRetry={() => void categoriesQuery.refetch()} />}
    {tab === 'action' && <p className="text-sm text-ink-secondary">รวมคำขอที่รอคุณอนุมัติ งานที่คุณรับผิดชอบ และงานที่รอคุณยืนยันผล</p>}
    {currentQuery.isLoading ? <div className="flex justify-center py-16" role="status" aria-label="กำลังโหลดรายการ"><Loader2 className="h-7 w-7 animate-spin text-primary-600" /></div>
      : currentQuery.isError ? <QueryError title="โหลดรายการไม่สำเร็จ" error={currentQuery.error} onRetry={() => void currentQuery.refetch()} isRetrying={currentQuery.isFetching} />
        : tab === 'catalog' ? <CatalogCards items={catalogItems} canRequest={canRequest} filtered={Boolean(search || table.filters.category)} onRequest={beginRequest} />
          : tab === 'manage' ? <CatalogManagement items={catalogItems} page={table.page} pageSize={pageSize} onCreate={() => { setEditingItem(null); setPreviewItem(null); setShowEditor(true); }} onEdit={(item) => { setEditingItem(item); setPreviewItem(null); setShowEditor(true); }} onPreview={(item) => { setPreviewItem(item); setPublishError(null); }} />
            : <RequestTable items={requestsQuery.data?.items ?? []} page={table.page} pageSize={pageSize} />}
    {pagination && !currentQuery.isError && <TablePagination page={table.page} pageSize={pageSize} totalItems={pagination.totalItems} totalPages={Math.max(1, pagination.totalPages)} onPageChange={table.setPage} onPageSizeChange={table.setPageSize} />}
    {suggestedRequestItem && <SuggestedArticleGate item={suggestedRequestItem} onClose={() => setSuggestedRequestItem(undefined)} onContinue={() => { setRequestItem(suggestedRequestItem); setSuggestedRequestItem(undefined); }} />}
    {requestItem && <RequestDialog item={requestItem} onClose={() => setRequestItem(undefined)} />}
    {showEditor && approvalGroupsQuery.data && departmentsQuery.data && ownersQuery.data && <CatalogEditor item={editingItem ?? undefined} approvalGroups={approvalGroupsQuery.data} departments={departmentsQuery.data} owners={ownersQuery.data} onClose={() => { setShowEditor(false); setEditingItem(null); }} />}
    {previewItem && approvalGroupsQuery.data && departmentsQuery.data && ownersQuery.data && <ServiceCatalogPreview data={catalogItemToPreviewData(previewItem, approvalGroupsQuery.data, departmentsQuery.data, ownersQuery.data)} onClose={() => { setPreviewItem(null); setPublishError(null); }} onPublish={() => publishMutation.mutate(previewItem.id)} isPublishing={publishMutation.isPending} error={publishError} />}
  </div>;
}
