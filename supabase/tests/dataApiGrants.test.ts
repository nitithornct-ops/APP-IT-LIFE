import type { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asAnon, asServiceRole, asUser, createTestDb } from './testDb';

const MIGRATION = '20261211000000_explicit_data_api_grants.sql';
const USER_ID = '00000000-0000-0000-0000-000000003101';
let db: PGlite;
let legacyAccess: unknown;
let legacyPolicies: unknown;

async function inspectAccess(database: PGlite) {
  const tables = await database.query(`
    select r.role_name, c.relname as table_name,
      has_table_privilege(r.role_name,c.oid,'SELECT') as can_select,
      has_table_privilege(r.role_name,c.oid,'INSERT') as can_insert,
      has_table_privilege(r.role_name,c.oid,'UPDATE') as can_update,
      has_table_privilege(r.role_name,c.oid,'DELETE') as can_delete,
      case when has_table_privilege(r.role_name,c.oid,'SELECT') then array[]::name[] else
        array(select a.attname from pg_attribute a where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped
          and has_column_privilege(r.role_name,c.oid,a.attnum,'SELECT') order by a.attnum) end as select_columns,
      case when has_table_privilege(r.role_name,c.oid,'INSERT') then array[]::name[] else
        array(select a.attname from pg_attribute a where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped
          and has_column_privilege(r.role_name,c.oid,a.attnum,'INSERT') order by a.attnum) end as insert_columns,
      case when has_table_privilege(r.role_name,c.oid,'UPDATE') then array[]::name[] else
        array(select a.attname from pg_attribute a where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped
          and has_column_privilege(r.role_name,c.oid,a.attnum,'UPDATE') order by a.attnum) end as update_columns
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    cross join (values ('anon'),('authenticated'),('service_role')) r(role_name)
    where n.nspname='public' and c.relkind in ('r','p','v','m','f')
    order by r.role_name,c.relname
  `);
  const sequences = await database.query(`
    select r.role_name,c.relname as sequence_name,
      has_sequence_privilege(r.role_name,c.oid,'USAGE') as can_usage,
      has_sequence_privilege(r.role_name,c.oid,'SELECT') as can_select
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    cross join (values ('anon'),('authenticated'),('service_role')) r(role_name)
    where n.nspname='public' and c.relkind='S' order by r.role_name,c.relname
  `);
  return { tables: tables.rows, sequences: sequences.rows };
}

async function inspectPolicies(database: PGlite) {
  const tables = await database.query(`
    select c.relname,c.relrowsecurity,c.relforcerowsecurity
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind in ('r','p') order by c.relname
  `);
  const policies = await database.query(`
    select tablename,policyname,permissive,roles,cmd,qual,with_check
    from pg_policies where schemaname='public' order by tablename,policyname
  `);
  return { tables: tables.rows, policies: policies.rows };
}

beforeAll(async () => {
  // Freeze this migration's upgrade contract at its historical schema boundary.
  // Later migrations keep using the modern fixture in the rest of the suite.
  const legacy = await createTestDb({ legacyPublicGrants: true, migrationFilter: file => file < MIGRATION, seed: false });
  try {
    legacyAccess = await inspectAccess(legacy);
    legacyPolicies = await inspectPolicies(legacy);
  } finally { await legacy.close(); }
  db = await createTestDb({ migrationFilter: file => file <= MIGRATION, seed: false });
});

afterAll(async () => { await db?.close(); });

describe('explicit Data API grants without Supabase automatic table privileges', () => {
  it('matches the existing CRUD, column, and sequence access contract', async () => {
    expect(await inspectAccess(db)).toEqual(legacyAccess);
    expect(await inspectPolicies(db)).toEqual(legacyPolicies);
  });

  it('allows the backend readiness read and keeps backend-only tables private', async () => {
    const result = await asServiceRole(db, async () => db.query('select count(*)::int as count from public.roles'));
    expect(result.rows).toEqual([{ count: 0 }]);
    await asServiceRole(db, async () => db.query('select count(*) from public.login_challenges'));
    await expect(asUser(db, USER_ID, async () => db.query('select * from public.login_challenges'))).rejects.toThrow(/permission denied/i);
    await expect(asAnon(db, async () => db.query('select * from public.login_challenges'))).rejects.toThrow(/permission denied/i);
  });

  it('preserves profile privacy, restricted writes, and notification update columns', async () => {
    await asUser(db, USER_ID, async () => db.query('select id,full_name,email from public.profiles'));
    await expect(asUser(db, USER_ID, async () => db.query('select phone from public.profiles'))).rejects.toThrow(/permission denied/i);
    await expect(asUser(db, USER_ID, async () => db.query("update public.profiles set status='inactive' where false"))).rejects.toThrow(/permission denied/i);
    await expect(asUser(db, USER_ID, async () => db.query('delete from public.backup_logs where false'))).rejects.toThrow(/permission denied/i);
    await asUser(db, USER_ID, async () => db.query('update public.notifications set is_read=true where false'));
    await expect(asUser(db, USER_ID, async () => db.query("update public.notifications set body='changed' where false"))).rejects.toThrow(/permission denied/i);
    const anonymous = await asAnon(db, async () => db.query('select id from public.roles'));
    expect(anonymous.rows).toEqual([]);
  });

  it('is idempotent without changing RLS policies or column protections', async () => {
    const access = await inspectAccess(db);
    const policies = await inspectPolicies(db);
    await db.exec(readFileSync(resolve(process.cwd(), 'migrations', MIGRATION), 'utf8'));
    expect(await inspectAccess(db)).toEqual(access);
    expect(await inspectPolicies(db)).toEqual(policies);
  });

  it('keeps future tables closed even when they have an RLS policy', async () => {
    await db.exec(`create table public.future_api_acl_probe(id integer);
      alter table public.future_api_acl_probe enable row level security;
      create policy future_probe_read on public.future_api_acl_probe for select to authenticated using (true);`);
    try {
      const result = await db.query(`select r.role_name,
        has_table_privilege(r.role_name,'public.future_api_acl_probe','SELECT') as can_select,
        has_table_privilege(r.role_name,'public.future_api_acl_probe','INSERT') as can_insert
        from (values ('anon'),('authenticated'),('service_role')) r(role_name) order by r.role_name`);
      expect(result.rows).toEqual([
        { role_name: 'anon', can_select: false, can_insert: false },
        { role_name: 'authenticated', can_select: false, can_insert: false },
        { role_name: 'service_role', can_select: false, can_insert: false },
      ]);
    } finally { await db.exec('drop table public.future_api_acl_probe'); }
  });
});
