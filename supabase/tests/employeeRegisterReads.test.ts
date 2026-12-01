import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asAnon, asServiceRole, asUser, createTestDb } from './testDb';

const MANAGER = '46000000-0000-4000-8000-000000000001';
const ASSET_READER = '46000000-0000-4000-8000-000000000002';
const DEPARTMENT = '46000000-0000-4000-8000-000000000021';
const employeeId = (index: number) => `46000000-0000-4000-8000-${String(index + 100).padStart(12, '0')}`;
let db: PGlite;

beforeAll(async () => {
  db = await createTestDb();
  await asServiceRole(db, async () => {
    await db.query("insert into auth.users(id,email) values ($1,'register-manager@test.local'),($2,'register-reader@test.local')", [MANAGER, ASSET_READER]);
    await db.exec("insert into public.roles(key,name_th) values ('register_manager_test','Register manager'),('register_asset_test','Asset reader');");
    await db.exec("insert into public.role_permissions(role_id,permission_id) select r.id,p.id from public.roles r cross join public.permissions p where (r.key='register_manager_test' and p.key='employee.manage') or (r.key='register_asset_test' and p.key='asset.view');");
    await db.query("insert into public.user_roles(user_id,role_id) select case when key='register_manager_test' then $1::uuid else $2::uuid end,id from public.roles where key in ('register_manager_test','register_asset_test')", [MANAGER, ASSET_READER]);
    await db.query("insert into public.departments(id,code,name_th) values ($1,'RG-TEST','แผนกทดสอบทะเบียน')", [DEPARTMENT]);
    await db.query(`insert into public.employees(id,employee_code,first_name_th,last_name_th,department_id,email)
      select ('46000000-0000-4000-8000-' || lpad((n+100)::text,12,'0'))::uuid,
        'RG-'||n, 'ชื่อซ้ำ', 'คนที่ '||n, case when n=1206 then $1::uuid else null end, 'register-'||n||'@test.local'
      from generate_series(0,1206) n`, [DEPARTMENT]);
    await db.query(`insert into public.employee_assignments(employee_id,item_name,status)
      select $1,'รายการ '||n,'ครอบครอง' from generate_series(1,10001) n`, [employeeId(0)]);
    await db.query("insert into public.employee_assignments(employee_id,item_name,status) values ($1,'ซ่อมอยู่','ส่งซ่อม'),($2,'คืนแล้ว','คืนแล้ว'),($3,'สูญหาย','สูญหาย')", [employeeId(1206), employeeId(1), employeeId(2)]);
    await db.query(`insert into public.employee_lifecycle_events(lifecycle_code,employee_id,employee_code,employee_name,event_type,effective_date,status)
      values ('RG-PENDING',$1,'RG-0','ชื่อซ้ำ','MOVER',current_date+1,'PENDING'),
        ('RG-PROCESSING',$1,'RG-0','ชื่อซ้ำ','MOVER',current_date,'PROCESSING'),
        ('RG-COMPLETED',$1,'RG-0','ชื่อซ้ำ','MOVER',current_date,'COMPLETED')`, [employeeId(0)]);
  });
});
afterAll(async () => { await db?.close(); });

async function readRows(filters: Record<string, unknown>, actor = MANAGER) {
  return asUser(db, actor, () => db.query<{ id: string; employee_code: string }>('select id,employee_code from public.employee_register_rows($1::jsonb) order by first_name_th,id', [JSON.stringify(filters)]));
}

describe('employee register database reads', () => {
  it('summarizes all 10002 active assignments and pending lifecycle events', async () => {
    const result = await asUser(db, MANAGER, () => db.query<{ overview: Record<string, unknown> }>('select public.employee_register_overview() as overview'));
    expect(result.rows[0].overview).toMatchObject({
      total: 1207, active: 1207, assignmentTotal: 10002, employeesWithAssignments: 2, pendingLifecycle: 2,
      assignmentCounts: { [employeeId(0)]: 10001, [employeeId(1206)]: 1 },
    });
  });

  it('filters ownership over the full assignment table before pagination', async () => {
    const holders = await readRows({ ownership: 'with' });
    expect(holders.rows.map((row) => row.employee_code)).toEqual(['RG-0', 'RG-1206']);
    const nonHolders = await readRows({ ownership: 'without' });
    expect(nonHolders.rows).toHaveLength(1205);
    expect(nonHolders.rows.map((row) => row.employee_code)).toContain('RG-1');
    expect(nonHolders.rows.map((row) => row.employee_code)).not.toContain('RG-1206');
  });

  it('combines search, status, department and ownership before counting', async () => {
    expect((await readRows({ search: 'register-1206@', departmentId: DEPARTMENT, status: 'active', ownership: 'with' })).rows).toEqual([{ id: employeeId(1206), employee_code: 'RG-1206' }]);
    expect((await readRows({ departmentId: DEPARTMENT, ownership: 'without' })).rows).toEqual([]);
    expect((await readRows({ search: 'RG-1206', status: 'inactive' })).rows).toEqual([]);
  });

  it('keeps employees with identical names in a stable order beyond the first thousand', async () => {
    const page = await asUser(db, MANAGER, () => db.query<{ id: string }>('select id from public.employee_register_rows() order by first_name_th,id offset 1000 limit 25'));
    expect(page.rows).toHaveLength(25);
    expect(page.rows[0].id).toBe(employeeId(1000));
    expect(page.rows[24].id).toBe(employeeId(1024));
  });

  it('does not grant full personnel reads to asset-only or anonymous callers', async () => {
    expect((await readRows({}, ASSET_READER)).rows).toEqual([]);
    await expect(asUser(db, ASSET_READER, () => db.query('select public.employee_register_overview()'))).rejects.toThrow('EMPLOYEE_REGISTER_PERMISSION_REQUIRED');
    await expect(asAnon(db, () => db.query('select * from public.employee_register_rows()'))).rejects.toThrow('permission denied');
    await expect(asAnon(db, () => db.query('select public.employee_register_overview()'))).rejects.toThrow('permission denied');
  });

  it('applies the existing inactive-session boundary to both new RPCs', async () => {
    await asServiceRole(db, () => db.query("update public.profiles set status='inactive' where id=$1", [MANAGER]));
    try {
      expect((await readRows({})).rows).toEqual([]);
      await expect(asUser(db, MANAGER, () => db.query('select public.employee_register_overview()'))).rejects.toThrow('permission denied');
    } finally {
      await asServiceRole(db, () => db.query("update public.profiles set status='active' where id=$1", [MANAGER]));
    }
  });

  it('requires the existing MFA verification when the account has enabled MFA', async () => {
    await asServiceRole(db, () => db.query('update public.profiles set mfa_enabled=true where id=$1', [MANAGER]));
    try {
      expect((await readRows({})).rows).toEqual([]);
      await expect(asUser(db, MANAGER, () => db.query('select public.employee_register_overview()'))).rejects.toThrow('permission denied');
    } finally {
      await asServiceRole(db, () => db.query('update public.profiles set mfa_enabled=false where id=$1', [MANAGER]));
    }
  });
});
