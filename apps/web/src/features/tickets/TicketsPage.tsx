import { fetchDocument } from '../forms/fetchDocument';
import type { FormFieldDefinition } from '../../types/forms';
import { IntakePreview, type TicketPreview } from './IntakePreview';
import { DetailLink as Link } from '../../components/ui/DetailLink';
import { DataTable, TablePagination } from '../../components/table/DataTable';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  BarChart3,
  Clock3,
  FileText,
  Plus,
  RefreshCw,
  Star,
  Tags,
  Ticket as TicketIcon,
} from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useTableParams } from '../../hooks/useTableParams';
import { useForm } from 'react-hook-form';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { z } from 'zod';
import { BulkActionModal, BulkResultSummary, bulkFieldClass, bulkTextareaClass, type BulkResult } from '../../components/table/BulkAction';
import { ExportAllButton } from '../../components/table/ExportAllButton';
import { RowActionsPopover } from '../../components/table/RowActionsPopover';
import { RequirePermission } from '../../components/RequirePermission';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { FilterBar, filterControlClass } from '../../components/ui/FilterBar';
import { KpiStrip } from '../../components/ui/KpiStrip';
import { LoadingState } from '../../components/ui/AsyncState';
import { PageHeader } from '../../components/ui/PageHeader';
import { QueryError } from '../../components/ui/QueryError';
import { ConfirmModal, FormModal, Modal } from '../../components/ui/Modal';
import { SlaBadge } from '../../components/ui/SlaBadge';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { useAuth } from '../../stores/authContext';
import { ApiError, apiFetch, showToast } from '../../services/apiClient';
import type { Department, Position, TicketCategory } from '../../types/admin';
import type { PaginatedResult } from '../../types/admin';
import type { AssetOption } from '../../types/assets';
import type { AssignableStaff, TicketListItem, TicketPriority, TicketQueueSummary, TicketStatus } from '../../types/tickets';
import { formatThaiDate } from '../../utils/date';
import { safeImagePreviewUrl } from '../../utils/imagePreview';
import { cn } from '../../utils/cn';
import { LOCKED_TICKET_STATUSES, ticketPriorityTone as priorityTone, ticketSlaBadge, ticketStatusLabel, ticketStatusTone } from './ticketDisplay';
import './tickets.css';

const TICKET_STATUSES: TicketStatus[] = [
  'ใหม่',
  'รับเรื่องแล้ว',
  'กำลังดำเนินการ',
  'รออะไหล่',
  'รอผู้ใช้งาน',
  'ส่งต่อ Outsource',
  'เสร็จสิ้น',
  'ปิดงาน',
  'ยกเลิก',
  'ยกระดับเป็น Incident',
];

const TICKET_PRIORITIES: TicketPriority[] = ['ต่ำ', 'ปานกลาง', 'สูง', 'วิกฤต'];

const priorityRowClass: Record<TicketPriority, string> = {
  ต่ำ: 'ticket-priority-low',
  ปานกลาง: 'ticket-priority-medium',
  สูง: 'ticket-priority-high',
  วิกฤต: 'ticket-priority-critical',
};

/** สถานะที่เปลี่ยนทีละหลายใบได้ — ต้องตรงกับ BULK_TICKET_STATUSES ฝั่ง api */
const BULK_STATUSES: TicketStatus[] = ['รับเรื่องแล้ว', 'กำลังดำเนินการ'];

type TicketBulkResult = BulkResult<{ id: string }>;
type TicketBulkAction = 'assign' | 'unassign' | 'status' | 'delete';

/**
 * แผงดำเนินการกับ Ticket ที่เลือกไว้หลายใบ
 * เลือกทำทีละอย่าง พร้อมยืนยันและระบุเหตุผลเมื่อต้องการลบใบงาน
 */
