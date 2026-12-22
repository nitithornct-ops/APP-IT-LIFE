import { publishedTicketIntake, validateIntake } from '../services/ticketIntake';
import { zValidator } from '@hono/zod-validator';
import type { Context, MiddlewareHandler } from 'hono';
import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { calculateTicketOverallRating, lineUsernameBase } from '@itlife/shared';
import {
  completeLineLoginCallback, createLineLoginUrl, getLineLoginConfigStatus, hashSessionToken, randomToken, sessionHours, verifyLineBrowserProof,
} from '../lib/lineAuth';
import { decideSelfLink } from '../services/lineLinkService';
import {
  getLineNotificationPreferences, normalizeDisabledLineNotificationTypes,
} from '../services/lineNotificationPreferences';
import { appUrl, buildTicketFlexMessage, formatThaiDateTime, notifyTicketTeam, sendLinePush } from '../lib/lineMessaging';
import { ticketConsentEvidence } from '../lib/privacyNotice';
import { createAdminClient, createPublicAuthClient, embeddedName } from '../lib/supabase';
import { requireAuth } from '../middleware/auth';
import { requirePermission } from '../middleware/permission';
import { clientIp, edgeRateLimit, rateLimit } from '../middleware/rateLimit';
import { writeAuditLog } from '../services/auditService';
import { consumeLoginChallenge, issueLoginChallenge } from '../services/loginChallengeService';
import { sendNotification } from '../services/notificationService';
import { createSignedUrl, deleteFile, uploadPublicTicketFile } from '../services/storageService';
import { addTicketBusinessHours, parseTicketBusinessCalendar } from '../services/ticketSlaService';
import { TICKET_SIGNATURE_BUCKET, uploadRequesterSignature } from '../services/ticketSignatureService';
import { verifyTurnstile } from '../services/turnstileService';
import type { AppEnv, LineUserProfile } from '../types';
import { dbFailJson } from '../utils/dbError';
import { verifyFileSignature } from '../utils/fileSignature';
import { fail, ok } from '../utils/response';
import { zodValidationHook } from '../utils/validation';
import { MAX_FILE_SIZE_BYTES } from '../validators/files';
import { ratingsMatchCriteria } from './tickets';
import {
  lineAdminListQuerySchema, lineAdminUpdateLinkSchema, lineAdminUpdateStatusSchema,
  lineLoginRequestSchema, lineLoginStartQuerySchema, lineProfileSchema, lineRegistrationSchema, lineSubmitTicketSchema, lineTicketFeedbackSchema,
  lineLinkConsentSchema, lineNotificationPreferencesSchema, lineTicketMessageSchema, lineTicketReopenSchema,
} from '../validators/line';

/**
 * Public LINE ticket portal — port of legacy-gas/LineAuth.gs + the LINE-facing parts of
 * Module_Ticket.gs. Portal/onboarding requests use the separate LINE session and
 * service-role queries with authorization enforced by the LINE middleware.
 * Explicitly enrolled identities can exchange that proof for a normal application session.
 * The admin account-management routes at the bottom use normal Supabase auth and permissions.
 */
export const lineRoute = new Hono<AppEnv>();

const MAX_LINE_TICKET_ATTACHMENTS = 5;
const LINE_OAUTH_BINDING_COOKIE = '__Host-line_oauth_binding';
const LINE_OAUTH_BINDING_MAX_AGE = 1800;
const LINE_LINK_CONSENT_VERSION = 'line-account-link-v1';
const LINE_LINK_CONSENT_TEXT = 'ผู้ใช้ยืนยันว่าอนุญาตให้ระบบเชื่อมบัญชี LINE นี้กับบัญชีผู้ใช้ในระบบ เพื่อรับการแจ้งเตือนที่เกี่ยวข้อง';
/** ใบที่เดินจบแล้วไม่รับข้อความเพิ่ม — ผู้แจ้งต้องเปิดใบใหม่แทนการต่อท้ายใบเดิม */
const LINE_TICKET_MESSAGE_CLOSED_STATUSES = ['ปิดงาน', 'ยกเลิก', 'ยกระดับเป็น Incident'];
const LINE_TICKET_ATTACHMENT_MIME_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf'] as const;

type LineUserRecord = LineUserProfile;

interface LineLinkedAccountRow {
  id: string;
  display_name: string | null;
  picture_url: string | null;
  full_name: string | null;
  link_status: string | null;
  friend_status: string | null;
  linked_at: string | null;
  last_used_at: string | null;
  unlinked_at?: string | null;
  linked_user_id?: string | null;
  line_sso_user_id?: string | null;
}

/** สิ่งที่เจ้าของบัญชีควรเห็นเกี่ยวกับการเชื่อมของตัวเอง ไม่รวม line_user_id ที่เป็นรหัสภายใน */
function selfLinkAccount(row: LineLinkedAccountRow) {
  return {
    id: row.id,
    displayName: row.display_name ?? '',
    pictureUrl: row.picture_url ?? '',
    fullName: row.full_name ?? '',
    linkStatus: row.link_status ?? 'Active',
    friendStatus: row.friend_status ?? 'Unknown',
    linkedAt: row.linked_at ?? null,
    lastUsedAt: row.last_used_at ?? null,
    loginEnabled: Boolean(row.linked_user_id && row.line_sso_user_id === row.linked_user_id),
  };
}

function maskLineUserId(lineUserId: string | null | undefined): string | null {
  if (!lineUserId) return null;
  if (lineUserId.length <= 8) return `${lineUserId.slice(0, 2)}••••`;
  return `${lineUserId.slice(0, 4)}••••••••${lineUserId.slice(-4)}`;
}

async function canRevealFullLineUserId(c: Context<AppEnv>): Promise<boolean> {
  const supabase = c.get('supabase');
  const [superAdmin, itAdmin] = await Promise.all([
    supabase.rpc('has_role', { role_key_input: 'super_admin' }),
    supabase.rpc('has_role', { role_key_input: 'it_admin' }),
  ]);
  return superAdmin.data === true || itAdmin.data === true;
}

function serializeLineAdminRow(row: Record<string, unknown>, revealFullLineUserId: boolean) {
  const lineUserId = typeof row.line_user_id === 'string' ? row.line_user_id : null;
  return {
    id: row.id,
    ...(revealFullLineUserId && lineUserId ? { line_user_id: lineUserId } : {}),
    line_user_id_masked: maskLineUserId(lineUserId),
    display_name: row.display_name ?? null,
    picture_url: row.picture_url ?? null,
    full_name: row.full_name ?? null,
    linked_user_id: row.linked_user_id ?? null,
    link_state: row.linked_user_id ? 'Linked' : 'Unlinked',
    link_status: row.link_status ?? null,
    friend_status: row.friend_status ?? null,
    last_login_at: row.last_login_at ?? null,
    last_used_at: row.last_used_at ?? null,
    linked_at: row.linked_at ?? null,
    unlinked_at: row.unlinked_at ?? null,
    unlinked_reason: row.unlinked_reason ?? null,
    consent_acknowledged: Boolean(row.link_consent_at),
  };
}

interface LineSessionContext {
  token: string;
  user: LineUserRecord;
  browserBindingHash: string | null;
}

async function loadLineSession(c: Context<AppEnv>): Promise<LineSessionContext | null> {
  const token = c.req.header('x-line-session') ?? '';
  if (!/^[0-9a-f]{64}$/i.test(token) || !c.env.LINE_SESSION_SECRET) return null;
  const hash = await hashSessionToken(c.env.LINE_SESSION_SECRET, token);
  const admin = createAdminClient(c.env);
  const { data: session } = await admin
    .from('line_sessions')
    .select('id, expires_at, revoked_at, last_seen_at, line_user_id, browser_binding_hash, line_users(*)')
    .eq('session_hash', hash)
    .maybeSingle();
  if (!session || session.revoked_at || new Date(session.expires_at).getTime() <= Date.now()) return null;
  const user = Array.isArray(session.line_users) ? session.line_users[0] : session.line_users;
  if (!user) return null;

  const lastSeen = session.last_seen_at ? new Date(session.last_seen_at).getTime() : 0;
  if (Date.now() - lastSeen > 30 * 60_000) {
    await admin.from('line_sessions').update({ last_seen_at: new Date().toISOString() }).eq('id', session.id);
  }
  const lineUser = user as LineUserRecord;
  const lastUsed = lineUser.last_used_at ? new Date(lineUser.last_used_at).getTime() : 0;
  if (Date.now() - lastUsed > 5 * 60_000) {
    const now = new Date().toISOString();
    await admin.from('line_users').update({ last_used_at: now }).eq('id', lineUser.id);
    lineUser.last_used_at = now;
  }
  return { token, user: lineUser, browserBindingHash: session.browser_binding_hash ?? null };
}

/** Any known LINE identity with a valid session. */
const requireLineSession: MiddlewareHandler<AppEnv> = async (c, next) => {
  const session = await loadLineSession(c);
  if (!session) return c.json(fail(c.get('requestId'), 'LINE_SESSION_REQUIRED', 'LINE session หมดอายุ กรุณาเข้าสู่ระบบใหม่'), 401);
  c.set('lineSession', session);
  await next();
};

/** Ticket actions use the LINE identity directly. Admins may still suspend an abusive or compromised account. */
const requireUsableLineSession: MiddlewareHandler<AppEnv> = async (c, next) => {
  const session = await loadLineSession(c);
  if (!session) return c.json(fail(c.get('requestId'), 'LINE_SESSION_REQUIRED', 'LINE session หมดอายุ กรุณาเข้าสู่ระบบใหม่'), 401);
  if (session.user.link_status === 'Suspended') {
    return c.json(fail(c.get('requestId'), 'LINE_ACCOUNT_SUSPENDED', 'บัญชี LINE นี้ถูกระงับ กรุณาติดต่อส่วนงาน IT'), 403);
  }
  c.set('lineSession', session);
  await next();
};

/** System-account operations also require the verifier held by the initiating browser tab. */
const requireLineBrowserSession: MiddlewareHandler<AppEnv> = async (c, next) => {
  const session = c.get('lineSession');
  const proof = c.req.header('x-line-browser-proof') ?? '';
  if (!session?.browserBindingHash || !c.env.LINE_SESSION_SECRET
    || !(await verifyLineBrowserProof(c.env.LINE_SESSION_SECRET, proof, session.browserBindingHash))) {
    return c.json(fail(c.get('requestId'), 'LINE_BROWSER_PROOF_REQUIRED', 'กรุณาเริ่มเข้าสู่ระบบ LINE ใหม่จากหน้านี้'), 401);
  }
  await next();
};

function clientProfile(user: LineUserRecord) {
  return {
    displayName: user.display_name ?? '',
    pictureUrl: user.picture_url ?? '',
    fullName: user.full_name ?? '',
    department: user.department ?? '',
    linkStatus: user.link_status === 'Suspended' ? 'Suspended' : 'Active',
    friendStatus: user.friend_status ?? 'Unknown',
    // คนละเรื่องกับ linkStatus ด้านบน ซึ่งบอกแค่ว่าบัญชี LINE ถูกระงับหรือไม่
    // ช่องนี้คือตัวชี้ขาดว่าจะได้รับการแจ้งเตือนของงานในระบบ ไม่ใช่แค่ใบที่แจ้งผ่าน LINE เอง
    linkedToSystemAccount: Boolean(user.linked_user_id),
    employeeCode: user.employee_code ?? null,
    systemUserId: user.line_sso_user_id && user.line_sso_user_id === user.linked_user_id ? user.line_sso_user_id : null,
  };
}

lineRoute.get('/bootstrap', async (c) => {
  const reqId = c.get('requestId');
  const status = getLineLoginConfigStatus(c.env);
  const session = await loadLineSession(c);
  return c.json(ok(reqId, {
    configured: status.configured,
    enabled: status.enabled,
    message: status.message,
    authenticated: Boolean(session),
    requireEmployeeLink: false,
    profile: session ? clientProfile(session.user) : null,
  }));
});

lineRoute.get('/ticket-categories', async (c) => {
  const reqId = c.get('requestId');
  const admin = createAdminClient(c.env);
  // ส่ง SLA มาด้วยเพื่อให้หน้าแจ้งซ่อมบอกผู้แจ้งได้ว่าจะได้รับการตอบรับภายในกี่ชั่วโมง
  const { data, error } = await admin
    .from('ticket_categories')
    .select('id, name, default_priority, response_sla_hours, resolution_sla_hours, sla_hours')
    .eq('status', 'active')
    .order('name');
  if (error) return dbFailJson(c, 'LINE_CATEGORIES_LOAD_FAILED', error);
  return c.json(ok(reqId, data ?? []));
});

