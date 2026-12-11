import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asAnon, asServiceRole, createTestDb } from './testDb';

let db: PGlite;
const lineId = '11111111-1111-4111-8111-111111111111';
const userId = '22222222-2222-4222-8222-222222222222';

async function reserve(lineUserId: string, base = 'somchai.j') {
  const result = await db.query<{ result: { id?: string; username: string; status: string; userId?: string } }>(
    `select public.prepare_line_account_registration($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,false) as result`,
    [lineUserId, base, 'สมชาย ใจดี', 'Somchai', 'Jaidee', 'ฝ่ายบัญชี', 'EMP-01', '0812345678', '192.0.2.1', 'test'],
  );
  return result.rows[0]!.result;
}

beforeAll(async () => {
  db = await createTestDb();
  await db.query(`insert into public.line_users(id,line_user_id,link_status) values ($1,'Uregistration1','Active')`, [lineId]);
});
afterAll(async () => { await db?.close(); });

describe('LINE account registration', () => {
  it('creates the account, user role, consent and LINE login link atomically', async () => {
    const reservation = await asServiceRole(db, () => reserve(lineId));
    expect(reservation).toMatchObject({ status: 'pending', username: 'somchai.j' });
    await asServiceRole(db, () => db.query(
      `insert into auth.users(id,email,raw_user_meta_data) values ($1,$2,$3::jsonb)`,
      [userId, 'somchai.j@no-email.invalid', JSON.stringify({ username: 'somchai.j', line_registration_id: reservation.id })],
    ));
    const result = await db.query(`select p.username,p.full_name,p.employee_code,p.account_source,r.key,
      l.linked_user_id,l.line_sso_user_id,l.link_consent_version,reg.status
      from public.profiles p join public.user_roles ur on ur.user_id=p.id
      join public.roles r on r.id=ur.role_id join public.line_users l on l.linked_user_id=p.id
      join public.line_account_registrations reg on reg.line_user_id=l.id where p.id=$1`, [userId]);
    expect(result.rows).toEqual([{
      username: 'somchai.j', full_name: 'สมชาย ใจดี', employee_code: null, account_source: 'sso', key: 'user',
      linked_user_id: userId, line_sso_user_id: userId, link_consent_version: 'line-system-login-v1', status: 'completed',
    }]);
    expect(await asServiceRole(db, () => reserve(lineId))).toMatchObject({ status: 'completed', userId });
  });

  it('reserves different usernames for names that collide', async () => {
    const first = '33333333-3333-4333-8333-333333333333';
    const second = '44444444-4444-4444-8444-444444444444';
    await db.query(`insert into public.line_users(id,line_user_id,link_status) values ($1,'Uregistration2','Active'),($2,'Uregistration3','Active')`, [first, second]);
    expect((await asServiceRole(db, () => reserve(first))).username).toBe('somchai.j2');
    expect((await asServiceRole(db, () => reserve(second))).username).toBe('somchai.j3');
  });

  it('keeps the surname initial when a long username needs a suffix', async () => {
    const longBase = `${'a'.repeat(30)}.z`;
    const anotherLine = '55555555-5555-4555-8555-555555555555';
    await db.query(`insert into auth.users(email,raw_user_meta_data) values ($1,$2::jsonb)`,
      [`${longBase}@no-email.invalid`, JSON.stringify({ username: longBase })]);
    await db.query(`insert into public.line_users(id,line_user_id,link_status) values ($1,'Uregistration4','Active')`, [anotherLine]);
    expect((await asServiceRole(db, () => reserve(anotherLine, longBase))).username).toBe(`${'a'.repeat(29)}.z2`);
  });

  it('rejects replay of a completed reservation without leaving an Auth account', async () => {
    const reg = await db.query<{ id: string }>('select id from public.line_account_registrations where line_user_id=$1', [lineId]);
    await expect(asServiceRole(db, () => db.query(
      `insert into auth.users(email,raw_user_meta_data) values ($1,$2::jsonb)`,
      ['replay@no-email.invalid', JSON.stringify({ username: 'replay', line_registration_id: reg.rows[0]!.id })],
    ))).rejects.toThrow(/LINE_REGISTRATION_INVALID/);
    expect((await db.query(`select id from auth.users where email='replay@no-email.invalid'`)).rows).toHaveLength(0);
  });

  it('revokes LINE sign-in on unlink and does not permit the identity to register again', async () => {
    await db.query(`update public.line_users set linked_user_id=null, unlinked_reason='profile_inactive' where id=$1`, [lineId]);
    const line = await db.query<{ line_sso_user_id: string | null }>('select line_sso_user_id from public.line_users where id=$1', [lineId]);
    expect(line.rows[0]!.line_sso_user_id).toBeNull();
    await expect(asServiceRole(db, () => reserve(lineId))).rejects.toThrow(/LINE_REGISTRATION_NOT_ALLOWED/);
  });

  it('does not let anonymous callers read or reserve account registrations', async () => {
    await expect(asAnon(db, () => db.query('select * from public.line_account_registrations'))).rejects.toThrow(/permission denied/i);
    await expect(asAnon(db, () => reserve(lineId))).rejects.toThrow(/permission denied/i);
  });
});
