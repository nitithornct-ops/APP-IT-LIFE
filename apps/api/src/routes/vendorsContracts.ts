import { zValidator } from '@hono/zod-validator';
import { Hono } from 'hono';
import { z } from 'zod';
import { createAdminClient } from '../lib/supabase';
import { requireAuth } from '../middleware/auth';
import { requirePermission } from '../middleware/permission';
import { loadAuditSnapshot, writeAuditLog } from '../services/auditService';
import { sendNotification } from '../services/notificationService';
import type { AppEnv } from '../types';
import { paginationRange, toPaginatedData } from '../utils/pagination';
import { dbFailJson } from '../utils/dbError';
import { fail, ok } from '../utils/response';
import { randomCodeSuffix } from '../utils/recordCode';
import { cleanSearch } from '../utils/search';
import { zodValidationHook } from '../utils/validation';
import {
  assessVendorSchema,
  createContractSchema,
  createVendorSchema,
  listContractsQuerySchema,
  listVendorsQuerySchema,
  setContractStatusSchema,
  setVendorStatusSchema,
  updateContractSchema,
  updateVendorSchema,
} from '../validators/vendorsContracts';
import {
  createVendorPortalAccountSchema,
  setVendorPortalAccountStatusSchema,
} from '../validators/vendorPortal';

export const vendorsRoute = new Hono<AppEnv>();
vendorsRoute.use('*', requireAuth);
vendorsRoute.use('*', requirePermission('vendor.view'));

export const contractsRoute = new Hono<AppEnv>();
contractsRoute.use('*', requireAuth);
contractsRoute.use('*', requirePermission('contract.view'));

const VENDOR_SELECT =
  '*, owner:profiles!vendors_owner_id_fkey(id, full_name, email), ' +
  'contracts(id, contract_number, name, status, end_date)';
const CONTRACT_SELECT =
  '*, vendor:vendors!contracts_vendor_id_fkey(id, vendor_code, name, status), ' +
  'owner:profiles!contracts_owner_id_fkey(id, full_name, email), ' +
  'dpa_attachment:file_attachments!contracts_dpa_attachment_id_fkey(id, original_filename, mime_type, size_bytes, created_at), ' +
  'contract_assets(asset:assets(id, asset_code, name)), ' +
  'contract_licenses(license:software_licenses(id, software_name, license_type)), ' +
  'contract_configuration_items(configuration_item:configuration_items(id, ci_code, name))';

function generatedVendorCode(): string {
  const now = new Date();
  const month = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  return `VND-${month}-${randomCodeSuffix()}`;
}

interface ContractLinkInput {
  linkedAssetIds?: string[];
  linkedLicenseIds?: string[];
  linkedConfigurationItemIds?: string[];
}

async function syncContractLinks(admin: ReturnType<typeof createAdminClient>, contractId: string, input: ContractLinkInput) {
  const linkTables = [
    ['contract_assets', 'asset_id', input.linkedAssetIds],
    ['contract_licenses', 'license_id', input.linkedLicenseIds],
    ['contract_configuration_items', 'configuration_item_id', input.linkedConfigurationItemIds],
  ] as const;
  for (const [table, foreignKey, ids] of linkTables) {
    if (ids === undefined) continue;
    const { error: deleteError } = await admin.from(table).delete().eq('contract_id', contractId);
    if (deleteError) return deleteError;
    if (ids.length) {
      const rows = ids.map((id) => ({ contract_id: contractId, [foreignKey]: id }));
      const { error: insertError } = await admin.from(table).insert(rows);
      if (insertError) return insertError;
    }
  }
  return null;
}

vendorsRoute.get('/options', async (c) => {
  const reqId = c.get('requestId');
  const { data, error } = await c.get('supabase').from('vendors').select('id, vendor_code, name, service_type, status').order('name').limit(2000);
  if (error) return c.json(fail(reqId, 'VENDOR_OPTIONS_FAILED', 'ดึงรายชื่อผู้ให้บริการไม่สำเร็จ'), 400);
  return c.json(ok(reqId, data ?? []));
});

vendorsRoute.get('/references', requirePermission('vendor.manage'), async (c) => {
  const reqId = c.get('requestId');
  const { data, error } = await createAdminClient(c.env).from('profiles').select('id, full_name, email').eq('status', 'active').order('full_name').limit(1000);
  if (error) return c.json(fail(reqId, 'VENDOR_REFERENCES_FAILED', 'ดึงข้อมูลผู้รับผิดชอบไม่สำเร็จ'), 400);
  return c.json(ok(reqId, { owners: data ?? [] }));
});

