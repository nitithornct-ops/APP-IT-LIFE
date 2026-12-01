import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { asServiceRole, asUser, createTestDb } from './testDb';

const SUBJECT = '00000000-0000-4000-8000-00000000b101';
const APPROVER = '00000000-0000-4000-8000-00000000b102';
const OPERATOR = '00000000-0000-4000-8000-00000000b103';
let db: PGlite;
let systemId: string;
let itemId: string;

beforeAll(async () => {
  db = await createTestDb();
  await asServiceRole(db, async () => {
    await db.query(`insert into auth.users(id,email) values ($1,'atomic-subject@test.local'),($2,'atomic-approver@test.local'),($3,'atomic-operator@test.local')`, [SUBJECT, APPROVER, OPERATOR]);
    await db.query(`insert into public.user_roles(user_id,role_id) select $1,id from public.roles where key='it_admin'`, [OPERATOR]);
    systemId = (await db.query<{ id: string }>(`insert into public.access_systems(name) values ('Atomic processing test') returning id`)).rows[0].id;
    itemId = (await db.query<{ id: string }>(`insert into public.access_control_items(system_id,kind,code,name,permission_actions,system_owner_id,default_approver_id) values ($1,'role','ATOMIC-ROLE','Test role',array['read'],$2,$2) returning id`, [systemId, APPROVER])).rows[0].id;
  });
  // Failure injection belongs only to this isolated test database.
  await db.exec(`
    create function public.test_fail_registry_write() returns trigger language plpgsql as $$
    begin if current_setting('app.test_registry_failure',true) = 'yes' then raise exception 'simulated registry failure'; end if; return new; end; $$;
    create trigger test_registry_failure before insert or update on public.user_access_registry for each row execute function public.test_fail_registry_write();
    create function public.test_fail_process_audit() returns trigger language plpgsql as $$
    begin if new.action = 'IT_PROCESS' and current_setting('app.test_audit_failure',true) = 'yes' then raise exception 'simulated audit failure'; end if; return new; end; $$;
    create trigger test_audit_failure before insert on public.audit_logs for each row execute function public.test_fail_process_audit();
    create function public.test_fail_process_notification() returns trigger language plpgsql as $$
    begin if current_setting('app.test_notification_failure',true) = 'yes' then raise exception 'simulated notification failure'; end if; return new; end; $$;
    create trigger test_notification_failure before insert on public.notifications for each row execute function public.test_fail_process_notification();
  `);
});
beforeEach(async () => {
  await db.exec(`select set_config('app.test_registry_failure','',false), set_config('app.test_audit_failure','',false), set_config('app.test_notification_failure','',false)`);
  await asServiceRole(db, async () => {
    await db.query('delete from public.user_access_registry where system_id=$1', [systemId]);
    await db.query('delete from public.access_requests where system_id=$1', [systemId]);
  });
});
afterAll(async () => { await db?.close(); });

async function request(kind = 'ขอเพิ่มสิทธิ์', approver = APPROVER, scheduled = false) {
  return asServiceRole(db, async () => (await db.query<{ id: string }>(`
    insert into public.access_requests(requester_id,subject_user_id,system_id,access_item_id,requested_actions,
      reason,business_reason,request_type,approver_id,approved_by,approved,status,start_at)
    values ($1,$1,$2,$3,array['read'],'test','test',$4,$5,$5,true,'รอส่วนงานไอทีดำเนินการ',case when $6 then now()+interval '1 day' else now() end) returning id`,
  [SUBJECT, systemId, itemId, kind, approver, scheduled])).rows[0].id);
}
async function process(id: string, success = true, actor = OPERATOR) {
  return asUser(db, actor, async () => (await db.query<{ result: { request: { status: string }; replayed: boolean } }>(
    `select public.process_access_request_atomic($1,$2,'processed',$3,'atomic-test') as result`,
    [id, success, success ? 'Test evidence' : null],
  )).rows[0].result);
}
async function state(id: string) {
  return asServiceRole(db, async () => (await db.query<{ status: string; entries: number; audits: number }>(`
    select status,
      (select count(*)::int from public.user_access_registry where source_request_id=$1) as entries,
      (select count(*)::int from public.audit_logs where target_id=$1::text and action='IT_PROCESS') as audits
    from public.access_requests where id=$1`, [id])).rows[0]);
}

