import { DetailLink as Link } from '../../components/ui/DetailLink';
import { serviceRequestFormSchema } from '@itlife/shared';
import { getListReturnTo } from '../../components/shell/listNavigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Clock3, DollarSign, ExternalLink, Loader2, Paperclip, PauseCircle, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useParams, useLocation } from 'react-router-dom';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import { PageTitle } from '../../components/ui/PageTitle';
import { QueryError } from '../../components/ui/QueryError';
import { ApiError, apiFetch } from '../../services/apiClient';
import { useAuth } from '../../stores/authContext';
import type { AssignableStaff } from '../../types/tickets';
import type { ServiceRequestDetail, ServiceRequestPermissions, ServiceRequestStatus, ServiceRequestTaskStatus } from '../../types/serviceRequests';
import { formatThaiDate } from '../../utils/date';
import { requestPriorityTone, requestStatusTone } from './serviceRequestDisplay';

const REQUEST_STATUSES: ServiceRequestStatus[] = [
  'รอมอบหมาย',
  'กำลังดำเนินการ',
  'รอผู้ใช้งาน',
  'รอผู้ให้บริการ',
  'รอยืนยันผล',
  'ปิดงาน',
];

function AutomationStatus({ requestId }: { requestId: string }) {
  const client = useQueryClient();
  const { hasPermission } = useAuth();
  const query = useQuery({
    queryKey: ['service-requests', requestId, 'automation'],
    queryFn: () => apiFetch<{ status: string; attempt_count: number; next_attempt_at: string | null; last_reason: string | null } | null>(`/api/v1/service-requests/${requestId}/automation`),
    refetchInterval: 30_000,
  });
  const retry = useMutation({
    mutationFn: () => apiFetch(`/api/v1/service-requests/${requestId}/automation/retry`, { method: 'POST' }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['service-requests'] }),
  });
  if (query.isLoading) return <p role="status" className="text-sm text-ink-secondary">กำลังตรวจสถานะมอบหมายอัตโนมัติ…</p>;
  if (query.isError) return <p role="alert" className="text-sm text-red-600">โหลดสถานะมอบหมายอัตโนมัติไม่สำเร็จ <Button size="sm" variant="ghost" onClick={() => void query.refetch()}>ลองอีกครั้ง</Button></p>;
  if (!query.data) return null;
  const job = query.data;
  return <Card><CardHeader>การมอบหมายอัตโนมัติ</CardHeader><CardBody className="space-y-2 text-sm">
    <p>{job.status === 'DEAD' ? 'หยุดลองอัตโนมัติ — ต้องตรวจสอบและสั่งลองใหม่' : job.status === 'PROCESSING' ? 'กำลังมอบหมายงาน' : job.status === 'COMPLETED' ? 'ดำเนินการแล้ว' : 'อยู่ในคิวรอมอบหมาย'} · ลองแล้ว {job.attempt_count} ครั้ง</p>
    {job.last_reason && <p className="text-ink-secondary">เหตุผลล่าสุด: {job.last_reason}</p>}
    {job.next_attempt_at && job.status === 'PENDING' && <p>รอบถัดไป: {formatThaiDate(job.next_attempt_at, 'd MMM yyyy HH:mm')}</p>}
    {hasPermission('service_request.assign') && ['PENDING', 'DEAD'].includes(job.status) && <Button size="sm" variant="outline" isLoading={retry.isPending} onClick={() => retry.mutate()}>ลองมอบหมายใหม่</Button>}
    {retry.isError && <p role="alert" className="text-red-600">{retry.error.message}</p>}
  </CardBody></Card>;
}

const TASK_STATUSES: ServiceRequestTaskStatus[] = ['รอดำเนินการ', 'กำลังดำเนินการ', 'เสร็จสิ้น', 'ข้าม'];

