import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { asServiceRole, asUser, createTestDb } from './testDb';

let db: PGlite;
const author = '00000000-0000-4000-8000-000000009721';
const reviewer = '00000000-0000-4000-8000-000000009722';
let ropaId: string;
type Dpia = { id: string; status: string; updated_at: string; processing_description: string };

beforeAll(async () => {
  db = await createTestDb();
  await asServiceRole(db, async () => {
    await db.query("insert into auth.users(id,email) values($1,'dpia-author@example.test'),($2,'dpia-reviewer@example.test')", [author, reviewer]);
    await db.query("insert into public.user_permission_overrides(user_id,permission_id,effect,reason,end_at) select actor,id,'allow','Synthetic DPIA test',now()+interval '7 days' from public.permissions cross join unnest($1::uuid[]) actor where key in ('privacy.view','privacy.manage')", [[author, reviewer]]);
    ropaId = (await db.query<{ id: string }>("insert into public.privacy_ropa(ropa_code,process_name,department,purpose,lawful_basis) values('SYNTHETIC-ROPA-REVISION','Synthetic processing','Synthetic department','Synthetic purpose','ความยินยอม') returning id")).rows[0].id;
  });
});
afterAll(async () => db?.close());

async function draft(code: string): Promise<Dpia> {
  return (await asServiceRole(db, () => db.query<{ result: Dpia }>(`insert into public.privacy_dpia_assessments(dpia_code,ropa_id,screening_result,risk_level,owner,created_by)
    values($1,$2,'ต้องทำ DPIA','สูง','Synthetic owner',$3) returning to_jsonb(privacy_dpia_assessments) result`, [code, ropaId, author]))).rows[0].result;
}
async function transition(actor: string, row: Dpia, action: string, comment: string | null = null) {
  return (await asUser(db, actor, () => db.query<{ result: Dpia }>('select public.transition_governance_dpia($1,$2,$3,$4) result', [row.id, action, row.updated_at, comment]))).rows[0].result;
}

it('returns, edits, resubmits and approves the same DPIA with an audit trail', async () => {
  let row = await draft('DPIA-SYNTHETIC-CYCLE');
  const id = row.id;
  row = await transition(author, row, 'submit-dpia');
  await expect(transition(author, row, 'approve-dpia')).rejects.toThrow('DPIA_SEGREGATION_OF_DUTIES');
  row = await transition(reviewer, row, 'reject-dpia', 'Add mitigation evidence');
  expect(row.status).toBe('ต้องแก้ไข');
  row = (await asUser(db, author, () => db.query<{ result: Dpia }>('select public.save_governance_dpia($1,$2,$3) result', [id, JSON.stringify({ ropaId, screeningResult: 'ต้องทำ DPIA', riskLevel: 'สูง', owner: 'Synthetic owner', processingDescription: 'Updated mitigation', evidenceUrl: 'https://example.test/mitigation' }), row.updated_at]))).rows[0].result;
  expect(row.processing_description).toBe('Updated mitigation');
  row = await transition(author, row, 'submit-dpia');
  row = await transition(reviewer, row, 'approve-dpia');
  expect(row).toMatchObject({ id, status: 'อนุมัติ' });
  const audit = await asServiceRole(db, () => db.query<{ action: string }>('select action from public.audit_logs where target_id=$1 order by created_at', [id]));
  expect(audit.rows.map((record) => record.action)).toEqual(['SUBMIT_DPIA','REJECT_DPIA','UPDATE','SUBMIT_DPIA','APPROVE_DPIA']);
});

it('rejects stale decisions and edits after submission', async () => {
  const original = await draft('DPIA-SYNTHETIC-STALE');
  const submitted = await transition(author, original, 'submit-dpia');
  await expect(transition(reviewer, original, 'approve-dpia')).rejects.toThrow('DPIA_VERSION_CONFLICT');
  await expect(asUser(db, author, () => db.query('select public.save_governance_dpia($1,$2,$3)', [submitted.id, '{}', submitted.updated_at]))).rejects.toThrow('DPIA_NOT_EDITABLE');
  await expect(asUser(db, author, () => db.query("update public.privacy_dpia_assessments set status='อนุมัติ' where id=$1", [submitted.id]))).rejects.toThrow('permission denied');
  expect((await asServiceRole(db, () => db.query('select status from public.privacy_dpia_assessments where id=$1', [submitted.id]))).rows[0]).toEqual({ status: 'รอตรวจ' });
});

it('requires a rejection reason and a currently authorized reviewer', async () => {
  const row = await transition(author, await draft('DPIA-SYNTHETIC-DENIED'), 'submit-dpia');
  await expect(transition(reviewer, row, 'reject-dpia', ' ')).rejects.toThrow('DPIA_REJECTION_REASON_REQUIRED');
  await asServiceRole(db, () => db.query("update public.user_permission_overrides set status='inactive' where user_id=$1 and permission_id=(select id from public.permissions where key='privacy.manage')", [reviewer]));
  await expect(transition(reviewer, row, 'approve-dpia')).rejects.toThrow('DPIA_PERMISSION_REQUIRED');
});