const VENDOR_PORTAL_ACCOUNT_SELECT =
  'id, vendor_id, username, email, full_name, position, status, invite_status, invited_at, accepted_at, mfa_enrolled_at, last_login_at, created_at, updated_at';

vendorsRoute.get('/:id/portal-accounts', requirePermission('vendor.manage'), async (c) => {
  const reqId = c.get('requestId');
  const admin = createAdminClient(c.env);
  const { data: vendor } = await admin.from('vendors').select('id').eq('id', c.req.param('id')).maybeSingle();
  if (!vendor) return c.json(fail(reqId, 'VENDOR_NOT_FOUND', 'ไม่พบผู้ให้บริการ'), 404);
  const { data, error } = await admin.from('vendor_portal_accounts').select(VENDOR_PORTAL_ACCOUNT_SELECT).eq('vendor_id', vendor.id).order('created_at');
  if (error) return dbFailJson(c, 'VENDOR_PORTAL_ACCOUNT_LIST_FAILED', error, 'โหลดบัญชีบริษัทไม่สำเร็จ');
  return c.json(ok(reqId, data ?? []));
});

vendorsRoute.post('/:id/portal-accounts', requirePermission('vendor.manage'), zValidator('json', createVendorPortalAccountSchema, zodValidationHook), async (c) => {
  const reqId = c.get('requestId');
  const actorId = c.get('userId');
  const body = c.req.valid('json');
  const admin = createAdminClient(c.env);
  const { data: vendor } = await admin.from('vendors').select('id, vendor_code, name, status').eq('id', c.req.param('id')).maybeSingle();
  if (!vendor) return c.json(fail(reqId, 'VENDOR_NOT_FOUND', 'ไม่พบผู้ให้บริการ'), 404);
  if (vendor.status !== 'Active') return c.json(fail(reqId, 'VENDOR_INACTIVE', 'ต้องเปิดใช้งานบริษัทก่อนสร้างบัญชี Portal'), 409);
  const { data, error } = await admin.from('vendor_portal_accounts').insert({
    vendor_id: vendor.id,
    username: body.username,
    email: body.email,
    full_name: body.fullName,
    position: body.position || null,
    invite_status: 'Pending',
    invited_at: new Date().toISOString(),
    created_by: actorId,
    updated_by: actorId,
  }).select(VENDOR_PORTAL_ACCOUNT_SELECT).single();
  if (error || !data) return dbFailJson(c, 'VENDOR_PORTAL_ACCOUNT_CREATE_FAILED', error, error?.code === '23505' ? 'Username นี้มีบัญชีของบริษัทแล้ว' : 'สร้างบัญชีบริษัทไม่สำเร็จ');
  const { data: invited, error: inviteError } = await admin.auth.admin.inviteUserByEmail(body.email, {
    data: { account_type: 'vendor_portal', full_name: body.fullName, vendor_id: vendor.id, username: body.username },
    redirectTo: `${(c.env.PUBLIC_APP_URL?.trim() || new URL(c.req.url).origin).replace(/\/$/, '')}/vendor/portal/accept-invite`,
  });
  if (inviteError || !invited.user) {
    await admin.from('vendor_portal_accounts').delete().eq('id', data.id);
    return dbFailJson(c, 'VENDOR_PORTAL_INVITE_FAILED', inviteError, 'เธชเนเธ Invite เนเธกเนเธชเธณเน€เธฃเนเธ เธเธฃเธธเธ“เธฒเธ•เธฃเธงเธ SMTP เธเธญเธ Supabase');
  }
  const { data: linked, error: linkError } = await admin.from('vendor_portal_accounts').update({ auth_user_id: invited.user.id }).eq('id', data.id).select(VENDOR_PORTAL_ACCOUNT_SELECT).single();
  if (linkError || !linked) {
    await admin.auth.admin.deleteUser(invited.user.id);
    await admin.from('vendor_portal_accounts').delete().eq('id', data.id);
    return dbFailJson(c, 'VENDOR_PORTAL_INVITE_LINK_FAILED', linkError, 'เธชเธฃเนเธฒเธ Invite เนเธกเนเธชเธณเน€เธฃเนเธ');
  }
  await writeAuditLog(c.env, { actorId, actorEmail: c.get('userEmail'), action: 'CREATE_AND_INVITE', module: 'vendor_portal', targetTable: 'vendor_portal_accounts', targetId: linked.id, detail: { vendorId: vendor.id, vendorCode: vendor.vendor_code, username: body.username, email: body.email }, requestId: reqId });
  return c.json(ok(reqId, linked), 201);
});

