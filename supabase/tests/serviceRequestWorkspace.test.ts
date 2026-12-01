import type { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { asAnon, asServiceRole, asUser, createTestDb } from './testDb';

let db: PGlite;
const reader = '00000000-0000-4000-8000-000000009101';
const manager = '00000000-0000-4000-8000-000000009102';
const catalog = '00000000-0000-4000-8000-000000009103';
const sameVersion = '00000000-0000-4000-8000-000000009104';
const oldVersion = '00000000-0000-4000-8000-000000009105';
const form = [{ key: 'quantity', label: 'จำนวนเดิม', type: 'number', required: true }];

beforeAll(async () => {
  db = await createTestDb();
  await asServiceRole(db, async () => {
    await db.query("insert into auth.users(id,email) values($1,'workspace-reader@test.local'),($2,'workspace-manager@test.local')", [reader, manager]);
    await db.query("insert into public.user_roles(user_id,role_id) select $1,id from public.roles where key='it_admin'", [manager]);
    await db.query("insert into public.service_catalog(id,service_code,service_name,version,form_schema,status,category) values($1,'SNAPSHOT','Snapshot service',2,$2,'active','Workspace-visible')", [catalog, JSON.stringify(form)]);
    for (const [id, version] of [[sameVersion, 2], [oldVersion, 1]]) {
      await db.query("insert into public.service_requests(id,catalog_id,catalog_version,service_code,service_name,requester_id,summary,request_details) values($1,$2,$3,'SNAPSHOT','Snapshot service',$4,'Snapshot test','{\"quantity\":0}')", [id, catalog, version, reader]);
    }
    await db.exec(`insert into public.service_catalog(service_code,service_name,status,category)
      select 'WS-'||n,'Workspace '||n,'active','Workspace-category-'||n from generate_series(1,125) n;
      insert into public.service_catalog(service_code,service_name,status,category,effective_date) values
      ('WS-DRAFT','Draft','draft','Workspace-draft',current_date),
      ('WS-FUTURE','Future','active','Workspace-future','9999-01-01');`);
  });
  // Replay this additive migration against legacy rows to exercise its real backfill.
  await db.exec(`alter table public.service_requests drop column form_schema_snapshot;
    drop index public.service_requests_created_id_idx;
    drop index public.service_requests_running_sla_idx;
    drop function public.service_catalog_categories(boolean);`);
  await db.exec(readFileSync(new URL('../migrations/20261125100000_service_request_workspace.sql', import.meta.url), 'utf8'));
});
afterAll(async () => { await db.close(); });

it('backfills matching versions without assigning current labels to older forms or changing their answers', async () => {
  const rows = await asServiceRole(db, () => db.query<{ id: string; form_schema_snapshot: unknown; request_details: unknown }>(
    'select id,form_schema_snapshot,request_details from public.service_requests where id in ($1,$2)', [sameVersion, oldVersion]));
  expect(rows.rows.find((row) => row.id === sameVersion)).toMatchObject({ form_schema_snapshot: form, request_details: { quantity: 0 } });
  expect(rows.rows.find((row) => row.id === oldVersion)).toMatchObject({ form_schema_snapshot: null, request_details: { quantity: 0 } });
});
it('keeps submitted form labels when the catalog changes later', async () => {
  await asServiceRole(db, async () => {
    await db.query("update public.service_catalog set version=3,form_schema='[]' where id=$1", [catalog]);
    const result = await db.query<{ form_schema_snapshot: unknown }>('select form_schema_snapshot from public.service_requests where id=$1', [sameVersion]);
    expect(result.rows[0].form_schema_snapshot).toEqual(form);
    await expect(db.query("update public.service_requests set form_schema_snapshot='{}' where id=$1", [sameVersion])).rejects.toThrow();
  });
});
it('returns categories beyond the first 100 services and restricts draft and future categories', async () => {
  const options = () => db.query<{ category: string }>('select * from public.service_catalog_categories(false)');
  const visible = await asUser(db, reader, options);
  expect(visible.rows.filter((row) => row.category.startsWith('Workspace-category-'))).toHaveLength(125);
  expect(visible.rows.map((row) => row.category)).not.toContain('Workspace-draft');
  expect(visible.rows.map((row) => row.category)).not.toContain('Workspace-future');
  const managed = await asUser(db, manager, options);
  expect(managed.rows.map((row) => row.category)).toContain('Workspace-draft');
  expect(managed.rows.map((row) => row.category)).toContain('Workspace-future');
  await expect(asAnon(db, options)).rejects.toThrow();
});
it('alerts only running fulfillment, excluding paused work and work awaiting confirmation', async () => {
  await asServiceRole(db, async () => {
    const now = '2026-11-25T10:00:00Z';
    for (const [status, completed, paused] of [
      ['รอยืนยันผล', '2026-11-25T08:00:00Z', null],
      ['รอผู้ใช้งาน', null, '2026-11-25T08:00:00Z'],
      ['กำลังดำเนินการ', null, null],
    ]) {
      await db.query(`insert into public.service_requests(catalog_id,service_code,service_name,requester_id,summary,
        assignee_id,service_owner_id,status,completed_at,sla_paused_at,due_at)
        values($1,'SLA-WORKSPACE','SLA workspace',$2,$3,$4,$4,$3,$5,$6,'2026-11-25T09:00:00Z')`,
      [catalog, reader, status, manager, completed, paused]);
    }
    await db.query('select public.dispatch_service_request_sla_escalations($1)', [now]);
    const result = await db.query<{ status: string }>(`select r.status
      from public.service_request_sla_dispatches d join public.service_requests r on r.id=d.request_id
      where r.service_code='SLA-WORKSPACE'`);
    expect(result.rows).toEqual([{ status: 'กำลังดำเนินการ' }]);
  });
});
