import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asServiceRole, asUser, createTestDb } from './testDb';

const ADMIN = '41000000-0000-4000-8000-000000000001';
const EDITOR = '41000000-0000-4000-8000-000000000002';
const TRANSFER = '41000000-0000-4000-8000-000000000003';
const EMPLOYEE = '41000000-0000-4000-8000-000000000011';
const OTHER = '41000000-0000-4000-8000-000000000012';
const DEPT = '41000000-0000-4000-8000-000000000021';
let db: PGlite;
let serial = 0;
beforeAll(async () => {
  db = await createTestDb();
  await asServiceRole(db, async () => {
    await db.query("insert into auth.users(id,email) values ($1,'asset-admin@test.local'), ($2,'asset-editor@test.local')", [ADMIN, EDITOR]);
    await db.query("insert into public.user_roles(user_id,role_id) select $1,id from public.roles where key='it_admin'", [ADMIN]);
    await db.exec("insert into public.roles(key,name_th) values ('asset_editor_test','Asset editor');");
    await db.exec("insert into public.role_permissions(role_id,permission_id) select r.id,p.id from public.roles r cross join public.permissions p where r.key='asset_editor_test' and p.key in ('asset.view','asset.update')");
    await db.query("insert into public.user_roles(user_id,role_id) select $1,id from public.roles where key='asset_editor_test'", [EDITOR]);
    await db.query("insert into auth.users(id,email) values ($1,'asset-transfer@test.local')", [TRANSFER]);
    await db.exec("insert into public.roles(key,name_th) values ('asset_transfer_test','Asset transfer');");
    await db.exec("insert into public.role_permissions(role_id,permission_id) select r.id,p.id from public.roles r cross join public.permissions p where r.key='asset_transfer_test' and p.key in ('asset.view','asset.transfer')");
    await db.query("insert into public.user_roles(user_id,role_id) select $1,id from public.roles where key='asset_transfer_test'", [TRANSFER]);
    await db.query("insert into public.departments(id,code,name_th) values ($1,'ASSET-TEST','แผนกทดสอบทรัพย์สิน')", [DEPT]);
    await db.query("insert into public.employees(id,employee_code,first_name_th,last_name_th,status,department_id) values ($1,'AS-EMP-1','ผู้ถือครอง','ทดสอบ','active',$3),($2,'AS-EMP-2','ผู้รับคืน','ทดสอบ','active',$3)", [EMPLOYEE, OTHER, DEPT]);
  });
});
afterAll(async () => { await db?.close(); });

async function asset(overrides: { location?: string; warranty?: string; state?: string } = {}) {
  const result = await asServiceRole(db, () => db.query<{ id: string }>(
    "insert into public.assets(asset_code,name,status,lifecycle_status,location,warranty_expire) values ($1,'อุปกรณ์ทดสอบ','พร้อมใช้งาน',$2,$3,$4::date) returning id",
    [`REG-${++serial}`, overrides.state ?? 'ready', overrides.location ?? 'คลัง IT', overrides.warranty ?? null],
  ));
  return result.rows[0].id;
}
async function command(id: string, action: string, values = {}, user = ADMIN) {
  return asUser(db, user, () => db.query("select public.asset_register_command($1,$2,$3::jsonb)", [id, action, JSON.stringify(values)]));
}
async function state(id: string) {
  return (await asServiceRole(db, () => db.query<Record<string, unknown>>('select status,lifecycle_status,owner_employee_id,disposal_reason from public.assets where id=$1', [id]))).rows[0];
}
async function loan(id: string) {
  return asUser(db, ADMIN, () => db.query("select public.create_asset_loan($1,$2,$3,current_date,current_date+7,'ใช้งานภาคสนาม','ปกติ','[]'::jsonb,3,true,'ผู้ถือครอง')", [id, EMPLOYEE, OTHER]));
}

