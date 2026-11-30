import { zValidator } from '@hono/zod-validator';
import { Hono } from 'hono';
import { createAdminClient } from '../lib/supabase';
import { requireAuth } from '../middleware/auth';
import { requireAnyPermission, requirePermission } from '../middleware/permission';
import { loadAuditSnapshot, writeAuditLog } from '../services/auditService';
import { dispatchAccountAuthSync, executePersonnelLifecycle, loadPersonnelLifecycleResult, personnelMutationFailure } from '../services/personnelService';
import type { AppEnv } from '../types';
import { BulkItemError, runBulk } from '../utils/bulk';
import { checkExportSize, exportFileName, listCsv, type ExportColumn } from '../utils/listExport';
import { IncompleteRowsError, loadReportPages } from '../utils/completeRows';
import { paginationRange, toPaginatedData } from '../utils/pagination';
import { dbFailJson } from '../utils/dbError';
import { fail, ok } from '../utils/response';
import { cleanSearch } from '../utils/search';
import { zodValidationHook } from '../utils/validation';
import {
  bulkUpdateEmployeesSchema,
  createEmployeeSchema,
  employeeLifecycleSchema,
  listEmployeesQuerySchema,
  updateEmployeeSchema,
  type ListEmployeesQuery,
} from '../validators/employees';

/**
 * ทะเบียนพนักงาน — สืบทอดจาก Employees เดิม (Module_Employee.gs) แยกจาก profiles (บัญชี login)
 * เพราะพนักงานบางคนไม่มีบัญชีในระบบ Ticket/Asset (Phase 6 ลำดับถัดไป) จะผูก "เจ้าของ" กับตารางนี้
 */
export const employeesRoute = new Hono<AppEnv>();
employeesRoute.use('*', requireAuth);

/**
 * รายชื่อแบบย่อสำหรับ dropdown เลือกเจ้าของ/ผู้ครอบครองในโมดูลอื่น — คืนเฉพาะฟิลด์ที่จำเป็นต่อการเลือก
 * เท่านั้น ไม่มี email/upn/username_ad/notes ซึ่งเป็นข้อมูลของทะเบียนพนักงานเต็ม (ต้องใช้ employee.manage)
 * ใช้ Admin Client เพราะ RLS ของ employees จำกัดไว้ที่ employee.manage แล้ว — ตรวจสิทธิ์ที่ middleware ด้านบน
 */
employeesRoute.get(
  '/options',
  // เฉพาะสิทธิ์ของหน้าที่เรียกใช้จริงเท่านั้น (ยืม/คืน Asset, CMDB, PM, เบิกจ่ายทรัพย์สินพนักงาน)
  requireAnyPermission(['employee.manage', 'asset.view', 'cmdb.view', 'maintenance.view']),
  async (c) => {
    const reqId = c.get('requestId');
    const admin = createAdminClient(c.env);
    try {
      const data = await loadReportPages('รายชื่อพนักงาน', (start, end) => admin
        .from('employees')
        .select('id, employee_code, prefix_th, first_name_th, last_name_th, nickname, department_id, position_id, manager_employee_id, status', { count: 'exact' })
        .eq('status', 'active')
        .order('first_name_th', { ascending: true }).order('id')
        .range(start, end));
      return c.json(ok(reqId, data));
    } catch (error) {
      return c.json(fail(reqId, 'EMPLOYEE_OPTIONS_FAILED', error instanceof IncompleteRowsError ? error.message : 'ดึงรายชื่อพนักงานไม่สำเร็จ'), 500);
    }
  },
);

/** Normalize once so the list, export count and every export page agree. */
function employeeListFilters({ search, status, departmentId, ownership }: ListEmployeesQuery) {
  return { search: search ? cleanSearch(search) : undefined, status, departmentId, ownership };
}

employeesRoute.get('/', requirePermission('employee.manage'), zValidator('query', listEmployeesQuerySchema, zodValidationHook), async (c) => {
  const supabase = c.get('supabase');
  const reqId = c.get('requestId');
  const { page, pageSize } = c.req.valid('query');
  const { data, count, error } = await supabase
    .rpc('employee_register_rows', { p_filters: employeeListFilters(c.req.valid('query')) }, { count: 'exact' })
    .select('*')
    .order('created_at', { ascending: false }).order('id')
    .range(...paginationRange(page, pageSize));
  if (error) return dbFailJson(c, 'EMPLOYEES_LIST_FAILED', error, 'ดึงรายชื่อพนักงานไม่สำเร็จ');
  if (count === null || !Array.isArray(data)) return c.json(fail(reqId, 'EMPLOYEES_LIST_FAILED', 'ไม่สามารถยืนยันจำนวนพนักงานได้ กรุณาลองใหม่'), 500);
  return c.json(ok(reqId, toPaginatedData(data, count, page, pageSize)));
});

