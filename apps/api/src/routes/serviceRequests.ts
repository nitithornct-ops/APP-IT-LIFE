import { zValidator } from '@hono/zod-validator';
import {
  SERVICE_REQUEST_OPEN_STATUSES, SERVICE_REQUEST_SLA_STATUSES, SERVICE_REQUEST_WORK_STATUSES,
  serviceRequestFormSchema, toBangkokDateTimeInput, validateServiceRequestAnswers,
} from '@itlife/shared';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { createAdminClient } from '../lib/supabase';
import { requireAuth } from '../middleware/auth';
import { requirePermission } from '../middleware/permission';
import { loadAuditSnapshot, writeAuditLog } from '../services/auditService';
import { sendNotification } from '../services/notificationService';
import { automateServiceRequest } from '../services/serviceRequestAutomationService';
import { createSignedUrl } from '../services/storageService';
import type { AppEnv } from '../types';
import { paginationRange, toPaginatedData } from '../utils/pagination';
import { dbFailJson } from '../utils/dbError';
import { fail, ok } from '../utils/response';
import { textSearchFilter } from '../utils/searchFilter';
import { zodValidationHook } from '../utils/validation';
import {
  approveServiceRequestSchema,
  listServiceRequestsQuerySchema,
  submitServiceRequestSchema,
  updateServiceRequestSchema,
  updateServiceRequestTaskSchema,
} from '../validators/serviceRequests';

/**
 * คำขอบริการ (Service Request) — สืบทอดจาก ServiceRequests/ServiceRequestTasks/
 * ServiceRequestHistory เดิม (Module_ServiceCatalog.gs) ขอบเขตที่ตัดออกอธิบายไว้ใน header comment
 * ของ supabase/migrations/20260811100000_service_catalog.sql — การอนุมัติใช้ "กลุ่มอนุมัติ"
 * (approval_groups จาก Module 2) แทนอีเมลผู้อนุมัติคนเดียวแบบระบบเดิม
 */
export const serviceRequestsRoute = new Hono<AppEnv>();
serviceRequestsRoute.use('*', requireAuth);

const STATUS = {
  PENDING_APPROVAL: 'รออนุมัติ',
  PENDING_ASSIGNMENT: 'รอมอบหมาย',
  IN_PROGRESS: 'กำลังดำเนินการ',
  WAITING_USER: 'รอผู้ใช้งาน',
  WAITING_VENDOR: 'รอผู้ให้บริการ',
  PENDING_CONFIRMATION: 'รอยืนยันผล',
  CLOSED: 'ปิดงาน',
  REJECTED: 'ปฏิเสธ',
  CANCELLED: 'ยกเลิก',
} as const;

const FINALIZING_STATUSES: string[] = [STATUS.PENDING_CONFIRMATION, STATUS.CLOSED];

const TRANSITIONS: Record<string, string[]> = {
  [STATUS.PENDING_APPROVAL]: [STATUS.PENDING_ASSIGNMENT, STATUS.REJECTED, STATUS.CANCELLED],
  [STATUS.PENDING_ASSIGNMENT]: [STATUS.IN_PROGRESS, STATUS.CANCELLED],
  [STATUS.IN_PROGRESS]: [STATUS.WAITING_USER, STATUS.WAITING_VENDOR, STATUS.PENDING_CONFIRMATION, STATUS.CLOSED, STATUS.CANCELLED],
  [STATUS.WAITING_USER]: [STATUS.IN_PROGRESS, STATUS.WAITING_VENDOR, STATUS.PENDING_CONFIRMATION, STATUS.CLOSED, STATUS.CANCELLED],
  [STATUS.WAITING_VENDOR]: [STATUS.IN_PROGRESS, STATUS.WAITING_USER, STATUS.PENDING_CONFIRMATION, STATUS.CLOSED, STATUS.CANCELLED],
  [STATUS.PENDING_CONFIRMATION]: [STATUS.IN_PROGRESS, STATUS.CLOSED],
  [STATUS.CLOSED]: [],
  [STATUS.REJECTED]: [],
  [STATUS.CANCELLED]: [],
};

/** A pending request may only leave approval through the dedicated approval endpoint or cancellation. */
export function requiresServiceRequestApprovalAction(fromStatus: string, toStatus: string): boolean {
  return fromStatus === STATUS.PENDING_APPROVAL && toStatus !== fromStatus && toStatus !== STATUS.CANCELLED;
}

function assertTransition(from: string, to: string) {
  if (!to || from === to) return;
  if (!(TRANSITIONS[from] ?? []).includes(to)) {
    throw new Error(`ไม่สามารถเปลี่ยนสถานะคำขอบริการจาก "${from}" เป็น "${to}" ได้`);
  }
}

async function hasPerm(c: Context<AppEnv>, permissionKey: string): Promise<boolean> {
  const { data, error } = await c.get('supabase').rpc('has_permission', { permission_key_input: permissionKey });
  return !error && data === true;
}

interface EligibilityRule {
  roles?: string[];
  departmentIds?: string[];
}

interface ServiceDependency {
  type: 'requester_employee' | 'requester_department' | 'requester_role';
  value?: string;
  label?: string;
}

async function resolveActorEligibilityContext(c: Context<AppEnv>) {
  const supabase = c.get('supabase');
  const actorId = c.get('userId');
  const [{ data: profile }, { data: roleRows }] = await Promise.all([
    supabase.from('profiles').select('department_id').eq('id', actorId).maybeSingle(),
    supabase.from('user_roles').select('roles(key)').eq('user_id', actorId),
  ]);
  const roleKeys = (roleRows ?? [])
    .map((row) => (row as unknown as { roles: { key: string } | null }).roles?.key)
    .filter((key): key is string => Boolean(key));
  return { departmentId: (profile as { department_id: string | null } | null)?.department_id ?? null, roleKeys };
}

function isEligible(eligibility: EligibilityRule | null, ctx: { departmentId: string | null; roleKeys: string[] }): boolean {
  if (!eligibility) return true;
  const roles = eligibility.roles ?? [];
  const departmentIds = eligibility.departmentIds ?? [];
  if (roles.length && ctx.roleKeys.some((key) => roles.includes(key))) return true;
  if (departmentIds.length && ctx.departmentId && departmentIds.includes(ctx.departmentId)) return true;
  return false;
}