vendorsRoute.post('/:id/portal-accounts/:accountId/status', requirePermission('vendor.manage'), zValidator('json', setVendorPortalAccountStatusSchema, zodValidationHook), async (c) => {
  const reqId = c.get('requestId');
  const actorId = c.get('userId');
  const body = c.req.valid('json');
  const admin = createAdminClient(c.env);
  const { data, error } = await admin.from('vendor_portal_accounts').update({
    status: body.status,
    failed_login_count: 0,
    locked_until: null,
    updated_by: actorId,
  }).eq('id', c.req.param('accountId')).eq('vendor_id', c.req.param('id')).select(VENDOR_PORTAL_ACCOUNT_SELECT).maybeSingle();
  if (error) return dbFailJson(c, 'VENDOR_PORTAL_ACCOUNT_STATUS_FAILED', error, 'เปลี่ยนสถานะบัญชีไม่สำเร็จ');
  if (!data) return c.json(fail(reqId, 'VENDOR_PORTAL_ACCOUNT_NOT_FOUND', 'ไม่พบบัญชีบริษัท'), 404);
  if (body.status === 'Inactive') {
    const { data: sessions } = await admin.from('vendor_portal_sessions').select('id').eq('account_id', data.id).is('revoked_at', null);
    if (sessions?.length) await admin.from('vendor_portal_sessions').update({ revoked_at: new Date().toISOString() }).in('id', sessions.map((session) => session.id));
  }
  await writeAuditLog(c.env, { actorId, actorEmail: c.get('userEmail'), action: 'UPDATE_STATUS', module: 'vendor_portal', targetTable: 'vendor_portal_accounts', targetId: data.id, detail: { status: body.status }, requestId: reqId });
  return c.json(ok(reqId, data));
});

vendorsRoute.post('/:id/portal-accounts/:accountId/reset-password', requirePermission('vendor.manage'), async (c) => {
  const reqId = c.get('requestId');
  return c.json(fail(reqId, 'VENDOR_PORTAL_PASSWORD_RESET_RETIRED', 'เธฃเธฐเธเธเธเธตเนเนเธกเนเธญเธเธธเธเธฒเธ•เนเธซเน Admin เธ•เธฑเนเธเธฃเธซเธฑเธชเธเธนเนเนเธเน เนเธซเนเธชเนเธ Invite เนเธซเธกเนเนเธ—เธ'), 410);
  /*
  const { data, error } = await admin.from('vendor_portal_accounts').update({
    password_hash: await hashVendorPassword(c.req.valid('json').password),
    must_change_password: true,
    failed_login_count: 0,
    locked_until: null,
    updated_by: actorId,
  }).eq('id', c.req.param('accountId')).eq('vendor_id', c.req.param('id')).select(VENDOR_PORTAL_ACCOUNT_SELECT).maybeSingle();
  if (error) return dbFailJson(c, 'VENDOR_PORTAL_PASSWORD_RESET_FAILED', error, 'ตั้งรหัสผ่านใหม่ไม่สำเร็จ');
  if (!data) return c.json(fail(reqId, 'VENDOR_PORTAL_ACCOUNT_NOT_FOUND', 'ไม่พบบัญชีบริษัท'), 404);
  const { data: sessions } = await admin.from('vendor_portal_sessions').select('id').eq('account_id', data.id).is('revoked_at', null);
  if (sessions?.length) await admin.from('vendor_portal_sessions').update({ revoked_at: new Date().toISOString() }).in('id', sessions.map((session) => session.id));
  await writeAuditLog(c.env, { actorId, actorEmail: c.get('userEmail'), action: 'RESET_PASSWORD', module: 'vendor_portal', targetTable: 'vendor_portal_accounts', targetId: data.id, detail: { vendorId: c.req.param('id') }, requestId: reqId });
  */
});