/** ตัวเลขสรุปและจำนวนทรัพย์สินต่อพนักงานสำหรับหน้าทะเบียนรวม */
employeesRoute.get('/overview', requirePermission('employee.manage'), async (c) => {
  const reqId = c.get('requestId');
  const { data, error } = await c.get('supabase').rpc('employee_register_overview');
  if (error) return dbFailJson(c, 'EMPLOYEES_OVERVIEW_FAILED', error, 'ดึงข้อมูลสรุปพนักงานและ Lifecycle ไม่สำเร็จ กรุณาลองใหม่');
  if (!data) return c.json(fail(reqId, 'EMPLOYEES_OVERVIEW_FAILED', 'ไม่ได้รับข้อมูลสรุปพนักงาน กรุณาลองใหม่'), 500);
  return c.json(ok(reqId, data));
});

employeesRoute.post(
  '/',
  requirePermission('employee.manage'),
  zValidator('json', createEmployeeSchema, zodValidationHook),
  async (c) => {
    const supabase = c.get('supabase');
    const reqId = c.get('requestId');
    const actorId = c.get('userId');
    const body = c.req.valid('json');

    const { data, error } = await supabase
      .from('employees')
      .insert({
        employee_code: body.employeeCode,
        prefix_th: body.prefixTh ?? null,
        first_name_th: body.firstNameTh,
        last_name_th: body.lastNameTh,
        nickname: body.nickname ?? null,
        prefix_en: body.prefixEn ?? null,
        first_name_en: body.firstNameEn ?? null,
        last_name_en: body.lastNameEn ?? null,
        department_id: body.departmentId ?? null,
        position_id: body.positionId ?? null,
        manager_employee_id: body.managerEmployeeId ?? null,
        start_date: body.startDate ?? null,
        end_date: body.endDate ?? null,
        employment_status: body.employmentStatus ?? (body.status === 'inactive' ? 'terminated' : 'active'),
        location: body.location ?? null,
        username_ad: body.usernameAd ?? null,
        upn: body.upn ?? null,
        email: body.email || null,
        status: body.status ?? 'active',
        notes: body.notes ?? null,
        created_by: actorId,
      })
      .select()
      .single();

    if (error) {
      return dbFailJson(c, 'EMPLOYEE_CREATE_FAILED', error);
    }

    await writeAuditLog(c.env, {
      actorId,
      actorEmail: c.get('userEmail'),
      action: 'CREATE',
      module: 'employee',
      targetTable: 'employees',
      targetId: data.id,
      detail: body,
      requestId: reqId,
    });

    return c.json(ok(reqId, data), 201);
  },
);

/** แถวดิบของพนักงานเท่าที่การส่งออกต้องใช้ */
interface EmployeeExportRow extends Record<string, unknown> {
  employee_code: string | null;
  prefix_th: string | null;
  first_name_th: string | null;
  last_name_th: string | null;
  nickname: string | null;
  first_name_en: string | null;
  last_name_en: string | null;
  username_ad: string | null;
  upn: string | null;
  email: string | null;
  status: string | null;
  manager_employee_id: string | null;
  start_date: string | null;
  end_date: string | null;
  employment_status: string | null;
  location: string | null;
  department: { name_th: string | null } | null;
  position: { name_th: string | null } | null;
}

const EMPLOYEE_EXPORT_COLUMNS: ExportColumn<EmployeeExportRow>[] = [
  { label: 'รหัสพนักงาน', value: (row) => row.employee_code },
  { label: 'ชื่อ-นามสกุล', value: (row) => `${row.prefix_th ?? ''}${row.first_name_th ?? ''} ${row.last_name_th ?? ''}`.trim() },
  { label: 'ชื่อเล่น', value: (row) => row.nickname },
  { label: 'ชื่อภาษาอังกฤษ', value: (row) => `${row.first_name_en ?? ''} ${row.last_name_en ?? ''}`.trim() },
  { label: 'ตำแหน่ง', value: (row) => row.position?.name_th ?? '' },
  { label: 'Department', value: (row) => row.department?.name_th ?? '' },
  { label: 'บัญชี AD', value: (row) => row.username_ad },
  { label: 'UPN / Email', value: (row) => row.upn || row.email },
  { label: 'Manager Employee ID', value: (row) => row.manager_employee_id },
  { label: 'Start Date', value: (row) => row.start_date },
  { label: 'End Date', value: (row) => row.end_date },
  { label: 'Employment Status', value: (row) => row.employment_status },
  { label: 'Location', value: (row) => row.location },
  { label: 'สถานะ', value: (row) => row.status },
];

