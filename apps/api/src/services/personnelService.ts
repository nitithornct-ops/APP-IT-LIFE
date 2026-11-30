import type { SupabaseClient } from '@supabase/supabase-js';
import type { Context } from 'hono';
import { createAdminClient } from '../lib/supabase';
import type { AppEnv, Bindings } from '../types';
import { dbFailJson } from '../utils/dbError';
import { fail } from '../utils/response';

const conflictMessages: Record<string, string> = {
  LAST_SUPER_ADMIN: 'ไม่สามารถระงับหรือถอดสิทธิ์ผู้ดูแลระบบสูงสุดคนสุดท้ายได้',
  ACCOUNT_EMPLOYMENT_INACTIVE: 'พนักงานพ้นสภาพแล้ว กรุณาดำเนินการรับเข้าทำงานก่อนเปิดบัญชีอีกครั้ง',
  EMPLOYEE_FUTURE_LEAVER_REQUIRES_LIFECYCLE: 'กรุณาใช้ขั้นตอนพ้นสภาพเพื่อกำหนดวันที่มีผลล่วงหน้า',
  EMPLOYEE_MANAGER_SELF_INVALID: 'พนักงานไม่สามารถเป็นหัวหน้างานของตัวเองได้',
  EMPLOYEE_MANAGER_INACTIVE: 'หัวหน้างานต้องเป็นพนักงานที่ยังใช้งานอยู่',
  EMPLOYEE_LIFECYCLE_ALREADY_STARTED: 'รายการนี้เริ่มดำเนินการแล้ว จึงยกเลิกกำหนดการไม่ได้',
  DEPARTMENT_NOT_FOUND: 'ไม่พบหน่วยงานที่ยังเปิดใช้งานตามที่ระบุ',
  POSITION_NOT_FOUND: 'ไม่พบตำแหน่งที่ยังเปิดใช้งานตามที่ระบุ',
  USER_ACCESS_REVIEW_ALREADY_DECIDED: 'รายการทบทวนนี้ถูกตัดสินไปแล้ว กรุณาโหลดข้อมูลใหม่',
  USER_ACCESS_REVIEW_REVOKE_INCOMPLETE: 'เพิกถอนสิทธิ์ไม่ครบ ระบบยกเลิกการเปลี่ยนแปลงครั้งนี้แล้ว',
  USER_ACCESS_REVIEW_REVIEWER_INVALID: 'ผู้ทบทวนต้องมีสิทธิ์จัดการบทบาทและยังใช้งานอยู่',
  ROLE_PERMISSION_APPROVAL_REQUIRED: 'การเปลี่ยนสิทธิ์ระดับสูงต้องผ่านการอนุมัติก่อน',
  ROLE_PERMISSION_APPROVER_NOT_ELIGIBLE: 'ผู้อนุมัติต้องมีสิทธิ์จัดการบทบาทและยังใช้งานอยู่',
  ROLE_PERMISSION_REQUEST_STALE: 'บทบาทมีการเปลี่ยนแปลง กรุณาโหลดข้อมูลล่าสุดก่อนส่งคำขอ',
  ROLE_PERMISSION_REQUEST_CHANGES_INVALID: 'สรุปการเปลี่ยนแปลงไม่ตรงกับสิทธิ์ที่เสนอ กรุณาโหลดข้อมูลใหม่',
};

export function personnelMutationFailure(c: Context<AppEnv>, code: string, error: { code?: string; message?: string } | null) {
  const known = Object.keys(conflictMessages).find((key) => error?.message?.includes(key));
  if (known) return c.json(fail(c.get('requestId'), known, conflictMessages[known]), 409);
  if (error?.message?.includes('USER_ACCESS_REVIEW_SELF_REVIEW_FORBIDDEN')) {
    return c.json(fail(c.get('requestId'), 'USER_ACCESS_REVIEW_SELF_REVIEW_FORBIDDEN', 'ผู้ขอ ผู้ถูกทบทวน และผู้ทบทวนต้องแยกหน้าที่กัน'), 403);
  }
  return dbFailJson(c, code, error);
}

interface AuthSyncJob {
  user_id: string;
  desired_status: 'active' | 'inactive';
  revision: string;
  lease_id: string;
}

/** Claims are leased, bounded and acknowledged by revision so a stale completion
 * cannot discard a newer status change. Failed jobs remain visible for retry. */