it('commits fulfillment, registry and audit once and accepts an identical retry', async () => {
  const id = await request();
  expect(await process(id)).toMatchObject({ replayed: false, request: { status: 'เสร็จสิ้น' } });
  expect(await process(id)).toMatchObject({ replayed: true });
  expect(await state(id)).toEqual({ status: 'เสร็จสิ้น', entries: 1, audits: 1 });
  const notices = await asServiceRole(db, () => db.query<{ count: number }>('select count(*)::int as count from public.notifications where link=$1', ['/access-requests/' + id]));
  expect(notices.rows[0].count).toBe(1);
});

it('leaves the request pending when a registry write fails, then permits retry', async () => {
  const id = await request();
  await db.exec(`select set_config('app.test_registry_failure','yes',false)`);
  await expect(process(id)).rejects.toThrow(/simulated registry failure/);
  expect(await state(id)).toEqual({ status: 'รอส่วนงานไอทีดำเนินการ', entries: 0, audits: 0 });
  await db.exec(`select set_config('app.test_registry_failure','',false)`);
  expect(await process(id)).toMatchObject({ replayed: false });
});

it('rolls back both writes when the final audit cannot be recorded', async () => {
  const id = await request();
  await db.exec(`select set_config('app.test_audit_failure','yes',false)`);
  await expect(process(id)).rejects.toThrow(/simulated audit failure/);
  expect(await state(id)).toEqual({ status: 'รอส่วนงานไอทีดำเนินการ', entries: 0, audits: 0 });
});

it('rejects a second grant including an existing scheduled grant without closing its request', async () => {
  await process(await request('ขอเพิ่มสิทธิ์', APPROVER, true));
  const second = await request();
  await expect(process(second)).rejects.toThrow(/ACCESS_ALREADY_GRANTED/);
  expect(await state(second)).toEqual({ status: 'รอส่วนงานไอทีดำเนินการ', entries: 0, audits: 0 });
});

it('rolls back fulfillment when the completion notice cannot be persisted', async () => {
  const id = await request();
  await db.exec(`select set_config('app.test_notification_failure','yes',false)`);
  await expect(process(id)).rejects.toThrow(/simulated notification failure/);
  expect(await state(id)).toEqual({ status: 'รอส่วนงานไอทีดำเนินการ', entries: 0, audits: 0 });
});

it('revokes scheduled access together with the request and rolls back a failed revoke', async () => {
  await process(await request('ขอเพิ่มสิทธิ์', APPROVER, true));
  const id = await request('เพิกถอนสิทธิ์');
  await db.exec(`select set_config('app.test_registry_failure','yes',false)`);
  await expect(process(id)).rejects.toThrow(/simulated registry failure/);
  expect((await state(id)).status).toBe('รอส่วนงานไอทีดำเนินการ');
  await db.exec(`select set_config('app.test_registry_failure','',false)`);
  await process(id);
  const entries = await asServiceRole(db, () => db.query<{ status: string }>('select status from public.user_access_registry where system_id=$1', [systemId]));
  expect(entries.rows).toEqual([{ status: 'revoked' }]);
  expect((await state(id)).status).toBe('เสร็จสิ้น');
});

it('preserves authorization and separation of duties for direct RPC calls', async () => {
  const id = await request();
  await expect(process(id, true, SUBJECT)).rejects.toThrow(/ACCESS_REQUEST_PROCESS_DENIED/);
  await expect(process(await request('ขอเพิ่มสิทธิ์', OPERATOR))).rejects.toThrow(/ACCESS_REQUEST_SOD_APPROVER_OPERATOR/);
});

it('records an unsuccessful attempt without creating a grant', async () => {
  const id = await request();
  await process(id, false);
  expect(await state(id)).toEqual({ status: 'รอส่วนงานไอทีดำเนินการ', entries: 0, audits: 1 });
});

it('requires the existing verified-session boundary before processing', async () => {
  const id = await request();
  await asServiceRole(db, () => db.query('update public.profiles set mfa_enabled=true where id=$1', [OPERATOR]));
  try {
    await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: OPERATOR, role: 'authenticated', aal: 'aal1' })]);
    await expect(process(id)).rejects.toThrow(/required/);
    expect((await state(id)).status).toBe('รอส่วนงานไอทีดำเนินการ');
    await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: OPERATOR, role: 'authenticated', aal: 'aal2' })]);
    expect(await process(id)).toMatchObject({ request: { status: 'เสร็จสิ้น' } });
  } finally {
    await db.query("select set_config('request.jwt.claims','',false)");
    await asServiceRole(db, () => db.query('update public.profiles set mfa_enabled=false where id=$1', [OPERATOR]));
  }
});