export function BulkTicketPanel({
  ids,
  staff,
  staffLoading = false,
  staffError = null,
  canDelete = false,
  ticketLabels = {},
  onStaffRetry,
  onClose,
  onDone,
}: {
  ids: string[];
  staff: AssignableStaff[];
  staffLoading?: boolean;
  staffError?: unknown;
  canDelete?: boolean;
  ticketLabels?: Record<string, string>;
  onStaffRetry?: () => void;
  onClose: () => void;
  onDone: (result: TicketBulkResult) => void;
}) {
  const [action, setAction] = useState<TicketBulkAction>('assign');
  const [assigneeId, setAssigneeId] = useState('');
  const [status, setStatus] = useState<TicketStatus>('กำลังดำเนินการ');
  const [note, setNote] = useState('');
  const [deleteReason, setDeleteReason] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteProgress, setDeleteProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const assignmentReady = !staffLoading && !staffError && staff.some((person) => person.id === assigneeId);
  const uniqueIds = [...new Set(ids)];
  const submitDisabled = uniqueIds.length === 0 || uniqueIds.length > 50 || (action === 'assign' && !assignmentReady)
    || (action === 'delete' && (!canDelete || deleteReason.trim().length < 3));
  const actions: Array<{ value: TicketBulkAction; label: string }> = [
    { value: 'assign', label: 'มอบหมายผู้รับผิดชอบ' },
    { value: 'unassign', label: 'นำกลับเข้าคิวทีม' },
    { value: 'status', label: 'เปลี่ยนสถานะ' },
    ...(canDelete ? [{ value: 'delete' as const, label: 'ลบรายการที่เลือก' }] : []),
  ];

  const mutation = useMutation({
    mutationFn: async () => {
      if (action === 'delete') {
        if (!canDelete || deleteReason.trim().length < 3 || uniqueIds.length === 0 || uniqueIds.length > 50) {
          throw new Error('กรุณาตรวจสอบรายการและเหตุผลการลบ');
        }
        const result: TicketBulkResult = { succeeded: [], failed: [] };
        setDeleteProgress(0);
        // Reuse single-record deletion so permission checks, soft deletion and
        // audit history remain identical for each selected ticket.
        for (const id of uniqueIds) {
          try {
            await apiFetch(`/api/v1/record-deletions/tickets/${encodeURIComponent(id)}`, {
              method: 'DELETE',
              body: JSON.stringify({ reason: deleteReason.trim() }),
            }, { silent: true });
            result.succeeded.push({ id });
          } catch (reason) {
            result.failed.push({
              id,
              code: reason instanceof ApiError ? reason.code : 'TICKET_DELETE_FAILED',
              message: `${ticketLabels[id] ?? id}: ${reason instanceof ApiError ? reason.message : 'ลบใบงานนี้ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'}`,
            });
          }
          setDeleteProgress(result.succeeded.length + result.failed.length);
        }
        return result;
      }
      return apiFetch<TicketBulkResult>('/api/v1/tickets/bulk', {
        method: 'PATCH',
        body: JSON.stringify({
          ids: uniqueIds,
          note: note.trim() || undefined,
          ...(action === 'status' ? { status } : { assigneeId: action === 'unassign' ? null : assigneeId }),
        }),
      });
    },
    onSuccess: (result) => onDone(result),
    onError: (mutationError) => { setConfirmDelete(false); setError(mutationError instanceof ApiError ? mutationError.message : 'ดำเนินการไม่สำเร็จ'); },
  });

  return (
    <>{!confirmDelete && <BulkActionModal
      count={uniqueIds.length}
      itemLabel="ใบงาน"
      isPending={mutation.isPending}
      error={error}
      onClose={onClose}
      submitDisabled={submitDisabled}
      submitLabel={action === 'delete' ? `ลบ ${uniqueIds.length} ใบงาน` : 'ดำเนินการ'}
      destructive={action === 'delete'}
      onSubmit={() => { if (!submitDisabled) { setError(null); if (action === 'delete') setConfirmDelete(true); else mutation.mutate(); } }}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          {actions.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              disabled={mutation.isPending}
              aria-pressed={action === value}
              onClick={() => { setAction(value); setConfirmDelete(false); setError(null); }}
              className={cn('min-h-[44px] rounded-lg px-3 py-2 text-sm font-semibold', action === value ? value === 'delete' ? 'bg-danger-600 text-white' : 'bg-primary-600 text-white' : value === 'delete' ? 'border border-danger-200 text-danger-700 dark:border-red-800 dark:text-red-300' : 'border border-hairline-control text-ink-secondary dark:border-hairline-control dark:text-ink-muted')}
            >
              {label}
            </button>
          ))}
        </div>

        {uniqueIds.length > 50 && <p role="alert" className="text-sm font-semibold text-red-600">ดำเนินการได้ครั้งละไม่เกิน 50 ใบงาน กรุณาลดจำนวนรายการที่เลือก</p>}

        {action === 'delete' ? (
          <p className="rounded-life border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">ลบ {uniqueIds.length} ใบงานที่เลือกออกจากรายการ โดยยังเก็บประวัติไว้ตรวจสอบ ระบบจะตรวจสิทธิ์และรายงานผลของแต่ละใบงานแยกกัน</p>
        ) : action === 'assign' ? <div className="space-y-2">
          {staffLoading && <p role="status" className="text-sm text-ink-secondary">กำลังโหลดรายชื่อผู้รับผิดชอบ...</p>}
          {Boolean(staffError) && <QueryError title="โหลดรายชื่อผู้รับผิดชอบไม่สำเร็จ" error={staffError} onRetry={onStaffRetry} isRetrying={staffLoading} />}
          <label className="block text-sm">
            <span className="font-semibold text-ink dark:text-ink">ผู้รับผิดชอบ</span>
            <select
              aria-label="ผู้รับผิดชอบ"
              value={assigneeId}
              disabled={staffLoading || Boolean(staffError) || mutation.isPending}
              onChange={(event) => setAssigneeId(event.target.value)}
              className={`${bulkFieldClass} min-h-[44px]`}
            >
              <option value="">— เลือกผู้รับผิดชอบ —</option>
              {staff.map((person) => <option key={person.id} value={person.id}>{person.full_name}</option>)}
            </select>
          </label>
          {!staffLoading && !staffError && staff.length === 0 && <p className="text-sm text-ink-secondary">ยังไม่มีรายชื่อผู้รับผิดชอบให้เลือก</p>}
        </div> : action === 'unassign' ? (
          <p className="rounded-life border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">นำผู้รับผิดชอบออกจาก {ids.length} ใบงานที่เลือก แล้วนำงานกลับเข้าคิวทีม โดยยังคงสถานะงานเดิม</p>
        ) : (
          <label className="block text-sm">
            <span className="font-semibold text-ink dark:text-ink">สถานะใหม่</span>
            <select
              aria-label="สถานะใหม่"
              value={status}
              disabled={mutation.isPending}
              onChange={(event) => setStatus(event.target.value as TicketStatus)}
              className={bulkFieldClass}
            >
              {BULK_STATUSES.map((item) => <option key={item} value={item}>{ticketStatusLabel[item]}</option>)}
            </select>
            <p className="mt-1 text-xs text-ink-secondary">
              การปิดงาน ยกเลิก ส่งต่อ Outsource และยกระดับเป็น Incident ต้องทำทีละใบ เพราะแต่ละใบต้องระบุข้อมูลของตัวเอง
            </p>
          </label>
        )}

        <label className="block text-sm">
          <span className="font-semibold text-ink dark:text-ink">{action === 'delete' ? 'เหตุผลการลบ (จำเป็น)' : 'บันทึกการดำเนินงาน (ไม่บังคับ)'}</span>
          <textarea
            aria-label={action === 'delete' ? 'เหตุผลการลบ' : 'บันทึกการดำเนินงาน'}
            value={action === 'delete' ? deleteReason : note}
            disabled={mutation.isPending}
            onChange={(event) => action === 'delete' ? setDeleteReason(event.target.value) : setNote(event.target.value)}
            minLength={action === 'delete' ? 3 : undefined}
            required={action === 'delete'}
            maxLength={1000}
            rows={3}
            className={bulkTextareaClass}
          />
          {action === 'delete' && <span className="mt-1 block text-xs text-ink-secondary">ระบุเหตุผลอย่างน้อย 3 ตัวอักษร โดยจะบันทึกเหตุผลนี้ให้ทุกใบงานที่ลบ</span>}
        </label>
      </div>
    </BulkActionModal>}
    {confirmDelete && <ConfirmModal
      title={`ยืนยันลบ ${uniqueIds.length} ใบงานที่เลือก`}
      description="ใบงานที่ลบจะถูกนำออกจากรายการ แต่ยังเก็บประวัติไว้ตรวจสอบ"
      tone="danger"
      confirmLabel={`ยืนยันลบ ${uniqueIds.length} ใบงาน`}
      isPending={mutation.isPending}
      confirmDisabled={submitDisabled}
      onClose={() => setConfirmDelete(false)}
      onConfirm={() => { if (!submitDisabled && action === 'delete' && !mutation.isPending) mutation.mutate(); }}
    >
      <p className="break-words text-sm text-ink-secondary">เหตุผล: {deleteReason.trim()}</p>
      {mutation.isPending && <p role="status" className="mt-2 text-sm text-ink-secondary">กำลังลบ {deleteProgress} จาก {uniqueIds.length} ใบงาน</p>}
    </ConfirmModal>}
    </>
  );
}

function requesterName(ticket: TicketListItem): string {
  return ticket.requester?.full_name ?? ticket.requester_name_snapshot ?? ticket.guest_name ?? 'ไม่ระบุ';
}

function requesterDepartment(ticket: TicketListItem): string {
  return ticket.department_name_snapshot ?? ticket.guest_department ?? '—';
}

function sourceLabel(source: string): string {
  if (source === 'line') return 'LINE';
  if (source === 'guest') return 'PUBLIC';
  return 'WEB';
}

interface TicketKpiCounts {
  newTickets: number;
}

async function ticketFilterCount(query: string): Promise<number> {
  const result = await apiFetch<PaginatedResult<TicketListItem>>(`/api/v1/tickets?page=1&pageSize=10&${query}`);
  return result.pagination.totalItems;
}

const ticketSchema = z.object({
  title: z.string().trim().min(1, 'กรุณากรอกหัวข้อปัญหา').max(200, 'หัวข้อต้องไม่เกิน 200 ตัวอักษร'),
  categoryId: z.string().min(1, 'กรุณาเลือกหมวดหมู่'),
  priority: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.enum(['ต่ำ', 'ปานกลาง', 'สูง', 'วิกฤต']).optional(),
  ),
  location: z.string().trim().max(160, 'สถานที่ต้องไม่เกิน 160 ตัวอักษร').optional(),
  requesterPhone: z.string().trim().max(40, 'เบอร์ติดต่อต้องไม่เกิน 40 ตัวอักษร').optional(),
  incidentAt: z.string().min(1, 'กรุณาระบุวันที่และเวลาที่พบปัญหา').refine((value) => !Number.isNaN(new Date(value).getTime()), 'วันเวลาไม่ถูกต้อง'),
  erpModule: z.string().trim().max(120, 'ERP Module ต้องไม่เกิน 120 ตัวอักษร').optional(),
  assetId: z.string().optional(),
  isSecurity: z.boolean().optional(),
  description: z.string().trim().min(1, 'กรุณากรอกรายละเอียด').max(3000, 'รายละเอียดต้องไม่เกิน 3,000 ตัวอักษร'),
});