vendorsRoute.post('/:id/portal-accounts/:accountId/invite', requirePermission('vendor.manage'), async (c) => {
  const reqId = c.get('requestId');
  const actorId = c.get('userId');
  const admin = createAdminClient(c.env);
  const { data: vendor } = await admin.from('vendors').select('id, vendor_code, name, status').eq('id', c.req.param('id')).maybeSingle();
  const { data: account } = await admin.from('vendor_portal_accounts').select('id, auth_user_id, email, username, full_name, vendor_id').eq('id', c.req.param('accountId')).eq('vendor_id', c.req.param('id')).maybeSingle();
  if (!vendor || !account) return c.json(fail(reqId, 'VENDOR_PORTAL_ACCOUNT_NOT_FOUND', 'ไม่พบบัญชี Vendor Portal'), 404);
  if (vendor.status !== 'Active') return c.json(fail(reqId, 'VENDOR_INACTIVE', 'Vendor นี้ยังไม่ Active'), 409);

  // Revoking the old Auth identity also invalidates its sessions and MFA factors.
  if (account.auth_user_id) {
    const { error: deleteError } = await admin.auth.admin.deleteUser(account.auth_user_id);
    if (deleteError) return dbFailJson(c, 'VENDOR_PORTAL_INVITE_REVOKE_FAILED', deleteError, 'ยกเลิก Invite เดิมไม่สำเร็จ');
  }
  const invitedAt = new Date().toISOString();
  const { error: resetError } = await admin.from('vendor_portal_accounts').update({
    auth_user_id: null, invite_status: 'Pending', invited_at: invitedAt, accepted_at: null, mfa_enrolled_at: null, updated_by: actorId,
  }).eq('id', account.id);
  if (resetError) return dbFailJson(c, 'VENDOR_PORTAL_INVITE_RESET_FAILED', resetError, 'เตรียมบัญชีเพื่อส่ง Invite ใหม่ไม่สำเร็จ');

  const { data: invited, error: inviteError } = await admin.auth.admin.inviteUserByEmail(account.email, {
    data: { account_type: 'vendor_portal', full_name: account.full_name, vendor_id: vendor.id, username: account.username },
    redirectTo: `${(c.env.PUBLIC_APP_URL?.trim() || new URL(c.req.url).origin).replace(/\/$/, '')}/vendor/portal/accept-invite`,
  });
  if (inviteError || !invited.user) return dbFailJson(c, 'VENDOR_PORTAL_INVITE_FAILED', inviteError, 'ส่ง Invite ไม่สำเร็จ กรุณาตรวจ SMTP ของ Supabase');
  const { data: linked, error: linkError } = await admin.from('vendor_portal_accounts').update({ auth_user_id: invited.user.id }).eq('id', account.id).select(VENDOR_PORTAL_ACCOUNT_SELECT).single();
  if (linkError || !linked) return dbFailJson(c, 'VENDOR_PORTAL_INVITE_LINK_FAILED', linkError, 'เชื่อมบัญชีกับ Invite ไม่สำเร็จ');
  await writeAuditLog(c.env, { actorId, actorEmail: c.get('userEmail'), action: 'RESEND_INVITE', module: 'vendor_portal', targetTable: 'vendor_portal_accounts', targetId: account.id, detail: { vendorId: vendor.id, vendorCode: vendor.vendor_code }, requestId: reqId });
  return c.json(ok(reqId, linked));
});

vendorsRoute.get('/', zValidator('query', listVendorsQuerySchema, zodValidationHook), async (c) => {
  const reqId = c.get('requestId');
  const { page, pageSize, search, status, serviceType } = c.req.valid('query');
  let query = c.get('supabase').from('vendors').select(VENDOR_SELECT, { count: 'exact' }).order('created_at', { ascending: false }).range(...paginationRange(page, pageSize));
  if (status) query = query.eq('status', status);
  if (serviceType) query = query.eq('service_type', serviceType);
  if (search) {
    const safe = cleanSearch(search);
    query = query.or(`vendor_code.ilike.%${safe}%,name.ilike.%${safe}%,contact_person.ilike.%${safe}%,email.ilike.%${safe}%`);
  }
  const { data, count, error } = await query;
  if (error) return c.json(fail(reqId, 'VENDOR_LIST_FAILED', 'ดึงทะเบียนผู้ให้บริการไม่สำเร็จ'), 400);
  return c.json(ok(reqId, toPaginatedData(data ?? [], count, page, pageSize)));
});