/**
 * ส่งออกทะเบียนพนักงานทั้งชุดตามตัวกรองที่ตั้งไว้ — ไม่ใช่แค่หน้าที่เปิดอยู่
 *
 * ไฟล์นี้มีบัญชี AD และอีเมลของทุกคนในองค์กร จึงต้องมีสิทธิ์ employee.manage เท่ากับหน้าทะเบียน
 * และเขียน audit log ทุกครั้ง — ดูรายคนบนหน้าจอกับดึงทั้งองค์กรออกไปเป็นคนละเรื่องกัน
 *
 * ต้องมาก่อน route '/:id' ไม่งั้น Hono จะจับ 'export' เป็น id
 */
employeesRoute.get(
  '/export',
  requirePermission('employee.manage'),
  zValidator('query', listEmployeesQuerySchema, zodValidationHook),
  async (c) => {
    const supabase = c.get('supabase');
    const reqId = c.get('requestId');
    const filters = employeeListFilters(c.req.valid('query'));

    // นับก่อน เพื่อไม่ต้องดึงของที่รู้อยู่แล้วว่าส่งออกไม่ได้
    const { count, error: countError } = await supabase.rpc('employee_register_rows', { p_filters: filters }, { head: true, count: 'exact' });
    if (countError) return dbFailJson(c, 'EMPLOYEES_EXPORT_FAILED', countError, 'นับรายการเพื่อส่งออกไม่สำเร็จ');
    if (count === null) return c.json(fail(reqId, 'EMPLOYEES_EXPORT_FAILED', 'ไม่สามารถยืนยันจำนวนข้อมูลเพื่อส่งออกได้ กรุณาลองใหม่'), 500);

    const tooLarge = checkExportSize(count);
    if (tooLarge) return c.json(fail(reqId, 'EXPORT_TOO_LARGE', tooLarge.message), 400);

    let rows: EmployeeExportRow[];
    try {
      const complete = await loadReportPages('ทะเบียนพนักงาน', (start, end) => supabase
        .rpc('employee_register_rows', { p_filters: filters }, { count: 'exact' })
        .select(
          'id, ' +
          'employee_code, prefix_th, first_name_th, last_name_th, nickname, first_name_en, last_name_en, ' +
          'username_ad, upn, email, status, manager_employee_id, start_date, end_date, employment_status, location, department:departments(name_th), position:positions(name_th)',
        )
        .order('first_name_th', { ascending: true }).order('id')
        .range(start, end));
      if (complete.length !== count) throw new IncompleteRowsError('ข้อมูลทะเบียนพนักงานเปลี่ยนระหว่างส่งออก กรุณาลองใหม่');
      rows = complete as EmployeeExportRow[];
    } catch (error) {
      return c.json(fail(reqId, 'EMPLOYEES_EXPORT_FAILED', error instanceof IncompleteRowsError ? error.message : 'ดึงข้อมูลเพื่อส่งออกไม่สำเร็จ'), 500);
    }
    await writeAuditLog(c.env, {
      actorId: c.get('userId'),
      actorEmail: c.get('userEmail'),
      action: 'EXPORT',
      module: 'employee',
      targetTable: 'employees',
      detail: { filters, rowCount: rows.length },
      requestId: reqId,
    });

    return c.json(ok(reqId, {
      filename: exportFileName('employees'),
      csv: listCsv(EMPLOYEE_EXPORT_COLUMNS, rows),
      rowCount: rows.length,
    }));
  },
);

/**
 * แก้ไขพนักงานหลายคนพร้อมกัน — ย้ายแผนก หรือเปลี่ยนสถานะ active/inactive
 *
 * รองรับเฉพาะสองอย่างนี้เพราะเป็นงานที่เกิดกับคนหลายคนพร้อมกันจริง (ย้ายทั้งแผนก, ปิดสถานะ
 * ตามรอบพ้นสภาพ) ส่วนชื่อ รหัสพนักงาน บัญชี AD เป็นข้อมูลเฉพาะตัว ต้องแก้ทีละคนเสมอ
 *
 * เขียน audit log ทีละรายการ ไม่ใช่รายชุด — ทะเบียนพนักงานเป็นต้นทางของเจ้าของทรัพย์สิน
 * งาน ISMS จึงต้องตรวจย้อนได้ว่าใครย้ายใครไปแผนกไหนเมื่อไร
 *
 * ต้องมาก่อน route '/:id' ไม่งั้น Hono จะจับ 'bulk' เป็น id
 */