async function validateServiceDependencies(
  c: Context<AppEnv>,
  dependencies: unknown,
): Promise<string | null> {
  if (!Array.isArray(dependencies) || dependencies.length === 0) return null;
  const rules = dependencies.filter((item): item is ServiceDependency => Boolean(item && typeof item === 'object'));
  if (!rules.length) return null;

  const supabase = c.get('supabase');
  const actorId = c.get('userId');
  const [{ data: profile }, { data: roleRows }] = await Promise.all([
    supabase.from('profiles').select('employee_code, department_id').eq('id', actorId).maybeSingle(),
    supabase.from('user_roles').select('roles(key)').eq('user_id', actorId),
  ]);
  const roleKeys = (roleRows ?? [])
    .map((row) => (row as unknown as { roles: { key: string } | null }).roles?.key)
    .filter((key): key is string => Boolean(key));

  for (const rule of rules) {
    const label = rule.label ?? 'เงื่อนไขของบริการ';
    if (rule.type === 'requester_employee' && !profile?.employee_code) {
      return `${label}: ต้องมีข้อมูลพนักงานในระบบก่อนยื่นคำขอ`;
    }
    if (rule.type === 'requester_department' && (!profile?.department_id || profile.department_id !== rule.value)) {
      return `${label}: ไม่พบแผนกที่ตรงตามเงื่อนไขของบริการ`;
    }
    if (rule.type === 'requester_role' && (!rule.value || !roleKeys.includes(rule.value))) {
      return `${label}: บัญชีนี้ไม่มีสิทธิ์ตามเงื่อนไขของบริการ`;
    }
  }
  return null;
}

function serviceRequestCycleTime(request: {
  created_at: string;
  approval_status: string | null;
  approved_at: string | null;
  fulfillment_started_at?: string | null;
  completed_at: string | null;
  status: string;
}) {
  const elapsedMinutes = (from: string | null | undefined, to: string | null | undefined) => {
    if (!from || !to) return null;
    const value = Math.round((Date.parse(to) - Date.parse(from)) / 60000);
    return Number.isFinite(value) && value >= 0 ? value : null;
  };
  return {
    approvalMinutes: request.approval_status === 'not_required' ? 0 : elapsedMinutes(request.created_at, request.approved_at),
    fulfillmentMinutes: elapsedMinutes(request.fulfillment_started_at, request.completed_at),
  };
}

async function activeApprovalGroupIdsFor(c: Context<AppEnv>): Promise<string[]> {
  const supabase = c.get('supabase');
  const actorId = c.get('userId');
  const { data, error } = await supabase.from('approval_group_members').select('group_id').eq('user_id', actorId).eq('status', 'active');
  if (error) throw new Error('Unable to load service approval memberships');
  return (data ?? []).map((row) => row.group_id as string);
}

async function actorWorkFilters(c: Context<AppEnv>) {
  const actorId = c.get('userId');
  const canApprove = await hasPerm(c, 'service_request.approve');
  const groupIds = canApprove ? [] : await activeApprovalGroupIdsFor(c);
  const approval = canApprove || groupIds.length
    ? `and(status.eq.รออนุมัติ,requester_id.neq.${actorId}${canApprove ? '' : `,approval_group_id.in.(${groupIds.join(',')})`})`
    : null;
  const action = [
    approval,
    `and(assignee_id.eq.${actorId},status.in.(${SERVICE_REQUEST_WORK_STATUSES.join(',')}))`,
    `and(requester_id.eq.${actorId},status.eq.รอยืนยันผล)`,
  ].filter(Boolean).join(',');
  return { approval, action };
}

async function isRequiredAttachmentMissing(
  admin: ReturnType<typeof createAdminClient>,
  request: { id: string; catalog_id: string | null },
): Promise<boolean> {
  if (!request.catalog_id) return false;
  const { data: catalog } = await admin
    .from('service_catalog')
    .select('attachment_required')
    .eq('id', request.catalog_id)
    .maybeSingle();
  if (!catalog?.attachment_required) return false;

  const { count } = await admin
    .from('file_attachments')
    .select('id', { head: true, count: 'exact' })
    .eq('module', 'service_request')
    .eq('target_table', 'service_requests')
    .eq('target_id', request.id);
  return (count ?? 0) === 0;
}

serviceRequestsRoute.get('/', zValidator('query', listServiceRequestsQuerySchema, zodValidationHook), async (c) => {
  const supabase = c.get('supabase');
  const reqId = c.get('requestId');
  const actorId = c.get('userId');
  const { page, pageSize, status, priority, search, scope, assigneeId, mine, pendingMyApproval } = c.req.valid('query');
  const predicates: string[] = [];

  // RLS (service_requests_select_participant_or_staff) เป็นตัวกรองสิทธิ์การมองเห็นจริง
  let query = supabase
    .from('service_requests')
    .select('id, service_code, service_name, summary, requester_id, priority, status, approval_status, assignee_id, assigned_group_id, service_owner_id, fulfillment_task_id, fulfillment_started_at, due_at, sla_paused_at, sla_paused_minutes, estimated_cost, created_at', {
      count: 'exact',
    })
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(...paginationRange(page, pageSize));

  if (status) query = query.eq('status', status);
  if (priority) query = query.eq('priority', priority);
  if (assigneeId) query = query.eq('assignee_id', assigneeId);
  if (mine === 'true' || scope === 'mine') query = query.eq('requester_id', actorId);
  if (pendingMyApproval === 'true' || scope === 'action') {
    const filters = await actorWorkFilters(c);
    if (pendingMyApproval === 'true' && !filters.approval) {
      return c.json(ok(reqId, toPaginatedData([], 0, page, pageSize)));
    }
    if (pendingMyApproval === 'true') predicates.push(filters.approval!);
    if (scope === 'action') predicates.push(`or(${filters.action})`);
  }
  if (search) predicates.push(`or(${textSearchFilter(['service_code', 'service_name', 'summary', 'requested_for'], search)})`);
  if (predicates.length) query = query.or(`and(${predicates.join(',')})`);

  const { data, count, error } = await query;
  if (error) {
    return c.json(fail(reqId, 'SERVICE_REQUESTS_LIST_FAILED', 'ดึงรายการคำขอบริการไม่สำเร็จ'), 400);
  }
  return c.json(ok(reqId, toPaginatedData(data, count, page, pageSize)));
});