function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 text-sm">
      <span className="shrink-0 text-ink-secondary dark:text-ink-muted">{label}</span>
      <span className="min-w-0 break-words text-right font-medium text-ink dark:text-ink">{value ?? '—'}</span>
    </div>
  );
}

function cycleTimeText(minutes: number | null, finished = false) {
  if (minutes === null) return finished ? 'ไม่มีข้อมูลเวลา' : 'กำลังดำเนินการ';
  if (minutes < 60) return `${minutes} นาที`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return `${hours} ชม. ${remainder} นาที`;
}

function ApprovalPanel({ requestId }: { requestId: string }) {
  const queryClient = useQueryClient();
  const [comment, setComment] = useState('');
  const [serverError, setServerError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: (approved: boolean) =>
      apiFetch(`/api/v1/service-requests/${requestId}/approve`, { method: 'POST', body: JSON.stringify({ approved, comment }) }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['service-requests'] });
      setServerError(null);
    },
    onError: (error) => setServerError(error instanceof ApiError ? error.message : 'ดำเนินการไม่สำเร็จ'),
  });

  return (
    <Card>
      <CardHeader>พิจารณาอนุมัติคำขอ</CardHeader>
      <CardBody className="flex flex-col gap-3">
        <textarea
          rows={2}
          placeholder="ความเห็น (จำเป็นเมื่อปฏิเสธ)"
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          className="w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page"
        />
        {serverError && <p className="text-xs text-red-600">{serverError}</p>}
        <div className="flex gap-2">
          <Button size="sm" isLoading={mutation.isPending} onClick={() => mutation.mutate(true)}>
            อนุมัติ
          </Button>
          <Button size="sm" variant="outline" disabled={!comment.trim()} isLoading={mutation.isPending} onClick={() => mutation.mutate(false)}>
            ปฏิเสธ
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}

function availableWorkStatuses(request: Pick<ServiceRequestDetail, 'status' | 'close_mode'>, permissions: ServiceRequestPermissions): ServiceRequestStatus[] {
  const completionStatus = request.close_mode === 'it_closes' ? 'ปิดงาน' : 'รอยืนยันผล';
  const transitions: Partial<Record<ServiceRequestStatus, ServiceRequestStatus[]>> = {
    รอมอบหมาย: ['กำลังดำเนินการ'],
    กำลังดำเนินการ: ['รอผู้ใช้งาน', 'รอผู้ให้บริการ', completionStatus],
    รอผู้ใช้งาน: ['กำลังดำเนินการ', 'รอผู้ให้บริการ', completionStatus],
    รอผู้ให้บริการ: ['กำลังดำเนินการ', 'รอผู้ใช้งาน', completionStatus],
  };
  return [request.status, ...(transitions[request.status] ?? [])].filter((status) =>
    status === completionStatus ? permissions.canClose : permissions.canUpdate || permissions.canAssign);
}

