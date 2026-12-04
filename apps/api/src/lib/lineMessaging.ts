import { createAdminClient } from './supabase';
import { isLineNotificationEnabled } from '../services/lineNotificationPreferences';
import type { Bindings } from '../types';

import type { LineMessagePayload } from '@itlife/shared';
export { buildTicketFlexMessage, buildUserNotificationFlexMessage, type LineFlexField, type LineMessagePayload } from '@itlife/shared';

const PUSH_URL = 'https://api.line.me/v2/bot/message/push';
export interface LinePushResult {
  success: boolean;
  error: string | null;
  skipped?: 'preference_disabled';
}

const THAI_DATE_TIME = new Intl.DateTimeFormat('th-TH', {
  timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'short',
});

/** เวลาทุกจุดในการ์ดเป็นเวลาไทยเสมอ ผู้อ่านบนมือถือไม่ต้องแปลงเขตเวลาเอง */
export function formatThaiDateTime(value?: string | Date | null): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return `${THAI_DATE_TIME.format(date)} น.`;
}

/**
 * ลิงก์กลับเข้าระบบสำหรับปุ่มในการ์ด — คืน null เมื่อ deployment ยังไม่ได้ตั้ง PUBLIC_APP_URL
 * รับเฉพาะ path ที่ขึ้นต้นด้วย "/" เพื่อไม่ให้ลิงก์ที่เก็บไว้ในฐานข้อมูลพาผู้ใช้ออกไปนอกระบบ
 */
export function appUrl(env: Bindings, path: string | null | undefined): string | null {
  if (!env.PUBLIC_APP_URL || !path?.startsWith('/')) return null;
  try {
    return new URL(path.slice(1), `${env.PUBLIC_APP_URL.replace(/\/$/, '')}/`).toString();
  } catch {
    return null;
  }
}

/**
 * LINE Messaging API push — port of legacy-gas/Notification.gs's sendLinePushDetailed_.
 * Failures never throw into the caller (ticket status updates must succeed even if the push
 * fails); they're logged to notification_log the same way the legacy system's NotificationLog did.
 */
export async function sendLinePush(
  env: Bindings,
  to: string,
  message: string,
  lineUserId?: string | null,
  richMessage?: LineMessagePayload,
  notificationType?: string | null,
): Promise<LinePushResult> {
  if (env.NOTIFY_LINE_ENABLED !== 'true' || !env.LINE_CHANNEL_ACCESS_TOKEN || !to) {
    return { success: false, error: 'LINE Messaging is disabled or incomplete' };
  }
  if (lineUserId && notificationType && !(await isLineNotificationEnabled(env, lineUserId, notificationType))) {
    return { success: true, error: null, skipped: 'preference_disabled' };
  }
  try {
    const response = await fetch(PUSH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}` },
      body: JSON.stringify({ to, messages: [richMessage ?? { type: 'text', text: message.slice(0, 4900) }] }),
    });
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      const error = `HTTP ${response.status}: ${body.slice(0, 500)}`;
      await logLineNotification(env, to, message, false, error, lineUserId);
      return { success: false, error };
    }
    await logLineNotification(env, to, message, true, null, lineUserId);
    return { success: true, error: null };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    await logLineNotification(env, to, message, false, errorMessage, lineUserId);
    return { success: false, error: errorMessage };
  }
}

/**
 * Resolve the requester's exact LINE destination. LINE-created tickets carry the LINE row id
 * directly; web-created tickets fall back to the one-to-one profile link selected by an admin.
 * A suspended LINE account never receives a push.
 */
export async function resolveTicketRequesterLineTarget(
  env: Bindings,
  requesterLineUserId: string | null,
  requesterUserId?: string | null,
): Promise<{ target: string; lineUserId: string; linkedUserId: string | null } | null> {
  if (!requesterLineUserId && !requesterUserId) return null;
  const admin = createAdminClient(env);
  let query = admin.from('line_users').select('id, line_user_id, linked_user_id, link_status');
  query = requesterLineUserId
    ? query.eq('id', requesterLineUserId)
    : query.eq('linked_user_id', requesterUserId!);
  const { data } = await query.maybeSingle();
  if (!data || data.link_status !== 'Active') return null;
  return {
    target: data.line_user_id as string,
    lineUserId: data.id as string,
    linkedUserId: (data.linked_user_id as string | null) ?? null,
  };
}

/** Resolve one application profile to its unique Active LINE identity. */
export async function resolveUserLineTarget(
  env: Bindings,
  recipientId: string,
): Promise<{ target: string; lineUserId: string } | null> {
  const resolved = await resolveTicketRequesterLineTarget(env, null, recipientId);
  return resolved ? { target: resolved.target, lineUserId: resolved.lineUserId } : null;
}

/** `LINE_DEFAULT_TO` is the shared IT-team room — never a substitute for the actual requester's push target. */
export async function notifyTicketTeam(env: Bindings, message: string, richMessage?: LineMessagePayload): Promise<void> {
  if (!env.LINE_DEFAULT_TO) return;
  await sendLinePush(env, env.LINE_DEFAULT_TO, message, null, richMessage);
}

async function logLineNotification(env: Bindings, to: string, message: string, success: boolean, error: string | null, lineUserId?: string | null): Promise<void> {
  try {
    const admin = createAdminClient(env);
    await admin.from('line_notification_log').insert({
      line_user_id: lineUserId ?? null,
      to_target: to,
      message: message.slice(0, 2000),
      success,
      error,
    });
  } catch (err) {
    console.error(JSON.stringify({ msg: 'line_push_log_failed', error: String(err) }));
  }
}