serviceRequestsRoute.get('/summary', async (c) => {
  const client = c.get('supabase');
  const actorId = c.get('userId');
  const filters = await actorWorkFilters(c);
  const countRequests = () => client.from('service_requests').select('id', { count: 'exact', head: true });
  const [visible, mine, openMine, approvals, action, overdue, catalog] = await Promise.all([
    countRequests(),
    countRequests().eq('requester_id', actorId),
    countRequests().eq('requester_id', actorId).in('status', SERVICE_REQUEST_OPEN_STATUSES),
    filters.approval ? countRequests().or(filters.approval) : Promise.resolve({ count: 0, error: null }),
    countRequests().or(filters.action),
    countRequests().in('status', SERVICE_REQUEST_SLA_STATUSES).is('sla_paused_at', null).is('completed_at', null).lt('due_at', new Date().toISOString()),
    client.from('service_catalog').select('id', { count: 'exact', head: true }).eq('status', 'active')
      .lte('effective_date', toBangkokDateTimeInput(new Date()).slice(0, 10)),
  ]);
  if ([visible, mine, openMine, approvals, action, overdue, catalog].some((result) => result.error)) {
    return c.json(fail(c.get('requestId'), 'SERVICE_REQUEST_SUMMARY_FAILED', 'ดึงยอดสรุปคำขอบริการไม่สำเร็จ'), 500);
  }
  return c.json(ok(c.get('requestId'), {
    visibleTotal: visible.count ?? 0, mineTotal: mine.count ?? 0, openMine: openMine.count ?? 0,
    pendingApproval: approvals.count ?? 0, actionTotal: action.count ?? 0,
    overdue: overdue.count ?? 0, availableCatalog: catalog.count ?? 0,
  }));
});

/**
 * รายชื่อเจ้าหน้าที่ที่มอบหมายได้ — ต้องอยู่ก่อน '/:id' เหมือน routes/tickets.ts (Module 4) ไม่งั้น
 * Hono จะจับคำว่า "assignable-staff" เป็นค่า :id แทน
 */
serviceRequestsRoute.get('/assignable-staff', async (c) => {
  const reqId = c.get('requestId');
  const [canUpdate, canAssign] = await Promise.all([hasPerm(c, 'service_request.update'), hasPerm(c, 'service_request.assign')]);
  if (!canUpdate && !canAssign) {
    return c.json(fail(reqId, 'PERMISSION_DENIED', 'ท่านไม่มีสิทธิ์ดำเนินการนี้'), 403);
  }
  const admin = createAdminClient(c.env);
  const { data, error } = await admin.from('profiles').select('id, full_name, email').eq('status', 'active').order('full_name');
  if (error) {
    return c.json(fail(reqId, 'ASSIGNABLE_STAFF_LOAD_FAILED', 'ดึงรายชื่อเจ้าหน้าที่ไม่สำเร็จ'), 400);
  }
  return c.json(ok(reqId, data));
});

serviceRequestsRoute.get('/:id/automation', async (c) => {
  const reqId = c.get('requestId');
  const client = c.get('supabase');
  const id = c.req.param('id');
  const visible = await client.from('service_requests').select('id').eq('id', id).maybeSingle();
  if (visible.error) return dbFailJson(c, 'SERVICE_REQUEST_LOAD_FAILED', visible.error);
  if (!visible.data) return c.json(fail(reqId, 'SERVICE_REQUEST_NOT_FOUND', 'ไม่พบคำขอบริการนี้'), 404);
  const result = await client.from('service_request_automation_jobs').select('status,attempt_count,next_attempt_at,last_reason,updated_at').eq('request_id', id).maybeSingle();
  if (result.error) return dbFailJson(c, 'AUTOMATION_LOAD_FAILED', result.error);
  return c.json(ok(reqId, result.data));
});

serviceRequestsRoute.post('/:id/automation/retry', requirePermission('service_request.assign'), async (c) => {
  const reqId = c.get('requestId');
  const id = c.req.param('id');
  const visible = await c.get('supabase').from('service_requests').select('id').eq('id', id).maybeSingle();
  if (visible.error) return dbFailJson(c, 'SERVICE_REQUEST_LOAD_FAILED', visible.error);
  if (!visible.data) return c.json(fail(reqId, 'SERVICE_REQUEST_NOT_FOUND', 'ไม่พบคำขอบริการนี้'), 404);
  const { data, error } = await createAdminClient(c.env).rpc('retry_service_request_automation', { p_request: id });
  if (error) return dbFailJson(c, 'AUTOMATION_RETRY_FAILED', error);
  if (!data) return c.json(fail(reqId, 'AUTOMATION_NOT_RETRYABLE', 'งานไม่อยู่ในสถานะที่ลองใหม่ได้ หรือมีผู้กำลังประมวลผล'), 409);
  await writeAuditLog(c.env, { actorId: c.get('userId'), actorEmail: c.get('userEmail'), action: 'RETRY_AUTOMATION', module: 'service_request', targetTable: 'service_requests', targetId: id, requestId: reqId });
  return c.json(ok(reqId, { queued: true }));
});