describe('asset commands', () => {
  it('commits custody and history once and rejects repeated assignment', async () => {
    const id = await asset();
    await command(id, 'assign', { toEmployeeId: EMPLOYEE });
    await expect(command(id, 'assign', { toEmployeeId: OTHER })).rejects.toThrow('ASSET_NOT_AVAILABLE');
    expect(await state(id)).toMatchObject({ status: 'ใช้งานอยู่', lifecycle_status: 'checked_out', owner_employee_id: EMPLOYEE });
    const history = await asServiceRole(db, () => db.query<{ count: number }>("select count(*)::int as count from public.asset_movements where asset_id=$1 and action_type='Assign'", [id]));
    expect(history.rows[0].count).toBe(1);
    const custody = await asServiceRole(db, () => db.query<{ employee_id: string; status: string }>(
      'select employee_id,status from public.employee_assignments where asset_id=$1', [id],
    ));
    expect(custody.rows).toEqual([{ employee_id: EMPLOYEE, status: 'ครอบครอง' }]);
  });
  it('rejects ownerless checkout and badge-only return', async () => {
    const id = await asset();
    await expect(command(id, 'lifecycle', { toStatus: 'checked_out' })).rejects.toThrow('ASSET_USE_ACTION_ENDPOINT');
    await command(id, 'assign', { toEmployeeId: EMPLOYEE });
    await expect(command(id, 'status', { status: 'พร้อมใช้งาน' })).rejects.toThrow('ASSET_USE_ACTION_ENDPOINT');
    expect((await state(id)).owner_employee_id).toBe(EMPLOYEE);
  });
  it('requires disposal permission and reason, then keeps status and lifecycle consistent', async () => {
    const id = await asset();
    await expect(command(id, 'status', { status: 'จำหน่าย/เลิกใช้', remark: 'หมดอายุใช้งาน' }, EDITOR)).rejects.toThrow('ASSET_DISPOSE_PERMISSION_REQUIRED');
    await expect(command(id, 'dispose')).rejects.toThrow('ASSET_DISPOSAL_REASON_REQUIRED');
    await command(id, 'dispose', { notes: 'หมดอายุใช้งาน' });
    expect(await state(id)).toMatchObject({ status: 'จำหน่าย/เลิกใช้', lifecycle_status: 'disposed', disposal_reason: 'หมดอายุใช้งาน' });
    await expect(command(id, 'assign', { toEmployeeId: EMPLOYEE })).rejects.toThrow('ASSET_RETIRED');
  });
  it('does not let assignment, repair, bulk-style return or disposal overwrite a rich loan', async () => {
    const id = await asset();
    await loan(id);
    for (const [action, values] of [['assign', { toEmployeeId: OTHER }], ['return', {}], ['repair-send', {}], ['dispose', { notes: 'ทดสอบ' }]] as const) {
      await expect(command(id, action, values)).rejects.toThrow('ASSET_ACTIVE_LOAN');
    }
    expect((await state(id)).owner_employee_id).toBe(EMPLOYEE);
  });
  it('does not lend an ordered asset even when its legacy status says available', async () => {
    const id = await asset({ state: 'ordered' });
    await expect(loan(id)).rejects.toThrow('ASSET_NOT_AVAILABLE');
    expect((await state(id)).lifecycle_status).toBe('ordered');
  });
  it('requires disposal permission for a lost loan return and keeps failed returns active', async () => {
    const id = await asset();
    await loan(id);
    const result = await asServiceRole(db, () => db.query<{ id: string }>("select id from public.asset_loans where asset_id=$1", [id]));
    const loanId = result.rows[0].id;
    await expect(asUser(db, TRANSFER, () => db.query("select public.return_asset_loan($1,current_date,$2,'ไม่พบ','lost','สูญหายระหว่างใช้งาน')", [loanId, OTHER]))).rejects.toThrow('ASSET_DISPOSE_PERMISSION_REQUIRED');
    expect((await state(id)).owner_employee_id).toBe(EMPLOYEE);
    await asUser(db, ADMIN, () => db.query("select public.return_asset_loan($1,current_date,$2,'ไม่พบ','lost','สูญหายระหว่างใช้งาน')", [loanId, OTHER]));
    expect(await state(id)).toMatchObject({ status: 'สูญหาย', lifecycle_status: 'disposed', owner_employee_id: null, disposal_reason: 'สูญหายระหว่างใช้งาน' });
  });
  it('returns employee custody in both registers without changing another asset', async () => {
    const id = await asset();
    const other = await asset();
    await asUser(db, ADMIN, () => db.query("select public.bulk_assign_employee_assets($1,ARRAY[$2,$3]::uuid[],current_date,null,$1,$1,$4,'approved')", [EMPLOYEE, id, other, OTHER]));
    await command(id, 'return', { condition: 'ปกติ' });
    expect(await state(id)).toMatchObject({ status: 'พร้อมใช้งาน', lifecycle_status: 'returned', owner_employee_id: null });
    expect((await state(other)).owner_employee_id).toBe(EMPLOYEE);
    const rows = await asServiceRole(db, () => db.query<{ status: string }>('select status from public.employee_assignments where asset_id=$1', [id]));
    expect(rows.rows[0].status).toBe('คืนแล้ว');
  });
  it('keeps employee custody when returning a repaired device and prevents stale repair returns', async () => {
    const id = await asset();
    await asUser(db, ADMIN, () => db.query("select public.bulk_assign_employee_assets($1,ARRAY[$2]::uuid[],current_date,null,$1,$1,$3,'approved')", [EMPLOYEE, id, OTHER]));
    await command(id, 'repair-send', { notes: 'ซ่อมหน้าจอ' });
    await command(id, 'repair-return', { condition: 'ผ่าน' });
    expect(await state(id)).toMatchObject({ status: 'ใช้งานอยู่', lifecycle_status: 'checked_out', owner_employee_id: EMPLOYEE });
    await expect(command(id, 'repair-return')).rejects.toThrow('ASSET_STATE_INVALID');
  });
  it('records damage on a legacy return without leaving employee custody active', async () => {
    const id = await asset();
    await asUser(db, ADMIN, () => db.query("select public.bulk_assign_employee_assets($1,ARRAY[$2]::uuid[],current_date,null,$1,$1,$3,'approved')", [EMPLOYEE, id, OTHER]));
    await command(id, 'return', { returnReceiverEmployeeId: OTHER, conditionAfter: 'จอแตก', returnOutcome: 'damaged', damageNotes: 'ตกกระแทก' });
    expect(await state(id)).toMatchObject({ status: 'ซ่อมบำรุง', lifecycle_status: 'repair', owner_employee_id: null });
    const rows = await asServiceRole(db, () => db.query<{ status: string }>('select status from public.employee_assignments where asset_id=$1', [id]));
    expect(rows.rows[0].status).toBe('คืนแล้ว');
  });
  it('rolls back the asset and employee register if history cannot be written', async () => {
    const id = await asset();
    await expect(command(id, 'assign', { toEmployeeId: EMPLOYEE, relatedTicketId: '41000000-0000-4000-8000-999999999999' })).rejects.toThrow();
    expect(await state(id)).toMatchObject({ status: 'พร้อมใช้งาน', lifecycle_status: 'ready', owner_employee_id: null });
    expect((await asServiceRole(db, () => db.query('select id from public.employee_assignments where asset_id=$1', [id]))).rows).toEqual([]);
  });
  it('transfers quick custody once and offboards only the current holder', async () => {
    const first = crypto.randomUUID();
    const second = crypto.randomUUID();
    await asServiceRole(db, () => db.query(
      "insert into public.employees(id,employee_code,first_name_th,last_name_th) values($1::uuid,$1::text,'First','Fixture'),($2::uuid,$2::text,'Second','Fixture')",
      [first, second],
    ));
    const id = await asset();
    await command(id, 'assign', { toEmployeeId: first });
    await command(id, 'transfer', { toEmployeeId: second });
    await command(id, 'transfer', { toEmployeeId: second });
    const rows = (await asServiceRole(db, () => db.query<{ employee_id: string; status: string }>(
      'select employee_id,status from public.employee_assignments where asset_id=$1 order by employee_id', [id],
    ))).rows;
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.employee_id === first)?.status).toBe('คืนแล้ว');
    expect(rows.find((row) => row.employee_id === second)?.status).toBe('ครอบครอง');
    await asServiceRole(db, () => db.query("update public.employees set status='inactive' where id=$1", [first]));
    expect((await state(id)).owner_employee_id).toBe(second);
    await asServiceRole(db, () => db.query("update public.employees set status='inactive' where id=$1", [second]));
    expect(await state(id)).toMatchObject({ owner_employee_id: null, status: 'พร้อมใช้งาน', lifecycle_status: 'returned' });
  });
  it('protects approved employee handovers and private custody origin metadata', async () => {
    const id = await asset();
    await asUser(db, ADMIN, () => db.query("select public.bulk_assign_employee_assets($1,ARRAY[$2]::uuid[],current_date,null,$1,$1,$3,'approved')", [EMPLOYEE, id, OTHER]));
    await expect(command(id, 'transfer', { toEmployeeId: OTHER })).rejects.toThrow('ASSET_EMPLOYEE_ASSIGNMENT_ACTIVE');
    const row = (await asServiceRole(db, () => db.query<{ id: string }>('select id from public.employee_assignments where asset_id=$1', [id]))).rows[0];
    await expect(asUser(db, ADMIN, () => db.query('insert into app_private.asset_register_assignments(assignment_id) values($1)', [row.id]))).rejects.toThrow(/permission denied/);
    expect((await state(id)).owner_employee_id).toBe(EMPLOYEE);
  });
});

