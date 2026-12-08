import { expect } from '@playwright/test';
import { test } from './fixtures';
import { checked, succeeded, provisionPersonnelFixture, scopedClient, type PersonnelFixture } from './helpers/personnelLiveFixture';

test.skip(process.env.LIVE_PERSONNEL_E2E !== '1', 'Live personnel transactions require the staging environment');
test.describe.configure({ mode: 'serial', timeout: 180_000 });
let fixture: PersonnelFixture;
test.beforeAll(async () => { fixture = await provisionPersonnelFixture(); });
test.afterAll(async () => { await fixture?.cleanup(); });

async function accessSources(userId: string) {
  const f = fixture;
  const groupId = await f.insert('access_groups', { key: `e2e_${crypto.randomUUID()}`, name: `E2E Personnel ${f.suffix}` });
  const permissions = checked(await f.service.from('permissions').select('id,key').in('key', ['ticket.view', 'asset.view']));
  const permissionId = (key: string) => permissions.find((row) => row.key === key)!.id;
  await f.insert('access_group_permissions', { group_id: groupId, permission_id: permissionId('ticket.view'), effect: 'allow' });
  await f.insert('access_group_members', { group_id: groupId, user_id: userId });
  await f.insert('user_permission_overrides', { user_id: userId, permission_id: permissionId('asset.view'), effect: 'allow', reason: 'Disposable staging fixture' });
  const systemId = await f.insert('access_systems', { name: `E2E-${crypto.randomUUID()}` });
  const registryId = await f.insert('user_access_registry', { user_id: userId, system_id: systemId, access_level: 'Standard' });
  return { groupId, registryId };
}

test('personnel-live: offboarding blocks access during Auth failure and retries without duplicate returns', async () => {
  const f = fixture;
  const target = await f.account();
  const employeeId = await f.employee(target.id);
  const assetId = await f.asset();
  await accessSources(target.id);
  const approvalId = await f.insert('approval_groups', { code: `E2E-${f.suffix.toUpperCase()}`, name: 'Disposable staging approval group' });
  const membershipId = await f.insert('approval_group_members', { group_id: approvalId, user_id: target.id });
  const licenseId = await f.insert('software_licenses', { software_name: `E2E ${f.suffix}`, product_name: `E2E ${f.suffix}`, total_qty: 1 });
  const allocationId = await f.insert('software_license_allocations', { license_id: licenseId, assignee_type: 'user', employee_id: employeeId });
  expect((await f.api(`/assets/${assetId}/assign`, 'POST', { toEmployeeId: employeeId })).status).toBe(200);
  expect((await f.api('/auth/me', 'GET', undefined, target.token)).status).toBe(200);
  f.proxy.blockAuthUpdates(target.id);
  const day = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  const applied = await f.api<{ event: { id: string; status: string }; actions: Array<{ target_type: string; status: string }> }>(`/employees/${employeeId}/lifecycle`, 'POST', { eventType: 'LEAVER', effectiveDate: day, reason: 'Disposable staging offboarding' });
  expect(applied.status).toBe(207);
  expect(applied.data.event.status).toBe('FAILED');
  expect(applied.data.actions.find((action) => action.target_type === 'user')?.status).toBe('FAILED');
  expect(f.proxy.failedAuthUpdates()).toBeGreaterThan(0);
  expect((await f.api('/auth/me', 'GET', undefined, target.token)).status).toBe(403);
  expect(checked(await f.service.from('employees').select('status,employment_status').eq('id', employeeId).single())).toMatchObject({ status: 'inactive', employment_status: 'terminated' });
  expect(checked(await f.service.from('assets').select('owner_employee_id,status').eq('id', assetId).single())).toMatchObject({ owner_employee_id: null, status: 'พร้อมใช้งาน' });
  expect(checked(await f.service.from('software_license_allocations').select('status').eq('id', allocationId).single()).status).toBe('reclaimed');
  expect(checked(await f.service.from('approval_group_members').select('status').eq('id', membershipId).single()).status).toBe('inactive');
  const pending = checked(await f.service.from('account_auth_sync_jobs').select('last_error').eq('user_id', target.id).single());
  expect(pending.last_error).toBe('ACCOUNT_AUTH_UPDATE_FAILED');
  const countReturns = async () => checked(await f.service.from('employee_assignment_batches').select('id').eq('employee_id', employeeId).eq('operation', 'offboarding')).length;
  const returnsBefore = await countReturns();
  expect(returnsBefore).toBe(1);
  f.proxy.allowAuthUpdates(target.id);
  const retryPath = `/employees/${employeeId}/lifecycle/${applied.data.event.id}/retry`;
  for (const response of await Promise.all([f.api(retryPath, 'POST'), f.api(retryPath, 'POST')])) expect(response.status).toBe(200);
  // A stale concurrent Auth acknowledgement can correctly requeue current state.
  await expect.poll(async () => {
    await f.api(retryPath, 'POST');
    return checked(await f.service.from('employee_lifecycle_events').select('status').eq('id', applied.data.event.id).single()).status;
  }).toBe('COMPLETED');
  expect(await countReturns()).toBe(returnsBefore);
  expect(checked(await f.service.from('employee_lifecycle_events').select('execution_attempts').eq('id', applied.data.event.id).single()).execution_attempts).toBe(1);
  expect(checked(await f.service.from('account_auth_sync_jobs').select('user_id').eq('user_id', target.id))).toEqual([]);
  const authState = await f.service.auth.admin.getUserById(target.id);
  expect(authState.error).toBeNull();
  expect(Date.parse(authState.data.user?.banned_until ?? '')).toBeGreaterThan(Date.now());
});