serviceRequestsRoute.get('/:id', async (c) => {
  const supabase = c.get('supabase');
  const reqId = c.get('requestId');
  const id = c.req.param('id');

  const { data: request, error } = await supabase
    .from('service_requests')
    .select(
      '*, service_catalog(service_name, category), requester:profiles!service_requests_requester_id_fkey(full_name, email), assignee:profiles!service_requests_assignee_id_fkey(full_name, email), service_owner:profiles!service_requests_service_owner_id_fkey(full_name, email), approval_group:approval_groups(code, name)',
    )
    .eq('id', id)
    .maybeSingle();

  if (error) {
    return c.json(fail(reqId, 'SERVICE_REQUEST_LOAD_FAILED', 'ดึงข้อมูลคำขอบริการไม่สำเร็จ'), 400);
  }
  if (!request) {
    return c.json(fail(reqId, 'SERVICE_REQUEST_NOT_FOUND', 'ไม่พบคำขอบริการนี้ หรือท่านไม่มีสิทธิ์เข้าถึง'), 404);
  }

  const [{ data: tasks, error: tasksError }, { data: history, error: historyError }] = await Promise.all([
    supabase.from('service_request_tasks').select('*').eq('request_id', id).order('sequence', { ascending: true }),
    supabase
      .from('service_request_history')
      .select('*, actor:profiles!service_request_history_actor_id_fkey(full_name, email)')
      .eq('request_id', id)
      .order('created_at', { ascending: true }),
  ]);

  if (tasksError || historyError) {
    return c.json(fail(reqId, 'SERVICE_REQUEST_CHILDREN_LOAD_FAILED', 'ดึงรายละเอียดคำขอบริการไม่สำเร็จ'), 400);
  }

  const admin = createAdminClient(c.env);
  const { data: attachmentRows, error: attachmentError } = await admin
    .from('file_attachments')
    .select('id, storage_path, original_filename, mime_type, size_bytes, created_at, uploader_label')
    .eq('module', 'service_request')
    .eq('target_table', 'service_requests')
    .eq('target_id', id)
    .order('created_at', { ascending: true });
  if (attachmentError) {
    return c.json(fail(reqId, 'SERVICE_REQUEST_ATTACHMENTS_LOAD_FAILED', 'ดึงไฟล์แนบไม่สำเร็จ'), 500);
  }
  const attachments = await Promise.all((attachmentRows ?? []).map(async ({ storage_path, ...attachment }) => {
    const signed = await createSignedUrl(admin, storage_path, 3600);
    return { ...attachment, signed_url: 'url' in signed ? signed.url : null };
  }));
  const [canUpdate, canAssign, canClose, canApproveAny] = await Promise.all([
    hasPerm(c, 'service_request.update'), hasPerm(c, 'service_request.assign'),
    hasPerm(c, 'service_request.close'), hasPerm(c, 'service_request.approve'),
  ]);
  const isRequester = request.requester_id === c.get('userId');
  const nonTerminal = ![STATUS.CLOSED, STATUS.REJECTED, STATUS.CANCELLED].includes(request.status);
  const pendingApproval = request.status === STATUS.PENDING_APPROVAL && !isRequester;
  const approvalGroups = pendingApproval && !canApproveAny ? await activeApprovalGroupIdsFor(c) : [];

  return c.json(ok(reqId, {
    ...request,
    tasks: tasks ?? [],
    history: history ?? [],
    attachments,
    permissions: {
      canApprove: pendingApproval && (canApproveAny || approvalGroups.includes(request.approval_group_id)),
      canUpdate, canAssign: canAssign || canUpdate, canClose,
      canUpdateTasks: canUpdate && SERVICE_REQUEST_WORK_STATUSES.includes(request.status),
      canConfirm: isRequester && request.status === STATUS.PENDING_CONFIRMATION,
      canCancel: nonTerminal && request.status !== STATUS.PENDING_CONFIRMATION && (isRequester || canUpdate || canAssign || canClose),
      canUpload: nonTerminal && (isRequester || request.assignee_id === c.get('userId') || canUpdate),
    },
    cycle_time: serviceRequestCycleTime(request),
  }));
});