vendorsRoute.post('/', requirePermission('vendor.manage'), zValidator('json', createVendorSchema, zodValidationHook), async (c) => {
  const reqId = c.get('requestId');
  const actorId = c.get('userId');
  const body = c.req.valid('json');
  const admin = createAdminClient(c.env);
  const { data: vendor, error } = await admin.from('vendors').insert({
    vendor_code: generatedVendorCode(), name: body.name, service_type: body.serviceType,
    service_scope: body.serviceScope || null, contact_person: body.contactPerson || null,
    phone: body.phone || null, email: body.email || null, contact_info: body.contactInfo || null,
    criticality_tier: body.criticalityTier, vendor_risk_assessment: body.vendorRiskAssessment || null,
    security_assessment: body.securityAssessment || null, dpa_status: body.dpaStatus, nda_status: body.ndaStatus,
    data_access: body.dataAccess || null, systems_accessed: body.systemsAccessed,
    sla: body.sla || null, incident_contact: body.incidentContact || null, escalation_contact: body.escalationContact || null,
    performance_review: body.performanceReview || null, annual_review: body.annualReview || null,
    performance_review_date: body.performanceReviewDate || null,
    annual_review_date: body.annualReviewDate || null,
    owner_id: body.ownerId ?? actorId, notes: body.notes || null, created_by: actorId, updated_by: actorId,
  }).select(VENDOR_SELECT).single();
  if (error) {
    return dbFailJson(c, 'VENDOR_CREATE_FAILED', error, error.code === '23505' ? 'มีชื่อหรือรหัสผู้ให้บริการนี้อยู่แล้ว' : undefined);
  }
  const vendorRow = vendor as unknown as { id: string; vendor_code: string };

  if (body.initialContract) {
    const initial = body.initialContract;
    const { error: contractError } = await admin.from('contracts').insert({
      contract_number: initial.contractNumber, name: initial.name || `สัญญา ${initial.contractNumber}`,
      vendor_id: vendorRow.id, start_date: initial.startDate || null, end_date: initial.endDate || null,
      status: 'Active', owner_id: body.ownerId ?? actorId, legacy_source: 'VendorRegister',
      created_by: actorId, updated_by: actorId,
    });
    if (contractError) {
      await admin.from('vendors').delete().eq('id', vendorRow.id);
      return dbFailJson(c, 'VENDOR_INITIAL_CONTRACT_FAILED', contractError, contractError.code === '23505' ? 'เลขที่สัญญานี้มีอยู่แล้ว' : undefined);
    }
  }

  await writeAuditLog(c.env, { actorId, actorEmail: c.get('userEmail'), action: 'CREATE', module: 'vendor', targetTable: 'vendors', targetId: vendorRow.id, detail: { vendorCode: vendorRow.vendor_code, initialContract: body.initialContract?.contractNumber }, requestId: reqId });
  return c.json(ok(reqId, vendor), 201);
});

vendorsRoute.patch('/:id', requirePermission('vendor.manage'), zValidator('json', updateVendorSchema, zodValidationHook), async (c) => {
  const reqId = c.get('requestId');
  const actorId = c.get('userId');
  const body = c.req.valid('json');
  const patch: Record<string, unknown> = { updated_by: actorId };
  const fields = {
    name: 'name', serviceType: 'service_type', serviceScope: 'service_scope', contactPerson: 'contact_person', phone: 'phone', email: 'email', contactInfo: 'contact_info',
    ownerId: 'owner_id', criticalityTier: 'criticality_tier', vendorRiskAssessment: 'vendor_risk_assessment', securityAssessment: 'security_assessment',
    dpaStatus: 'dpa_status', ndaStatus: 'nda_status', dataAccess: 'data_access', systemsAccessed: 'systems_accessed', sla: 'sla',
    incidentContact: 'incident_contact', escalationContact: 'escalation_contact', performanceReview: 'performance_review', annualReview: 'annual_review',
    performanceReviewDate: 'performance_review_date', annualReviewDate: 'annual_review_date', notes: 'notes',
  } as const;
  for (const [input, column] of Object.entries(fields)) {
    const value = body[input as keyof typeof body];
    if (value !== undefined) patch[column] = value === '' ? null : value;
  }
  const auditBefore = await loadAuditSnapshot(createAdminClient(c.env), 'vendors', c.req.param('id'));
  const { data, error } = await createAdminClient(c.env).from('vendors').update(patch).eq('id', c.req.param('id')!).select(VENDOR_SELECT).maybeSingle();
  if (error) return dbFailJson(c, 'VENDOR_UPDATE_FAILED', error, error.code === '23505' ? 'มีชื่อผู้ให้บริการนี้อยู่แล้ว' : undefined);
  if (!data) return c.json(fail(reqId, 'VENDOR_NOT_FOUND', 'ไม่พบผู้ให้บริการ'), 404);
  const dataRow = data as unknown as { id: string };
  await writeAuditLog(c.env, { actorId, actorEmail: c.get('userEmail'), action: 'UPDATE', module: 'vendor', targetTable: 'vendors', targetId: dataRow.id, detail: body, requestId: reqId , before: auditBefore, after: data });
  return c.json(ok(reqId, data));
});

vendorsRoute.post('/:id/status', requirePermission('vendor.manage'), zValidator('json', setVendorStatusSchema, zodValidationHook), async (c) => {
  const reqId = c.get('requestId');
  const actorId = c.get('userId');
  const { status } = c.req.valid('json');
  const { data, error } = await createAdminClient(c.env).from('vendors').update({ status, updated_by: actorId }).eq('id', c.req.param('id')!).select(VENDOR_SELECT).maybeSingle();
  if (error) return dbFailJson(c, 'VENDOR_STATUS_FAILED', error);
  if (!data) return c.json(fail(reqId, 'VENDOR_NOT_FOUND', 'ไม่พบผู้ให้บริการ'), 404);
  const dataRow = data as unknown as { id: string };
  await writeAuditLog(c.env, { actorId, actorEmail: c.get('userEmail'), action: 'UPDATE_STATUS', module: 'vendor', targetTable: 'vendors', targetId: dataRow.id, detail: { status }, requestId: reqId });
  return c.json(ok(reqId, data));
});