test('personnel-live: independent review revokes persisted role group override and registry access', async () => {
  const f = fixture;
  const target = await f.account();
  const { registryId } = await accessSources(target.id);
  const targetDb = scopedClient(f, target.token);
  expect(checked(await targetDb.rpc('has_permission', { permission_key_input: 'asset.view' }))).toBe(true);
  expect((await f.api('/assets/options', 'GET', undefined, target.token)).status).toBe(200);
  const review = await f.api<{ id: string }>(`/users/${target.id}/access-review`, 'POST', { reviewerId: f.reviewer.id });
  expect(review.status).toBe(201);
  const path = `/users/${target.id}/access-review/${review.data.id}`;
  expect((await f.api(path, 'PATCH', { status: 'revoked', decisionNote: 'Self approval must fail' })).status).toBe(400);
  expect(checked(await targetDb.rpc('has_permission', { permission_key_input: 'asset.view' }))).toBe(true);
  expect((await f.api(path, 'PATCH', { status: 'revoked', decisionNote: 'Disposable staging revocation' }, f.reviewer.token)).status).toBe(200);
  for (const permission of ['dashboard.view', 'ticket.view', 'asset.view']) expect(checked(await targetDb.rpc('has_permission', { permission_key_input: permission }))).toBe(false);
  expect(checked(await f.service.from('user_roles').select('role_id').eq('user_id', target.id))).toEqual([]);
  expect(checked(await f.service.from('access_group_members').select('status').eq('user_id', target.id)).every((row) => row.status === 'inactive')).toBe(true);
  expect(checked(await f.service.from('user_permission_overrides').select('effect,status').eq('user_id', target.id)).every((row) => row.effect !== 'allow' || row.status === 'inactive')).toBe(true);
  expect(checked(await f.service.from('user_access_registry').select('status').eq('id', registryId).single()).status).toBe('revoked');
  expect((await f.api('/assets/options', 'GET', undefined, target.token)).status).toBe(403);
  expect((await f.api(path, 'PATCH', { status: 'approved' }, f.reviewer.token)).status).toBe(409);
});

test('personnel-live: concurrent assignment has one owner and one committed movement', async () => {
  const f = fixture;
  const employees = await Promise.all([f.employee(), f.employee()]);
  const assetId = await f.asset();
  const responses = await Promise.all(employees.map((id) => f.api(`/assets/${assetId}/assign`, 'POST', { toEmployeeId: id })));
  expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
  const asset = checked(await f.service.from('assets').select('owner_employee_id').eq('id', assetId).single());
  expect(employees).toContain(asset.owner_employee_id);
  const assignments = checked(await f.service.from('employee_assignments').select('employee_id').eq('asset_id', assetId).in('status', ['ครอบครอง', 'ส่งซ่อม']));
  expect(assignments).toEqual([{ employee_id: asset.owner_employee_id }]);
  expect(checked(await f.service.from('asset_movements').select('id').eq('asset_id', assetId).eq('action_type', 'Assign'))).toHaveLength(1);
});

test('personnel-live: concurrent Auth workers claim a single lease and preserve a newer revision', async () => {
  const f = fixture;
  const target = await f.account();
  succeeded(await f.service.rpc('queue_account_auth_sync', { user_id_input: target.id }));
  const claims = await Promise.all([1, 2].map(() => f.service.rpc('claim_account_auth_sync', { user_id_input: target.id, batch_size_input: 1 })));
  const jobs = claims.flatMap((claim) => checked(claim) as Array<{ revision: string; lease_id: string }>);
  expect(jobs).toHaveLength(1);
  succeeded(await f.service.from('profiles').update({ status: 'inactive' }).eq('id', target.id));
  const acknowledged = checked(await f.service.rpc('finish_account_auth_sync', { user_id_input: target.id, revision_input: jobs[0].revision, lease_id_input: jobs[0].lease_id, error_input: null }));
  expect(acknowledged).toBe(false);
  const pending = checked(await f.service.from('account_auth_sync_jobs').select('revision,desired_status').eq('user_id', target.id).single());
  expect(pending.revision).not.toBe(jobs[0].revision);
  expect(pending.desired_status).toBe('inactive');
});