serviceRequestsRoute.post(
  '/',
  requirePermission('service_request.create'),
  zValidator('json', submitServiceRequestSchema, zodValidationHook),
  async (c) => {
    const supabase = c.get('supabase');
    const reqId = c.get('requestId');
    const actorId = c.get('userId');
    const body = c.req.valid('json');

    if (body.idempotencyKey) {
      const { data: existing } = await supabase
        .from('service_requests')
        .select('*')
        .eq('requester_id', actorId)
        .eq('idempotency_key', body.idempotencyKey)
        .maybeSingle();
      if (existing) return c.json(ok(reqId, existing), 200);
    }

    const { data: catalog, error: catalogError } = await supabase
    .from('service_catalog')
    .select('*')
    .eq('id', body.catalogId)
    .eq('status', 'active')
    .lte('effective_date', toBangkokDateTimeInput(new Date()).slice(0, 10))
    .maybeSingle();
    if (catalogError || !catalog) {
      return c.json(fail(reqId, 'SERVICE_CATALOG_INVALID', 'กรุณาเลือกบริการที่เปิดใช้งานอยู่'), 400);
    }

    const eligibilityCtx = await resolveActorEligibilityContext(c);
    if (!isEligible(catalog.eligibility, eligibilityCtx)) {
      return c.json(fail(reqId, 'SERVICE_REQUEST_NOT_ELIGIBLE', 'ท่านไม่มีสิทธิ์ขอบริการรายการนี้'), 403);
    }

    const dependencyError = await validateServiceDependencies(c, catalog.dependencies);
    if (dependencyError) {
      return c.json(fail(reqId, 'SERVICE_REQUEST_DEPENDENCY_NOT_MET', dependencyError), 409);
    }
    const form = serviceRequestFormSchema.safeParse(catalog.form_schema);
    if (!form.success) {
      return c.json(fail(reqId, 'SERVICE_REQUEST_FORM_INVALID', 'แบบฟอร์มบริการไม่พร้อมใช้งาน กรุณาติดต่อผู้ดูแล'), 409);
    }
    const validated = validateServiceRequestAnswers(form.data, body.answers);
    if (validated.errors.length) {
      return c.json(fail(reqId, 'VALIDATION_ERROR', 'กรุณาตรวจสอบข้อมูลในแบบฟอร์ม',
        validated.errors.map((error) => ({ ...error, field: `answers.${error.field}` }))), 400);
    }

    const approvalRequired = catalog.approval_mode === 'group';
    const initialStatus = approvalRequired ? STATUS.PENDING_APPROVAL : STATUS.PENDING_ASSIGNMENT;
    const slaHours = Number(catalog.sla_hours ?? 24);
    const now = new Date();
    const dueAt = new Date(now.getTime() + slaHours * 3600 * 1000);

    const { data: request, error } = await supabase
      .from('service_requests')
      .insert({
        catalog_id: catalog.id,
        catalog_version: catalog.version,
        service_code: catalog.service_code,
        service_name: catalog.service_name,
        requester_id: actorId,
        requested_for: body.requestedFor ?? null,
        summary: body.summary || catalog.service_name,
        request_details: validated.answers,
        form_schema_snapshot: form.data,
        business_justification: body.businessJustification ?? null,
        priority: body.priority ?? 'ปานกลาง',
        impact: body.impact ?? 'ปานกลาง',
        sla_hours: slaHours,
        due_at: dueAt.toISOString(),
        approval_mode: catalog.approval_mode,
        approval_group_id: approvalRequired ? catalog.approval_group_id : null,
        approval_status: approvalRequired ? 'pending' : 'not_required',
        assigned_group_id: catalog.fulfillment_group_id,
        service_owner_id: catalog.owner_id,
        estimated_cost: catalog.estimated_cost ?? null,
        close_mode: catalog.close_mode,
        status: initialStatus,
        checklist_snapshot: catalog.checklist,
        idempotency_key: body.idempotencyKey ?? null,
        created_by: actorId,
      })
      .select()
      .single();

    if (error) {
      return dbFailJson(c, 'SERVICE_REQUEST_CREATE_FAILED', error);
    }

    // ผู้ยื่นคำขอมีแค่ service_request.create ไม่มี service_request.update ซึ่ง RLS insert policy
    // ของ service_request_tasks/service_request_history ต้องการ — ใช้ Admin client เขียนชุดข้อมูล
    // ที่ระบบสร้างอัตโนมัติหลังยื่นคำขอสำเร็จ (บทเรียนเดียวกับ ticket_worklogs ใน Module 4)
    const admin = createAdminClient(c.env);
    const checklist = Array.isArray(catalog.checklist) ? (catalog.checklist as Array<Record<string, unknown>>) : [];
    if (checklist.length) {
      await admin.from('service_request_tasks').insert(
        checklist.map((item, index) => ({
          request_id: request.id,
          sequence: index + 1,
          task_name: String(item.name ?? `งานที่ ${index + 1}`),
          task_type: item.taskType ?? null,
          owner_group_id: item.ownerGroupId ?? catalog.fulfillment_group_id,
          is_required: item.isRequired ?? true,
          created_by: actorId,
        })),
      );
    }
    await admin.from('service_request_history').insert({
      request_id: request.id,
      action: 'ยื่นคำขอ',
      status_to: initialStatus,
      comment: 'ยื่นคำขอผ่านระบบ',
      is_public: true,
      actor_id: actorId,
    });

    await writeAuditLog(c.env, {
      actorId,
      actorEmail: c.get('userEmail'),
      action: 'CREATE',
      module: 'service_request',
      targetTable: 'service_requests',
      targetId: request.id,
      detail: { catalogId: body.catalogId, serviceCode: catalog.service_code },
      requestId: reqId,
    });

    if (approvalRequired && catalog.approval_group_id) {
      const { data: members } = await admin
        .from('approval_group_members')
        .select('user_id')
        .eq('group_id', catalog.approval_group_id)
        .eq('status', 'active');
      for (const member of members ?? []) {
        if (member.user_id === actorId) continue;
        await sendNotification(c.env, {
          recipientId: member.user_id,
          type: 'service_request_approval_needed',
          title: `มีคำขอบริการรออนุมัติ: ${request.service_name}`,
          link: `/service-requests/${request.id}`,
        });
      }
    }

    if (!approvalRequired) {
      const automation = await automateServiceRequest(c.env, request.id, actorId);
      if (automation.assigneeId) {
        await sendNotification(c.env, {
          recipientId: automation.assigneeId,
          type: 'service_request_assigned',
          title: `ได้รับมอบหมายคำขอบริการ: ${request.service_name}`,
          body: automation.fulfillmentTaskId ? 'ระบบสร้างงานใน My Work ให้แล้ว' : null,
          link: `/service-requests/${request.id}`,
        });
      }
    }

    return c.json(ok(reqId, request), 201);
  },
);