employeesRoute.patch(
  '/bulk',
  requirePermission('employee.manage'),
  zValidator('json', bulkUpdateEmployeesSchema, zodValidationHook),
  async (c) => {
    const supabase = c.get('supabase');
    const reqId = c.get('requestId');
    const actorId = c.get('userId');
    const { ids, status, departmentId } = c.req.valid('json');

    const { data: currentRows, error: loadError } = await supabase.from('employees').select('*').in('id', ids);
    if (loadError) return dbFailJson(c, 'EMPLOYEES_BULK_LOAD_FAILED', loadError);
    const byId = new Map((currentRows ?? []).map((row) => [String(row.id), row]));

    const result = await runBulk(ids, async (id) => {
      const current = byId.get(id);
      if (!current) throw new BulkItemError('EMPLOYEE_NOT_FOUND', 'ไม่พบพนักงานคนนี้ หรือท่านไม่มีสิทธิ์เข้าถึง');

      const patch: Record<string, unknown> = { updated_by: actorId };
      if (status !== undefined) {
        patch.status = status;
        patch.employment_status = status === 'inactive' ? 'terminated' : 'active';
      }
      if (departmentId !== undefined) patch.department_id = departmentId;

      const auditBefore = await loadAuditSnapshot(supabase, 'employees', id);
      const { data: updated, error } = await supabase.from('employees').update(patch).eq('id', id).select().single();
      if (error || !updated) {
        throw new BulkItemError(error?.message?.includes('LAST_SUPER_ADMIN') ? 'LAST_SUPER_ADMIN' : 'EMPLOYEE_UPDATE_FAILED', `${current.employee_code ?? id}: บันทึกไม่สำเร็จ`);
      }

      await writeAuditLog(c.env, {
        actorId,
        actorEmail: c.get('userEmail'),
        action: 'UPDATE',
        module: 'employee',
        targetTable: 'employees',
        targetId: id,
        detail: { status, departmentId, bulk: true },
        requestId: reqId,
        before: auditBefore,
        after: updated,
      });

      return { id, employeeCode: String(updated.employee_code ?? ''), status: String(updated.status) };
    });

    return c.json(ok(reqId, result));
  },
);

employeesRoute.patch(
  '/:id',
  requirePermission('employee.manage'),
  zValidator('json', updateEmployeeSchema, zodValidationHook),
  async (c) => {
    const supabase = c.get('supabase');
    const reqId = c.get('requestId');
    const actorId = c.get('userId');
    const id = c.req.param('id');
    const body = c.req.valid('json');

    const patch: Record<string, unknown> = { updated_by: actorId };
    if (body.employeeCode !== undefined) patch.employee_code = body.employeeCode;
    if (body.prefixTh !== undefined) patch.prefix_th = body.prefixTh;
    if (body.firstNameTh !== undefined) patch.first_name_th = body.firstNameTh;
    if (body.lastNameTh !== undefined) patch.last_name_th = body.lastNameTh;
    if (body.nickname !== undefined) patch.nickname = body.nickname;
    if (body.prefixEn !== undefined) patch.prefix_en = body.prefixEn;
    if (body.firstNameEn !== undefined) patch.first_name_en = body.firstNameEn;
    if (body.lastNameEn !== undefined) patch.last_name_en = body.lastNameEn;
    if (body.departmentId !== undefined) patch.department_id = body.departmentId;
    if (body.positionId !== undefined) patch.position_id = body.positionId;
    if (body.managerEmployeeId !== undefined) patch.manager_employee_id = body.managerEmployeeId;
    if (body.startDate !== undefined) patch.start_date = body.startDate;
    if (body.endDate !== undefined) patch.end_date = body.endDate;
    if (body.employmentStatus !== undefined) patch.employment_status = body.employmentStatus;
    if (body.location !== undefined) patch.location = body.location;
    if (body.usernameAd !== undefined) patch.username_ad = body.usernameAd;
    if (body.upn !== undefined) patch.upn = body.upn;
    if (body.email !== undefined) patch.email = body.email || null;
    if (body.notes !== undefined) patch.notes = body.notes;
    if (body.status !== undefined) {
      patch.status = body.status;
      if (body.employmentStatus === undefined) patch.employment_status = body.status === 'inactive' ? 'terminated' : 'active';
    }

    const auditBefore = await loadAuditSnapshot(supabase, 'employees', id);
    const { data, error } = await supabase.from('employees').update(patch).eq('id', id).select().single();
    if (error) {
      return personnelMutationFailure(c, 'EMPLOYEE_UPDATE_FAILED', error);
    }

    await writeAuditLog(c.env, {
      actorId,
      actorEmail: c.get('userEmail'),
      action: 'UPDATE',
      module: 'employee',
      targetTable: 'employees',
      targetId: id,
      detail: body,
      requestId: reqId,
          before: auditBefore,
      after: data,
});

    return c.json(ok(reqId, data));
  },
);