describe('complete register summary', () => {
  it('counts beyond the list page, combines filters, and counts real pending PM plans', async () => {
    const ids: string[] = [];
    const date = await db.query<{ warranty: string }>("select to_char((now() at time zone 'Asia/Bangkok')::date + 30, 'YYYY-MM-DD') as warranty");
    for (let i = 0; i < 12; i++) ids.push(await asset({ location: 'SUMMARY-ONLY', warranty: date.rows[0].warranty }));
    await asServiceRole(db, () => db.query("insert into public.maintenance_plans(asset_id,plan_date,status) values ($1,current_date,'วางแผน'),($2,current_date,'ดำเนินการแล้ว')", ids.slice(0, 2)));
    const result = await asUser(db, ADMIN, () => db.query<{ summary: { total: number; warrantyExpiring: number; pendingMaintenance: number } }>("select public.asset_register_summary($1::jsonb) as summary", [JSON.stringify({ location: 'SUMMARY-ONLY', ownerEmployeeId: 'unassigned', warranty: 'expiring' })]));
    expect(result.rows[0].summary).toMatchObject({ total: 12, warrantyExpiring: 12, pendingMaintenance: 1 });
    const noMatch = await asUser(db, ADMIN, () => db.query<{ summary: { total: number } }>("select public.asset_register_summary($1::jsonb) as summary", [JSON.stringify({ location: 'SUMMARY-ONLY', ownerEmployeeId: OTHER })]));
    expect(noMatch.rows[0].summary.total).toBe(0);
    const editor = await asUser(db, EDITOR, () => db.query<{ summary: { total: number; pendingMaintenance: number | null } }>("select public.asset_register_summary($1::jsonb) as summary", [JSON.stringify({ location: 'SUMMARY-ONLY' })]));
    expect(editor.rows[0].summary).toMatchObject({ total: 12, pendingMaintenance: null });
  });
});