serviceRequestsRoute.post(
  '/:id/approve',
  zValidator('json', approveServiceRequestSchema, zodValidationHook),
  async (c) => {
    const supabase = c.get('supabase');
    const reqId = c.get('requestId');
    const actorId = c.get('userId');
    const id = c.req.param('id')!;
    const body = c.req.valid('json');

    const { data: current, error: currentError } = await supabase.from('service_requests').select('*').eq('id', id).maybeSingle();
    if (currentError || !current) {
      return c.json(fail(reqId, 'SERVICE_REQUEST_NOT_FOUND', 'ไม่พบคำขอบริการนี้ หรือท่านไม่มีสิทธิ์เข้าถึง'), 404);
    }
    if (current.status !== STATUS.PENDING_APPROVAL || current.approval_status !== 'pending') {
      return c.json(fail(reqId, 'SERVICE_REQUEST_NOT_PENDING_APPROVAL', 'คำขอนี้ไม่ได้อยู่ในสถานะรออนุมัติ'), 400);
    }
    if (current.requester_id === actorId) {
      return c.json(fail(reqId, 'PERMISSION_DENIED', 'ผู้ยื่นคำขอไม่สามารถอนุมัติคำขอของตนเองได้'), 403);
    }

    let authorized = await hasPerm(c, 'service_request.approve');
    if (!authorized && current.approval_group_id) {
      const { data: membership } = await supabase
        .from('approval_group_members')
        .select('id')
        .eq('group_id', current.approval_group_id)
        .eq('user_id', actorId)
        .eq('status', 'active')
        .maybeSingle();
      authorized = Boolean(membership);
    }
    if (!authorized) {
      return c.json(fail(reqId, 'PERMISSION_DENIED', 'ท่านไม่ใช่สมาชิกกลุ่มอนุมัติที่กำหนดสำหรับคำขอนี้'), 403);
    }
    if (!body.approved && !body.comment) {
      return c.json(fail(reqId, 'VALIDATION_ERROR', 'กรุณาระบุเหตุผลการปฏิเสธ', [{ field: 'comment', message: 'จำเป็น' }]), 400);
    }
    if (body.approved && await isRequiredAttachmentMissing(createAdminClient(c.env), current)) {
      return c.json(fail(reqId, 'SERVICE_REQUEST_ATTACHMENT_REQUIRED', 'บริการนี้ต้องมีไฟล์แนบก่อนอนุมัติคำขอ'), 400);
    }

    const newStatus = body.approved ? STATUS.PENDING_ASSIGNMENT : STATUS.REJECTED;
    try {
      assertTransition(current.status, newStatus);
    } catch (e) {
      return c.json(fail(reqId, 'SERVICE_REQUEST_TRANSITION_INVALID', (e as Error).message), 400);
    }

    const patch: Record<string, unknown> = {
      approval_status: body.approved ? 'approved' : 'rejected',
      approved_by: actorId,
      approved_at: new Date().toISOString(),
      status: newStatus,
      updated_by: actorId,
    };
    if (!body.approved) patch.closed_at = new Date().toISOString();

    const { data: updated, error } = await supabase.from('service_requests').update(patch).eq('id', id).select().single();
    if (error) {
      return dbFailJson(c, 'SERVICE_REQUEST_APPROVAL_FAILED', error);
    }

    await supabase.from('service_request_history').insert({
      request_id: id,
      action: body.approved ? 'อนุมัติคำขอ' : 'ปฏิเสธคำขอ',
      status_from: current.status,
      status_to: newStatus,
      comment: body.comment ?? null,
      is_public: true,
      actor_id: actorId,
    });

    await writeAuditLog(c.env, {
      actorId,
      actorEmail: c.get('userEmail'),
      action: body.approved ? 'APPROVE' : 'REJECT',
      module: 'service_request',
      targetTable: 'service_requests',
      targetId: id,
      detail: body,
      requestId: reqId,
    });

    if (body.approved) {
      const automation = await automateServiceRequest(c.env, id, actorId);
      if (automation.assigneeId) {
        await sendNotification(c.env, {
          recipientId: automation.assigneeId,
          type: 'service_request_assigned',
          title: `ได้รับมอบหมายคำขอบริการ: ${updated.service_name}`,
          body: automation.fulfillmentTaskId ? 'ระบบสร้างงานใน My Work ให้แล้ว' : null,
          link: `/service-requests/${id}`,
        });
      }
    }

    await sendNotification(c.env, {
      recipientId: current.requester_id,
      type: body.approved ? 'service_request_approved' : 'service_request_rejected',
      title: `คำขอบริการ "${updated.service_name}" ${body.approved ? 'ได้รับการอนุมัติ' : 'ถูกปฏิเสธ'}`,
      link: `/service-requests/${id}`,
    });

    return c.json(ok(reqId, updated));
  },
);