employeesRoute.get('/:id/lifecycle', requirePermission('employee.manage'), async (c) => {
  const admin = createAdminClient(c.env);
  const reqId = c.get('requestId');
  const employeeId = c.req.param('id') ?? '';
  const events = await admin.from('employee_lifecycle_events').select('*').eq('employee_id', employeeId).order('created_at', { ascending: false }).limit(100);
  if (events.error) return dbFailJson(c, 'EMPLOYEE_LIFECYCLE_LIST_FAILED', events.error);
  const eventIds = (events.data ?? []).map((item) => item.id);
  const actions = eventIds.length
    ? await admin.from('employee_lifecycle_actions').select('*').in('lifecycle_event_id', eventIds).order('created_at', { ascending: false }).limit(500)
    : { data: [], error: null };
  if (actions.error) return dbFailJson(c, 'EMPLOYEE_LIFECYCLE_ACTIONS_LIST_FAILED', actions.error);
  return c.json(ok(reqId, { events: events.data ?? [], actions: actions.data ?? [] }));
});

employeesRoute.post(
  '/:id/lifecycle',
  requirePermission('employee.manage'),
  zValidator('json', employeeLifecycleSchema, zodValidationHook),
  async (c) => {
    const admin = createAdminClient(c.env);
    const { data: event, error } = await admin.rpc('request_employee_lifecycle', {
      employee_id_input: c.req.param('id'), payload_input: c.req.valid('json'),
      actor_id_input: c.get('userId'), actor_email_input: c.get('userEmail'),
    });
    if (error) return personnelMutationFailure(c, 'EMPLOYEE_LIFECYCLE_CREATE_FAILED', error);
    const result = await executePersonnelLifecycle(c.env, event.id);
    return c.json(ok(c.get('requestId'), result), result.event.status === 'FAILED' ? 207 : 201);
  },
);

employeesRoute.post('/:id/lifecycle/:eventId/retry', requirePermission('employee.manage'), async (c) => {
  const admin = createAdminClient(c.env);
  const { data: event, error } = await admin.from('employee_lifecycle_events').select('id,status,execution_applied_at')
    .eq('id', c.req.param('eventId')).eq('employee_id', c.req.param('id')).maybeSingle();
  if (error) return dbFailJson(c, 'EMPLOYEE_LIFECYCLE_LOAD_FAILED', error);
  if (!event) return c.json(fail(c.get('requestId'), 'EMPLOYEE_LIFECYCLE_NOT_FOUND', 'ไม่พบรายการดำเนินการของพนักงาน'), 404);
  // A retry must never replay the directory/asset/license transaction already applied.
  if (event.execution_applied_at) {
    const { data: action, error: actionError } = await admin.from('employee_lifecycle_actions').select('detail')
      .eq('lifecycle_event_id', event.id).eq('target_type', 'user').maybeSingle();
    if (actionError) return dbFailJson(c, 'EMPLOYEE_LIFECYCLE_LOAD_FAILED', actionError);
    for (const userId of (action?.detail?.accountIds ?? []) as string[]) {
      const queued = await admin.rpc('queue_account_auth_sync', { user_id_input: userId });
      if (queued.error) return dbFailJson(c, 'ACCOUNT_AUTH_SYNC_QUEUE_FAILED', queued.error);
      await dispatchAccountAuthSync(c.env, userId);
    }
    return c.json(ok(c.get('requestId'), await loadPersonnelLifecycleResult(admin, event.id)));
  }
  const result = await executePersonnelLifecycle(c.env, event.id, true);
  return c.json(ok(c.get('requestId'), result), result.event.status === 'FAILED' ? 207 : 200);
});

employeesRoute.post('/:id/lifecycle/:eventId/cancel', requirePermission('employee.manage'), async (c) => {
  const admin = createAdminClient(c.env);
  const { error } = await admin.rpc('cancel_employee_lifecycle', {
    event_id_input: c.req.param('eventId'), employee_id_input: c.req.param('id'), actor_id_input: c.get('userId'),
  });
  if (error) return personnelMutationFailure(c, 'EMPLOYEE_LIFECYCLE_CANCEL_FAILED', error);
  return c.json(ok(c.get('requestId'), await loadPersonnelLifecycleResult(admin, c.req.param('eventId'))));
});