function UpdateWorkPanel({ request, staff }: { request: ServiceRequestDetail; staff: AssignableStaff[] }) {
  const queryClient = useQueryClient();
  const selectableStatuses = availableWorkStatuses(request, request.permissions);
  const preferredStatus = selectableStatuses.includes(request.status) ? request.status : selectableStatuses[0] ?? request.status;
  const [status, setStatus] = useState<ServiceRequestStatus>(preferredStatus);
  const [assigneeId, setAssigneeId] = useState(request.assignee_id ?? '');
  const [note, setNote] = useState('');
  const [serverError, setServerError] = useState<string | null>(null);

  useEffect(() => {
    setStatus(preferredStatus);
    setAssigneeId(request.assignee_id ?? '');
    setNote('');
  }, [request.id, preferredStatus, request.assignee_id]);

  const mutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/service-requests/${request.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          ...(status !== request.status ? { status } : {}),
          ...(request.permissions.canAssign && assigneeId !== (request.assignee_id ?? '') ? { assigneeId: assigneeId || null } : {}),
          note: note || undefined,
          ...(status === 'รอยืนยันผล' || status === 'ปิดงาน' ? { fulfillmentNotes: note || undefined } : {}),
        }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['service-requests'] });
      setNote('');
      setServerError(null);
    },
    onError: (error) => setServerError(error instanceof ApiError ? error.message : 'อัปเดตคำขอไม่สำเร็จ'),
  });

  const finalizing = status === 'รอยืนยันผล' || status === 'ปิดงาน';

  function submitWorkUpdate() {
    if (finalizing && status !== request.status && !note.trim() && !request.fulfillment_notes?.trim()) {
      setServerError('กรุณาระบุผลการดำเนินการก่อนส่งมอบ/ปิดงาน');
      return;
    }
    mutation.mutate();
  }

  return (
    <Card>
      <CardHeader>อัปเดตงาน</CardHeader>
      <CardBody>
        <div data-ui="form-grid" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="sr-upd-status" className="mb-1 block text-xs font-semibold text-ink-secondary dark:text-ink-muted">
              สถานะ
            </label>
            <select
              id="sr-upd-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as ServiceRequestStatus)}
              className="w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page"
            >
              {REQUEST_STATUSES.filter((s) => selectableStatuses.includes(s)).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          {request.permissions.canAssign && <div>
            <label htmlFor="sr-upd-assignee" className="mb-1 block text-xs font-semibold text-ink-secondary dark:text-ink-muted">
              ผู้รับผิดชอบ
            </label>
            <select
              id="sr-upd-assignee"
              value={assigneeId}
              onChange={(e) => setAssigneeId(e.target.value)}
              className="w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page"
            >
              <option value="">— ไม่ระบุ —</option>
              {staff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.full_name}
                </option>
              ))}
            </select>
          </div>}

          <div className="sm:col-span-2">
            <label htmlFor="sr-upd-note" className="mb-1 block text-xs font-semibold text-ink-secondary dark:text-ink-muted">
              {finalizing ? 'ผลการดำเนินการ (จำเป็นก่อนส่งมอบ/ปิดงาน)' : 'บันทึกเพิ่มเติม'}
            </label>
            {(status === 'รอผู้ใช้งาน' || status === 'รอผู้ให้บริการ') && <p className="mb-2 flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-300"><PauseCircle className="h-3.5 w-3.5" />เมื่อบันทึกสถานะนี้ ระบบจะพัก SLA จนกว่าจะกลับมาดำเนินการ</p>}
            <textarea
              id="sr-upd-note"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page"
            />
          </div>

          {status === 'ยกเลิก' && (
            <p className="text-xs text-amber-600 sm:col-span-2">กรุณาระบุเหตุผลการยกเลิกในช่อง "บันทึกเพิ่มเติม" ด้านบน</p>
          )}

          {serverError && <p className="text-xs text-red-600 sm:col-span-2">{serverError}</p>}

          <div className="sm:col-span-2">
            <Button size="sm" disabled={status === request.status && assigneeId === (request.assignee_id ?? '') && !note.trim()} isLoading={mutation.isPending} onClick={submitWorkUpdate}>
              บันทึก
            </Button>
          </div>
        </div>
      </CardBody>
    </Card>
  );
}