serviceRequestsRoute.patch('/:id', zValidator('json', updateServiceRequestSchema, zodValidationHook), async (c) => {
  const supabase = c.get('supabase');
  const reqId = c.get('requestId');
  const actorId = c.get('userId');
  const id = c.req.param('id');
  const body = c.req.valid('json');

  const { data: current, error: currentError } = await supabase.from('service_requests').select('*').eq('id', id).maybeSingle();
  if (currentError || !current) {
    return c.json(fail(reqId, 'SERVICE_REQUEST_NOT_FOUND', 'ไม่พบคำขอบริการนี้ หรือท่านไม่มีสิทธิ์เข้าถึง'), 404);
  }

  const isRequesterSelf = current.requester_id === actorId;
  const [canUpdate, canAssign, canClose] = await Promise.all([
    hasPerm(c, 'service_request.update'),
    hasPerm(c, 'service_request.assign'),
    hasPerm(c, 'service_request.close'),
  ]);

  const fromStatus = String(current.status);
  const toStatus = body.status ?? fromStatus;
  const isConfirmPath =
    isRequesterSelf &&
    fromStatus === STATUS.PENDING_CONFIRMATION &&
    (toStatus === STATUS.CLOSED || toStatus === STATUS.IN_PROGRESS);
  const isCancel = toStatus === STATUS.CANCELLED && toStatus !== fromStatus;
  const isFinalizing = FINALIZING_STATUSES.includes(toStatus) && toStatus !== fromStatus && !isConfirmPath;

  if (requiresServiceRequestApprovalAction(fromStatus, toStatus)) {
    return c.json(
      fail(reqId, 'SERVICE_REQUEST_APPROVAL_REQUIRED', 'คำขอนี้ต้องผ่านการอนุมัติก่อนเริ่มดำเนินการ'),
      400,
    );
  }

  if (toStatus !== fromStatus && toStatus !== STATUS.CANCELLED
    && await isRequiredAttachmentMissing(createAdminClient(c.env), current)) {
    return c.json(fail(reqId, 'SERVICE_REQUEST_ATTACHMENT_REQUIRED', 'บริการนี้ต้องมีไฟล์แนบก่อนเริ่มดำเนินการ'), 400);
  }

  let requesterAuthoredHistory = false;

  if (isConfirmPath) {
    if (toStatus === STATUS.IN_PROGRESS && !body.note) {
      return c.json(fail(reqId, 'VALIDATION_ERROR', 'กรุณาระบุสิ่งที่ต้องแก้ไขเพิ่มเติม', [{ field: 'note', message: 'จำเป็น' }]), 400);
    }
    requesterAuthoredHistory = true;
  } else if (isCancel) {
    if (!isRequesterSelf && !canUpdate && !canClose && !canAssign) {
      return c.json(fail(reqId, 'PERMISSION_DENIED', 'ท่านไม่มีสิทธิ์ยกเลิกคำขอนี้'), 403);
    }
    if (!body.cancelReason && !body.note) {
      return c.json(
        fail(reqId, 'VALIDATION_ERROR', 'กรุณาระบุเหตุผลการยกเลิก', [{ field: 'cancelReason', message: 'จำเป็น' }]),
        400,
      );
    }
    try {
      assertTransition(fromStatus, toStatus);
    } catch (e) {
      return c.json(fail(reqId, 'SERVICE_REQUEST_TRANSITION_INVALID', (e as Error).message), 400);
    }
    requesterAuthoredHistory = isRequesterSelf && !canUpdate && !canClose && !canAssign;
  } else if (isFinalizing) {
    if (!canClose) return c.json(fail(reqId, 'PERMISSION_DENIED', 'ท่านไม่มีสิทธิ์ปิดงานคำขอนี้'), 403);
    try {
      assertTransition(fromStatus, toStatus);
    } catch (e) {
      return c.json(fail(reqId, 'SERVICE_REQUEST_TRANSITION_INVALID', (e as Error).message), 400);
    }
    const note = body.fulfillmentNotes ?? body.note;
    if (!note && !current.fulfillment_notes) {
      return c.json(
        fail(reqId, 'VALIDATION_ERROR', 'กรุณาระบุผลการดำเนินการก่อนส่งมอบ/ปิดงาน', [{ field: 'fulfillmentNotes', message: 'จำเป็น' }]),
        400,
      );
    }
    const expectedTarget = current.close_mode === 'it_closes' ? STATUS.CLOSED : STATUS.PENDING_CONFIRMATION;
    if (toStatus !== expectedTarget) {
      return c.json(
        fail(
          reqId,
          'SERVICE_REQUEST_CLOSE_MODE_MISMATCH',
          current.close_mode === 'it_closes' ? 'บริการนี้กำหนดให้ IT ปิดงานโดยตรง' : 'บริการนี้กำหนดให้ผู้ขอยืนยันผลก่อนปิดงาน',
        ),
        400,
      );
    }
    const { count: incompleteRequired } = await supabase
      .from('service_request_tasks')
      .select('id', { count: 'exact', head: true })
      .eq('request_id', id)
      .eq('is_required', true)
      .neq('status', 'เสร็จสิ้น');
    if ((incompleteRequired ?? 0) > 0) {
      return c.json(fail(reqId, 'SERVICE_REQUEST_TASKS_INCOMPLETE', 'มีงาน Checklist ที่บังคับยังไม่เสร็จสิ้น'), 400);
    }
  } else if (toStatus !== fromStatus) {
    if (!canUpdate && !canAssign) return c.json(fail(reqId, 'PERMISSION_DENIED', 'ท่านไม่มีสิทธิ์ดำเนินการนี้'), 403);
    try {
      assertTransition(fromStatus, toStatus);
    } catch (e) {
      return c.json(fail(reqId, 'SERVICE_REQUEST_TRANSITION_INVALID', (e as Error).message), 400);
    }
  } else if (!canUpdate) {
    const onlyAssigneeChange = Object.keys(body).every((k) => k === 'assigneeId' || k === 'assignedGroupId' || k === 'note');
    if (!onlyAssigneeChange || !canAssign) {
      return c.json(fail(reqId, 'PERMISSION_DENIED', 'ท่านไม่มีสิทธิ์ดำเนินการนี้'), 403);
    }
  }

  if (body.assigneeId !== undefined && !canAssign && !canUpdate) {
    return c.json(fail(reqId, 'PERMISSION_DENIED', 'ท่านไม่มีสิทธิ์มอบหมายผู้รับผิดชอบ'), 403);
  }

  const patch: Record<string, unknown> = { updated_by: actorId };
  const now = new Date();
  const isWaitingStatus = toStatus === STATUS.WAITING_USER || toStatus === STATUS.WAITING_VENDOR;
  if (body.assigneeId !== undefined) patch.assignee_id = body.assigneeId;
  if (body.assignedGroupId !== undefined) patch.assigned_group_id = body.assignedGroupId;
  if (body.priority !== undefined) patch.priority = body.priority;
  if (body.fulfillmentNotes !== undefined) patch.fulfillment_notes = body.fulfillmentNotes;
  if (body.completionEvidence !== undefined) patch.completion_evidence = body.completionEvidence;

  if (isWaitingStatus && !current.sla_paused_at) {
    patch.sla_paused_at = now.toISOString();
    patch.sla_pause_reason = body.note ?? toStatus;
  } else if (!isWaitingStatus && current.sla_paused_at) {
    const pausedMs = Math.max(0, now.getTime() - Date.parse(String(current.sla_paused_at)));
    const pausedMinutes = Math.floor(pausedMs / 60000);
    patch.sla_paused_at = null;
    patch.sla_pause_reason = null;
    patch.sla_paused_minutes = Number(current.sla_paused_minutes ?? 0) + pausedMinutes;
    if (current.due_at && Number.isFinite(pausedMs)) {
      patch.due_at = new Date(Date.parse(String(current.due_at)) + pausedMs).toISOString();
    }
  }
  if (toStatus === STATUS.IN_PROGRESS && !current.fulfillment_started_at) {
    patch.fulfillment_started_at = now.toISOString();
  }

  if (isConfirmPath) {
    patch.status = toStatus;
    patch.requester_confirmed_at = now.toISOString();
    patch.requester_confirmation = toStatus === STATUS.CLOSED;
    if (toStatus === STATUS.CLOSED) {
      patch.closed_at = now.toISOString();
      patch.completed_at = current.completed_at ?? now.toISOString();
    } else {
      patch.completed_at = null;
      // Confirmation time is outside fulfillment SLA; resume the remaining time on rework.
      const confirmationMs = current.completed_at ? Math.max(0, now.getTime() - Date.parse(String(current.completed_at))) : 0;
      if (Number.isFinite(confirmationMs) && confirmationMs > 0) {
        patch.sla_paused_minutes = Number(current.sla_paused_minutes ?? 0) + Math.floor(confirmationMs / 60000);
        if (current.due_at) patch.due_at = new Date(Date.parse(String(current.due_at)) + confirmationMs).toISOString();
      }
    }
  } else if (isCancel) {
    patch.status = STATUS.CANCELLED;
    patch.closed_at = now.toISOString();
    patch.cancel_reason = body.cancelReason ?? body.note;
  } else if (isFinalizing) {
    patch.status = toStatus;
    patch.fulfillment_notes = body.fulfillmentNotes ?? body.note ?? current.fulfillment_notes;
    patch.completed_at = current.completed_at ?? now.toISOString();
    if (toStatus === STATUS.CLOSED) patch.closed_at = now.toISOString();
  } else if (toStatus !== fromStatus) {
    patch.status = toStatus;
  }

  const auditBefore = await loadAuditSnapshot(supabase, 'service_requests', id);
  const { data: updated, error } = await supabase.from('service_requests').update(patch).eq('id', id).select().single();
  if (error) {
    return dbFailJson(c, 'SERVICE_REQUEST_UPDATE_FAILED', error);
  }

  const historyAction = isConfirmPath
    ? toStatus === STATUS.CLOSED
      ? 'ยืนยันผลและปิดงาน'
      : 'ส่งกลับแก้ไข'
    : isCancel
      ? 'ยกเลิกคำขอ'
      : isFinalizing
        ? toStatus === STATUS.PENDING_CONFIRMATION
          ? 'ส่งรอผู้ขอยืนยันผล'
          : 'ปิดงาน'
        : fromStatus === STATUS.PENDING_ASSIGNMENT && toStatus === STATUS.IN_PROGRESS
          ? 'มอบหมายงาน'
          : toStatus !== fromStatus
            ? 'อัปเดตสถานะ'
            : body.assigneeId !== undefined
              ? 'เปลี่ยนผู้รับผิดชอบ'
              : 'บันทึกการดำเนินงาน';

  // Action ที่ requester เป็นผู้ทำเอง (ยืนยัน/ส่งกลับแก้ไข/ยกเลิกด้วยตนเอง) ไม่มีสิทธิ์ staff ใดๆ ที่
  // RLS insert policy ของ service_request_history ต้องการ — ใช้ Admin client เหมือนตอนยื่นคำขอ
  const historyClient = requesterAuthoredHistory ? createAdminClient(c.env) : supabase;
  await historyClient.from('service_request_history').insert({
    request_id: id,
    action: historyAction,
    comment: body.note ?? null,
    status_from: fromStatus,
    status_to: (patch.status as string) ?? fromStatus,
    is_public: true,
    actor_id: actorId,
  });

  await writeAuditLog(c.env, {
    actorId,
    actorEmail: c.get('userEmail'),
    action: 'UPDATE',
    module: 'service_request',
    targetTable: 'service_requests',
    targetId: id,
    detail: body,
    requestId: reqId,
      before: auditBefore,
    after: updated,
});

  if (body.assigneeId && body.assigneeId !== current.assignee_id) {
    await sendNotification(c.env, {
      recipientId: body.assigneeId,
      type: 'service_request_assigned',
      title: `ท่านได้รับมอบหมายคำขอบริการ: ${updated.service_name}`,
      link: `/service-requests/${id}`,
    });
  }
  if (patch.status && patch.status !== fromStatus && current.requester_id !== actorId) {
    await sendNotification(c.env, {
      recipientId: current.requester_id,
      type: 'service_request_status_changed',
      title: `คำขอบริการ "${updated.service_name}" เปลี่ยนสถานะเป็น ${patch.status}`,
      link: `/service-requests/${id}`,
    });
  }

  return c.json(ok(reqId, updated));
});