type TicketForm = z.infer<typeof ticketSchema>;

function currentLocalDateTime(): string {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

const TicketInputs = lazy(() => import('../forms/StructuredFieldPanel').then(m => ({ default: m.StructuredFieldPanel })));
type Intake = { id: string; version: number; name: string; fields: FormFieldDefinition[] };

export function CreateTicketForm({
  categories,
  assets,
  assetsLoading,
  initialAssetId,
  requester,
  onClose,
  onCreated,
}: {
  categories: TicketCategory[];
  assets: AssetOption[];
  assetsLoading: boolean;
  /** เครื่องที่สแกนมาจากหน้างาน — เลือกไว้ให้ล่วงหน้าเพื่อไม่ให้ช่างต้องค้นหาเครื่องซ้ำ */
  initialAssetId?: string;
  requester: { fullName: string; position: string; department: string; phone: string };
  onClose: () => void;
  onCreated?: (ticket: { id: string; ticket_no?: string }) => void;
}) {
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState<string | null>(null);
  const intakeQuery = useQuery({
    queryKey: ['ticket-intake-template'],
    queryFn: () => apiFetch<Intake | null>('/api/v1/tickets/intake-template', {}, { silent: true }),
    staleTime: 0, refetchOnWindowFocus: false, retry: false,
  });
  const intake = intakeQuery.data?.id && Array.isArray(intakeQuery.data.fields) ? intakeQuery.data : null;
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [attachment, setAttachment] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [assetSearch, setAssetSearch] = useState('');
  useEffect(() => {
    if (!attachment?.type.startsWith('image/')) { setPreviewUrl(''); return; }
    const url = URL.createObjectURL(attachment);
    setPreviewUrl(safeImagePreviewUrl(url));
    return () => URL.revokeObjectURL(url);
  }, [attachment]);
  const [createdTicket, setCreatedTicket] = useState<{ id: string } | null>(null);
  const formId = useId();
  const titleRef = useRef<HTMLInputElement | null>(null);
  const {
    register,
    handleSubmit,
    watch,
    formState: { errors, isDirty },
  } = useForm<z.input<typeof ticketSchema>, unknown, TicketForm>({
    resolver: zodResolver(ticketSchema),
    mode: 'onTouched',
    defaultValues: {
      title: '',
      description: '',
      location: '',
      assetId: initialAssetId ?? '',
      categoryId: '',
      isSecurity: false,
      priority: undefined,
      requesterPhone: requester.phone,
      incidentAt: currentLocalDateTime(),
      erpModule: '',
    },
  });

  function ticketBody(values: TicketForm) {
    return JSON.stringify({
      ...values,
      assetId: values.assetId || undefined, priority: values.priority || undefined,
      erpModule: values.erpModule || undefined, incidentAt: new Date(values.incidentAt).toISOString(),
      intake: intake ? { id: intake.id, version: intake.version, values: answers } : undefined,
    });
  }
  const preview = useMutation({
    mutationFn: (values: TicketForm) => fetchDocument<TicketPreview>('/api/v1/tickets/intake-preview', {
      method: 'POST', body: ticketBody(values),
    }, { silent: true }),
    onError: (error) => setServerError(error.message),
  });
  const mutation = useMutation({
    mutationFn: async (values: TicketForm) => {
      if (attachment && attachment.size > 10 * 1024 * 1024) {
        throw new ApiError('FILE_TOO_LARGE', 'ไฟล์ต้องมีขนาดไม่เกิน 10 MB');
      }
      const ticket = createdTicket ?? await apiFetch<{ id: string; ticket_no?: string }>('/api/v1/tickets', {
        method: 'POST',
        body: ticketBody(values),
      }, { silent: true });

      setCreatedTicket(ticket);
      void queryClient.invalidateQueries({ queryKey: ['tickets'] });
      if (attachment) {
        const data = new FormData();
        data.append('file', attachment);
        data.append('module', 'ticket');
        data.append('targetTable', 'tickets');
        data.append('targetId', ticket.id);
        await apiFetch('/api/v1/files', { method: 'POST', body: data }, { silent: true });
      }
      return ticket;
    },
    onSuccess: (ticket) => {
      void queryClient.invalidateQueries({ queryKey: ['tickets'] });
      showToast('success', 'ส่งใบแจ้งซ่อมเรียบร้อยแล้ว สามารถติดตามได้จากรายการแจ้งซ่อม');
      onClose();
      onCreated?.(ticket);
    },
    onError: (error) => setServerError(error instanceof ApiError ? error.message : 'แจ้งซ่อมไม่สำเร็จ'),
  });

  const fieldClass =
    'min-h-11 min-w-0 w-full rounded-xl border border-hairline-control bg-surface px-3 text-sm text-ink outline-none transition placeholder:text-ink-muted focus:border-primary-500 focus:ring-2 focus:ring-primary-100 dark:border-hairline-control dark:bg-surface-page dark:text-ink dark:focus:ring-primary-900/40';
  const labelClass = 'mb-1.5 block text-[13px] font-semibold text-ink-secondary dark:text-ink-muted';

  const titleField = register('title');

  return (
    <FormModal
      title="เปิด Ticket แจ้งซ่อม"
      description="ระบุปัญหาและข้อมูลติดต่อ ช่องที่มี * จำเป็นต้องกรอก"
      size="lg"
      contentPadding="none"
      className="ticket-create-dialog"
      initialFocusRef={titleRef}
      isDirty={isDirty || Object.keys(answers).length > 0 || Boolean(attachment) || Boolean(createdTicket)}
      closeDisabled={mutation.isPending}
      onClose={onClose}
      footer={<>
        <Button type="button" variant="outline" className="min-h-11 flex-1 sm:flex-none" disabled={mutation.isPending} onClick={onClose}>ยกเลิก</Button>
        <Button type="submit" form={formId} className="min-h-11 flex-1 sm:flex-none" disabled={preview.isPending || (!createdTicket && intakeQuery.isFetching)} isLoading={mutation.isPending}>{createdTicket ? 'ลองแนบไฟล์อีกครั้ง' : 'เปิด Ticket'}</Button>
      </>}
    >
      {preview.data && <IntakePreview title="ตัวอย่างก่อนส่ง" data={preview.data} onClose={preview.reset} />}
      <form id={formId} onSubmit={handleSubmit((values) => { setServerError(null); mutation.mutate(values); })} noValidate>
        <div className="space-y-5 p-4 sm:p-6">
          <fieldset data-ui="form-grid" disabled={mutation.isPending || Boolean(createdTicket)} className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
            <legend className="mb-3 text-sm font-bold text-primary-800 dark:text-primary-200">1. ปัญหาที่ต้องการแจ้ง</legend>
            <div className="sm:col-span-2">
              <label htmlFor="tk-title" className={labelClass}>หัวข้อปัญหา <span className="text-red-500">*</span></label>
              <input id="tk-title" className={fieldClass} placeholder="เช่น เครื่องพิมพ์เชื่อมต่อไม่ได้" aria-invalid={Boolean(errors.title)} aria-describedby={errors.title ? 'tk-title-error' : undefined} {...titleField} ref={(element) => { titleField.ref(element); titleRef.current = element; }} />
              {errors.title && <p id="tk-title-error" className="mt-1 text-xs text-red-600">{errors.title.message}</p>}
            </div>
            <div>
              <label htmlFor="tk-category" className={labelClass}>ประเภทงานที่ขอรับบริการ <span className="text-red-500">*</span></label>
              <select id="tk-category" className={fieldClass} aria-invalid={Boolean(errors.categoryId)} aria-describedby={errors.categoryId ? 'tk-category-error' : undefined} {...register('categoryId')}>
                <option value="">-- เลือกประเภทงาน --</option>
                {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
              </select>
              {errors.categoryId && <p id="tk-category-error" className="mt-1 text-xs text-red-600">{errors.categoryId.message}</p>}
            </div>
            <div>
              <label htmlFor="tk-incident-at" className={labelClass}>วันที่และเวลาที่พบปัญหา <span className="text-red-500">*</span></label>
              <input id="tk-incident-at" type="datetime-local" className={fieldClass} aria-invalid={Boolean(errors.incidentAt)} aria-describedby={errors.incidentAt ? 'tk-incident-error' : undefined} {...register('incidentAt')} />
              {errors.incidentAt && <p id="tk-incident-error" className="mt-1 text-xs text-red-600">{errors.incidentAt.message}</p>}
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="tk-description" className={labelClass}>รายละเอียดปัญหา <span className="text-red-500">*</span></label>
              <textarea id="tk-description" rows={3} className={fieldClass + ' min-h-28 resize-y py-3'} placeholder="พบอาการอะไร เกิดขึ้นเมื่อใด และลองแก้ไขอย่างไรแล้วบ้าง" aria-invalid={Boolean(errors.description)} aria-describedby={errors.description ? 'tk-description-error' : undefined} {...register('description')} />
              {errors.description && <p id="tk-description-error" className="mt-1 text-xs text-red-600">{errors.description.message}</p>}
            </div>
          </fieldset>
          <fieldset data-ui="form-grid" disabled={mutation.isPending || Boolean(createdTicket)} className="grid min-w-0 grid-cols-1 gap-4 border-t border-hairline-row pt-4 sm:grid-cols-2 dark:border-hairline">
            <legend className="text-sm font-bold text-primary-800 dark:text-primary-200">2. สถานที่และข้อมูลติดต่อ</legend>
            <section aria-label="ข้อมูลผู้แจ้ง" className="rounded-xl bg-surface-header p-3 text-sm sm:col-span-2 dark:bg-surface-page/50">
              <p className="font-semibold text-ink dark:text-ink">ผู้แจ้ง: <span>{requester.fullName || '—'}</span></p>
              <p className="mt-1 text-xs text-ink-secondary"><span>{requester.position || '—'}</span> · <span>{requester.department || '—'}</span></p>
            </section>
            <div>
              <label htmlFor="tk-location" className={labelClass}>สถานที่ตั้งเครื่อง</label>
              <input id="tk-location" maxLength={160} className={fieldClass} placeholder="เช่น อาคาร A ชั้น 2 ห้องบัญชี" {...register('location')} />
              {errors.location && <p className="mt-1 text-xs text-red-600">{errors.location.message}</p>}
            </div>
            <div>
              <label htmlFor="tk-phone" className={labelClass}>เบอร์โทรศัพท์</label>
              <input id="tk-phone" type="tel" inputMode="tel" maxLength={40} className={fieldClass} {...register('requesterPhone')} />
              {errors.requesterPhone && <p className="mt-1 text-xs text-red-600">{errors.requesterPhone.message}</p>}
            </div>
          </fieldset>
          <fieldset data-ui="form-grid" disabled={mutation.isPending || Boolean(createdTicket)} className="grid min-w-0 grid-cols-1 gap-4 border-t border-hairline-row pt-4 sm:grid-cols-2 dark:border-hairline">
            <legend className="text-sm font-bold text-primary-800 dark:text-primary-200">3. ข้อมูลเพิ่มเติม (ถ้ามี)</legend>
            <div>
              <label htmlFor="tk-priority" className={labelClass}>ระดับความรุนแรง</label>
              <select id="tk-priority" className={fieldClass} {...register('priority', { setValueAs: (value: string) => value || undefined })}>
                <option value="">ให้ระบบกำหนดตามประเภทงาน</option>
                {TICKET_PRIORITIES.map((priority) => <option key={priority} value={priority}>{priority} — {({ ต่ำ: 'ยังทำงานต่อได้', ปานกลาง: 'ทำงานได้บางส่วน', สูง: 'งานหลักหยุดชะงัก', วิกฤต: 'ทั้งแผนกหรือระบบหลักใช้งานไม่ได้' })[priority]}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="tk-asset" className={labelClass}>ผูกกับ Asset (ถ้ามี)</label>
              <input aria-label="ค้นหาอุปกรณ์" type="search" value={assetSearch} onChange={(event) => setAssetSearch(event.target.value)} className={`${fieldClass} mb-2`} placeholder="ค้นหารหัสหรือชื่ออุปกรณ์" />
              <select id="tk-asset" className={fieldClass} disabled={assetsLoading} {...register('assetId')}>
                <option value="">{assetsLoading ? 'กำลังโหลด...' : '-- ไม่ระบุอุปกรณ์ --'}</option>
                {assets.filter((asset) => asset.id === watch('assetId') || `${asset.asset_code} ${asset.name}`.toLowerCase().includes(assetSearch.toLowerCase())).map((asset) => <option key={asset.id} value={asset.id}>{asset.asset_code} — {asset.name}</option>)}
              </select>
            </div>
            {/ERP/i.test(categories.find((category) => category.id === watch('categoryId'))?.name ?? '') && <div>
              <label htmlFor="tk-erp-module" className={labelClass}>ERP Module (ถ้ามี)</label>
              <input id="tk-erp-module" className={fieldClass} placeholder="เช่น Finance, Inventory" {...register('erpModule')} />
              {errors.erpModule && <p className="mt-1 text-xs text-red-600">{errors.erpModule.message}</p>}
            </div>}
            <label className="flex min-h-11 cursor-pointer items-center gap-2 self-end text-sm text-ink dark:text-ink">
              <input type="checkbox" className="h-4 w-4 rounded border-hairline-control text-primary-600 focus:ring-primary-500" {...register('isSecurity')} />สงสัยภัยคุกคาม
            </label>
          </fieldset>
          <div>
            <label htmlFor="tk-attachment" className={labelClass}>แนบหลักฐาน/ภาพหน้าจอ</label>
            <input id="tk-attachment" type="file" disabled={mutation.isPending} accept="image/jpeg,image/png,image/gif,image/webp,application/pdf,.doc,.docx,.xls,.xlsx,.txt" onChange={(event) => setAttachment(event.target.files?.[0] ?? null)} className="block min-h-11 w-full min-w-0 cursor-pointer rounded-xl border border-hairline-control bg-surface text-sm text-ink-secondary file:mr-3 file:min-h-11 file:border-0 file:border-r file:border-hairline-control file:bg-surface-header file:px-3 dark:border-hairline-control dark:bg-surface-page dark:text-ink-muted dark:file:border-hairline-control dark:file:bg-slate-800 dark:file:text-ink-muted" />
            <p className="mt-1 text-xs text-ink-secondary">รองรับรูปภาพ เอกสาร และ PDF ขนาดไม่เกิน 10 MB</p>
            {previewUrl && <img src={previewUrl} alt="ตัวอย่างหลักฐานก่อนส่ง" className="mt-3 max-h-48 max-w-full rounded-lg object-contain" />}
            {attachment && <p className="mt-1 break-words text-xs text-ink-secondary">{attachment.name} · {(attachment.size / 1024 / 1024).toFixed(2)} MB</p>}
          </div>
          {intake && !createdTicket && <section className="space-y-3">
            {intake.fields.length > 0 && <Suspense fallback={<p role="status">กำลังโหลดช่องข้อมูล…</p>}>
              <TicketInputs schema={intake.fields} values={answers} onChange={setAnswers} readOnly={mutation.isPending} />
            </Suspense>}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-hairline p-4">
              <div className="min-w-0"><p className="break-words text-sm font-semibold">{intake.name} · รุ่น {intake.version}</p>
                <p className="text-xs text-ink-secondary">เลข Ticket และไฟล์แนบจะเพิ่มหลังส่ง</p></div>
              <Button type="button" variant="outline" isLoading={preview.isPending} disabled={mutation.isPending}
                onClick={handleSubmit(values => { setServerError(null); preview.mutate(values); })}>ดูตัวอย่างก่อนส่ง</Button>
            </div>
          </section>}
          {intakeQuery.isError && <p role="alert" className="text-sm text-red-700">โหลดแบบฟอร์มที่เผยแพร่ไม่สำเร็จ</p>}
          {(intakeQuery.isError || serverError) && !createdTicket && <Button type="button" variant="outline"
            onClick={() => { setServerError(null); void intakeQuery.refetch(); }}>โหลดแบบฟอร์มอีกครั้ง</Button>}
          {serverError && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">{createdTicket ? 'สร้างใบแจ้งซ่อมแล้ว แต่แนบไฟล์ไม่สำเร็จ กดลองแนบไฟล์อีกครั้งโดยไม่สร้างใบงานซ้ำ หรือยกเลิกเพื่อกลับไปรายการ' : serverError}</div>}
        </div>
      </form>
    </FormModal>
  );
}

export function TicketsPage() {
  const { me, hasPermission, hasRole } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [createdResult, setCreatedResult] = useState<{ id: string; ticket_no?: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const [searchParams, setSearchParams] = useSearchParams();
  /**
   * ลิงก์จากจอสแกนหน้างาน (/field/scan) เปิดฟอร์มแจ้งซ่อมพร้อมผูกเครื่องที่สแกนไว้แล้ว
   * ใช้ฟอร์มเดียวกับปุ่ม "เปิด Ticket" ปกติ ไม่ทำฟอร์มแยกให้ตรรกะ SLA/หมวดหมู่แตกกันสองทาง
   */
  const newForAssetId = searchParams.get('newForAsset') ?? '';
  const quickCreate = searchParams.get('create') === '1';
  const canCreateTicket = hasPermission('ticket.create');
  useEffect(() => {
    if ((newForAssetId || quickCreate) && canCreateTicket) setShowCreate(true);
  }, [newForAssetId, quickCreate, canCreateTicket]);
  const closeCreate = useCallback(() => {
    setShowCreate(false);
    if (!newForAssetId && !quickCreate) return;
    // ล้าง param ทิ้ง ไม่งั้นการรีเฟรชหน้าจะเด้งฟอร์มขึ้นมาใหม่ทุกครั้ง
    const next = new URLSearchParams(searchParams);
    next.delete('newForAsset');
    next.delete('create');
    setSearchParams(next, { replace: true });
  }, [newForAssetId, quickCreate, searchParams, setSearchParams]);
  const ticketNavigationState = { ticketReturnTo: `/tickets${searchParams.size ? `?${searchParams}` : ''}` };
  // รายการที่เลือกอยู่นอก URL เพราะเป็นสิ่งที่ทำแล้วจบ ไม่ใช่สถานะที่ควรแชร์ผ่านลิงก์
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showBulk, setShowBulk] = useState(false);
  const [bulkResult, setBulkResult] = useState<TicketBulkResult | null>(null);
  // สถานะของตารางอยู่ใน URL ทั้งหมด — refresh แล้วไม่หาย ส่งลิงก์ให้คนอื่นได้หน้าเดียวกัน
  const table = useTableParams<'status' | 'categoryId' | 'priority' | 'search' | 'mine' | 'queue' | 'assigneeId' | 'scope'>({
    filters: ['status', 'categoryId', 'priority', 'search', 'mine', 'queue', 'assigneeId', 'scope'],
  });
  const { page, pageSize, sort } = table;
  // ค่าเริ่มต้นคือใบงานล่าสุดขึ้นก่อน เหมือนตารางทุกโมดูล — เรียงตามกำหนด SLA ได้จากหัวคอลัมน์
  const effectiveSort = sort ?? { key: 'created_at', order: 'desc' as const };
  const { status, categoryId, priority, search: searchInput, queue } = table.filters;
  const canManageTicket = hasPermission('ticket.update') || hasPermission('ticket.assign') || hasPermission('ticket.close') || hasPermission('ticket.triage');
  // ผู้ดูแลเริ่มจากภาพรวม ส่วนผู้รับผิดชอบงานและผู้แจ้งยังเริ่มจากงานของตนเอง
  // ใช้ค่าเดียวกันตั้งแต่ request แรก และไม่แทนที่ตัวกรองจากลิงก์ที่ผู้ใช้เปิดมา
  const defaultScope = hasRole('it_admin') || hasRole('super_admin') ? 'all' : canManageTicket ? 'assigned' : 'reported';
  const mineOnly = table.filters.mine === 'true' || (!searchParams.size && defaultScope === 'reported');
  const assignedId = table.filters.assigneeId || (!searchParams.size && defaultScope === 'assigned' ? me?.profile.id ?? '' : '');
  const search = useDebouncedValue(searchInput.trim(), 350);
  const canCloseTicket = hasPermission('ticket.close');
  const setTicketFilters = table.setFilters;
  useEffect(() => {
    if (searchParams.size || !me?.profile.id) return;
    setTicketFilters({
      scope: defaultScope,
      mine: defaultScope === 'reported' ? 'true' : '',
      assigneeId: defaultScope === 'assigned' ? me.profile.id : '',
    }, { replace: true });
  }, [searchParams.size, me?.profile.id, defaultScope, setTicketFilters]);

  /**
   * แก้ไขและยกเลิกจากหน้ารายการ ใช้ปลายทางเดียวกับหน้ารายละเอียด จึงผ่านกฎการเปลี่ยนสถานะ
   * และการตรวจสิทธิ์ชุดเดียวกันทั้งหมด — ฝั่งเซิร์ฟเวอร์เป็นผู้ตัดสินเสมอ ปุ่มที่ซ่อนเป็นเรื่องของสายตา
   */
  const updateTicket = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      apiFetch(`/api/v1/tickets/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['tickets'] });
    },
  });

  const categoriesQuery = useQuery({
    queryKey: ['admin', 'ticket-categories'],
    queryFn: () => apiFetch<TicketCategory[]>('/api/v1/ticket-categories'),
  });

  const assetOptionsQuery = useQuery({
    queryKey: ['assets', 'options'],
    queryFn: () => apiFetch<AssetOption[]>('/api/v1/assets/options'),
    enabled: showCreate && hasPermission('asset.view'),
  });

  const departmentsQuery = useQuery({
    queryKey: ['admin', 'departments'],
    queryFn: () => apiFetch<Department[]>('/api/v1/departments'),
    enabled: showCreate,
  });

  const positionsQuery = useQuery({
    queryKey: ['admin', 'positions'],
    queryFn: () => apiFetch<Position[]>('/api/v1/positions'),
    enabled: showCreate,
  });

  // query string ตัวเดียวกันทั้งรายการบนหน้าจอและไฟล์ที่ส่งออก (ฝั่ง api มองข้าม page/pageSize
  // ตอนส่งออก) — ถ้าประกอบแยกกัน ไฟล์จะมีข้อมูลไม่ตรงกับที่ผู้ใช้เห็นโดยไม่มีใครสังเกต
  const ticketListParams = (() => {
    const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
    params.set('sort', effectiveSort.key);
    params.set('order', effectiveSort.order);
    if (status) params.set('status', status);
    if (categoryId) params.set('categoryId', categoryId);
    if (priority) params.set('priority', priority);
    if (search) params.set('search', search);
    if (mineOnly) params.set('mine', 'true');
    if (assignedId) params.set('assigneeId', assignedId);
    if (queue) params.set('queue', queue);
    return params.toString();
  })();

  const ticketsQuery = useQuery({
    queryKey: ['tickets', ticketListParams],
    queryFn: () => apiFetch<PaginatedResult<TicketListItem>>(`/api/v1/tickets?${ticketListParams}`),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });

  const kpiQuery = useQuery({
    queryKey: ['tickets', 'filter-counts', me?.profile.id],
    queryFn: async (): Promise<TicketKpiCounts> => {
      return { newTickets: await ticketFilterCount('status=' + encodeURIComponent('ใหม่')) };
    },
    staleTime: 60_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });

  const queueQuery = useQuery({
    queryKey: ['tickets', 'queue-summary'],
    queryFn: () => apiFetch<TicketQueueSummary>('/api/v1/tickets/queue-summary'),
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });

  const staffQuery = useQuery({
    queryKey: ['tickets', 'assignable-staff'],
    queryFn: () => apiFetch<AssignableStaff[]>('/api/v1/tickets/assignable-staff'),
    enabled: showBulk,
  });

  const refreshing = ticketsQuery.isFetching || kpiQuery.isFetching || queueQuery.isFetching;
  const refreshTickets = () => Promise.allSettled([ticketsQuery.refetch(), kpiQuery.refetch(), queueQuery.refetch()]);
  const refreshedAt = Math.min(ticketsQuery.dataUpdatedAt || Infinity, kpiQuery.dataUpdatedAt || Infinity, queueQuery.dataUpdatedAt || Infinity);
  const correctingPage = Boolean(ticketsQuery.data && page > Math.max(1, ticketsQuery.data.pagination.totalPages));
  useEffect(() => {
    const data = ticketsQuery.data;
    if (!data || ticketsQuery.isFetching || ticketsQuery.isError) return;
    const lastPage = Math.max(1, data.pagination.totalPages);
    if (page <= lastPage) return;
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      if (lastPage === 1) next.delete('page'); else next.set('page', String(lastPage));
      return next;
    }, { replace: true });
  }, [page, ticketsQuery.data, ticketsQuery.isFetching, ticketsQuery.isError, setSearchParams]);
  // Keep cross-page selection, but never carry hidden selections into a different work scope/filter.
  useEffect(() => { setSelectedIds([]); setBulkResult(null); }, [status, categoryId, priority, searchInput, queue, mineOnly, assignedId]);

  function resetFilters() {
    table.setFilters({ status: '', categoryId: '', priority: '', search: '', mine: '', queue: '', assigneeId: '', scope: 'all' });
  }

  const totalItems = ticketsQuery.data?.pagination.totalItems ?? 0;
  const activeFilterCount = [status, categoryId, priority, searchInput, mineOnly ? 'true' : '', assignedId, queue].filter(Boolean).length;

  function selectWorkScope(scope: string) {
    table.setFilters({ status: '', priority: '', categoryId: '', search: '', queue: '', mine: scope === 'reported' ? 'true' : '', assigneeId: scope === 'assigned' ? me?.profile.id ?? '' : '', scope });
  }

  function selectGlobalQueue(filters: { status?: string; queue?: string }) {
    table.setFilters({ status: '', priority: '', categoryId: '', search: '', queue: '', mine: '', assigneeId: '', scope: 'all', ...filters });
  }

  return (
    <div className="ticket-workspace flex min-w-0 flex-col gap-5">
      <PageHeader
        eyebrow="บริการและกระบวนการ IT / Ticket"
        title="แจ้งซ่อม / Help Desk"
        description="รับเรื่อง จัดคิว ติดตาม SLA และสื่อสารความคืบหน้าในหน้าจอเดียว"
        leading={<TicketIcon className="h-5 w-5" />}
        secondaryActions={<>
          <Button variant="outline" size="sm" disabled={refreshing} onClick={() => { setNow(Date.now()); void refreshTickets(); }} aria-label="รีเฟรช Ticket">
            <RefreshCw className={cn('h-4 w-4', refreshing && 'animate-spin')} aria-hidden="true" />รีเฟรช
          </Button>
          <RequirePermission permission="report.view">
            <Button variant="outline" size="sm" onClick={() => navigate('/reports')}>
              <BarChart3 className="h-4 w-4" aria-hidden="true" /> วิเคราะห์ผล
            </Button>
          </RequirePermission>
          <RequirePermission permission="ticket_category.manage">
            <Button variant="outline" size="sm" onClick={() => navigate('/admin/master-data')}>
              <Tags className="h-4 w-4" aria-hidden="true" /> จัดการหมวดหมู่
            </Button>
          </RequirePermission>
        </>}
        primaryAction={
          <RequirePermission permission="ticket.create">
            <Button size="sm" onClick={() => setShowCreate(true)}>
              <Plus className="h-4 w-4" aria-hidden="true" /> แจ้งซ่อมใหม่
            </Button>
          </RequirePermission>
        }
      />

      {showBulk && (
        <BulkTicketPanel
          ids={selectedIds}
          staff={staffQuery.data ?? []}
          staffLoading={staffQuery.isPending || staffQuery.isFetching}
          staffError={staffQuery.error}
          canDelete={canCloseTicket}
          ticketLabels={Object.fromEntries((ticketsQuery.data?.items ?? []).map((ticket) => [ticket.id, ticket.ticket_no]))}
          onStaffRetry={() => void staffQuery.refetch()}
          onClose={() => setShowBulk(false)}
          onDone={(result) => {
            setShowBulk(false);
            setBulkResult(result);
            // เอาเฉพาะใบที่ทำไม่สำเร็จไว้ให้เลือกต่อ ผู้ใช้จะได้ลองแก้เฉพาะที่เหลือ
            setSelectedIds(result.failed.map((item) => item.id));
            void queryClient.invalidateQueries();
          }}
        />
      )}

      {bulkResult && <BulkResultSummary result={bulkResult} itemLabel="ใบงาน" onDismiss={() => setBulkResult(null)} />}

      {showCreate && !categoriesQuery.data && (
        <Modal title="เปิด Ticket แจ้งซ่อม" onClose={closeCreate} contentPadding="default">
          {categoriesQuery.isError
            ? <QueryError title="โหลดประเภทงานไม่สำเร็จ" error={categoriesQuery.error} onRetry={() => void categoriesQuery.refetch()} isRetrying={categoriesQuery.isFetching} />
            : <LoadingState label="กำลังเตรียมแบบฟอร์มแจ้งซ่อม..." />}
        </Modal>
      )}

      {showCreate && categoriesQuery.data && (
        <CreateTicketForm
          categories={categoriesQuery.data}
          assets={assetOptionsQuery.data ?? []}
          assetsLoading={assetOptionsQuery.isLoading}
          initialAssetId={newForAssetId || undefined}
          requester={{
            fullName: me?.profile.full_name ?? '',
            phone: me?.profile.phone ?? '',
            department: departmentsQuery.data?.find((item) => item.id === me?.profile.department_id)?.name_th ?? '',
            position: positionsQuery.data?.find((item) => item.id === me?.profile.position_id)?.name_th ?? '',
          }}
          onClose={closeCreate}
          onCreated={(ticket) => setCreatedResult(ticket)}
        />
      )}

      {createdResult && <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"><p>แจ้งซ่อมสำเร็จ {createdResult.ticket_no ?? ''}</p><Link className="inline-flex min-h-11 items-center font-semibold underline" to={`/tickets/${createdResult.id}`} state={ticketNavigationState}>ติดตามรายการนี้</Link></div>}

      <div className="flex flex-wrap gap-2" aria-label="เลือกขอบเขตงาน">
        {[['reported', 'รายการที่ฉันแจ้ง'], ...(canManageTicket ? [['assigned', 'งานที่ฉันรับผิดชอบ']] : []), ['all', 'รายการทั้งหมด']].map(([key, label]) => <Button key={key} variant={(key === 'reported' ? mineOnly : key === 'assigned' ? Boolean(assignedId) : !mineOnly && !assignedId) ? 'primary' : 'outline'} onClick={() => selectWorkScope(key)}>{label}</Button>)}
      </div>
      <KpiStrip label="เลือกคิวงาน" items={[
        { key: 'new', label: 'รอรับเรื่อง', value: kpiQuery.data?.newTickets ?? '—', note: 'รอทีม IT รับเรื่อง', icon: <TicketIcon className="h-5 w-5" />, active: status === 'ใหม่', onClick: () => selectGlobalQueue({ status: status === 'ใหม่' ? '' : 'ใหม่' }) },
        { key: 'overdue', label: 'เกิน SLA', value: queueQuery.data?.overdue ?? '—', tone: 'danger', note: 'ไม่นับงานที่พัก SLA', icon: <AlertTriangle className="h-5 w-5" />, active: queue === 'overdue', onClick: () => selectGlobalQueue({ queue: queue === 'overdue' ? '' : 'overdue' }) },
        { key: 'follow-up', label: 'รอติดตาม', value: queueQuery.data?.waitingFollowUp ?? '—', tone: 'amber', note: 'ถึงวันนัดติดตามแล้ว', icon: <Clock3 className="h-5 w-5" />, active: queue === 'waiting_follow_up', onClick: () => selectGlobalQueue({ queue: queue === 'waiting_follow_up' ? '' : 'waiting_follow_up' }) },
        { key: 'acceptance', label: 'รอตรวจรับ', value: queueQuery.data?.awaitingAcceptance ?? '—', tone: 'teal', note: 'รอผู้แจ้งยืนยันผลซ่อม', icon: <Star className="h-5 w-5" />, active: queue === 'awaiting_acceptance', onClick: () => selectGlobalQueue({ queue: queue === 'awaiting_acceptance' ? '' : 'awaiting_acceptance' }) },
      ]} />
      <p className="-mt-3 text-xs text-ink-secondary">ยอดสรุปตามสิทธิ์ที่เข้าถึงได้ · ขอบเขตและตัวกรองด้านล่างใช้กับรายการงาน</p>
      <p className="-mt-3 text-xs text-ink-secondary">รีเฟรชคิวทุก 60 วินาที · {Number.isFinite(refreshedAt) ? `อัปเดตล่าสุด ${formatThaiDate(refreshedAt, 'd MMM yyyy HH:mm:ss')} (เวลาไทย)` : 'กำลังโหลดข้อมูลคิวงาน'}</p>
      {(kpiQuery.isError || queueQuery.isError) && <QueryError title="โหลดสรุปคิวงานไม่สำเร็จ" error={kpiQuery.error ?? queueQuery.error} onRetry={() => void refreshTickets()} isRetrying={refreshing} />}

      <section className="space-y-3" aria-label="รายการ Ticket">
        <FilterBar
          searchValue={searchInput}
          onSearchChange={(value) => table.setFilter('search', value, { replace: true })}
          onSubmit={() => table.setPage(1)}
          searchPlaceholder="ค้นหาเลขที่ เรื่อง ผู้แจ้ง..."
          filters={<>
            <select aria-label="กรองตามคิวงาน" value={queue} onChange={(event) => table.setFilters({ queue: event.target.value, status: '' })} className={filterControlClass}>
              <option value="">คิว: ทั้งหมด</option><option value="unassigned">ยังไม่มีผู้รับผิดชอบ</option><option value="near_sla">ใกล้เกิน SLA</option><option value="overdue">เกิน SLA</option><option value="waiting_follow_up">รอติดตาม</option><option value="awaiting_acceptance">รอตรวจรับ</option><option value="paused">พัก SLA</option>
            </select>
            <select
              aria-label="กรองตามสถานะ"
              value={status}
              onChange={(event) => table.setFilter('status', event.target.value)}
              className={`${filterControlClass} flex-1 xl:max-w-48`}
            >
              <option value="">สถานะ: ทั้งหมด</option>
              {TICKET_STATUSES.map((item) => <option key={item} value={item}>{ticketStatusLabel[item]}</option>)}
            </select>
            <select
              aria-label="กรองตามประเภทปัญหา"
              value={categoryId}
              onChange={(event) => table.setFilter('categoryId', event.target.value)}
              className={`${filterControlClass} flex-1 xl:max-w-48`}
            >
              <option value="">ประเภท: ทั้งหมด</option>
              {(categoriesQuery.data ?? []).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
            </select>
            <select
              aria-label="กรองตามความเร่งด่วน"
              value={priority}
              onChange={(event) => table.setFilter('priority', event.target.value)}
              className={`${filterControlClass} flex-1 xl:max-w-48`}
            >
              <option value="">ความเร่งด่วน: ทั้งหมด</option>
              {TICKET_PRIORITIES.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </>}
          onClear={resetFilters}
          activeFilterCount={activeFilterCount}
          resultCount={totalItems}
          itemLabel="Ticket"
          actions={
            <ExportAllButton
              disabled={!ticketsQuery.data?.items.length}
              url={`/api/v1/tickets/export?${ticketListParams}`}
              label="ส่งออกผลที่กรอง"
            />
          }
        />

        {ticketsQuery.isLoading && <div data-ui="card" className="rounded-card border border-hairline bg-surface shadow-card dark:border-hairline dark:bg-surface"><LoadingState label="กำลังโหลดรายการ Ticket..." /></div>}

        {ticketsQuery.isError && (
          <div data-ui="card" className="rounded-card border border-hairline bg-surface shadow-card dark:border-hairline dark:bg-surface">
            <QueryError
              title="โหลดรายการ Ticket ไม่สำเร็จ"
              error={ticketsQuery.error}
              onRetry={() => void ticketsQuery.refetch()}
              isRetrying={ticketsQuery.isFetching}
            />
          </div>
        )}

        {correctingPage && !ticketsQuery.isError && <LoadingState label="กำลังเปิดหน้าที่มีรายการ..." />}
        {ticketsQuery.data && !correctingPage && ticketsQuery.data.items.length === 0 && (
          <div data-ui="card" className="rounded-card border border-hairline bg-surface shadow-card dark:border-hairline dark:bg-surface">
            <EmptyState
              icon={<TicketIcon className="h-10 w-10" aria-hidden="true" />}
              title="ไม่พบรายการแจ้งซ่อม"
              description={activeFilterCount > 0 ? 'ไม่มี Ticket ที่ตรงกับคำค้นหาและตัวกรองปัจจุบัน' : 'เมื่อมีการเปิด Ticket รายการใหม่จะแสดงที่นี่'}
              action={activeFilterCount > 0 ? <Button variant="outline" onClick={resetFilters}>ล้างตัวกรองทั้งหมด</Button> : canCreateTicket ? <Button onClick={() => setShowCreate(true)}>แจ้งซ่อมใหม่</Button> : null}
            />
          </div>
        )}

        <div className="min-w-0">
        {ticketsQuery.data && ticketsQuery.data.items.length > 0 && (
              <DataTable
                mode="server"
                tableId="tickets"
                sort={effectiveSort}
                onSortChange={table.setSort}
                rowNumberStart={(page - 1) * pageSize + 1}
                cardOnMobile
                itemLabel="ใบงาน"
                currentPageExport={false}
                selectable={canManageTicket}
                selectedIds={selectedIds}
                onSelectionChange={setSelectedIds}
                selectionActions={<Button type="button" size="sm" onClick={() => setShowBulk(true)}>ดำเนินการกับที่เลือก</Button>}
                containerClassName="ticket-list-container rounded-card"
                className="ticket-list-table min-w-[920px] w-full text-left"
              >
                <thead className="bg-surface-header text-xs font-semibold text-ink-secondary dark:bg-surface-page/70 dark:text-ink-muted">
                  <tr>
                    <th className="ticket-number-cell px-3 py-3" data-sort-key="ticket_no">เลขที่</th>
                    <th className="ticket-title-cell px-3 py-3" data-sort-key="title">เรื่อง</th>
                    <th className="ticket-status-cell px-3 py-3" data-sort-key="due_at" data-sort-label="เรียงตามวันครบกำหนด SLA">สถานะ/SLA</th>
                    <th className="ticket-person-cell px-3 py-3">ผู้แจ้ง</th>
                    <th className="ticket-person-cell px-3 py-3">ผู้รับผิดชอบ / Outsource</th>
                    <th className="ticket-actions-cell px-3 py-3 text-left">ดำเนินการ</th>
                  </tr>
                </thead>
                <tbody>
                  {ticketsQuery.data.items.map((ticket) => (
                    <tr
                      key={ticket.id}
                      data-row-id={ticket.id}
                      className={cn(
                        'ticket-list-row align-top',
                        priorityRowClass[ticket.priority],
                      )}
                    >
                      <td className="ticket-number-cell px-3 py-3" data-label="เลขที่">
                        <p className="whitespace-nowrap font-mono text-xs text-ink dark:text-ink">{ticket.ticket_no}</p>
                        <div className="mt-1"><Badge variant={priorityTone[ticket.priority]}>{ticket.priority}</Badge></div>
                      </td>
                      <td className="ticket-title-cell px-3 py-3" data-label="เรื่อง">
                        <Link to={`/tickets/${ticket.id}`} state={ticketNavigationState} className="font-semibold text-ink hover:text-primary-700 hover:underline dark:text-ink dark:hover:text-primary-300">
                          {ticket.title}
                        </Link>
                        {ticket.is_security && <AlertTriangle className="ml-1 inline h-3.5 w-3.5 text-red-500" aria-label="Security" />}
                        <p className="mt-1 truncate text-xs text-ink-secondary dark:text-ink-muted">{ticket.ticket_categories?.name ?? 'ไม่ระบุประเภท'}</p>
                      </td>
                      <td className="ticket-status-cell px-3 py-3" data-label="สถานะ/SLA">
                        <StatusBadge display={{ label: ticketStatusLabel[ticket.status], tone: ticketStatusTone[ticket.status] }} />
                        <div className="mt-1"><SlaBadge display={ticketSlaBadge(ticket.due_at, ticket.status, new Date(now), ticket.is_sla_paused || ticket.sla_state === 'paused')} fallback={ticket.due_at ? `ครบกำหนด ${formatThaiDate(ticket.due_at, 'd/MM/yyyy HH:mm')}` : 'ไม่กำหนด SLA'} /></div>
                      </td>
                      <td className="ticket-person-cell px-3 py-3" data-label="ผู้แจ้ง">
                        <p className="font-medium text-ink dark:text-ink">{requesterName(ticket)}{ticket.requester_id === me?.profile.id ? ' (ของฉัน)' : ''}</p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-ink-secondary dark:text-ink-muted">
                          {requesterDepartment(ticket) !== '—' && <span>{requesterDepartment(ticket)}</span>}
                          <Badge variant="secondary">{sourceLabel(ticket.source_channel)}</Badge>
                        </div>
                      </td>
                      <td className="ticket-person-cell px-3 py-3 text-ink-secondary dark:text-ink-muted" data-label="ผู้รับผิดชอบ / Outsource">
                        <p>{ticket.assignee?.full_name ?? ticket.assignee_name_snapshot ?? 'ยังไม่ได้มอบหมาย'}</p>
                        <p className="mt-1 text-xs text-ink-muted">{ticket.outsource_name ? `Outsource: ${ticket.outsource_name}` : 'ทีมภายใน'}</p>
                      </td>
                      <td className="ticket-actions-cell px-3 py-3 text-left">
                        <div className="ticket-row-actions flex items-center gap-2">
                          <Link to={`/tickets/${ticket.id}`} state={ticketNavigationState} className="inline-flex min-h-11 items-center whitespace-nowrap rounded-lg border border-[var(--color-border-strong)] px-3 text-sm font-semibold text-[var(--color-action)]">เปิดรายละเอียด</Link>
                        <RowActionsPopover
                          recordLabel={ticket.ticket_no}
                          actions={[
                            { kind: 'view', to: `/tickets/${ticket.id}`, state: ticketNavigationState, label: 'รายละเอียด' },
                            { kind: 'custom', icon: FileText, to: `/tickets/${ticket.id}/form`, state: ticketNavigationState, label: 'ดูแบบฟอร์ม' },
                            {
                              kind: 'edit',
                              label: 'ดำเนินการ',
                              hidden: !canManageTicket || ticket.status === 'เสร็จสิ้น' || LOCKED_TICKET_STATUSES.includes(ticket.status),
                              to: `/tickets/${ticket.id}?action=edit#ticket-work-panel`,
                              state: ticketNavigationState,
                            },
                            {
                              kind: 'cancel',
                              hidden: !canCloseTicket || ticket.status === 'เสร็จสิ้น' || LOCKED_TICKET_STATUSES.includes(ticket.status),
                              isPending: updateTicket.isPending,
                              reasonLabel: 'เหตุผลที่ยกเลิก',
                              reasonPlaceholder: 'เช่น ผู้แจ้งแก้ไขเองได้แล้ว / แจ้งซ้ำกับใบอื่น',
                              confirmDescription: 'Ticket จะถูกยกเลิกแต่ยังอยู่ในระบบพร้อมเหตุผล เพื่อให้ตรวจสอบย้อนหลังและออกรายงานได้ครบ',
                              onConfirm: (reason) => updateTicket.mutate({ id: ticket.id, body: { status: 'ยกเลิก', note: reason } }),
                            },
                            {
                              kind: 'delete',
                              permission: 'ticket.close',
                              deleteEndpoint: `/api/v1/record-deletions/tickets/${ticket.id}`,
                              confirmDescription: 'Ticket จะถูกนำออกจากรายการใช้งาน แต่ยังเก็บข้อมูลไว้ในฐานข้อมูลเพื่อการตรวจสอบย้อนหลัง',
                            },
                          ]}
                        />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
        )}
        </div>

        {ticketsQuery.data && (
          <div className="mt-4 rounded-card border border-hairline bg-surface px-4 pb-4 shadow-card">
            <TablePagination page={ticketsQuery.data.pagination.page} pageSize={pageSize} totalItems={totalItems} totalPages={ticketsQuery.data.pagination.totalPages} onPageChange={table.setPage} onPageSizeChange={table.setPageSize} />
          </div>
        )}
      </section>
    </div>
  );
}