vendorsRoute.post('/:id/assessment', requirePermission('vendor.manage'), zValidator('json', assessVendorSchema, zodValidationHook), async (c) => {
  const reqId = c.get('requestId');
  const actorId = c.get('userId');
  const { result } = c.req.valid('json');
  const { data, error } = await createAdminClient(c.env).from('vendors').update({ assessment_result: result, assessment_date: new Date().toISOString().slice(0, 10), updated_by: actorId }).eq('id', c.req.param('id')!).select(VENDOR_SELECT).maybeSingle();
  if (error) return dbFailJson(c, 'VENDOR_ASSESSMENT_FAILED', error);
  if (!data) return c.json(fail(reqId, 'VENDOR_NOT_FOUND', 'ไม่พบผู้ให้บริการ'), 404);
  const dataRow = data as unknown as { id: string };
  await writeAuditLog(c.env, { actorId, actorEmail: c.get('userEmail'), action: 'ASSESS', module: 'vendor', targetTable: 'vendors', targetId: dataRow.id, detail: { result }, requestId: reqId });
  return c.json(ok(reqId, data));
});

contractsRoute.get('/options', async (c) => {
  const reqId = c.get('requestId');
  const vendorId = c.req.query('vendorId');
  let query = c.get('supabase').from('contracts').select('id, contract_number, name, vendor_id, status, end_date').order('contract_number').limit(2000);
  if (vendorId) query = query.eq('vendor_id', vendorId);
  const { data, error } = await query;
  if (error) return c.json(fail(reqId, 'CONTRACT_OPTIONS_FAILED', 'ดึงรายชื่อสัญญาไม่สำเร็จ'), 400);
  return c.json(ok(reqId, data ?? []));
});

contractsRoute.get('/references', requirePermission('contract.manage'), async (c) => {
  const reqId = c.get('requestId');
  const admin = createAdminClient(c.env);
  const [vendors, owners, assets, licenses, configurationItems] = await Promise.all([
    admin.from('vendors').select('id, vendor_code, name, status').order('name').limit(2000),
    admin.from('profiles').select('id, full_name, email').eq('status', 'active').order('full_name').limit(1000),
    admin.from('assets').select('id, asset_code, name').order('name').limit(2000),
    admin.from('software_licenses').select('id, software_name, license_type').order('software_name').limit(2000),
    admin.from('configuration_items').select('id, ci_code, name').order('name').limit(2000),
  ]);
  const error = vendors.error ?? owners.error ?? assets.error ?? licenses.error ?? configurationItems.error;
  if (error) return c.json(fail(reqId, 'CONTRACT_REFERENCES_FAILED', 'ดึงข้อมูลอ้างอิงไม่สำเร็จ'), 400);
  return c.json(ok(reqId, { vendors: vendors.data ?? [], owners: owners.data ?? [], assets: assets.data ?? [], licenses: licenses.data ?? [], configurationItems: configurationItems.data ?? [] }));
});

contractsRoute.post('/check-expiry', requirePermission('contract.manage'), async (c) => {
  const reqId = c.get('requestId');
  const actorId = c.get('userId');
  const admin = createAdminClient(c.env);
  const today = new Date().toISOString().slice(0, 10);
  const { data: candidates, error } = await admin.from('contracts').select('id, contract_number, name, owner_id, end_date, renewal_notice_days, expiry_notified_at, status').eq('status', 'Active').not('end_date', 'is', null);
  if (error) return dbFailJson(c, 'CONTRACT_EXPIRY_CHECK_FAILED', error);
  const todayMs = Date.parse(`${today}T00:00:00Z`);
  const expiredIds = (candidates ?? []).filter((row) => row.end_date! < today).map((row) => row.id);
  const notifyRows = (candidates ?? []).filter((row) => {
    if (row.expiry_notified_at || !row.end_date || !row.owner_id) return false;
    const days = Math.ceil((Date.parse(`${row.end_date}T00:00:00Z`) - todayMs) / 86_400_000);
    return days <= row.renewal_notice_days;
  });
  if (expiredIds.length) {
    const { error: updateError } = await admin.from('contracts').update({ status: 'Expired', updated_by: actorId }).in('id', expiredIds);
    if (updateError) return dbFailJson(c, 'CONTRACT_EXPIRY_UPDATE_FAILED', updateError);
  }
  if (notifyRows.length) {
    await Promise.all(notifyRows.map((row) => sendNotification(c.env, {
      recipientId: row.owner_id!, type: 'contract_expiry',
      title: row.end_date! < today ? `สัญญา ${row.contract_number} หมดอายุแล้ว` : `สัญญา ${row.contract_number} ใกล้หมดอายุ`,
      body: `${row.name} · สิ้นสุด ${row.end_date}`, link: '/vendors-contracts',
    })));
    await admin.from('contracts').update({ expiry_notified_at: new Date().toISOString(), updated_by: actorId }).in('id', notifyRows.map((row) => row.id));
  }
  await writeAuditLog(c.env, { actorId, actorEmail: c.get('userEmail'), action: 'CHECK_EXPIRY', module: 'contract', targetTable: 'contracts', detail: { updatedCount: expiredIds.length, notifiedCount: notifyRows.length }, requestId: reqId });
  return c.json(ok(reqId, { updatedCount: expiredIds.length, notifiedCount: notifyRows.length }));
});

