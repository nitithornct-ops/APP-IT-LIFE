import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asServiceRole, asUser, createTestDb } from './testDb';

let db: PGlite;
let operator: string;
let reviewer: string;
let managerRole: string;
const service = <T>(fn: () => Promise<T>) => asServiceRole(db, fn);

async function account(roleId?: string) {
  const id = crypto.randomUUID();
  await service(async () => {
    await db.query('insert into auth.users(id,email) values($1,$2)', [id, `${id}@personnel.test`]);
    if (roleId) await db.query('insert into public.user_roles(user_id,role_id) values($1,$2)', [id, roleId]);
  });
  return id;
}

async function employee(userId?: string) {
  return service(async () => {
    const id = crypto.randomUUID();
    await db.query("insert into public.employees(id,employee_code,first_name_th,last_name_th) values($1,$2,'Synthetic','Employee')", [id, `EMP-${id}`]);
    if (userId) await db.query('update public.profiles set employee_id=$1 where id=$2', [id, userId]);
    return id;
  });
}

async function customRole() {
  const result = await service(() => db.query<{ role: { id: string; version: number } }>(
    "select public.create_role_with_version($1,'Review role',null,null,null,null,'quarterly',false,$2) as role",
    [`review_${crypto.randomUUID().replaceAll('-', '')}`, operator],
  ));
  return result.rows[0].role;
}

async function permission(key: string) {
  return (await service(() => db.query<{ id: string }>('select id from public.permissions where key=$1', [key]))).rows[0].id;
}

async function allowed(userId: string, key = 'dashboard.view') {
  return (await asUser(db, userId, () => db.query<{ allowed: boolean }>('select public.has_permission($1) as allowed', [key]))).rows[0].allowed;
}

async function requestLifecycle(employeeId: string, date: string, type = 'LEAVER') {
  return (await service(() => db.query<{ event: { id: string; status: string } }>(
    'select public.request_employee_lifecycle($1,$2::jsonb,$3,null) as event',
    [employeeId, JSON.stringify({ eventType: type, effectiveDate: date, reason: 'Synthetic personnel check' }), operator],
  ))).rows[0].event;
}

beforeAll(async () => {
  db = await createTestDb();
  operator = await account();
  managerRole = (await customRole()).id;
  await service(async () => {
    await db.query("insert into public.role_permissions(role_id,permission_id,effect) select $1,id,'allow' from public.permissions where key in ('role.manage','role.view','employee.manage','dashboard.view')", [managerRole]);
    await db.query('insert into public.user_roles(user_id,role_id) values($1,$2)', [operator, managerRole]);
  });
  reviewer = await account(managerRole);
});
afterAll(async () => db?.close());