lineRoute.post(
  '/login-url',
  edgeRateLimit({ keyFn: (c) => `line_login_url:${clientIp(c)}` }),
  rateLimit({ windowMs: 60_000, max: 20, keyFn: (c) => `line_login_url:${clientIp(c)}` }),
  zValidator('json', lineLoginRequestSchema, zodValidationHook),
  async (c) => {
    const reqId = c.get('requestId');
    const { turnstileToken, browserProofHash, returnMode = 'report' } = c.req.valid('json');
    const status = getLineLoginConfigStatus(c.env);
    if (!status.configured) return c.json(fail(reqId, 'LINE_LOGIN_NOT_CONFIGURED', status.message), 503);
    let expectedHostname = c.env.TURNSTILE_EXPECTED_HOSTNAME?.trim() ?? '';
    if (!expectedHostname && c.env.PUBLIC_APP_URL) {
      try { expectedHostname = new URL(c.env.PUBLIC_APP_URL).hostname; } catch { /* invalid configuration fails closed */ }
    }
    if (!c.env.TURNSTILE_SECRET_KEY?.trim() || !expectedHostname) {
      return c.json(fail(reqId, 'LINE_LOGIN_UNAVAILABLE', 'ระบบยืนยันความปลอดภัยยังไม่พร้อมใช้งาน กรุณาติดต่อส่วนงาน IT'), 503);
    }
    if (!(await verifyTurnstile({ ...c.env, TURNSTILE_EXPECTED_HOSTNAME: expectedHostname }, turnstileToken, 'login', clientIp(c)))) {
      return c.json(fail(reqId, 'LINE_LOGIN_CAPTCHA_FAILED', 'ยืนยันความปลอดภัยไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'), 400);
    }
    try {
      const challenge = await issueLoginChallenge(createAdminClient(c.env), {
        flow: 'line', identifier: `${returnMode}:${browserProofHash}`, ip: clientIp(c), userAgent: c.req.header('user-agent') ?? '',
      });
      const url = new URL('/api/v1/line/login-start', c.req.url);
      url.searchParams.set('returnMode', returnMode);
      url.searchParams.set('challenge', challenge);
      url.searchParams.set('browser', browserProofHash);
      c.header('Cache-Control', 'no-store');
      return c.json(ok(reqId, { url: url.toString() }));
    } catch (error) {
      return dbFailJson(c, 'LINE_LOGIN_CHALLENGE_FAILED', error instanceof Error ? error : { message: String(error) }, 'เตรียม LINE Login ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    }
  },
);

/** Top-level navigation sets an HttpOnly browser binding before leaving for LINE. */
lineRoute.get(
  '/login-start',
  edgeRateLimit({ keyFn: (c) => `line_login_start:${clientIp(c)}` }),
  rateLimit({ windowMs: 60_000, max: 20, keyFn: (c) => `line_login_start:${clientIp(c)}` }),
  zValidator('query', lineLoginStartQuerySchema, zodValidationHook),
  async (c) => {
    const { challenge, browser, returnMode = 'report' } = c.req.valid('query');
    const valid = await consumeLoginChallenge(createAdminClient(c.env), {
      token: challenge, flow: 'line', identifier: `${returnMode}:${browser}`, ip: clientIp(c), userAgent: c.req.header('user-agent') ?? '',
    });
    if (!valid) return c.json(fail(c.get('requestId'), 'LINE_LOGIN_CHALLENGE_INVALID', 'คำขอเข้าสู่ระบบหมดอายุ กรุณาลองใหม่อีกครั้ง'), 401);
    try {
      const browserBinding = randomToken();
      const url = await createLineLoginUrl(c.env, returnMode, browserBinding, browser);
      setCookie(c, LINE_OAUTH_BINDING_COOKIE, browserBinding, {
        httpOnly: true,
        secure: true,
        sameSite: 'Lax',
        path: '/',
        maxAge: LINE_OAUTH_BINDING_MAX_AGE,
      });
      c.header('Cache-Control', 'no-store');
      c.header('Referrer-Policy', 'no-referrer');
      return c.redirect(url, 302);
    } catch (error) {
      return dbFailJson(c, 'LINE_LOGIN_NOT_CONFIGURED', error instanceof Error ? error : { message: String(error) }, 'LINE Login ยังใช้งานไม่ได้');
    }
  },
);

/** LINE redirects the browser here directly (not an XHR) — always respond with a redirect, never JSON, so the user lands back on a normal page. */
lineRoute.get('/callback', async (c) => {
  const query = c.req.query();
  const frontendBase = c.env.PUBLIC_APP_URL || new URL(c.req.url).origin;
  const browserBinding = getCookie(c, LINE_OAUTH_BINDING_COOKIE);
  deleteCookie(c, LINE_OAUTH_BINDING_COOKIE, { path: '/', secure: true, sameSite: 'Lax' });
  c.header('Cache-Control', 'no-store');
  try {
    const result = await completeLineLoginCallback(c.env, query, browserBinding);
    const admin = createAdminClient(c.env);
    const now = new Date().toISOString();

    const { data: existing, error: lookupError } = await admin.from('line_users').select('id').ilike('line_user_id', result.lineUserId).maybeSingle();
    if (lookupError) throw new Error('ตรวจสอบบัญชี LINE ไม่สำเร็จ');
    // Only provider-owned fields are refreshed. A concurrent registration or
    // administrator update must never have its account link/status overwritten.
    const providerFields = {
      display_name: result.displayName,
      picture_url: result.pictureUrl,
      friend_status: result.friendStatus,
      last_login_at: now,
    };
    let { data: user, error } = existing
      ? await admin.from('line_users').update(providerFields).eq('id', existing.id).select('id').single()
      : await admin.from('line_users').insert({ ...providerFields, line_user_id: result.lineUserId, link_status: 'Active' }).select('id').single();
    if (error?.code === '23505' && !existing) {
      // Two first-time OAuth callbacks may arrive together. Reuse the row that won.
      const current = await admin.from('line_users').select('id').ilike('line_user_id', result.lineUserId).maybeSingle();
      if (!current.error && current.data) {
        ({ data: user, error } = await admin.from('line_users').update(providerFields).eq('id', current.data.id).select('id').single());
      }
    }
    if (error || !user) throw new Error('บันทึกบัญชี LINE ไม่สำเร็จ');

    const token = randomToken();
    // completeLineLoginCallback above already validated LINE config (throws otherwise), so the secret is set here.
    const hash = await hashSessionToken(c.env.LINE_SESSION_SECRET!, token);
    const { error: sessionError } = await admin.from('line_sessions').insert({
      session_hash: hash,
      line_user_id: user.id,
      browser_binding_hash: await hashSessionToken(c.env.LINE_SESSION_SECRET!, `line-browser:${result.clientBindingHash}`),
      expires_at: new Date(Date.now() + sessionHours(c.env) * 3600_000).toISOString(),
    });
    if (sessionError) throw new Error('สร้างเซสชัน LINE ไม่สำเร็จ');

    await writeAuditLog(c.env, {
      actorEmail: `LINE:${maskLineUserId(result.lineUserId)}`, action: 'LINE_LOGIN', module: 'ticket',
      targetTable: 'line_users', targetId: user.id, detail: { returnMode: result.returnMode }, requestId: c.get('requestId'),
    });

    const redirect = new URL('/line/callback', frontendBase);
    redirect.hash = new URLSearchParams({ token, mode: result.returnMode }).toString();
    return c.redirect(redirect.toString(), 302);
  } catch (error) {
    const redirect = new URL('/line/callback', frontendBase);
    redirect.hash = new URLSearchParams({
      error: error instanceof Error ? error.message : 'เข้าสู่ระบบ LINE ไม่สำเร็จ',
    }).toString();
    return c.redirect(redirect.toString(), 302);
  }
});

lineRoute.post('/logout', requireLineSession, async (c) => {
  const reqId = c.get('requestId');
  const { token } = c.get('lineSession')!;
  const admin = createAdminClient(c.env);
  // requireLineSession above already proved LINE_SESSION_SECRET is set (loadLineSession returns null otherwise).
  const hash = await hashSessionToken(c.env.LINE_SESSION_SECRET!, token);
  await admin.from('line_sessions').update({ revoked_at: new Date().toISOString() }).eq('session_hash', hash);
  return c.json(ok(reqId, { loggedOut: true }));
});

/** Provision only an unclaimed LINE identity. The database trigger commits account,
 * basic role and LINE link together, or Auth creates none of them. */
lineRoute.post(
  '/register', requireUsableLineSession, requireLineBrowserSession,
  rateLimit({ windowMs: 3600_000, max: 15, keyFn: (c) => `line_register:${c.get('lineSession')!.user.id}` }),
  zValidator('json', lineRegistrationSchema, zodValidationHook),
  async (c) => {
    const reqId = c.get('requestId');
    const { user } = c.get('lineSession')!;
    if (user.unlinked_reason === 'profile_inactive' || user.unlinked_reason === 'employee_terminated') {
      return c.json(fail(reqId, 'LINE_REGISTRATION_NOT_ALLOWED', 'บัญชีนี้ถูกระงับ กรุณาติดต่อส่วนงาน IT'), 403);
    }
    const body = c.req.valid('json');
    const admin = createAdminClient(c.env);
    const parameters = {
      line_user_id_input: user.id,
      base_username_input: lineUsernameBase(body.firstNameEn, body.lastNameEn),
      full_name_input: body.fullName,
      first_name_en_input: body.firstNameEn,
      last_name_en_input: body.lastNameEn,
      department_input: body.department,
      claimed_employee_code_input: body.employeeCode,
      phone_input: body.phone,
      consent_ip_input: clientIp(c),
      consent_user_agent_input: (c.req.header('user-agent') ?? '').slice(0, 500),
    };

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const { data, error } = await admin.rpc('prepare_line_account_registration', { ...parameters, retry_username_input: attempt > 0 });
      if (error) {
        if (error.message?.includes('LINE_ACCOUNT_ALREADY_LINKED')) {
          return c.json(fail(reqId, 'LINE_ACCOUNT_ALREADY_LINKED', 'LINE นี้เชื่อมกับบัญชีระบบอยู่แล้ว กรุณาเข้าสู่ระบบด้วยบัญชีเดิมหรือติดต่อส่วนงาน IT'), 409);
        }
        return dbFailJson(c, 'LINE_REGISTRATION_PREPARE_FAILED', error, 'เตรียมบัญชีผู้ใช้ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
      }
      const reservation = data as { status?: string; id?: string; userId?: string | null; username?: string } | null;
      if (!reservation?.username) return c.json(fail(reqId, 'LINE_REGISTRATION_FAILED', 'สร้างบัญชีผู้ใช้ไม่สำเร็จ'), 503);
      if (reservation.status === 'completed') {
        if (!reservation.userId || reservation.userId !== user.linked_user_id || reservation.userId !== user.line_sso_user_id) {
          return c.json(fail(reqId, 'LINE_REGISTRATION_NOT_ALLOWED', 'บัญชีนี้ไม่สามารถสมัครซ้ำได้ กรุณาติดต่อส่วนงาน IT'), 403);
        }
        return c.json(ok(reqId, { username: reservation.username }));
      }
      if (!reservation.id) return c.json(fail(reqId, 'LINE_REGISTRATION_FAILED', 'สร้างบัญชีผู้ใช้ไม่สำเร็จ'), 503);

      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email: `${reservation.username}@no-email.invalid`,
        password: body.password,
        email_confirm: true,
        user_metadata: { username: reservation.username, full_name: body.fullName, line_registration_id: reservation.id },
      });
      if (!createError && created.user) {
        await writeAuditLog(c.env, {
          actorId: created.user.id, actorEmail: `LINE:${maskLineUserId(user.line_user_id)}`,
          action: 'LINE_REGISTER_USER', module: 'user', targetTable: 'profiles', targetId: created.user.id,
          detail: { username: reservation.username, role: 'user', consentVersion: 'line-system-login-v1' }, requestId: reqId,
        });
        c.header('Cache-Control', 'no-store');
        return c.json(ok(reqId, { username: reservation.username }), 201);
      }

      // The request may have committed despite a timeout, or another request may
      // have completed it. Otherwise retry only when this username really collided.
      const [{ data: current }, { data: occupied }] = await Promise.all([
        admin.from('line_account_registrations').select('status, user_id, username').eq('line_user_id', user.id).maybeSingle(),
        admin.from('profiles').select('id').eq('username', reservation.username).maybeSingle(),
      ]);
      if (current?.status === 'completed' && current.user_id) {
        const { data: linked } = await admin.from('line_users').select('linked_user_id, line_sso_user_id').eq('id', user.id).maybeSingle();
        if (linked?.linked_user_id === current.user_id && linked?.line_sso_user_id === current.user_id) {
          return c.json(ok(reqId, { username: current.username }));
        }
      }
      if (!occupied) return dbFailJson(c, 'LINE_REGISTRATION_CREATE_FAILED', createError, 'สร้างบัญชีผู้ใช้ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    }
    return c.json(fail(reqId, 'LINE_USERNAME_UNAVAILABLE', 'ไม่สามารถจัดสรรชื่อผู้ใช้ได้ กรุณาติดต่อส่วนงาน IT'), 409);
  },
);

/** Exchange only a LINE identity explicitly registered for system sign-in.
 * A link created for notifications alone never grants access to that account. */
lineRoute.post(
  '/system-session', requireUsableLineSession, requireLineBrowserSession,
  rateLimit({ windowMs: 60_000, max: 20, keyFn: (c) => `line_system_session:${c.get('lineSession')!.user.id}` }),
  async (c) => {
    const reqId = c.get('requestId');
    const { user } = c.get('lineSession')!;
    const admin = createAdminClient(c.env);
    if (user.unlinked_reason === 'profile_inactive' || user.unlinked_reason === 'employee_terminated') {
      return c.json(fail(reqId, 'LINE_SYSTEM_ACCOUNT_INACTIVE', 'บัญชีนี้ถูกระงับ กรุณาติดต่อส่วนงาน IT'), 403);
    }
    const { data: registration, error: registrationError } = await admin.from('line_account_registrations')
      .select('status, user_id, username').eq('line_user_id', user.id).maybeSingle();
    if (registrationError) return dbFailJson(c, 'LINE_SYSTEM_SESSION_FAILED', registrationError, 'ตรวจสอบบัญชีไม่สำเร็จ กรุณาลองใหม่');
    const userId = user.line_sso_user_id;
    if (!userId || user.linked_user_id !== userId) {
      if (registration?.status === 'completed') {
        return c.json(fail(reqId, 'LINE_SYSTEM_ACCOUNT_UNLINKED', 'บัญชี LINE ไม่ได้เปิดให้เข้าสู่ระบบหลัก กรุณาติดต่อส่วนงาน IT'), 403);
      }
      return c.json(ok(reqId, { status: user.linked_user_id ? 'existing_link' : 'registration_required' }));
    }
    if (registration?.status === 'completed' && registration.user_id !== userId) {
      return c.json(fail(reqId, 'LINE_SYSTEM_ACCOUNT_UNLINKED', 'บัญชี LINE ไม่ได้เปิดให้เข้าสู่ระบบหลัก กรุณาติดต่อส่วนงาน IT'), 403);
    }
    const { data: profile, error: profileError } = await admin.from('profiles')
      .select('id, email, username, status, employment_status, account_deleted_at').eq('id', userId).maybeSingle();
    if (profileError) return dbFailJson(c, 'LINE_SYSTEM_SESSION_FAILED', profileError, 'ตรวจสอบบัญชีไม่สำเร็จ กรุณาลองใหม่');
    if (!profile || !profile.email || profile.status !== 'active' || profile.account_deleted_at || ['terminated', 'retired'].includes(profile.employment_status)) {
      return c.json(fail(reqId, 'LINE_SYSTEM_ACCOUNT_INACTIVE', 'บัญชีนี้ถูกระงับ กรุณาติดต่อส่วนงาน IT'), 403);
    }
    const { data: link, error: linkError } = await admin.auth.admin.generateLink({ type: 'magiclink', email: profile.email });
    if (linkError || !link.properties?.hashed_token || link.user?.id !== userId) {
      return c.json(fail(reqId, 'LINE_SYSTEM_SESSION_FAILED', 'เข้าสู่ระบบหลักไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'), 503);
    }
    const { data: verified, error: verifyError } = await createPublicAuthClient(c.env).auth.verifyOtp({
      token_hash: link.properties.hashed_token, type: 'magiclink',
    });
    if (verifyError || !verified.session || verified.user?.id !== userId) {
      return c.json(fail(reqId, 'LINE_SYSTEM_SESSION_FAILED', 'เข้าสู่ระบบหลักไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'), 503);
    }
    const { data: current, error: currentError } = await admin.from('line_users')
      .select('linked_user_id, line_sso_user_id, link_status').eq('id', user.id).maybeSingle();
    if (currentError || current?.linked_user_id !== userId || current?.line_sso_user_id !== userId || current?.link_status === 'Suspended') {
      return c.json(fail(reqId, 'LINE_SYSTEM_ACCOUNT_UNLINKED', 'สถานะบัญชีเปลี่ยนไป กรุณาเข้าสู่ระบบอีกครั้ง'), 403);
    }
    c.header('Cache-Control', 'no-store');
    return c.json(ok(reqId, {
      status: 'ready', username: profile.username,
      session: { access_token: verified.session.access_token, refresh_token: verified.session.refresh_token },
    }));
  },
);

lineRoute.patch(
  '/profile',
  requireUsableLineSession,
  zValidator('json', lineProfileSchema, zodValidationHook),
  async (c) => {
    const reqId = c.get('requestId');
    const { user } = c.get('lineSession')!;
    const { fullName } = c.req.valid('json');
    const admin = createAdminClient(c.env);
    const { data, error } = await admin
      .from('line_users')
      .update({ full_name: fullName })
      .eq('id', user.id)
      .select('*')
      .single();
    if (error || !data) return dbFailJson(c, 'LINE_PROFILE_UPDATE_FAILED', error, 'บันทึกชื่อ–นามสกุลไม่สำเร็จ');

    // Correct the requester snapshot on tickets that are still in progress. This also repairs
    // tickets created before LINE display names were separated from real requester names.
    const { error: ticketNameError } = await admin
      .from('tickets')
      .update({ requester_name_snapshot: fullName })
      .eq('requester_line_user_id', user.id)
      .in('status', ['ใหม่', 'รับเรื่องแล้ว', 'กำลังดำเนินการ', 'รออะไหล่', 'รอผู้ใช้งาน', 'ส่งต่อ Outsource', 'เสร็จสิ้น']);
    if (ticketNameError) return dbFailJson(c, 'LINE_TICKET_REQUESTER_NAME_UPDATE_FAILED', ticketNameError, 'อัปเดตชื่อผู้แจ้งใน Ticket ไม่สำเร็จ');

    await writeAuditLog(c.env, {
      actorEmail: `LINE:${maskLineUserId(user.line_user_id)}`, action: 'UPDATE', module: 'ticket',
      targetTable: 'line_users', targetId: user.id, detail: { fields: ['full_name'] }, requestId: reqId,
    });
    return c.json(ok(reqId, clientProfile(data as LineUserRecord)));
  },
);

lineRoute.get('/ticket-intake', requireUsableLineSession, async c => {
  const intake = await publishedTicketIntake(createAdminClient(c.env));
  return c.json(ok(c.get('requestId'), intake && {
    id: intake.id, name: intake.name, version: intake.version, fields: intake.fields,
  }));
});

lineRoute.post(
  '/tickets',
  requireUsableLineSession,
  rateLimit({ windowMs: 3600_000, max: 20, keyFn: (c) => `line_ticket_create:${c.get('lineSession')!.user.id}` }),
  zValidator('json', lineSubmitTicketSchema, zodValidationHook),
  async (c) => {
    const reqId = c.get('requestId');
    const { user } = c.get('lineSession')!;
    const body = c.req.valid('json');
    const admin = createAdminClient(c.env);

    if (!user.full_name?.trim()) {
      return c.json(fail(reqId, 'LINE_PROFILE_REQUIRED', 'กรุณากรอกชื่อ–นามสกุลก่อนส่ง Ticket'), 400);
    }

    const { data: category } = await admin.from('ticket_categories').select('*').eq('id', body.categoryId).eq('status', 'active').maybeSingle();
    if (!category) return c.json(fail(reqId, 'TICKET_CATEGORY_INVALID', 'กรุณาเลือกหมวดหมู่ Ticket ที่ใช้งานอยู่'), 400);

    let asset: { id: string; name: string } | null = null;
    if (body.assetCode) {
      const byCode = await admin.from('assets').select('id, name').eq('asset_code', body.assetCode).maybeSingle();
      asset = byCode.data;
      if (!asset) {
        const byLegacyId = await admin.from('assets').select('id, name').eq('legacy_id', body.assetCode).maybeSingle();
        asset = byLegacyId.data;
      }
    }

    const priority = body.priority ?? category.default_priority ?? 'ปานกลาง';
    const responseSlaHours = Number(category.response_sla_hours ?? 4);
    const resolutionSlaHours = Number(category.resolution_sla_hours ?? category.sla_hours ?? 24);
    const now = new Date();
    const { data: slaSettingRows } = await admin
      .from('system_settings')
      .select('key, value')
      .in('key', ['SLA_BUSINESS_START', 'SLA_BUSINESS_END', 'SLA_BUSINESS_DAYS', 'SLA_HOLIDAYS']);
    const businessCalendar = parseTicketBusinessCalendar(
      Object.fromEntries((slaSettingRows ?? []).map((row) => [row.key, row.value])),
    );

    const intake = await publishedTicketIntake(admin);
    if (body.intake && (body.intake.id !== intake?.id || body.intake.version !== intake.version)) {
      return c.json(fail(reqId, 'TICKET_TEMPLATE_CHANGED', 'แบบฟอร์มเปลี่ยนแล้ว กรุณาโหลดแบบฟอร์มอีกครั้ง'), 409);
    }
    const checked = validateIntake(intake?.fields ?? [], body.intake?.values ?? {});
    if (checked.error) return c.json(fail(reqId, 'TICKET_FIELD_INVALID', 'กรุณาตรวจสอบ ' + checked.error), 400);
    const { data: ticket, error } = await admin
      .from('tickets')
      .insert({
        ...(intake && { intake_template_id: intake.id, intake_template_version: intake.version, intake_values: checked.values }),
        title: body.title,
        requester_id: user.linked_user_id ?? null,
        requester_name_snapshot: user.full_name,
        requester_position_snapshot: body.requesterPosition ?? null,
        requester_identity_type: 'LINE',
        requester_phone: body.requesterPhone ?? null,
        department_name_snapshot: body.department ?? user.department ?? null,
        incident_at: body.incidentAt ? new Date(body.incidentAt).toISOString() : now.toISOString(),
        erp_module: body.erpModule ?? null,
        location: body.location ?? null,
        asset_id: asset?.id ?? null,
        asset_name_snapshot: asset?.name ?? (body.assetCode || null),
        category_id: body.categoryId,
        priority,
        response_sla_hours: responseSlaHours,
        resolution_sla_hours: resolutionSlaHours,
        response_due_at: addTicketBusinessHours(now, responseSlaHours, businessCalendar).toISOString(),
        due_at: addTicketBusinessHours(now, resolutionSlaHours, businessCalendar).toISOString(),
        description: body.description,
        is_security: body.isSecurity ?? category.is_security_default ?? false,
        status: 'ใหม่',
        source_channel: 'line',
        requester_line_user_id: user.id,
        created_by: user.linked_user_id ?? null,
        ...ticketConsentEvidence('PUBLIC_TICKET_LINE', now),
      })
      .select()
      .single();
    if (error || !ticket) return dbFailJson(c, 'TICKET_CREATE_FAILED', error, 'สร้าง Ticket ไม่สำเร็จ');

    await writeAuditLog(c.env, {
      actorEmail: `LINE:${maskLineUserId(user.line_user_id)}`, action: 'CREATE', module: 'ticket', targetTable: 'tickets',
      targetId: ticket.id, detail: { title: body.title, categoryId: body.categoryId, channel: 'line' }, requestId: reqId,
    });
    const teamMessage = `Ticket ใหม่จาก LINE: ${ticket.title} (${ticket.ticket_no})`;
    await notifyTicketTeam(c.env, teamMessage, buildTicketFlexMessage({
      eyebrow: 'มีรายการแจ้งซ่อมใหม่',
      title: ticket.title,
      ticketNo: ticket.ticket_no,
      status: ticket.status,
      priority: ticket.priority,
      requesterName: user.full_name,
      fields: [
        { label: 'แผนก', value: ticket.department_name_snapshot },
        { label: 'เบอร์ติดต่อ', value: ticket.requester_phone },
        { label: 'หมวดหมู่', value: category.name },
        { label: 'สถานที่', value: ticket.location },
        { label: 'อุปกรณ์', value: ticket.asset_name_snapshot },
        { label: 'โมดูล ERP', value: ticket.erp_module },
        { label: 'เกิดเหตุเมื่อ', value: formatThaiDateTime(ticket.incident_at) },
        { label: 'ต้องตอบรับภายใน', value: formatThaiDateTime(ticket.response_due_at) },
        { label: 'กำหนดเสร็จ', value: formatThaiDateTime(ticket.due_at) },
      ],
      detail: ticket.description,
      detailLabel: 'อาการที่แจ้ง',
      footnote: `แจ้งผ่าน LINE เมื่อ ${formatThaiDateTime(ticket.created_at) ?? formatThaiDateTime(now)}`,
      url: appUrl(c.env, `/tickets/${ticket.id}`),
      buttonLabel: 'เปิดรับเรื่อง',
    }));

    return c.json(ok(reqId, ticket), 201);
  },
);

lineRoute.get('/tickets', requireUsableLineSession, async (c) => {
  const reqId = c.get('requestId');
  const { user } = c.get('lineSession')!;
  const admin = createAdminClient(c.env);
  let ticketQuery = admin
    .from('tickets')
    .select('id, ticket_no, title, priority, status, created_at, updated_at, response_due_at, due_at, sla_paused_at, resolved_at, closed_at, rating, location, assignee_name_snapshot, asset_name_snapshot, category:ticket_categories(name)')
    .order('created_at', { ascending: false })
    .limit(50);
  ticketQuery = user.linked_user_id
    ? ticketQuery.or(`requester_line_user_id.eq.${user.id},requester_id.eq.${user.linked_user_id}`)
    : ticketQuery.eq('requester_line_user_id', user.id);
  const { data, error } = await ticketQuery;
  if (error) return dbFailJson(c, 'LINE_TICKET_LIST_FAILED', error);
  return c.json(ok(reqId, data ?? []));
});

/**
 * ฟีดแจ้งเตือนของผู้แจ้ง สร้างจาก worklog สาธารณะของ Ticket ที่เป็นของบัญชี LINE นี้
 * — ไม่มีตารางแจ้งเตือนแยกสำหรับผู้ใช้ LINE และ worklog คือแหล่งเดียวที่บันทึกว่า
 * ทีม IT ทำอะไรกับใบไปแล้วบ้าง รายการที่ผู้แจ้งเป็นคนทำเองถูกตัดออก เพราะไม่ต้อง
 * เตือนสิ่งที่ตัวเองเพิ่งกดไปเมื่อครู่
 */
lineRoute.get('/notifications', requireUsableLineSession, async (c) => {
  const reqId = c.get('requestId');
  const { user } = c.get('lineSession')!;
  const admin = createAdminClient(c.env);
  let ticketQuery = admin
    .from('tickets')
    .select('id, ticket_no, title')
    .order('created_at', { ascending: false })
    .limit(50);
  ticketQuery = user.linked_user_id
    ? ticketQuery.or(`requester_line_user_id.eq.${user.id},requester_id.eq.${user.linked_user_id}`)
    : ticketQuery.eq('requester_line_user_id', user.id);
  const { data: tickets, error: ticketError } = await ticketQuery;
  if (ticketError) return dbFailJson(c, 'LINE_NOTIFICATION_LIST_FAILED', ticketError);
  if (!tickets?.length) return c.json(ok(reqId, []));

  const ticketById = new Map(tickets.map((ticket) => [ticket.id as string, ticket]));
  const { data: logs, error } = await admin
    .from('ticket_worklogs')
    .select('id, ticket_id, action, detail, status_to, created_at')
    .in('ticket_id', [...ticketById.keys()])
    .eq('is_public', true)
    .is('actor_line_user_id', null)
    .order('created_at', { ascending: false })
    .limit(30);
  if (error) return dbFailJson(c, 'LINE_NOTIFICATION_LIST_FAILED', error);

  return c.json(ok(reqId, (logs ?? []).flatMap((log) => {
    const ticket = ticketById.get(log.ticket_id as string);
    return ticket ? [{
      id: log.id,
      ticket_id: log.ticket_id,
      ticket_no: ticket.ticket_no,
      ticket_title: ticket.title,
      action: log.action,
      detail: log.detail,
      status_to: log.status_to,
      created_at: log.created_at,
    }] : [];
  })));
});

lineRoute.get(
  '/tickets/:id',
  requireUsableLineSession,
  rateLimit({ windowMs: 3600_000, max: 60, keyFn: (c) => `line_ticket_track:${c.get('lineSession')!.user.id}` }),
  async (c) => {
    const reqId = c.get('requestId');
    const { user } = c.get('lineSession')!;
    const admin = createAdminClient(c.env);
    const { data: ticket } = await admin.from('tickets').select('*, category:ticket_categories(name)').eq('id', c.req.param('id')).maybeSingle();
    const belongsToLineUser = ticket?.requester_line_user_id === user.id
      || (Boolean(user.linked_user_id) && ticket?.requester_id === user.linked_user_id);
    if (!ticket || !belongsToLineUser) {
      return c.json(fail(reqId, 'LINE_TICKET_NOT_FOUND', 'ไม่พบ Ticket นี้ในบัญชี LINE ของท่าน'), 404);
    }
    const [{ data: worklogs }, { data: ratingCriteria }, { data: attachmentRows }] = await Promise.all([
      admin
      .from('ticket_worklogs')
      .select('id, entry_type, action, detail, status_from, status_to, created_at, actor_line_user_id, actor_label, actor:profiles!ticket_worklogs_actor_id_fkey(full_name)')
      .eq('ticket_id', ticket.id).eq('is_public', true).order('created_at', { ascending: true }),
      admin.from('ticket_rating_criteria').select('id, key, label, description, sort_order, status').eq('status', 'active').order('sort_order').order('created_at'),
      admin
        .from('file_attachments')
        .select('id, storage_path, original_filename, mime_type, size_bytes, created_at')
        .eq('module', 'ticket').eq('target_table', 'tickets').eq('target_id', ticket.id)
        .order('created_at', { ascending: true }),
    ]);
    const attachments = await Promise.all((attachmentRows ?? []).map(async ({ storage_path, ...attachment }) => {
      const signed = await createSignedUrl(admin, storage_path, 600);
      return { ...attachment, signed_url: 'url' in signed ? signed.url : null };
    }));
    // ไม่มีลายเซ็นกลางให้ตกทอดแล้ว — ผู้ร้องเห็นลายเซ็นเฉพาะที่มีคนเซ็นให้ใบนี้จริง
    const signaturePath = ticket.signature_storage_path ? String(ticket.signature_storage_path) : '';
    const requesterSignaturePath = ticket.requester_signature_storage_path ? String(ticket.requester_signature_storage_path) : '';
    let signatureUrl: string | null = null;
    let requesterSignatureUrl: string | null = null;
    if (signaturePath) {
      const { data } = await admin.storage.from('ticket-signatures').createSignedUrl(signaturePath, 3600);
      signatureUrl = data?.signedUrl ?? null;
    }
    if (requesterSignaturePath) {
      const { data } = await admin.storage.from('ticket-signatures').createSignedUrl(requesterSignaturePath, 3600);
      requesterSignatureUrl = data?.signedUrl ?? null;
    }
    return c.json(ok(reqId, { ticket: { ...ticket, signature_url: signatureUrl, requester_signature_url: requesterSignatureUrl }, ratingCriteria: ratingCriteria ?? [], worklogs: worklogs ?? [], attachments }));
  },
);

lineRoute.post(
  '/tickets/:id/attachments',
  requireUsableLineSession,
  rateLimit({ windowMs: 3600_000, max: 20, keyFn: (c) => `line_ticket_attachment:${c.get('lineSession')!.user.id}` }),
  async (c) => {
    const reqId = c.get('requestId');
    const { user } = c.get('lineSession')!;
    const ticketId = c.req.param('id');
    const admin = createAdminClient(c.env);
    const { data: ticket } = await admin
      .from('tickets')
      .select('id, requester_id, requester_line_user_id')
      .eq('id', ticketId)
      .maybeSingle();
    const belongsToLineUser = ticket?.requester_line_user_id === user.id
      || (Boolean(user.linked_user_id) && ticket?.requester_id === user.linked_user_id);
    if (!ticket || !belongsToLineUser) {
      return c.json(fail(reqId, 'LINE_TICKET_NOT_FOUND', 'ไม่พบ Ticket นี้ในบัญชี LINE ของท่าน'), 404);
    }

    const contentLength = Number(c.req.header('content-length') ?? 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_FILE_SIZE_BYTES + 1024 * 1024) {
      return c.json(fail(reqId, 'FILE_TOO_LARGE', 'ไฟล์ต้องมีขนาดไม่เกิน 10 MB'), 413);
    }
    const { count, error: countError } = await admin
      .from('file_attachments')
      .select('id', { count: 'exact', head: true })
      .eq('module', 'ticket').eq('target_table', 'tickets').eq('target_id', ticket.id);
    if (countError) return dbFailJson(c, 'FILE_ATTACHMENT_COUNT_FAILED', countError, 'ตรวจสอบจำนวนไฟล์ไม่สำเร็จ');
    if ((count ?? 0) >= MAX_LINE_TICKET_ATTACHMENTS) {
      return c.json(fail(reqId, 'FILE_LIMIT_REACHED', `แนบได้สูงสุด ${MAX_LINE_TICKET_ATTACHMENTS} ไฟล์ต่อ Ticket`), 400);
    }

    const body = await c.req.parseBody();
    const file = body.file;
    if (!(file instanceof File)) return c.json(fail(reqId, 'VALIDATION_ERROR', 'กรุณาเลือกไฟล์ที่ต้องการแนบ'), 400);
    if (file.size > MAX_FILE_SIZE_BYTES) return c.json(fail(reqId, 'FILE_TOO_LARGE', 'ไฟล์ต้องมีขนาดไม่เกิน 10 MB'), 413);
    if (!(LINE_TICKET_ATTACHMENT_MIME_TYPES as readonly string[]).includes(file.type)) {
      return c.json(fail(reqId, 'FILE_TYPE_NOT_ALLOWED', 'รองรับเฉพาะ JPG, PNG, GIF, WebP และ PDF'), 400);
    }

    const signature = await verifyFileSignature(file, file.type);
    if (!signature.ok || !signature.resolvedMime) {
      await writeAuditLog(c.env, {
      actorEmail: `LINE:${maskLineUserId(user.line_user_id)}`, action: 'UPLOAD_REJECTED', module: 'file',
        targetTable: 'file_attachments', targetId: ticket.id,
        detail: { filename: file.name, declaredMimeType: file.type, sizeBytes: file.size, reason: signature.reason, channel: 'line' },
        result: 'denied', requestId: reqId,
      });
      return c.json(fail(reqId, 'FILE_CONTENT_MISMATCH', signature.reason ?? 'เนื้อหาไฟล์ไม่ตรงกับชนิดไฟล์ที่ระบุ'), 400);
    }

    const uploaded = await uploadPublicTicketFile(admin, ticket.id, file, signature.resolvedMime);
    if ('error' in uploaded) return c.json(fail(reqId, 'FILE_UPLOAD_FAILED', uploaded.error), 400);
    const { data: attachment, error: metadataError } = await admin
      .from('file_attachments')
      .insert({
        storage_path: uploaded.path,
        original_filename: file.name,
        mime_type: signature.resolvedMime,
        size_bytes: file.size,
        module: 'ticket',
        target_table: 'tickets',
        target_id: ticket.id,
        uploaded_by: null,
        uploader_label: `ผู้แจ้งผ่าน LINE: ${user.full_name ?? '-'}`,
      })
      .select('id, original_filename, mime_type, size_bytes, created_at')
      .single();
    if (metadataError || !attachment) {
      await deleteFile(admin, uploaded.path);
      return c.json(fail(reqId, 'FILE_METADATA_SAVE_FAILED', 'บันทึกข้อมูลไฟล์ไม่สำเร็จ'), 400);
    }

    await writeAuditLog(c.env, {
      actorEmail: `LINE:${maskLineUserId(user.line_user_id)}`, action: 'UPLOAD', module: 'file',
      targetTable: 'file_attachments', targetId: attachment.id,
      detail: { ticketId: ticket.id, originalFilename: file.name, sizeBytes: file.size, channel: 'line' },
      requestId: reqId,
    });
    const signed = await createSignedUrl(admin, uploaded.path, 600);
    return c.json(ok(reqId, { ...attachment, signed_url: 'url' in signed ? signed.url : null }), 201);
  },
);

/**
 * ข้อความจากผู้แจ้งถึงทีม IT บนใบ Ticket — บันทึกเป็น worklog สาธารณะเพื่อให้ทั้งสองฝั่ง
 * เห็นบทสนทนาเดียวกันในไทม์ไลน์ ไม่แยกเก็บอีกตาราง
 */
lineRoute.post(
  '/tickets/:id/messages',
  requireUsableLineSession,
  rateLimit({ windowMs: 3600_000, max: 60, keyFn: (c) => `line_ticket_message:${c.get('lineSession')!.user.id}` }),
  zValidator('json', lineTicketMessageSchema, zodValidationHook),
  async (c) => {
    const reqId = c.get('requestId');
    const { user } = c.get('lineSession')!;
    const admin = createAdminClient(c.env);
    const { data: ticket } = await admin
      .from('tickets')
      .select('id, ticket_no, title, status, priority, requester_id, requester_line_user_id, assignee_id, assignee_name_snapshot, due_at, category:ticket_categories(name)')
      .eq('id', c.req.param('id'))
      .maybeSingle();
    const belongsToLineUser = ticket?.requester_line_user_id === user.id
      || (Boolean(user.linked_user_id) && ticket?.requester_id === user.linked_user_id);
    if (!ticket || !belongsToLineUser) {
      return c.json(fail(reqId, 'LINE_TICKET_NOT_FOUND', 'ไม่พบ Ticket นี้ในบัญชี LINE ของท่าน'), 404);
    }
    if (LINE_TICKET_MESSAGE_CLOSED_STATUSES.includes(String(ticket.status))) {
      return c.json(fail(reqId, 'LINE_TICKET_MESSAGE_NOT_ALLOWED', 'Ticket นี้ปิดแล้ว หากยังพบปัญหากรุณาแจ้งเรื่องใหม่'), 400);
    }

    const { message } = c.req.valid('json');
    const { data: worklog, error } = await admin
      .from('ticket_worklogs')
      .insert({
        ticket_id: ticket.id,
        entry_type: 'comment',
        action: 'ข้อความสนทนา',
        detail: message,
        is_public: true,
        actor_id: user.linked_user_id ?? null,
        actor_line_user_id: user.id,
      })
      .select('id, entry_type, action, detail, status_from, status_to, created_at, actor_line_user_id, actor_label')
      .single();
    if (error || !worklog) return dbFailJson(c, 'LINE_TICKET_MESSAGE_FAILED', error, 'ส่งข้อความไม่สำเร็จ');

    await writeAuditLog(c.env, {
      actorEmail: `LINE:${maskLineUserId(user.line_user_id)}`, action: 'CREATE', module: 'ticket',
      targetTable: 'ticket_worklogs', targetId: String(worklog.id),
      detail: { ticketId: ticket.id, channel: 'line' }, requestId: reqId,
    });
    // ช่างที่ถือใบนี้ต้องเห็นในกระดิ่งของตัวเอง ไม่ใช่เห็นแค่ในห้อง LINE รวมของทีม
    if (ticket.assignee_id) {
      await sendNotification(c.env, {
        recipientId: String(ticket.assignee_id),
        type: 'ticket_comment',
        title: `มีข้อความใหม่ใน ${ticket.ticket_no}`,
        body: message.slice(0, 200),
        link: `/tickets/${ticket.id}`,
      });
    }
    await notifyTicketTeam(c.env, `ข้อความใหม่จากผู้แจ้ง (${ticket.ticket_no}): ${message}`, buildTicketFlexMessage({
      eyebrow: 'ผู้แจ้งส่งข้อความใหม่',
      title: ticket.title,
      ticketNo: ticket.ticket_no,
      status: ticket.status,
      priority: ticket.priority,
      requesterName: user.full_name,
      fields: [
        { label: 'หมวดหมู่', value: embeddedName(ticket.category) },
        { label: 'ผู้รับผิดชอบ', value: ticket.assignee_name_snapshot ?? 'ยังไม่มอบหมาย' },
        { label: 'กำหนดเสร็จ', value: formatThaiDateTime(ticket.due_at) },
      ],
      detail: message,
      detailLabel: 'ข้อความจากผู้แจ้ง',
      footnote: `ส่งเมื่อ ${formatThaiDateTime(worklog.created_at)}`,
      url: appUrl(c.env, `/tickets/${ticket.id}`),
      buttonLabel: 'ตอบกลับผู้แจ้ง',
    }));
    return c.json(ok(reqId, worklog), 201);
  },
);

lineRoute.post(
  '/tickets/:id/reopen',
  requireUsableLineSession,
  zValidator('json', lineTicketReopenSchema, zodValidationHook),
  async (c) => {
    const reqId = c.get('requestId');
    const { user } = c.get('lineSession')!;
    const body = c.req.valid('json');
    const admin = createAdminClient(c.env);
    const { data: ticket } = await admin.from('tickets')
      .select('id, ticket_no, title, status, requester_id, requester_line_user_id, assignee_id, response_sla_hours, resolution_sla_hours')
      .eq('id', c.req.param('id')).maybeSingle();
    const belongsToLineUser = ticket?.requester_line_user_id === user.id
      || (Boolean(user.linked_user_id) && ticket?.requester_id === user.linked_user_id);
    if (!ticket || !belongsToLineUser) return c.json(fail(reqId, 'LINE_TICKET_NOT_FOUND', 'ไม่พบ Ticket นี้ในบัญชี LINE ของท่าน'), 404);
    if (ticket.status !== 'เสร็จสิ้น' && ticket.status !== 'ปิดงาน') return c.json(fail(reqId, 'TICKET_REOPEN_NOT_ALLOWED', 'ส่งกลับได้เมื่อ Ticket เสร็จสิ้นหรือปิดงานแล้วเท่านั้น'), 409);

    const { data: settings } = await admin.from('system_settings').select('key, value').in('key', ['SLA_BUSINESS_START', 'SLA_BUSINESS_END', 'SLA_BUSINESS_DAYS', 'SLA_HOLIDAYS']);
    const calendar = parseTicketBusinessCalendar(Object.fromEntries((settings ?? []).map((row) => [row.key, row.value])));
    const now = new Date();
    const responseSlaHours = Number(ticket.response_sla_hours ?? 4);
    const resolutionSlaHours = Number(ticket.resolution_sla_hours ?? 24);
    const { data: updated, error } = await admin.rpc('line_requester_reopen_ticket', {
      ticket_id_input: ticket.id,
      requester_line_user_id_input: user.id,
      actor_id_input: user.linked_user_id ?? null,
      reason_input: body.reason,
      response_due_at_input: addTicketBusinessHours(now, responseSlaHours, calendar).toISOString(),
      resolution_due_at_input: addTicketBusinessHours(now, resolutionSlaHours, calendar).toISOString(),
    });
    if (error) {
      if (error.message.includes('TICKET_REOPEN_STALE_STATE')) return c.json(fail(reqId, 'TICKET_REOPEN_STALE_STATE', 'Ticket ถูกดำเนินการไปแล้ว กรุณาโหลดข้อมูลใหม่'), 409);
      return dbFailJson(c, 'TICKET_REOPEN_FAILED', error, 'ส่ง Ticket กลับให้ทีม IT ไม่สำเร็จ');
    }
    await writeAuditLog(c.env, {
      actorEmail: `LINE:${maskLineUserId(user.line_user_id)}`, action: 'REQUESTER_REOPEN', module: 'ticket', targetTable: 'tickets', targetId: ticket.id,
      detail: { channel: 'line', reason: body.reason, previousStatus: ticket.status }, requestId: reqId,
    });
    await notifyTicketTeam(c.env, `ผู้แจ้งผ่าน LINE ส่งกลับ ${ticket.ticket_no}: ${body.reason}`);
    if (ticket.assignee_id) await sendNotification(c.env, { recipientId: ticket.assignee_id, type: 'ticket_reopened', title: `ผู้แจ้งส่งกลับ Ticket ${ticket.ticket_no}: ยังใช้งานไม่ได้`, body: body.reason, link: `/tickets/${ticket.id}` });
    return c.json(ok(reqId, updated), 201);
  },
);

lineRoute.post(
  '/tickets/:id/signoff',
  requireUsableLineSession,
  rateLimit({ windowMs: 3600_000, max: 8, keyFn: (c) => `line_ticket_signature:${c.get('lineSession')!.user.id}` }),
  async (c) => {
    const reqId = c.get('requestId');
    const { user } = c.get('lineSession')!;
    const admin = createAdminClient(c.env);
    const { data: ticket } = await admin
      .from('tickets')
      .select('id, ticket_no, title, status, priority, requester_id, requester_line_user_id, requester_signature_storage_path, assignee_name_snapshot, category:ticket_categories(name)')
      .eq('id', c.req.param('id'))
      .maybeSingle();
    const belongsToLineUser = ticket?.requester_line_user_id === user.id
      || (Boolean(user.linked_user_id) && ticket?.requester_id === user.linked_user_id);
    if (!ticket || !belongsToLineUser) {
      return c.json(fail(reqId, 'LINE_TICKET_NOT_FOUND', 'ไม่พบ Ticket นี้ในบัญชี LINE ของท่าน'), 404);
    }
    if (ticket.status !== 'เสร็จสิ้น') {
      return c.json(fail(reqId, 'TICKET_SIGNOFF_NOT_READY', 'ลงลายเซ็นตรวจรับได้เมื่อช่างดำเนินงานเสร็จสิ้นแล้วเท่านั้น'), 409);
    }

    const body = await c.req.parseBody();
    const file = body.file;
    if (!(file instanceof File)) return c.json(fail(reqId, 'TICKET_SIGNATURE_REQUIRED', 'กรุณาเพิ่มลายเซ็นผู้แจ้ง'), 400);
    let ratingsPayload: unknown;
    try {
      ratingsPayload = typeof body.ratings === 'string' ? JSON.parse(body.ratings) : null;
    } catch {
      return c.json(fail(reqId, 'LINE_TICKET_RATING_INVALID', 'ข้อมูลแบบประเมินไม่ถูกต้อง กรุณาให้คะแนนใหม่'), 400);
    }
    const evaluation = lineTicketFeedbackSchema.safeParse({
      ratings: ratingsPayload,
      comment: typeof body.feedback === 'string' ? body.feedback : undefined,
    });
    if (!evaluation.success) {
      return c.json(fail(reqId, 'LINE_TICKET_RATING_INVALID', evaluation.error.issues[0]?.message ?? 'กรุณาให้คะแนนให้ครบทุกหัวข้อ'), 400);
    }
    const { data: criteria, error: criteriaError } = await admin
      .from('ticket_rating_criteria')
      .select('key, label')
      .eq('status', 'active')
      .order('sort_order')
      .order('created_at');
    if (criteriaError || !criteria?.length) {
      return c.json(fail(reqId, 'LINE_TICKET_RATING_CRITERIA_UNAVAILABLE', 'ไม่พบหัวข้อประเมินที่เปิดใช้งาน กรุณาติดต่อผู้ดูแลระบบ'), 409);
    }
    if (!ratingsMatchCriteria(evaluation.data.ratings, criteria.map((criterion) => String(criterion.key)))) {
      return c.json(fail(reqId, 'LINE_TICKET_RATING_CRITERIA_CHANGED', 'หัวข้อประเมินมีการเปลี่ยนแปลง กรุณาโหลดข้อมูลใหม่'), 409);
    }
    const rating = calculateTicketOverallRating(evaluation.data.ratings);
    const ratingSnapshot = criteria.map((criterion) => ({
      key: String(criterion.key),
      label: String(criterion.label),
      score: evaluation.data.ratings[String(criterion.key)],
    }));
    const saved = await uploadRequesterSignature(admin, {
      ticketId: ticket.id,
      file,
    });
    if (!saved.ok) return c.json(fail(reqId, saved.code, saved.message), 400);

    const { error: closeError } = await admin.rpc('complete_ticket_requester_signoff', {
      ticket_id_input: ticket.id,
      expected_status_input: 'เสร็จสิ้น',
      actor_id_input: user.linked_user_id ?? null,
      actor_line_user_id_input: user.id,
      rating_input: rating,
      rating_details_input: evaluation.data.ratings,
      rating_criteria_snapshot_input: ratingSnapshot,
      feedback_input: evaluation.data.comment ?? null,
      signature_path_input: saved.path,
      signed_at_input: saved.uploadedAt,
      worklog_detail_input: `ผู้แจ้งประเมิน ${rating}/5 คะแนน ยืนยันผลการแก้ไข และลงลายเซ็นในส่วนที่ 5`,
    });
    if (closeError) {
      await admin.storage.from(TICKET_SIGNATURE_BUCKET).remove([saved.path]);
      if (closeError.message.includes('TICKET_STALE_STATE')) {
        return c.json(fail(reqId, 'TICKET_SIGNOFF_STALE_STATE', 'สถานะ Ticket เปลี่ยนระหว่างตรวจรับ กรุณาโหลดข้อมูลใหม่แล้วลองอีกครั้ง'), 409);
      }
      return dbFailJson(c, 'TICKET_REQUESTER_SIGNOFF_FAILED', closeError, 'บันทึกการตรวจรับงานไม่สำเร็จ');
    }
    if (ticket.requester_signature_storage_path && ticket.requester_signature_storage_path !== saved.path) {
      await admin.storage.from(TICKET_SIGNATURE_BUCKET).remove([ticket.requester_signature_storage_path]);
    }

    await writeAuditLog(c.env, {
      actorEmail: `LINE:${maskLineUserId(user.line_user_id)}`, action: 'REQUESTER_SIGNOFF', module: 'ticket', targetTable: 'tickets',
      targetId: ticket.id, detail: { channel: 'line', signer: user.full_name, sizeBytes: file.size, status: 'ปิดงาน', rating, ratings: evaluation.data.ratings }, requestId: reqId,
    });
    const teamMessage = `ผู้แจ้งผ่าน LINE ประเมิน ตรวจรับ และลงนามปิด ${ticket.ticket_no}: ${ticket.title}`;
    await notifyTicketTeam(c.env, teamMessage, buildTicketFlexMessage({
      eyebrow: 'ผู้แจ้งตรวจรับและปิดงานแล้ว',
      title: ticket.title,
      ticketNo: ticket.ticket_no,
      status: 'ปิดงาน',
      previousStatus: 'เสร็จสิ้น',
      priority: ticket.priority,
      requesterName: user.full_name,
      rating,
      fields: [
        { label: 'หมวดหมู่', value: embeddedName(ticket.category) },
        { label: 'ผู้รับผิดชอบ', value: ticket.assignee_name_snapshot },
        ...ratingSnapshot.map((criterion) => ({ label: criterion.label, value: `${criterion.score}/5` })),
      ],
      detail: evaluation.data.comment ?? null,
      detailLabel: 'ความเห็นจากผู้แจ้ง',
      footnote: `ตรวจรับเมื่อ ${formatThaiDateTime(saved.uploadedAt)}`,
      url: appUrl(c.env, `/tickets/${ticket.id}`),
      buttonLabel: 'ดูใบงานที่ปิดแล้ว',
    }));
    return c.json(ok(reqId, { signatureUrl: saved.signatureUrl, uploadedAt: saved.uploadedAt, status: 'ปิดงาน', rating }), 201);
  },
);

lineRoute.post(
  '/tickets/:id/feedback',
  requireUsableLineSession,
  zValidator('json', lineTicketFeedbackSchema, zodValidationHook),
  async (c) => {
    const reqId = c.get('requestId');
    const { user } = c.get('lineSession')!;
    const admin = createAdminClient(c.env);
    const { data: ticket } = await admin.from('tickets').select('id, status, rating, requester_id, requester_line_user_id').eq('id', c.req.param('id')).maybeSingle();
    const belongsToLineUser = ticket?.requester_line_user_id === user.id
      || (Boolean(user.linked_user_id) && ticket?.requester_id === user.linked_user_id);
    if (!ticket || !belongsToLineUser) {
      return c.json(fail(reqId, 'LINE_TICKET_NOT_FOUND', 'ไม่พบ Ticket นี้ในบัญชี LINE ของท่าน'), 404);
    }
    if (ticket.status !== 'ปิดงาน' || ticket.rating != null) {
      return c.json(fail(reqId, 'LINE_TICKET_FEEDBACK_NOT_ALLOWED', 'ให้คะแนนได้เฉพาะ Ticket ที่ปิดงานแล้วและยังไม่เคยประเมิน'), 400);
    }
    const { ratings, comment } = c.req.valid('json');
    const { data: criteria, error: criteriaError } = await admin
      .from('ticket_rating_criteria')
      .select('key, label')
      .eq('status', 'active')
      .order('sort_order')
      .order('created_at');
    if (criteriaError || !criteria?.length) {
      return c.json(fail(reqId, 'LINE_TICKET_RATING_CRITERIA_UNAVAILABLE', 'ไม่พบหัวข้อประเมินที่เปิดใช้งาน กรุณาติดต่อผู้ดูแลระบบ'), 409);
    }
    if (!ratingsMatchCriteria(ratings, criteria.map((criterion) => String(criterion.key)))) {
      return c.json(fail(reqId, 'LINE_TICKET_RATING_CRITERIA_CHANGED', 'หัวข้อประเมินมีการเปลี่ยนแปลง กรุณาโหลดข้อมูลใหม่'), 409);
    }
    const rating = calculateTicketOverallRating(ratings);
    const ratingSnapshot = criteria.map((criterion) => ({ key: String(criterion.key), label: String(criterion.label), score: ratings[String(criterion.key)] }));
    const { error } = await admin.from('tickets').update({ rating, rating_details: ratings, rating_criteria_snapshot: ratingSnapshot, feedback: comment ?? null, feedback_at: new Date().toISOString() }).eq('id', ticket.id);
    if (error) return dbFailJson(c, 'LINE_TICKET_FEEDBACK_FAILED', error);
    return c.json(ok(reqId, { submitted: true }));
  },
);

/**
 * ผู้ใช้ในระบบเชื่อมบัญชี LINE ของตัวเอง โดยไม่ต้องรอผู้ดูแลกดให้
 *
 * คำขอเดียวต้องถือหลักฐานสองฝั่งพร้อมกัน: Supabase JWT พิสูจน์ว่าเป็นเจ้าของโปรไฟล์นี้จริง
 * และ LINE session ที่เพิ่งผ่าน LINE Login มาพิสูจน์ว่าคุมบัญชี LINE นั้นจริง
 * ขาดฝั่งใดฝั่งหนึ่งก็ผูกไม่ได้ จึงไม่มีทางที่ใครจะพาการแจ้งเตือนของคนอื่นมาเข้าบัญชี LINE ตัวเอง
 */
lineRoute.get('/my-link', requireAuth, async (c) => {
  const reqId = c.get('requestId');
  const status = getLineLoginConfigStatus(c.env);
  const admin = createAdminClient(c.env);
  const { data, error } = await admin
    .from('line_users')
    .select('id, display_name, picture_url, full_name, link_status, friend_status, linked_at, last_used_at, linked_user_id, line_sso_user_id')
    .eq('linked_user_id', c.get('userId')!)
    .maybeSingle();
  if (error) return dbFailJson(c, 'LINE_MY_LINK_LOAD_FAILED', error, 'ตรวจสอบการเชื่อมบัญชี LINE ไม่สำเร็จ');
  const preferences = data ? await getLineNotificationPreferences(admin, String(data.id)) : {
    data: { disabledTypes: [], updatedAt: null }, error: null,
  };
  if (preferences.error) return dbFailJson(c, 'LINE_NOTIFICATION_PREFERENCES_LOAD_FAILED', preferences.error);
  return c.json(ok(reqId, {
    available: status.configured && c.env.NOTIFY_LINE_ENABLED === 'true',
    loginAvailable: status.configured,
    unavailableReason: status.configured
      ? (c.env.NOTIFY_LINE_ENABLED === 'true' ? '' : 'ระบบยังไม่เปิดการแจ้งเตือนผ่าน LINE')
      : status.message,
    account: data ? selfLinkAccount(data as LineLinkedAccountRow) : null,
    notificationPreferences: preferences.data,
  }));
});

/** A notification-only link becomes a login method only with both fresh LINE
 * proof and an authenticated application session (including its MFA policy). */
lineRoute.post(
  '/my-link/login', requireAuth, requireUsableLineSession, requireLineBrowserSession,
  zValidator('json', lineLinkConsentSchema, zodValidationHook),
  rateLimit({ windowMs: 3600_000, max: 10, keyFn: (c) => `line_login_enable:${c.get('userId')}` }),
  async (c) => {
    const userId = c.get('userId');
    const { user: lineUser } = c.get('lineSession')!;
    const reqId = c.get('requestId');
    const admin = createAdminClient(c.env);
    const [{ data: profile, error: profileError }, { data: other, error: otherError }, { data: registration, error: registrationError }] = await Promise.all([
      admin.from('profiles').select('id, full_name, employee_code, status').eq('id', userId).maybeSingle(),
      admin.from('line_users').select('id').eq('linked_user_id', userId).neq('id', lineUser.id).maybeSingle(),
      admin.from('line_account_registrations').select('status, user_id').eq('line_user_id', lineUser.id).maybeSingle(),
    ]);
    if (profileError || otherError || registrationError) return c.json(fail(reqId, 'LINE_LOGIN_ENABLE_FAILED', 'ตรวจสอบบัญชี LINE ไม่สำเร็จ'), 503);
    const decision = decideSelfLink({ userId, profileStatus: profile?.status ?? 'inactive', lineLinkStatus: lineUser.link_status,
      lineLinkedUserId: lineUser.linked_user_id, otherLineAccountLinked: Boolean(other) });
    if (decision.outcome === 'reject') return c.json(fail(reqId, decision.code, decision.message), 409);
    if (registration?.status === 'completed' && registration.user_id !== userId) {
      return c.json(fail(reqId, 'LINE_ACCOUNT_MISMATCH', 'LINE นี้เคยใช้กับบัญชีอื่น กรุณาติดต่อส่วนงาน IT'), 409);
    }
    const now = new Date().toISOString();
    const { data, error } = await admin.from('line_users').update({
      linked_user_id: userId, line_sso_user_id: userId, linked_at: lineUser.linked_at ?? now,
      unlinked_at: null, unlinked_reason: null,
      full_name: profile?.full_name ?? lineUser.full_name, employee_code: profile?.employee_code ?? null,
      link_consent_version: 'line-system-login-v1', link_consent_at: now,
      link_consent_ip: clientIp(c), link_consent_user_agent: (c.req.header('user-agent') ?? '').slice(0, 500) || null,
      line_sso_enabled_at: now,
      line_sso_consent_ip: clientIp(c), line_sso_consent_user_agent: (c.req.header('user-agent') ?? '').slice(0, 500) || null,
      updated_by: userId,
    }).eq('id', lineUser.id).or(`linked_user_id.is.null,linked_user_id.eq.${userId}`)
      .or('link_status.is.null,link_status.neq.Suspended')
      .select('id').maybeSingle();
    if (error) return dbFailJson(c, 'LINE_LOGIN_ENABLE_FAILED', error, 'เปิดใช้ LINE เข้าสู่ระบบไม่สำเร็จ');
    if (!data) return c.json(fail(reqId, 'LINE_LINK_CHANGED', 'สถานะบัญชีเปลี่ยนไป กรุณาลองใหม่อีกครั้ง'), 409);
    await writeAuditLog(c.env, {
      actorId: userId, actorEmail: c.get('userEmail'), action: 'LINE_ENABLE_SYSTEM_LOGIN', module: 'line',
      targetTable: 'line_users', targetId: lineUser.id,
      detail: { consentVersion: 'line-system-login-v1' }, requestId: reqId,
    });
    return c.json(ok(reqId, { enabled: true }));
  },
);

lineRoute.post(
  '/my-link', requireAuth, requireUsableLineSession, requireLineBrowserSession,
  zValidator('json', lineLinkConsentSchema, zodValidationHook),
  rateLimit({ windowMs: 3600_000, max: 10, keyFn: (c) => `line_self_link:${c.get('userId')}` }),
  async (c) => {
    const reqId = c.get('requestId');
    c.req.valid('json');
    const userId = c.get('userId')!;
    const { user: lineUser } = c.get('lineSession')!;
    const admin = createAdminClient(c.env);

    const { data: profile, error: profileError } = await admin
      .from('profiles')
      .select('id, employee_code, full_name, status')
      .eq('id', userId)
      .maybeSingle();
    if (profileError) return dbFailJson(c, 'LINE_SELF_LINK_PROFILE_LOAD_FAILED', profileError);
    if (!profile) return c.json(fail(reqId, 'LINE_PROFILE_NOT_FOUND', 'ไม่พบบัญชีผู้ใช้ของท่านในระบบ'), 404);

    const { data: duplicate, error: duplicateError } = await admin
      .from('line_users')
      .select('id')
      .eq('linked_user_id', userId)
      .neq('id', lineUser.id)
      .maybeSingle();
    if (duplicateError) return dbFailJson(c, 'LINE_SELF_LINK_DUPLICATE_CHECK_FAILED', duplicateError);

    const decision = decideSelfLink({
      userId,
      profileStatus: profile.status,
      lineLinkStatus: lineUser.link_status,
      lineLinkedUserId: lineUser.linked_user_id,
      otherLineAccountLinked: Boolean(duplicate),
    });
    if (decision.outcome === 'reject') return c.json(fail(reqId, decision.code, decision.message), 409);

    const now = new Date().toISOString();
    const userAgent = (c.req.header('user-agent') ?? '').slice(0, 500) || null;
    const { data: updated, error } = await admin
      .from('line_users')
      .update({
        linked_user_id: userId,
        linked_at: lineUser.linked_user_id === userId ? (lineUser.linked_at ?? now) : now,
        unlinked_at: null,
        unlinked_reason: null,
        employee_code: profile.employee_code ?? null,
        // โปรไฟล์ในระบบเป็นแหล่งชื่อจริงที่เชื่อถือได้ที่สุด ตรงกับที่หน้าผู้ดูแลทำอยู่แล้ว
        full_name: profile.full_name ?? lineUser.full_name,
        updated_by: userId,
        link_consent_version: LINE_LINK_CONSENT_VERSION,
        link_consent_at: now,
        link_consent_ip: clientIp(c),
        link_consent_user_agent: userAgent,
      })
      .eq('id', lineUser.id)
      // เขียนทับได้เฉพาะบัญชีที่ยังว่างหรือเป็นของผู้ขอเอง — กันกรณีผู้ดูแลเพิ่งผูกบัญชีนี้
      // ให้คนอื่นในจังหวะเดียวกัน ซึ่งการอ่านตอนต้นคำขอยังไม่ทันเห็น
      .or(`linked_user_id.is.null,linked_user_id.eq.${userId}`)
      .select('id, display_name, picture_url, full_name, link_status, friend_status, linked_at, last_used_at')
      .maybeSingle();
    if (error) {
      const message = error.code === '23505'
        ? 'บัญชีผู้ใช้ของท่านเชื่อมกับ LINE อื่นอยู่แล้ว'
        : 'เชื่อมบัญชี LINE ไม่สำเร็จ';
      return dbFailJson(c, 'LINE_SELF_LINK_FAILED', error, message);
    }
    if (!updated) {
      return c.json(fail(reqId, 'LINE_LINK_CHANGED', 'สถานะการเชื่อมบัญชี LINE เปลี่ยนไประหว่างดำเนินการ กรุณาลองใหม่อีกครั้ง'), 409);
    }

    if (profile.full_name) {
      const { error: ticketNameError } = await admin
        .from('tickets')
        .update({ requester_name_snapshot: profile.full_name })
        .eq('requester_line_user_id', lineUser.id)
        .in('status', ['ใหม่', 'รับเรื่องแล้ว', 'กำลังดำเนินการ', 'รออะไหล่', 'รอผู้ใช้งาน', 'ส่งต่อ Outsource', 'เสร็จสิ้น']);
      if (ticketNameError) return dbFailJson(c, 'LINE_TICKET_REQUESTER_NAME_UPDATE_FAILED', ticketNameError, 'อัปเดตชื่อผู้แจ้งใน Ticket ไม่สำเร็จ');
    }

    await writeAuditLog(c.env, {
      actorId: userId, actorEmail: c.get('userEmail'), action: 'LINE_SELF_LINK_USER',
      module: 'line', targetTable: 'line_users', targetId: lineUser.id,
      detail: {
        lineUserId: maskLineUserId(lineUser.line_user_id),
        alreadyLinked: decision.outcome === 'already-linked',
        consentAcknowledged: true,
        consentVersion: LINE_LINK_CONSENT_VERSION,
        consentText: LINE_LINK_CONSENT_TEXT,
      },
      requestId: reqId,
    });
    return c.json(ok(reqId, { account: selfLinkAccount(updated as LineLinkedAccountRow) }));
  },
);

lineRoute.delete(
  '/my-link', requireAuth,
  rateLimit({ windowMs: 3600_000, max: 10, keyFn: (c) => `line_self_unlink:${c.get('userId')}` }),
  async (c) => {
    const reqId = c.get('requestId');
    const userId = c.get('userId')!;
    const admin = createAdminClient(c.env);
    const { data: current, error: currentError } = await admin
      .from('line_users')
      .select('*')
      .eq('linked_user_id', userId)
      .maybeSingle();
    if (currentError) return dbFailJson(c, 'LINE_MY_LINK_LOAD_FAILED', currentError);
    if (!current) return c.json(ok(reqId, { account: null }));

    // ปล่อยเฉพาะการเชื่อมกับโปรไฟล์ ชื่อที่ยืนยันแล้วยังอยู่กับบัญชี LINE เพื่อให้ใบงานเดิมยังระบุตัวผู้แจ้งได้
    const { error } = await admin
      .from('line_users')
      .update({
        linked_user_id: null,
        unlinked_at: new Date().toISOString(),
        unlinked_reason: 'self_unlinked',
        updated_by: userId,
      })
      .eq('id', current.id)
      .eq('linked_user_id', userId);
    if (error) return dbFailJson(c, 'LINE_SELF_UNLINK_FAILED', error, 'ยกเลิกการเชื่อมบัญชี LINE ไม่สำเร็จ');

    await writeAuditLog(c.env, {
      actorId: userId, actorEmail: c.get('userEmail'), action: 'LINE_SELF_UNLINK_USER',
      module: 'line', targetTable: 'line_users', targetId: current.id,
      detail: { lineUserId: maskLineUserId(current.line_user_id) }, requestId: reqId,
      before: {
        id: current.id, linked_user_id: current.linked_user_id, linked_at: current.linked_at,
        unlinked_at: current.unlinked_at, link_status: current.link_status,
      },
    });
    return c.json(ok(reqId, { account: null }));
  },
);

lineRoute.get('/notification-preferences', requireUsableLineSession, async (c) => {
  const reqId = c.get('requestId');
  const { user: lineUser } = c.get('lineSession')!;
  const preferences = await getLineNotificationPreferences(createAdminClient(c.env), lineUser.id);
  if (preferences.error) return dbFailJson(c, 'LINE_NOTIFICATION_PREFERENCES_LOAD_FAILED', preferences.error);
  return c.json(ok(reqId, preferences.data));
});

lineRoute.patch(
  '/notification-preferences', requireUsableLineSession,
  zValidator('json', lineNotificationPreferencesSchema, zodValidationHook),
  async (c) => {
    const reqId = c.get('requestId');
    const { user: lineUser } = c.get('lineSession')!;
    const { disabledTypes } = c.req.valid('json');
    const admin = createAdminClient(c.env);
    const { data, error } = await admin
      .from('line_notification_preferences')
      .upsert({
        line_user_id: lineUser.id,
        disabled_types: normalizeDisabledLineNotificationTypes(disabledTypes),
        updated_by: lineUser.linked_user_id ?? null,
      }, { onConflict: 'line_user_id' })
      .select('disabled_types, updated_at')
      .single();
    if (error) return dbFailJson(c, 'LINE_NOTIFICATION_PREFERENCES_SAVE_FAILED', error, 'บันทึกการตั้งค่าการแจ้งเตือน LINE ไม่สำเร็จ');
    await writeAuditLog(c.env, {
      actorId: lineUser.linked_user_id ?? null, actorEmail: lineUser.linked_user_id ? c.get('userEmail') : `LINE:${maskLineUserId(lineUser.line_user_id)}`,
      action: 'LINE_NOTIFICATION_PREFERENCES_UPDATE', module: 'line', targetTable: 'line_notification_preferences', targetId: lineUser.id,
      detail: { disabledTypes: normalizeDisabledLineNotificationTypes(disabledTypes) }, requestId: reqId,
    });
    return c.json(ok(reqId, {
      disabledTypes: normalizeDisabledLineNotificationTypes(data.disabled_types as string[]),
      updatedAt: data.updated_at as string,
    }));
  },
);

lineRoute.patch(
  '/my-link/preferences', requireAuth,
  zValidator('json', lineNotificationPreferencesSchema, zodValidationHook),
  async (c) => {
    const reqId = c.get('requestId');
    const userId = c.get('userId')!;
    const { disabledTypes } = c.req.valid('json');
    const admin = createAdminClient(c.env);
    const { data: account, error: accountError } = await admin
      .from('line_users')
      .select('id')
      .eq('linked_user_id', userId)
      .maybeSingle();
    if (accountError) return dbFailJson(c, 'LINE_MY_LINK_LOAD_FAILED', accountError);
    if (!account) return c.json(fail(reqId, 'LINE_NOT_LINKED', 'ยังไม่มีบัญชี LINE ที่เชื่อมกับบัญชีผู้ใช้นี้'), 409);
    const normalized = normalizeDisabledLineNotificationTypes(disabledTypes);
    const { data, error } = await admin
      .from('line_notification_preferences')
      .upsert({ line_user_id: account.id, disabled_types: normalized, updated_by: userId }, { onConflict: 'line_user_id' })
      .select('disabled_types, updated_at')
      .single();
    if (error) return dbFailJson(c, 'LINE_NOTIFICATION_PREFERENCES_SAVE_FAILED', error, 'บันทึกการตั้งค่าการแจ้งเตือน LINE ไม่สำเร็จ');
    await writeAuditLog(c.env, {
      actorId: userId, actorEmail: c.get('userEmail'), action: 'LINE_NOTIFICATION_PREFERENCES_UPDATE',
      module: 'line', targetTable: 'line_notification_preferences', targetId: account.id,
      detail: { disabledTypes: normalized }, requestId: reqId,
    });
    return c.json(ok(reqId, {
      disabledTypes: normalizeDisabledLineNotificationTypes(data.disabled_types as string[]),
      updatedAt: data.updated_at as string,
    }));
  },
);

/**
 * Staff-facing LINE account administration. These routes use Supabase auth and line.manage;
 * public LINE sessions above never receive access to the profile directory or link controls.
 */
lineRoute.get(
  '/admin/links', requireAuth, requirePermission('line.manage'),
  zValidator('query', lineAdminListQuerySchema, zodValidationHook),
  async (c) => {
    const reqId = c.get('requestId');
    const { status, linkState } = c.req.valid('query');
    const revealFullLineUserId = await canRevealFullLineUserId(c);
    let query = createAdminClient(c.env)
      .from('line_users')
      .select('id, line_user_id, display_name, picture_url, full_name, linked_user_id, link_status, friend_status, last_login_at, last_used_at, linked_at, unlinked_at, unlinked_reason, link_consent_at')
      .order('last_used_at', { ascending: false, nullsFirst: false })
      .limit(200);
    if (status) query = query.eq('link_status', status);
    if (linkState === 'Linked') query = query.not('linked_user_id', 'is', null);
    if (linkState === 'Unlinked') query = query.is('linked_user_id', null);
    const { data, error } = await query;
    if (error) return dbFailJson(c, 'LINE_ADMIN_LIST_FAILED', error);
    return c.json(ok(reqId, (data ?? []).map((row) => serializeLineAdminRow(row, revealFullLineUserId))));
  },
);

lineRoute.get(
  '/admin/link-options', requireAuth, requirePermission('line.manage'),
  async (c) => {
    const reqId = c.get('requestId');
    const admin = createAdminClient(c.env);
    const [{ data: profiles, error: profilesError }, { data: links, error: linksError }] = await Promise.all([
      admin
        .from('profiles')
        .select('id, employee_code, full_name, email, status')
        .is('account_deleted_at', null)
        .order('full_name')
        .limit(1000),
      admin
        .from('line_users')
        .select('id, linked_user_id')
        .not('linked_user_id', 'is', null),
    ]);
    if (profilesError || linksError) {
      return dbFailJson(c, 'LINE_ADMIN_LINK_OPTIONS_FAILED', profilesError ?? linksError, 'โหลดรายชื่อผู้ใช้สำหรับเชื่อม LINE ไม่สำเร็จ');
    }
    const linkedLineIdByUserId = new Map(
      (links ?? []).map((link) => [String(link.linked_user_id), String(link.id)]),
    );
    return c.json(ok(reqId, (profiles ?? []).map((profile) => ({
      ...profile,
      linked_line_user_id: linkedLineIdByUserId.get(String(profile.id)) ?? null,
    }))));
  },
);

lineRoute.patch(
  '/admin/links/:id/link', requireAuth, requirePermission('line.manage'),
  zValidator('json', lineAdminUpdateLinkSchema, zodValidationHook),
  async (c) => {
    const reqId = c.get('requestId');
    const lineUserId = c.req.param('id');
    const { userId, consentAcknowledged } = c.req.valid('json');
    void consentAcknowledged;
    const admin = createAdminClient(c.env);
    const { data: current, error: currentError } = await admin
      .from('line_users')
      .select('*')
      .eq('id', lineUserId)
      .maybeSingle();
    if (currentError) return dbFailJson(c, 'LINE_ADMIN_LOAD_FAILED', currentError);
    if (!current) return c.json(fail(reqId, 'LINE_USER_NOT_FOUND', 'ไม่พบบัญชี LINE นี้'), 404);

    let targetProfile: { id: string; employee_code: string | null; full_name: string | null; status: string } | null = null;
    if (userId) {
      const { data, error } = await admin
        .from('profiles')
        .select('id, employee_code, full_name, status')
        .eq('id', userId)
        .maybeSingle();
      if (error) return dbFailJson(c, 'LINE_ADMIN_PROFILE_LOAD_FAILED', error);
      if (!data) return c.json(fail(reqId, 'LINE_PROFILE_NOT_FOUND', 'ไม่พบผู้ใช้ที่เลือก'), 404);
      if (data.status !== 'active') {
        return c.json(fail(reqId, 'LINE_PROFILE_INACTIVE', 'เชื่อม LINE ได้เฉพาะผู้ใช้สถานะ Active'), 409);
      }
      targetProfile = data;

      const { data: duplicate, error: duplicateError } = await admin
        .from('line_users')
        .select('id')
        .eq('linked_user_id', userId)
        .neq('id', lineUserId)
        .maybeSingle();
      if (duplicateError) return dbFailJson(c, 'LINE_ADMIN_DUPLICATE_CHECK_FAILED', duplicateError);
      if (duplicate) {
        return c.json(fail(reqId, 'LINE_PROFILE_ALREADY_LINKED', 'ผู้ใช้นี้เชื่อมกับบัญชี LINE อื่นแล้ว กรุณายกเลิกการเชื่อมเดิมก่อน'), 409);
      }
    }

    const now = new Date().toISOString();
    const userAgent = (c.req.header('user-agent') ?? '').slice(0, 500) || null;
    const isLinking = Boolean(targetProfile);
    const { data: updated, error } = await admin
      .from('line_users')
      .update({
        linked_user_id: targetProfile?.id ?? null,
        linked_at: isLinking
          ? (current.linked_user_id === targetProfile?.id ? (current.linked_at ?? now) : now)
          : current.linked_at,
        unlinked_at: isLinking ? null : now,
        unlinked_reason: isLinking ? null : 'admin_unlinked',
        employee_code: targetProfile?.employee_code ?? null,
        // A linked system profile is the authoritative source for the employee's real name.
        // Unlinking keeps the already confirmed name so future LINE tickets remain identifiable.
        full_name: targetProfile?.full_name ?? current.full_name,
        // A legacy Unlinked/Pending value describes the old relationship state.
        // Once an administrator links the identity, the account is operational unless explicitly suspended.
        link_status: isLinking
          ? (current.link_status === 'Suspended' ? 'Suspended' : 'Active')
          : current.link_status,
        updated_by: c.get('userId'),
        link_consent_version: isLinking ? LINE_LINK_CONSENT_VERSION : current.link_consent_version,
        link_consent_at: isLinking ? now : current.link_consent_at,
        link_consent_ip: isLinking ? clientIp(c) : current.link_consent_ip,
        link_consent_user_agent: isLinking ? userAgent : current.link_consent_user_agent,
      })
      .eq('id', lineUserId)
      .select('*')
      .maybeSingle();
    if (error) {
      const message = error.code === '23505'
        ? 'ผู้ใช้นี้เชื่อมกับบัญชี LINE อื่นแล้ว'
        : 'บันทึกการเชื่อมบัญชี LINE ไม่สำเร็จ';
      return dbFailJson(c, 'LINE_ADMIN_LINK_FAILED', error, message);
    }
    if (!updated) return c.json(fail(reqId, 'LINE_USER_NOT_FOUND', 'ไม่พบบัญชี LINE นี้'), 404);

    if (targetProfile?.full_name) {
      const { error: ticketNameError } = await admin
        .from('tickets')
        .update({ requester_name_snapshot: targetProfile.full_name })
        .eq('requester_line_user_id', updated.id)
        .in('status', ['ใหม่', 'รับเรื่องแล้ว', 'กำลังดำเนินการ', 'รออะไหล่', 'รอผู้ใช้งาน', 'ส่งต่อ Outsource', 'เสร็จสิ้น']);
      if (ticketNameError) return dbFailJson(c, 'LINE_TICKET_REQUESTER_NAME_UPDATE_FAILED', ticketNameError, 'อัปเดตชื่อผู้แจ้งใน Ticket ไม่สำเร็จ');
    }

    await writeAuditLog(c.env, {
      actorId: c.get('userId'), actorEmail: c.get('userEmail'), action: userId ? 'LINE_ADMIN_LINK_USER' : 'LINE_ADMIN_UNLINK_USER',
      module: 'line', targetTable: 'line_users', targetId: updated.id,
      detail: {
        previousUserId: current.linked_user_id,
        linkedUserId: userId,
        linkedUserName: targetProfile?.full_name ?? null,
        ...(isLinking ? {
          consentAcknowledged: true,
          consentVersion: LINE_LINK_CONSENT_VERSION,
          consentText: LINE_LINK_CONSENT_TEXT,
        } : {}),
      },
      requestId: reqId,
      before: serializeLineAdminRow(current, false),
      after: serializeLineAdminRow(updated, false),
    });
    return c.json(ok(reqId, serializeLineAdminRow(updated, await canRevealFullLineUserId(c))));
  },
);

lineRoute.post(
  '/admin/links/:id/test-message', requireAuth, requirePermission('line.manage'),
  async (c) => {
    const reqId = c.get('requestId');
    const admin = createAdminClient(c.env);
    const { data: account, error } = await admin
      .from('line_users')
      .select('id, line_user_id, display_name, full_name, link_status')
      .eq('id', c.req.param('id'))
      .maybeSingle();
    if (error) return dbFailJson(c, 'LINE_ADMIN_LOAD_FAILED', error);
    if (!account) return c.json(fail(reqId, 'LINE_USER_NOT_FOUND', 'ไม่พบบัญชี LINE นี้'), 404);
    if (account.link_status !== 'Active') {
      return c.json(fail(reqId, 'LINE_ACCOUNT_NOT_ACTIVE', 'ส่งข้อความทดสอบได้เฉพาะบัญชี LINE ที่ Active'), 409);
    }

    const testTime = new Date().toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' });
    const testMessage = `ข้อความทดสอบจาก LIFE IT Smart Service Center\nเวลา ${testTime}`;
    const result = await sendLinePush(
      c.env,
      account.line_user_id,
      testMessage,
      account.id,
      buildTicketFlexMessage({
        eyebrow: 'ทดสอบการแจ้งเตือนสำเร็จ',
        title: 'บัญชีนี้พร้อมรับข้อความจาก LIFE IT',
        fields: [
          { label: 'ชื่อในระบบ', value: account.full_name ?? account.display_name },
          { label: 'ชื่อโปรไฟล์ LINE', value: account.display_name },
          { label: 'สถานะการเชื่อม', value: account.link_status },
        ],
        detail: 'หากท่านเห็นข้อความนี้ แสดงว่าบัญชี LINE ของท่านพร้อมรับแจ้งเตือนงานแจ้งซ่อม สถานะ SLA และข้อความจากทีม IT แล้ว',
        detailLabel: 'ผลการทดสอบ',
        footnote: `ส่งเมื่อ ${testTime}`,
        url: appUrl(c.env, '/line?mode=status'),
        buttonLabel: 'เปิด LINE Service Portal',
        accentColor: '#06A66A',
      }),
    );
    await writeAuditLog(c.env, {
      actorId: c.get('userId'), actorEmail: c.get('userEmail'), action: 'LINE_ADMIN_TEST_MESSAGE',
      module: 'line', targetTable: 'line_users', targetId: account.id,
      detail: { success: result.success, error: result.error?.slice(0, 200) ?? null }, requestId: reqId,
    });
    if (!result.success) {
      return c.json(fail(reqId, 'LINE_TEST_MESSAGE_FAILED', 'LINE Messaging API ปฏิเสธข้อความทดสอบ กรุณาตรวจ token และสถานะเพื่อน LINE OA'), 502);
    }
    return c.json(ok(reqId, { sent: true, accountName: account.full_name ?? account.display_name ?? null }));
  },
);

lineRoute.post(
  '/admin/links/:id/status', requireAuth, requirePermission('line.manage'),
  zValidator('json', lineAdminUpdateStatusSchema, zodValidationHook),
  async (c) => {
    const reqId = c.get('requestId');
    const { status } = c.req.valid('json');
    const admin = createAdminClient(c.env);
    const { data: current, error: currentError } = await admin
      .from('line_users')
      .select('*')
      .eq('id', c.req.param('id'))
      .maybeSingle();
    if (currentError) return dbFailJson(c, 'LINE_ADMIN_LOAD_FAILED', currentError);
    if (!current) return c.json(fail(reqId, 'LINE_USER_NOT_FOUND', 'ไม่พบบัญชี LINE นี้'), 404);
    const { data: updated, error } = await admin.from('line_users').update({ link_status: status }).eq('id', c.req.param('id')).select('*').maybeSingle();
    if (error) return dbFailJson(c, 'LINE_ADMIN_UPDATE_FAILED', error);
    if (!updated) return c.json(fail(reqId, 'LINE_USER_NOT_FOUND', 'ไม่พบบัญชี LINE นี้'), 404);
    await writeAuditLog(c.env, {
      actorId: c.get('userId'), actorEmail: c.get('userEmail'), action: 'LINE_ADMIN_UPDATE_ACCOUNT_STATUS',
      module: 'line', targetTable: 'line_users', targetId: updated.id, detail: { status }, requestId: reqId,
    });
    if (current.link_status !== status && (status === 'Active' || status === 'Suspended')) {
      const message = status === 'Active'
        ? 'บัญชี LINE ของท่านกลับมาใช้งาน LINE Service Portal ได้แล้ว'
        : 'บัญชี LINE ของท่านถูกระงับการใช้งาน กรุณาติดต่อส่วนงาน IT';
      await sendLinePush(c.env, updated.line_user_id, message, updated.id);
    }
    return c.json(ok(reqId, serializeLineAdminRow(updated, await canRevealFullLineUserId(c))));
  },
);