serviceRequestsRoute.patch(
  '/:id/tasks/:taskId',
  requirePermission('service_request.update'),
  zValidator('json', updateServiceRequestTaskSchema, zodValidationHook),
  async (c) => {
    const supabase = c.get('supabase');
    const reqId = c.get('requestId');
    const actorId = c.get('userId');
    const id = c.req.param('id');
    const taskId = c.req.param('taskId');
    const body = c.req.valid('json');

    const { data: task, error: taskError } = await supabase
      .from('service_request_tasks')
      .select('*')
      .eq('id', taskId)
      .eq('request_id', id)
      .maybeSingle();
    if (taskError || !task) {
      return c.json(fail(reqId, 'SERVICE_REQUEST_TASK_NOT_FOUND', 'ไม่พบงาน Checklist นี้'), 404);
    }
    const { data: request, error: requestError } = await supabase.from('service_requests').select('status').eq('id', id).maybeSingle();
    if (requestError || !request) {
      return c.json(fail(reqId, 'SERVICE_REQUEST_NOT_FOUND', 'ไม่พบคำขอบริการนี้'), 404);
    }
    const blockedStatuses: string[] = [STATUS.PENDING_APPROVAL, STATUS.PENDING_CONFIRMATION, STATUS.CLOSED, STATUS.REJECTED, STATUS.CANCELLED];
    if (blockedStatuses.includes(request.status)) {
      return c.json(fail(reqId, 'SERVICE_REQUEST_NOT_EDITABLE', 'คำขอนี้ไม่อยู่ในสถานะที่แก้ไข Checklist ได้'), 400);
    }
    if (body.status === 'ข้าม' && task.is_required) {
      return c.json(fail(reqId, 'SERVICE_REQUEST_TASK_REQUIRED', 'Checklist ที่บังคับไม่สามารถข้ามได้'), 400);
    }

    const patch: Record<string, unknown> = {
      status: body.status,
      updated_by: actorId,
    };
    if (body.assigneeId !== undefined) patch.assignee_id = body.assigneeId;
    if (body.evidenceLink !== undefined) patch.evidence_link = body.evidenceLink;
    if (body.notes !== undefined) patch.notes = body.notes;
    if (body.status === 'เสร็จสิ้น') {
      patch.completed_at = new Date().toISOString();
      patch.completed_by = actorId;
    } else {
      patch.completed_at = null;
      patch.completed_by = null;
    }

    const { data: updated, error } = await supabase.from('service_request_tasks').update(patch).eq('id', taskId).select().single();
    if (error) {
      return dbFailJson(c, 'SERVICE_REQUEST_TASK_UPDATE_FAILED', error);
    }

    await supabase.from('service_request_history').insert({
      request_id: id,
      action: 'อัปเดต Checklist',
      comment: `${task.task_name}: ${body.status}${body.notes ? ' - ' + body.notes : ''}`,
      is_public: false,
      actor_id: actorId,
    });

    await writeAuditLog(c.env, {
      actorId,
      actorEmail: c.get('userEmail'),
      action: 'UPDATE_TASK',
      module: 'service_request',
      targetTable: 'service_request_tasks',
      targetId: taskId,
      detail: body,
      requestId: reqId,
    });

    return c.json(ok(reqId, updated));
  },
);