contractsRoute.get('/', zValidator('query', listContractsQuerySchema, zodValidationHook), async (c) => {
  const reqId = c.get('requestId');
  const { page, pageSize, search, status, contractType, vendorId, expiringWithinDays } = c.req.valid('query');
  let query = c.get('supabase').from('contracts').select(CONTRACT_SELECT, { count: 'exact' }).order('created_at', { ascending: false }).range(...paginationRange(page, pageSize));
  if (status) query = query.eq('status', status);
  if (contractType) query = query.eq('contract_type', contractType);
  if (vendorId) query = query.eq('vendor_id', vendorId);
  if (expiringWithinDays !== undefined) {
    const end = new Date();
    end.setUTCDate(end.getUTCDate() + expiringWithinDays);
    query = query.eq('status', 'Active').gte('end_date', new Date().toISOString().slice(0, 10)).lte('end_date', end.toISOString().slice(0, 10));
  }
  if (search) {
    const safe = cleanSearch(search);
    query = query.or(`contract_number.ilike.%${safe}%,name.ilike.%${safe}%,service_scope.ilike.%${safe}%`);
  }
  const { data, count, error } = await query;
  if (error) return c.json(fail(reqId, 'CONTRACT_LIST_FAILED', 'ดึงทะเบียนสัญญาไม่สำเร็จ'), 400);
  return c.json(ok(reqId, toPaginatedData(data ?? [], count, page, pageSize)));
});

contractsRoute.get('/:id', zValidator('param', z.object({ id: z.string().uuid() }), zodValidationHook), async (c) => {
  const reqId = c.get('requestId');
  const { id } = c.req.valid('param');
  const { data, error } = await c.get('supabase').from('contracts').select(CONTRACT_SELECT).eq('id', id).maybeSingle();
  if (error) return dbFailJson(c, 'CONTRACT_DETAIL_FAILED', error, 'โหลดรายละเอียดสัญญาไม่สำเร็จ');
  if (!data) return c.json(fail(reqId, 'CONTRACT_NOT_FOUND', 'ไม่พบสัญญาที่ระบุหรือไม่มีสิทธิ์เข้าถึง'), 404);
  return c.json(ok(reqId, data));
});

contractsRoute.post('/', requirePermission('contract.manage'), zValidator('json', createContractSchema, zodValidationHook), async (c) => {
  const reqId = c.get('requestId');
  const actorId = c.get('userId');
  const body = c.req.valid('json');
  const { data, error } = await createAdminClient(c.env).from('contracts').insert({
    contract_number: body.contractNumber, name: body.name, vendor_id: body.vendorId,
    contract_type: body.contractType, service_scope: body.serviceScope || null, key_terms: body.keyTerms || null,
    start_date: body.startDate || null, end_date: body.endDate || null, contract_value: body.contractValue ?? null,
    currency: body.currency, owner_id: body.ownerId ?? actorId, budget: body.budget ?? null, annual_cost: body.annualCost ?? null,
    auto_renewal: body.autoRenewal, renewal_notice_days: body.renewalNoticeDays, sla_ola: body.slaOla || null,
    dpa_attachment_id: body.dpaAttachmentId ?? null, security_clause: body.securityClause || null,
    renewal_decision: body.renewalDecision, termination_checklist: body.terminationChecklist,
    status: body.status, notes: body.notes || null, created_by: actorId, updated_by: actorId,
  }).select(CONTRACT_SELECT).single();
  if (error) return dbFailJson(c, 'CONTRACT_CREATE_FAILED', error, error.code === '23505' ? 'เลขที่สัญญานี้มีอยู่แล้ว' : undefined);
  const dataRow = data as unknown as { id: string; contract_number: string };
  const linkError = await syncContractLinks(createAdminClient(c.env), dataRow.id, body);
  if (linkError) {
    await createAdminClient(c.env).from('contracts').delete().eq('id', dataRow.id);
    return dbFailJson(c, 'CONTRACT_LINKS_CREATE_FAILED', linkError, 'บันทึกการเชื่อมโยงทรัพย์สินกับสัญญาไม่สำเร็จ');
  }
  await writeAuditLog(c.env, { actorId, actorEmail: c.get('userEmail'), action: 'CREATE', module: 'contract', targetTable: 'contracts', targetId: dataRow.id, detail: { contractNumber: dataRow.contract_number, vendorId: body.vendorId }, requestId: reqId });
  return c.json(ok(reqId, data), 201);
});