export async function dispatchAccountAuthSync(env: Bindings, userId?: string): Promise<{ processed: number; failed: number }> {
  const admin = createAdminClient(env);
  const { data, error } = await admin.rpc('claim_account_auth_sync', { user_id_input: userId ?? null, batch_size_input: userId ? 1 : 25 });
  if (error) throw new Error('ACCOUNT_AUTH_SYNC_CLAIM_FAILED');
  let processed = 0;
  let failed = 0;
  for (const job of (data ?? []) as AuthSyncJob[]) {
    let failure: string | null = null;
    try {
      const result = await admin.auth.admin.updateUserById(job.user_id, { ban_duration: job.desired_status === 'inactive' ? '876000h' : 'none' });
      if (result.error) failure = 'ACCOUNT_AUTH_UPDATE_FAILED';
    } catch {
      failure = 'ACCOUNT_AUTH_UPDATE_FAILED';
    }
    const acknowledged = await admin.rpc('finish_account_auth_sync', {
      user_id_input: job.user_id, revision_input: job.revision, lease_id_input: job.lease_id, error_input: failure,
    });
    if (failure || acknowledged.error || acknowledged.data !== true) failed += 1;
    else processed += 1;
  }
  const refreshed = await admin.rpc('refresh_employee_lifecycle_auth');
  if (refreshed.error) throw new Error('EMPLOYEE_LIFECYCLE_REFRESH_FAILED');
  let terminalQuery = admin.from('account_auth_sync_jobs').select('user_id', { count: 'exact', head: true }).gte('attempts', 8);
  if (userId) terminalQuery = terminalQuery.eq('user_id', userId);
  const terminal = await terminalQuery;
  if (terminal.error) throw new Error('ACCOUNT_AUTH_SYNC_STATUS_FAILED');
  // Exhausted retries remain a reported failure until an operator retries them.
  failed = Math.max(failed, terminal.count ?? 0);
  return { processed, failed };
}

export interface PersonnelLifecycleResult {
  event: { id: string; employee_id: string; status: string; effective_date: string; execution_error: string | null; execution_applied_at: string | null };
  actions: Array<{ target_type: string; status: string; affected_count: number; error_message: string | null; detail: Record<string, unknown> }>;
  scheduled: boolean;
  warning?: string;
}

export async function loadPersonnelLifecycleResult(admin: SupabaseClient, eventId: string): Promise<PersonnelLifecycleResult> {
  const [event, actions] = await Promise.all([
    admin.from('employee_lifecycle_events').select('*').eq('id', eventId).single(),
    admin.from('employee_lifecycle_actions').select('*').eq('lifecycle_event_id', eventId).order('target_type'),
  ]);
  if (event.error || actions.error) throw new Error('EMPLOYEE_LIFECYCLE_RESULT_LOAD_FAILED');
  return { event: event.data, actions: actions.data ?? [], scheduled: !event.data.execution_applied_at && event.data.status === 'PENDING' };
}

export async function executePersonnelLifecycle(env: Bindings, eventId: string, retry = false): Promise<PersonnelLifecycleResult> {
  const admin = createAdminClient(env);
  const { data, error } = await admin.rpc('execute_employee_lifecycle', { event_id_input: eventId, retry_input: retry });
  if (error) throw new Error('EMPLOYEE_LIFECYCLE_EXECUTION_FAILED');
  let warning: string | undefined;
  for (const userId of (data?.accountIds ?? []) as string[]) {
    try {
      const result = await dispatchAccountAuthSync(env, userId);
      if (result.failed) warning = 'บันทึกสถานะแล้ว ระบบจะลองซิงก์บัญชีเข้าสู่ระบบอีกครั้งโดยอัตโนมัติ';
    } catch {
      warning = 'บันทึกสถานะแล้ว ระบบจะลองซิงก์บัญชีเข้าสู่ระบบอีกครั้งโดยอัตโนมัติ';
    }
  }
  return { ...await loadPersonnelLifecycleResult(admin, eventId), ...(warning ? { warning } : {}) };
}

export async function dispatchPersonnelAutomation(env: Bindings, scheduledAt = new Date()): Promise<{ processed: number; failed: number }> {
  const admin = createAdminClient(env);
  const bangkokDay = new Date(scheduledAt.getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const { data, error } = await admin.from('employee_lifecycle_events').select('id')
    .in('status', ['PENDING', 'FAILED']).not('command_payload', 'is', null).is('execution_applied_at', null)
    .lte('effective_date', bangkokDay).lt('execution_attempts', 3).order('effective_date').limit(25);
  if (error) throw new Error('EMPLOYEE_LIFECYCLE_QUEUE_LOAD_FAILED');
  let processed = 0;
  let failed = 0;
  for (const event of data ?? []) {
    try {
      const result = await executePersonnelLifecycle(env, event.id);
      if (result.event.status === 'FAILED') failed += 1;
      else processed += 1;
    } catch {
      failed += 1;
    }
  }
  const sync = await dispatchAccountAuthSync(env);
  const blocked = await admin.from('employee_lifecycle_events').select('id', { count: 'exact', head: true })
    .eq('status', 'FAILED').is('execution_applied_at', null).not('command_payload', 'is', null).gte('execution_attempts', 3);
  if (blocked.error) throw new Error('EMPLOYEE_LIFECYCLE_STATUS_FAILED');
  return { processed: processed + sync.processed, failed: Math.max(failed + sync.failed, blocked.count ?? 0) };
}