function ConfirmPanel({ requestId }: { requestId: string }) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState('');
  const [serverError, setServerError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: (accept: boolean) =>
      apiFetch(`/api/v1/service-requests/${requestId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: accept ? 'ปิดงาน' : 'กำลังดำเนินการ', note: note || undefined }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['service-requests'] });
      setServerError(null);
    },
    onError: (error) => setServerError(error instanceof ApiError ? error.message : 'ดำเนินการไม่สำเร็จ'),
  });

  return (
    <Card>
      <CardHeader>ยืนยันผลการดำเนินงาน</CardHeader>
      <CardBody className="flex flex-col gap-3">
        <p className="text-sm text-ink-secondary dark:text-ink-muted">โปรดตรวจสอบผลการดำเนินการ แล้วยืนยัน หรือส่งกลับให้แก้ไขเพิ่มเติม</p>
        <textarea
          rows={2}
          placeholder="สิ่งที่ต้องการให้แก้ไขเพิ่มเติม (จำเป็นเมื่อส่งกลับ)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className="w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page"
        />
        {serverError && <p className="text-xs text-red-600">{serverError}</p>}
        <div className="flex gap-2">
          <Button size="sm" isLoading={mutation.isPending} onClick={() => mutation.mutate(true)}>
            ยืนยันและปิดงาน
          </Button>
          <Button size="sm" variant="outline" disabled={!note.trim()} isLoading={mutation.isPending} onClick={() => mutation.mutate(false)}>
            ส่งกลับแก้ไข
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}

function CancelButton({ requestId }: { requestId: string }) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const [showInput, setShowInput] = useState(false);

  const mutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/service-requests/${requestId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'ยกเลิก', cancelReason: reason }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['service-requests'] });
      setShowInput(false);
      setReason('');
    },
  });

  if (!showInput) {
    return (
      <Button size="sm" variant="outline" onClick={() => setShowInput(true)}>
        ยกเลิกคำขอ
      </Button>
    );
  }

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-hairline p-3 dark:border-hairline">
      <input
        placeholder="เหตุผลการยกเลิก"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        className="rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page"
      />
      <div className="flex gap-2">
        <Button size="sm" disabled={!reason.trim()} isLoading={mutation.isPending} onClick={() => mutation.mutate()}>
          ยืนยันยกเลิก
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setShowInput(false)}>
          ปิด
        </Button>
      </div>
      {mutation.isError && <p role="alert" className="text-sm text-red-600">{mutation.error.message}</p>}
    </div>
  );
}

function TasksPanel({ request, canManage }: { request: ServiceRequestDetail; canManage: boolean }) {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: ({ taskId, status }: { taskId: string; status: ServiceRequestTaskStatus }) =>
      apiFetch(`/api/v1/service-requests/${request.id}/tasks/${taskId}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['service-requests'] }),
  });

  if (!request.tasks.length) return null;

  return (
    <Card>
      <CardHeader>Checklist</CardHeader>
      <CardBody>
        <ul className="flex flex-col gap-2">
          {request.tasks.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-2 rounded-lg border border-hairline px-3 py-2 text-sm dark:border-hairline">
              <span>
                {t.task_name}
                {t.is_required && <span className="ml-1 text-xs text-red-500">*</span>}
              </span>
              {canManage ? (
                <select
                  value={t.status}
                  aria-label={`สถานะ Checklist ${t.task_name}`}
                  disabled={mutation.isPending}
                  onChange={(e) => mutation.mutate({ taskId: t.id, status: e.target.value as ServiceRequestTaskStatus })}
                  className="rounded-md border border-hairline-control px-2 py-1 text-xs dark:border-hairline-control dark:bg-surface-page"
                >
                  {TASK_STATUSES.filter((s) => s !== 'ข้าม' || !t.is_required).map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              ) : (
                <Badge variant={t.status === 'เสร็จสิ้น' ? 'success' : 'secondary'}>{t.status}</Badge>
              )}
            </li>
          ))}
        </ul>
        {mutation.isError && <p role="alert" className="mt-2 text-sm text-red-600">{mutation.error.message}</p>}
      </CardBody>
    </Card>
  );
}