describe('Personnel access invariants', () => {
  it('denies direct role, matrix and privilege-catalog edits even for a role manager', async () => {
    const role = await customRole();
    const id = await permission('user.manage');
    await expect(asUser(db, operator, () => db.query("insert into public.role_permissions(role_id,permission_id,effect) values($1,$2,'allow')", [role.id, id]))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, operator, () => db.query("update public.permissions set is_privileged=false where id=$1", [id]))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, operator, () => db.query("update public.roles set description='bypass' where id=$1", [role.id]))).rejects.toThrow(/permission denied/);
  });

  it('versions ordinary edits but refuses privileged edits without approval at the database boundary', async () => {
    const role = await customRole();
    const standard = await permission('dashboard.view');
    const sensitive = await permission('user.manage');
    await service(() => db.query('select public.set_role_permissions_with_version($1,$2::jsonb,$3)', [role.id, JSON.stringify([{ permissionId: standard, effect: 'allow' }]), operator]));
    await expect(service(() => db.query('select public.set_role_permissions_with_version($1,$2::jsonb,$3)', [role.id, JSON.stringify([{ permissionId: sensitive, effect: 'allow' }]), operator]))).rejects.toThrow(/ROLE_PERMISSION_APPROVAL_REQUIRED/);
    const state = await service(() => db.query<{ version: number; count: number }>('select r.version,(select count(*)::int from public.role_permissions where role_id=r.id) as count from public.roles r where id=$1', [role.id]));
    expect(state.rows[0]).toEqual({ version: 2, count: 1 });
  });

  it('derives the complete sensitive diff, requires an eligible independent approver and applies only on approval', async () => {
    const role = await customRole();
    const target = await account(role.id);
    const id = await permission('user.manage');
    const proposed = JSON.stringify([{ permissionId: id, effect: 'allow' }]);
    const changes = JSON.stringify([{ permission_id: id, permission_key: 'user.manage', from: 'none', to: 'allow', is_privileged: true }]);
    await expect(service(() => db.query('select public.request_role_permission_change($1,1,$2::jsonb,$3::jsonb,$4,$4,$5)', [role.id, proposed, changes, operator, 'Synthetic approval']))).rejects.toThrow(/SELF_APPROVAL/);
    await expect(service(() => db.query('select public.request_role_permission_change($1,1,$2::jsonb,$3::jsonb,$4,$5,$6)', [role.id, proposed, '[]', operator, reviewer, 'Hidden diff']))).rejects.toThrow(/CHANGES_INVALID/);
    const request = (await service(() => db.query<{ request: { id: string } }>('select public.request_role_permission_change($1,1,$2::jsonb,$3::jsonb,$4,$5,$6) as request', [role.id, proposed, changes, operator, reviewer, 'Synthetic approval']))).rows[0].request;
    expect(await allowed(target, 'user.manage')).toBe(false);
    await service(() => db.query("select public.decide_role_permission_change_request($1,$2,'approve',null)", [request.id, reviewer]));
    expect(await allowed(target, 'user.manage')).toBe(true);
    expect((await service(() => db.query<{ version: number }>('select version from public.roles where id=$1', [role.id]))).rows[0].version).toBe(2);
  });

  it('does not clone sensitive permissions into a new role', async () => {
    const source = await customRole();
    await service(() => db.query("insert into public.role_permissions(role_id,permission_id,effect) select $1,id,'allow' from public.permissions where key in ('dashboard.view','user.manage')", [source.id]));
    const cloned = (await service(() => db.query<{ result: { id: string; omittedPrivilegedCount: number } }>(
      "select public.clone_role_with_version($1,$2,'Clone',null,null,null,null,'quarterly',false,$3) as result",
      [source.id, `clone_${crypto.randomUUID().replaceAll('-', '')}`, operator],
    ))).rows[0].result;
    expect(cloned.omittedPrivilegedCount).toBe(1);
    const rows = await service(() => db.query<{ key: string }>('select p.key from public.role_permissions rp join public.permissions p on p.id=rp.permission_id where rp.role_id=$1', [cloned.id]));
    expect(rows.rows).toEqual([{ key: 'dashboard.view' }]);
  });

  it('suspends a linked account and queues Auth synchronization after an ordinary employee update', async () => {
    const userId = await account(managerRole);
    const employeeId = await employee(userId);
    expect(await allowed(userId)).toBe(true);
    await service(() => db.query("update public.employees set status='inactive' where id=$1", [employeeId]));
    expect(await allowed(userId)).toBe(false);
    const state = await service(() => db.query<{ status: string; employment_status: string; desired_status: string }>('select p.status,p.employment_status,j.desired_status from public.profiles p join public.account_auth_sync_jobs j on j.user_id=p.id where p.id=$1', [userId]));
    expect(state.rows[0]).toEqual({ status: 'inactive', employment_status: 'terminated', desired_status: 'inactive' });
    expect((await asUser(db, userId, () => db.query<{ status: string }>('select status from public.my_profile()'))).rows[0].status).toBe('inactive');
    await expect(service(() => db.query("update public.profiles set status='active' where id=$1", [userId]))).rejects.toThrow(/ACCOUNT_EMPLOYMENT_INACTIVE/);
  });

  it('treats retired employment as terminal even when account status was not supplied', async () => {
    const userId = await account(managerRole);
    await service(() => db.query("update public.profiles set employment_status='retired' where id=$1", [userId]));
    expect(await allowed(userId)).toBe(false);
    expect((await service(() => db.query<{ status: string }>('select status from public.profiles where id=$1', [userId]))).rows[0].status).toBe('inactive');
    expect((await service(() => db.query<{ desired_status: string }>('select desired_status from public.account_auth_sync_jobs where user_id=$1', [userId]))).rows[0].desired_status).toBe('inactive');
  });

  it('keeps a future leaver pending without changing the employee, account or grants', async () => {
    const userId = await account(managerRole);
    const employeeId = await employee(userId);
    const date = (await db.query<{ day: string }>("select ((now() at time zone 'Asia/Bangkok')::date + 2)::text as day")).rows[0].day;
    const event = await requestLifecycle(employeeId, date);
    const result = (await service(() => db.query<{ result: { event: { status: string } } }>('select public.execute_employee_lifecycle($1) as result', [event.id]))).rows[0].result;
    expect(result.event.status).toBe('PENDING');
    expect(await allowed(userId)).toBe(true);
    expect((await service(() => db.query<{ status: string }>('select status from public.employees where id=$1', [employeeId]))).rows[0].status).toBe('active');
    await expect(requestLifecycle(employeeId, date)).rejects.toThrow(/duplicate key/);
    await service(() => db.query('select public.cancel_employee_lifecycle($1,$2,$3)', [event.id, employeeId, operator]));
    const cancelled = (await service(() => db.query<{ result: { event: { status: string } } }>('select public.execute_employee_lifecycle($1) as result', [event.id]))).rows[0].result;
    expect(cancelled.event.status).toBe('CANCELLED');
    expect(await allowed(userId)).toBe(true);
  });

  it('applies a due leaver once and completes the event after Auth jobs are acknowledged', async () => {
    const userId = await account(managerRole);
    const employeeId = await employee(userId);
    const date = (await db.query<{ day: string }>("select (now() at time zone 'Asia/Bangkok')::date::text as day")).rows[0].day;
    const event = await requestLifecycle(employeeId, date);
    await service(() => db.query('select public.execute_employee_lifecycle($1)', [event.id]));
    expect(await allowed(userId)).toBe(false);
    await service(() => db.query('select public.execute_employee_lifecycle($1)', [event.id]));
    const state = (await service(() => db.query<{ execution_attempts: number; execution_applied_at: unknown }>('select execution_attempts,execution_applied_at from public.employee_lifecycle_events where id=$1', [event.id]))).rows[0];
    expect(state.execution_attempts).toBe(1);
    expect(state.execution_applied_at).not.toBeNull();
    await expect(service(() => db.query('select public.cancel_employee_lifecycle($1,$2,$3)', [event.id, employeeId, operator]))).rejects.toThrow(/ALREADY_STARTED/);
    const job = (await service(() => db.query<{ user_id: string; revision: string; lease_id: string }>('select * from public.claim_account_auth_sync($1,1)', [userId]))).rows[0];
    await service(() => db.query('select public.finish_account_auth_sync($1,$2,$3,null)', [job.user_id, job.revision, job.lease_id]));
    await service(() => db.query('select public.refresh_employee_lifecycle_auth()'));
    expect((await service(() => db.query<{ status: string }>('select status from public.employee_lifecycle_events where id=$1', [event.id]))).rows[0].status).toBe('COMPLETED');
  });

  it('keeps a newer account status job when an older lease finishes', async () => {
    const userId = await account();
    await service(() => db.query("update public.profiles set status='inactive' where id=$1", [userId]));
    const job = (await service(() => db.query<{ revision: string; lease_id: string }>('select * from public.claim_account_auth_sync($1,1)', [userId]))).rows[0];
    expect((await service(() => db.query('select * from public.claim_account_auth_sync($1,1)', [userId]))).rows).toHaveLength(0);
    await service(() => db.query("update public.profiles set status='active' where id=$1", [userId]));
    const newerJob = (await service(() => db.query<{ revision: string; lease_id: string }>('select * from public.claim_account_auth_sync($1,1)', [userId]))).rows[0];
    await service(() => db.query('select public.finish_account_auth_sync($1,$2,$3,null)', [userId, newerJob.revision, newerJob.lease_id]));
    expect((await service(() => db.query('select * from public.account_auth_sync_jobs where user_id=$1', [userId]))).rows).toHaveLength(0);
    const completion = await service(() => db.query<{ finished: boolean }>('select public.finish_account_auth_sync($1,$2,$3,null) as finished', [userId, job.revision, job.lease_id]));
    expect(completion.rows[0].finished).toBe(false);
    expect((await service(() => db.query<{ desired_status: string }>('select desired_status from public.account_auth_sync_jobs where user_id=$1', [userId]))).rows[0].desired_status).toBe('active');
  });

  it('revokes actual role, group and override sources atomically with a review decision', async () => {
    const userId = await account(managerRole);
    await service(async () => {
      const group = (await db.query<{ id: string }>("insert into public.access_groups(key,name) values($1,'Review group') returning id", [`g_${crypto.randomUUID()}`])).rows[0].id;
      await db.query("insert into public.access_group_permissions(group_id,permission_id,effect) select $1,id,'allow' from public.permissions where key='ticket.view'", [group]);
      await db.query('insert into public.access_group_members(group_id,user_id) values($1,$2)', [group, userId]);
      await db.query("insert into public.user_permission_overrides(user_id,permission_id,effect,reason) select $1,id,'allow','Synthetic override' from public.permissions where key='asset.view'", [userId]);
    });
    const review = (await service(() => db.query<{ review: { id: string } }>('select public.create_user_access_review($1,$2,null,$3) as review', [userId, reviewer, operator]))).rows[0].review;
    await expect(service(() => db.query("select public.decide_user_access_review($1,$2,$3,'revoked',null)", [review.id, userId, operator]))).rejects.toThrow(/SELF_REVIEW/);
    await service(() => db.query("select public.decide_user_access_review($1,$2,$3,'revoked','Access no longer needed')", [review.id, userId, reviewer]));
    expect(await allowed(userId)).toBe(false);
    expect(await allowed(userId, 'ticket.view')).toBe(false);
    expect(await allowed(userId, 'asset.view')).toBe(false);
    await expect(service(() => db.query("select public.decide_user_access_review($1,$2,$3,'approved',null)", [review.id, userId, reviewer]))).rejects.toThrow(/ALREADY_DECIDED/);
    await expect(asUser(db, operator, () => db.query("update public.user_access_reviews set status='approved' where id=$1", [review.id]))).rejects.toThrow(/permission denied/);
  });

  it('cancels scheduled registry grants so the expiry worker cannot reactivate revoked access', async () => {
    const userId = await account(managerRole);
    const grantId = await service(async () => {
      const system = (await db.query<{ id: string }>("insert into public.access_systems(name) values('Synthetic scheduled grant') returning id")).rows[0].id;
      return (await db.query<{ id: string }>("insert into public.user_access_registry(user_id,system_id,access_level,status,start_at,granted_by,approved_by) values($1,$2,'Standard','scheduled',now()+interval '1 day',$3,$4) returning id", [userId, system, operator, reviewer])).rows[0].id;
    });
    const review = (await service(() => db.query<{ review: { id: string } }>('select public.create_user_access_review($1,$2,null,$3) as review', [userId, reviewer, operator]))).rows[0].review;
    const decision = await service(() => db.query<{ result: { revocation: { registryRevoked: number } } }>("select public.decide_user_access_review($1,$2,$3,'revoked',null) as result", [review.id, userId, reviewer]));
    expect(decision.rows[0].result.revocation.registryRevoked).toBe(1);
    await service(async () => {
      await db.query("update public.user_access_registry set start_at=now()-interval '1 second' where id=$1", [grantId]);
      await db.query('select public.expire_temporary_access()');
    });
    expect((await service(() => db.query<{ status: string }>('select status from public.user_access_registry where id=$1', [grantId]))).rows[0].status).toBe('revoked');
    expect(await allowed(userId)).toBe(false);
  });

  it('protects the final active administrator across account, role, review and employee paths', async () => {
    const adminRole = (await service(() => db.query<{ id: string }>("select id from public.roles where key='super_admin'"))).rows[0].id;
    const first = await account(adminRole);
    const second = await account(adminRole);
    await service(() => db.query("update public.profiles set status='inactive' where id=$1", [first]));
    await expect(service(() => db.query("update public.profiles set status='inactive' where id=$1", [second]))).rejects.toThrow(/LAST_SUPER_ADMIN/);
    await expect(service(() => db.query('delete from public.user_roles where user_id=$1', [second]))).rejects.toThrow(/LAST_SUPER_ADMIN/);
    await expect(service(() => db.query('update public.user_roles set role_id=$2 where user_id=$1', [second, managerRole]))).rejects.toThrow(/LAST_SUPER_ADMIN/);
    const employeeId = await employee(second);
    await expect(service(() => db.query("update public.employees set status='inactive' where id=$1", [employeeId]))).rejects.toThrow(/LAST_SUPER_ADMIN/);
    expect((await service(() => db.query<{ status: string }>('select status from public.employees where id=$1', [employeeId]))).rows[0].status).toBe('active');
    const review = (await service(() => db.query<{ review: { id: string } }>('select public.create_user_access_review($1,$2,null,$3) as review', [second, reviewer, operator]))).rows[0].review;
    await expect(service(() => db.query("select public.decide_user_access_review($1,$2,$3,'revoked',null)", [review.id, second, reviewer]))).rejects.toThrow(/LAST_SUPER_ADMIN/);
    const date = (await db.query<{ day: string }>("select (now() at time zone 'Asia/Bangkok')::date::text as day")).rows[0].day;
    const event = await requestLifecycle(employeeId, date);
    const result = (await service(() => db.query<{ result: { event: { status: string; execution_error: string } } }>('select public.execute_employee_lifecycle($1) as result', [event.id]))).rows[0].result;
    expect(result.event).toMatchObject({ status: 'FAILED', execution_error: 'LAST_SUPER_ADMIN' });
    expect((await service(() => db.query<{ status: string }>('select status from public.profiles where id=$1', [second]))).rows[0].status).toBe('active');
    expect((await service(() => db.query('select * from public.account_auth_sync_jobs where user_id=$1', [second]))).rows).toHaveLength(0);
  });
});