contractsRoute.patch('/:id', requirePermission('contract.manage'), zValidator('json', updateContractSchema, zodValidationHook), async (c) => {
  const reqId = c.get('requestId');
  const actorId = c.get('userId');
  const body = c.req.valid('json');
  const patch: Record<string, unknown> = { updated_by: actorId };
  const fields = {
    contractNumber: 'contract_number', name: 'name', vendorId: 'vendor_id', contractType: 'contract_type', serviceScope: 'service_scope', keyTerms: 'key_terms',
    startDate: 'start_date', endDate: 'end_date', contractValue: 'contract_value', currency: 'currency', ownerId: 'owner_id', budget: 'budget', annualCost: 'annual_cost',
    autoRenewal: 'auto_renewal', renewalNoticeDays: 'renewal_notice_days', slaOla: 'sla_ola', dpaAttachmentId: 'dpa_attachment_id', securityClause: 'security_clause',
    renewalDecision: 'renewal_decision', terminationChecklist: 'termination_checklist', status: 'status', notes: 'notes',
  } as const;
  for (const [input, column] of Object.entries(fields)) {
    const value = body[input as keyof typeof body];
    if (value !== undefined) patch[column] = value === '' ? null : value;
  }
  if (body.endDate !== undefined) patch.expiry_notified_at = null;
  const auditBefore = await loadAuditSnapshot(createAdminClient(c.env), 'contracts', c.req.param('id'));
  const { data, error } = await createAdminClient(c.env).from('contracts').update(patch).eq('id', c.req.param('id')!).select(CONTRACT_SELECT).maybeSingle();
  if (error) return dbFailJson(c, 'CONTRACT_UPDATE_FAILED', error, error.code === '23505' ? 'เลขที่สัญญานี้มีอยู่แล้ว' : undefined);
  if (!data) return c.json(fail(reqId, 'CONTRACT_NOT_FOUND', 'ไม่พบสัญญา'), 404);
  const dataRow = data as unknown as { id: string };
  if (body.linkedAssetIds !== undefined || body.linkedLicenseIds !== undefined || body.linkedConfigurationItemIds !== undefined) {
    const linkError = await syncContractLinks(createAdminClient(c.env), c.req.param('id')!, body);
    if (linkError) return dbFailJson(c, 'CONTRACT_LINKS_UPDATE_FAILED', linkError, 'บันทึกการเชื่อมโยงทรัพย์สินกับสัญญาไม่สำเร็จ');
  }
  await writeAuditLog(c.env, { actorId, actorEmail: c.get('userEmail'), action: 'UPDATE', module: 'contract', targetTable: 'contracts', targetId: dataRow.id, detail: body, requestId: reqId , before: auditBefore, after: data });
  return c.json(ok(reqId, data));
});

contractsRoute.post('/:id/status', requirePermission('contract.manage'), zValidator('json', setContractStatusSchema, zodValidationHook), async (c) => {
  const reqId = c.get('requestId');
  const actorId = c.get('userId');
  const { status } = c.req.valid('json');
  const { data, error } = await createAdminClient(c.env).from('contracts').update({ status, updated_by: actorId }).eq('id', c.req.param('id')!).select(CONTRACT_SELECT).maybeSingle();
  if (error) return dbFailJson(c, 'CONTRACT_STATUS_FAILED', error);
  if (!data) return c.json(fail(reqId, 'CONTRACT_NOT_FOUND', 'ไม่พบสัญญา'), 404);
  const dataRow = data as unknown as { id: string };
  await writeAuditLog(c.env, { actorId, actorEmail: c.get('userEmail'), action: 'UPDATE_STATUS', module: 'contract', targetTable: 'contracts', targetId: dataRow.id, detail: { status }, requestId: reqId });
  return c.json(ok(reqId, data));
});