function AttachmentsPanel({ request, canUpload }: { request: ServiceRequestDetail; canUpload: boolean }) {
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: async () => {
      if (!file) throw new ApiError('FILE_REQUIRED', 'กรุณาเลือกไฟล์');
      if (file.size > 10 * 1024 * 1024) throw new ApiError('FILE_TOO_LARGE', 'ไฟล์ต้องมีขนาดไม่เกิน 10 MB');
      const data = new FormData();
      data.append('file', file);
      data.append('module', 'service_request');
      data.append('targetTable', 'service_requests');
      data.append('targetId', request.id);
      return apiFetch('/api/v1/files', { method: 'POST', body: data });
    },
    onSuccess: () => {
      setFile(null);
      setServerError(null);
      void queryClient.invalidateQueries({ queryKey: ['service-requests'] });
    },
    onError: (error) => setServerError(error instanceof ApiError ? error.message : 'อัปโหลดไฟล์ไม่สำเร็จ'),
  });

  return (
    <Card>
      <CardHeader><span className="flex items-center gap-2"><Paperclip className="h-4 w-4" />ไฟล์แนบ ({request.attachments?.length ?? 0})</span></CardHeader>
      <CardBody className="space-y-3">
        {(request.attachments ?? []).length > 0 ? (
          <ul className="space-y-2">
            {request.attachments.map((attachment) => (
              <li key={attachment.id} className="flex items-center justify-between gap-3 rounded-lg border border-hairline px-3 py-2 text-sm dark:border-hairline">
                <div className="min-w-0">
                  <p className="truncate font-medium text-ink dark:text-ink">{attachment.original_filename}</p>
                  <p className="text-xs text-ink-muted">{Math.ceil(attachment.size_bytes / 1024).toLocaleString()} KB · {formatThaiDate(attachment.created_at, 'd MMM yyyy HH:mm')}</p>
                </div>
                {attachment.signed_url && <a className="shrink-0 text-primary-700 hover:underline dark:text-primary-300" href={attachment.signed_url} target="_blank" rel="noreferrer">เปิดไฟล์</a>}
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-ink-secondary">ยังไม่มีไฟล์แนบ</p>}

        {canUpload && (
          <div className="flex flex-col gap-2 border-t border-hairline-row pt-3 dark:border-hairline sm:flex-row sm:items-center">
            <input
              aria-label="เลือกไฟล์แนบคำขอบริการ"
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.doc,.docx,.xls,.xlsx,.txt"
              className="min-w-0 flex-1 text-sm"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            />
            <Button size="sm" disabled={!file} isLoading={mutation.isPending} onClick={() => mutation.mutate()}>
              <Upload className="h-4 w-4" />อัปโหลด
            </Button>
          </div>
        )}
        {serverError && <p className="text-xs text-red-600">{serverError}</p>}
      </CardBody>
    </Card>
  );
}

export function ServiceRequestDetailPage() {
  const location = useLocation();
  const listReturnTo = getListReturnTo(location.state, '/service-requests');
  const { id } = useParams<{ id: string }>();
  const { hasPermission } = useAuth();

  const requestQuery = useQuery({
    queryKey: ['service-requests', id],
    queryFn: () => apiFetch<ServiceRequestDetail>(`/api/v1/service-requests/${id}`),
    enabled: !!id,
  });

  const staffQuery = useQuery({
    queryKey: ['service-requests', 'assignable-staff'],
    queryFn: () => apiFetch<AssignableStaff[]>('/api/v1/service-requests/assignable-staff'),
    enabled: hasPermission('service_request.update') || hasPermission('service_request.assign'),
  });

  if (requestQuery.isLoading) {
    return (
      <div className="flex justify-center py-16" role="status">
        <Loader2 className="h-6 w-6 animate-spin text-ink-muted" aria-hidden="true" />
      </div>
    );
  }

  if (!requestQuery.data) {
    if (requestQuery.isError) return <QueryError title="โหลดคำขอบริการไม่สำเร็จ" error={requestQuery.error} onRetry={() => void requestQuery.refetch()} isRetrying={requestQuery.isFetching} />;
    return <p className="py-16 text-center text-sm text-ink-secondary dark:text-ink-muted">ไม่พบคำขอบริการนี้ หรือท่านไม่มีสิทธิ์เข้าถึง</p>;
  }

  const request = requestQuery.data;
  const permissions = request.permissions;
  const canManageWork = ['รอมอบหมาย', 'กำลังดำเนินการ', 'รอผู้ใช้งาน', 'รอผู้ให้บริการ'].includes(request.status)
    && availableWorkStatuses(request, permissions).length > 0;
  const terminal = ['ปิดงาน', 'ปฏิเสธ', 'ยกเลิก'].includes(request.status);
  const slaFinished = terminal || request.status === 'รอยืนยันผล' || Boolean(request.completed_at);
  const form = serviceRequestFormSchema.safeParse(request.form_schema_snapshot ?? []);
  const formFields = form.success ? form.data : [];
  const answerFields = [
    ...formFields.map((field) => ({ key: field.key, label: field.label })),
    ...Object.keys(request.request_details ?? {}).filter((key) => !formFields.some((field) => field.key === key)).map((key) => ({ key, label: key })),
  ];
  function answerText(value: unknown): string {
    if (value == null || value === '') return '—';
    if (typeof value === 'boolean') return value ? 'ใช่' : 'ไม่';
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
  }

  return (
    <div className="flex flex-col gap-4">
      <Link
        to={listReturnTo}
        className="flex w-fit items-center gap-1 text-sm text-primary-700 hover:underline dark:text-primary-300"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        กลับไปรายการคำขอบริการ
      </Link>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTitle
          eyebrow="บริการและกระบวนการ IT / คำขอบริการ"
          title={request.service_name}
          description="รายละเอียดคำขอบริการ ขั้นอนุมัติ และความคืบหน้าของงานที่เกี่ยวข้อง"
          meta={<><Badge variant={requestStatusTone[request.status]}>{request.status}</Badge><Badge variant={requestPriorityTone[request.priority]}>{request.priority}</Badge></>}
        />
        {permissions.canCancel && <CancelButton requestId={request.id} />}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          {request.status === 'รอมอบหมาย' && <AutomationStatus requestId={request.id} />}
          <Card>
            <CardHeader>รายละเอียด</CardHeader>
            <CardBody>
              <p className="whitespace-pre-wrap text-sm text-ink dark:text-ink">{request.summary}</p>
              {request.business_justification && (
                <p className="mt-2 text-sm text-ink-secondary dark:text-ink-muted">{request.business_justification}</p>
              )}
              {request.fulfillment_notes && (
                <div className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-200">
                  <strong>ผลการดำเนินการ:</strong> {request.fulfillment_notes}
                </div>
              )}
              {request.cancel_reason && (
                <div className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-800 dark:bg-red-900/30 dark:text-red-200">
                  <strong>เหตุผลการยกเลิก:</strong> {request.cancel_reason}
                </div>
              )}
            </CardBody>
          </Card>

          {answerFields.length > 0 && <Card>
            <CardHeader>ข้อมูลจากแบบฟอร์มคำขอ</CardHeader>
            <CardBody><dl className="grid min-w-0 gap-4 sm:grid-cols-2">{answerFields.map((field) => <div key={field.key} className="min-w-0">
              <dt className="text-xs font-semibold text-ink-secondary">{field.label}</dt>
              <dd className="mt-1 whitespace-pre-wrap break-words text-sm text-ink">{answerText(request.request_details?.[field.key])}</dd>
            </div>)}</dl></CardBody>
          </Card>}
          {permissions.canApprove && <ApprovalPanel requestId={request.id} />}
          {canManageWork && <UpdateWorkPanel request={request} staff={staffQuery.data ?? []} />}
          {permissions.canConfirm && <ConfirmPanel requestId={request.id} />}
          <TasksPanel request={request} canManage={permissions.canUpdateTasks} />
          <AttachmentsPanel request={request} canUpload={permissions.canUpload} />

          <Card>
            <CardHeader>ประวัติการดำเนินงาน</CardHeader>
            <CardBody>
              <ol className="flex flex-col gap-3">
                {request.history.map((h) => (
                  <li key={h.id} className="border-l-2 border-hairline pl-3 text-sm dark:border-hairline">
                    <p className="font-semibold text-ink dark:text-ink">
                      {h.action}
                      {h.status_from && h.status_to && h.status_from !== h.status_to && (
                        <span className="ml-1 font-normal text-ink-muted">
                          ({h.status_from} → {h.status_to})
                        </span>
                      )}
                    </p>
                    {h.comment && <p className="text-ink-secondary dark:text-ink-muted">{h.comment}</p>}
                    <p className="text-xs text-ink-muted">
                      {h.actor?.full_name ?? '—'} · {formatThaiDate(h.created_at, 'd MMM yyyy HH:mm')}
                    </p>
                  </li>
                ))}
              </ol>
            </CardBody>
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader>ข้อมูลคำขอ</CardHeader>
            <CardBody className="divide-y divide-slate-100 dark:divide-slate-700">
              <InfoRow label="ผู้ขอ" value={request.requester?.full_name} />
              <InfoRow label="ขอให้" value={request.requested_for} />
              <InfoRow label="ผู้รับผิดชอบ" value={request.assignee?.full_name ?? 'ยังไม่ได้มอบหมาย'} />
              <InfoRow label="กลุ่มอนุมัติ" value={request.approval_group?.name} />
              <InfoRow label="ยื่นเมื่อ" value={formatThaiDate(request.created_at, 'd MMM yyyy HH:mm')} />
              <InfoRow label="ครบกำหนด" value={request.due_at ? formatThaiDate(request.due_at, 'd MMM yyyy HH:mm') : null} />
            </CardBody>
          </Card>
          <Card>
            <CardHeader><span className="flex items-center gap-2"><Clock3 className="h-4 w-4" />SLA และ Cycle Time</span></CardHeader>
            <CardBody className="space-y-3">
              <div className={`flex items-start gap-2 rounded-lg p-3 text-sm ${!slaFinished && request.sla_paused_at ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/30 dark:text-amber-200' : 'bg-surface-header text-ink dark:bg-surface-page/40 dark:text-ink'}`}>
                {!slaFinished && request.sla_paused_at ? <PauseCircle className="mt-0.5 h-4 w-4 shrink-0" /> : <Clock3 className="mt-0.5 h-4 w-4 shrink-0" />}
                <div><p className="font-semibold">{slaFinished ? 'หยุดนับ SLA แล้ว' : request.sla_paused_at ? 'พัก SLA อยู่' : !request.due_at ? 'ไม่ได้กำหนด SLA' : 'SLA กำลังนับเวลา'}</p>{!slaFinished && request.sla_paused_at && <p className="mt-1 text-xs">เหตุผล: {request.sla_pause_reason || request.status}</p>}<p className="mt-1 text-xs">พักสะสม {Number(request.sla_paused_minutes ?? 0).toLocaleString('th-TH')} นาที</p></div>
              </div>
              <InfoRow label="Approval Cycle" value={cycleTimeText(request.cycle_time.approvalMinutes, terminal)} />
              <InfoRow label="Fulfillment Cycle" value={cycleTimeText(request.cycle_time.fulfillmentMinutes, slaFinished)} />
              <InfoRow label="Service Owner" value={request.service_owner?.full_name} />
              {request.estimated_cost != null && <InfoRow label="ค่าใช้จ่ายโดยประมาณ" value={<span className="flex items-center gap-1"><DollarSign className="h-3 w-3" />{Number(request.estimated_cost).toLocaleString('th-TH')}</span>} />}
              {request.fulfillment_task_id && <a href="/tasks" className="inline-flex items-center gap-1 text-sm font-semibold text-primary-700 hover:underline dark:text-primary-300">เปิดงานใน My Work <ExternalLink className="h-3 w-3" /></a>}
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  );
}
