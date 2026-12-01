import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asAnon, asServiceRole, asUser, createTestDb } from './testDb';

const owner = '00000000-0000-4000-8000-0000000000e1';
const other = '00000000-0000-4000-8000-0000000000e2';
let db: PGlite;

beforeAll(async () => {
  db = await createTestDb();
  await asServiceRole(db, () => db.query('insert into auth.users(id, email) values ($1,$2),($3,$4)',
    [owner, 'task-reliability@test.local', other, 'task-other@test.local']));
});
afterAll(async () => db?.close());

async function create(task: Record<string, unknown>, checklist: unknown[] = [], reminder: unknown = null, key = crypto.randomUUID()) {
  const result = await db.query<{ task: { id: string; status: string } }>(
    'select public.create_personal_task($1::jsonb, $2::jsonb, $3::jsonb, $4::uuid) as task',
    [JSON.stringify(task), JSON.stringify(checklist), JSON.stringify(reminder), key]);
  return result.rows[0].task;
}

describe('atomic personal task creation', () => {
  it('commits the task, ordered checklist and reminder together and replays a request only once', async () => {
    await asUser(db, owner, async () => {
      const key = crypto.randomUUID();
      const input = { title: 'atomic complete request', due_date: '2026-12-01' };
      const reminder = { remind_at: '2026-12-01T01:45:00Z', preset: 'before_15m' };
      const first = await create(input, ['first', 'second'], reminder, key);
      const retry = await create(input, ['first', 'second'], reminder, key);
      expect(retry.id).toBe(first.id);
      expect((await db.query('select title, sort_order from public.task_subtasks where task_id=$1 order by sort_order', [first.id])).rows)
        .toEqual([{ title: 'first', sort_order: 0 }, { title: 'second', sort_order: 1 }]);
      expect((await db.query('select status from public.task_reminders where task_id=$1', [first.id])).rows).toEqual([{ status: 'pending' }]);
      expect((await db.query('select id from public.personal_tasks where title=$1', [input.title])).rows).toHaveLength(1);
      await expect(create({ ...input, title: 'different payload' }, ['first', 'second'], reminder, key)).rejects.toThrow('TASK_CREATE_REQUEST_CONFLICT');
    });
  });

  it('rolls back the task, earlier children and request key when a later checklist item is invalid', async () => {
    await asUser(db, owner, async () => {
      const key = crypto.randomUUID();
      await expect(create({ title: 'rollback checklist' }, ['valid', ''], null, key)).rejects.toThrow('TASK_CHECKLIST_INVALID');
      expect((await db.query('select id from public.personal_tasks where title=$1', ['rollback checklist'])).rows).toHaveLength(0);
      expect((await db.query('select request_id from public.task_creation_requests where request_id=$1', [key])).rows).toHaveLength(0);
      await expect(create({ title: 'rollback checklist' }, ['valid'], null, key)).resolves.toHaveProperty('id');
    });
  });

  it('rolls back all children when the reminder cannot be stored', async () => {
    await asUser(db, owner, async () => {
      await expect(create({ title: 'rollback reminder', due_date: '2026-12-01' }, ['child'],
        { remind_at: '2026-12-01T02:00:00Z', preset: 'invalid' })).rejects.toThrow();
      expect((await db.query('select id from public.personal_tasks where title=$1', ['rollback reminder'])).rows).toHaveLength(0);
    });
  });

  it('scopes identical request keys to their owners and rejects anonymous execution', async () => {
    const key = crypto.randomUUID();
    const first = await asUser(db, owner, () => create({ title: 'owner key' }, [], null, key));
    const second = await asUser(db, other, () => create({ title: 'other key' }, [], null, key));
    expect(second.id).not.toBe(first.id);
    await asUser(db, other, async () => {
      expect((await db.query('select id from public.personal_tasks where id=$1', [first.id])).rows).toHaveLength(0);
      expect((await db.query('select owner_id from public.task_creation_requests where request_id=$1', [key])).rows).toEqual([{ owner_id: other }]);
    });
    await expect(asAnon(db, () => create({ title: 'anonymous' }))).rejects.toThrow(/permission denied/);
  });

  it('denies creation and replay history after the owner is deactivated', async () => {
    await asServiceRole(db, () => db.query("update public.profiles set status='inactive' where id=$1", [owner]));
    try {
      await asUser(db, owner, async () => {
        expect((await db.query('select request_id from public.task_creation_requests')).rows).toHaveLength(0);
        await expect(create({ title: 'inactive creation' })).rejects.toThrow(/row-level security/);
      });
    } finally {
      await asServiceRole(db, () => db.query("update public.profiles set status='active' where id=$1", [owner]));
    }
  });
});

describe('transactional personal task recurrence', () => {
  it('copies children and reminder offsets once, including after reopening and moving the successor', async () => {
    await asUser(db, owner, async () => {
      const source = await create({ title: 'recurring source', start_date: '2026-11-29', due_date: '2026-12-01',
        recurrence: 'รายเดือน', recurrence_rule: { frequency: 'monthly', interval: 1, dayOfMonth: 1 } },
      ['copy checklist'], { remind_at: '2026-12-01T01:45:00Z', preset: 'before_15m' });
      await db.query("update public.personal_tasks set status='เสร็จแล้ว', progress=100 where id=$1", [source.id]);
      const next = await db.query<{ id: string; due_date: string; start_date: string; status: string }>(
        'select id,due_date::text,start_date::text,status from public.personal_tasks where recurrence_source_id=$1', [source.id]);
      expect(next.rows).toHaveLength(1);
      expect(next.rows[0]).toMatchObject({ due_date: '2027-01-01', start_date: '2026-12-30', status: 'ต้องทำ' });
      const successor = next.rows[0].id;
      expect((await db.query('select title,status from public.task_subtasks where task_id=$1', [successor])).rows)
        .toEqual([{ title: 'copy checklist', status: 'ต้องทำ' }]);
      expect((await db.query('select remind_at::text from public.task_reminders where task_id=$1', [successor])).rows)
        .toEqual([{ remind_at: '2027-01-01 01:45:00+00' }]);
      expect((await db.query('select status from public.task_reminders where task_id=$1', [source.id])).rows).toEqual([{ status: 'cancelled' }]);
      await db.query("update public.personal_tasks set due_date='2027-01-03' where id=$1", [successor]);
      await db.query("update public.personal_tasks set status='กำลังทำ' where id=$1", [source.id]);
      await db.query("update public.personal_tasks set status='เสร็จแล้ว' where id=$1", [source.id]);
      expect((await db.query('select id from public.personal_tasks where recurrence_source_id=$1', [source.id])).rows).toEqual([{ id: successor }]);
      await expect(db.query("insert into public.personal_tasks(owner_id,title,recurrence_source_id) values ($1,'duplicate successor',$2)",
        [owner, source.id])).rejects.toThrow(/personal_tasks_recurrence_source_unique/);
    });
  });

  it('rolls back completion when copying a child fails, allowing a complete retry', async () => {
    const source = await asUser(db, owner, () => create({ title: 'recurrence rollback', due_date: '2026-12-01',
      recurrence: 'รายวัน', recurrence_rule: { frequency: 'daily', interval: 1 } }, ['fail-copy']));
    await db.exec(`create function public.fail_test_successor_child() returns trigger language plpgsql as $$
      begin if new.title = 'fail-copy' and exists(select 1 from public.personal_tasks where id=new.task_id and recurrence_source_id is not null)
        then raise exception 'TEST_COPY_FAILURE'; end if; return new; end; $$;
      create trigger fail_test_successor_child before insert on public.task_subtasks for each row execute function public.fail_test_successor_child();`);
    try {
      await asUser(db, owner, async () => {
        await expect(db.query("update public.personal_tasks set status='เสร็จแล้ว' where id=$1", [source.id])).rejects.toThrow('TEST_COPY_FAILURE');
        expect((await db.query('select status from public.personal_tasks where id=$1', [source.id])).rows).toEqual([{ status: 'ต้องทำ' }]);
        expect((await db.query('select id from public.personal_tasks where recurrence_source_id=$1', [source.id])).rows).toHaveLength(0);
      });
    } finally {
      await db.exec('drop trigger fail_test_successor_child on public.task_subtasks; drop function public.fail_test_successor_child();');
    }
    await asUser(db, owner, async () => {
      await db.query("update public.personal_tasks set status='เสร็จแล้ว' where id=$1", [source.id]);
      expect((await db.query('select id from public.personal_tasks where recurrence_source_id=$1', [source.id])).rows).toHaveLength(1);
    });
  });

  it('preserves month-day anchors, workdays and recurrence end dates', async () => {
    expect((await db.query("select public.next_personal_task_due('2026-02-28', '{\"frequency\":\"monthly\",\"interval\":1,\"dayOfMonth\":31}')::text as due")).rows)
      .toEqual([{ due: '2026-03-31' }]);
    expect((await db.query("select public.next_personal_task_due('2026-08-14', '{\"frequency\":\"daily\",\"interval\":1,\"weekdays\":[1,2,3,4,5]}')::text as due")).rows)
      .toEqual([{ due: '2026-08-17' }]);
    await asUser(db, owner, async () => {
      const source = await create({ title: 'last recurrence', due_date: '2026-12-01', recurrence_end_date: '2026-12-01',
        recurrence: 'รายวัน', recurrence_rule: { frequency: 'daily', interval: 1 } });
      await db.query("update public.personal_tasks set status='เสร็จแล้ว' where id=$1", [source.id]);
      expect((await db.query('select id from public.personal_tasks where recurrence_source_id=$1', [source.id])).rows).toHaveLength(0);
    });
  });
});

describe('server task paging and summaries', () => {
  it('counts beyond one thousand rows and returns only the requested page with stable order', async () => {
    await asUser(db, other, async () => {
      await db.query("insert into public.personal_tasks(owner_id,title,due_date) select $1, 'bulk-page-' || lpad(n::text,4,'0'), '2026-12-01'::date from generate_series(1,1105) n", [other]);
      const query = () => db.query<{ page: { total: number; totalPages: number; items: { id: string; progressLogs: unknown[] }[] } }>(
        "select public.personal_tasks_page('{\"scope\":\"all\",\"search\":\"bulk-page-\"}',2,100) as page");
      const first = (await query()).rows[0].page;
      const repeat = (await query()).rows[0].page;
      expect(first.total).toBe(1105);
      expect(first.totalPages).toBe(12);
      expect(first.items).toHaveLength(100);
      expect(first.items.map((item) => item.id)).toEqual(repeat.items.map((item) => item.id));
      expect(first.items.every((item) => item.progressLogs.length === 0)).toBe(true);
      const overview = await db.query<{ overview: { total: number } }>('select public.personal_tasks_overview() as overview');
      expect(overview.rows[0].overview.total).toBe(1106);
    });
  });

  it('applies scope, literal search, calendar bounds and ownership before counting', async () => {
    await asUser(db, owner, async () => {
      await create({ title: 'literal % task', due_date: '2026-12-10' }, ['check']);
      const result = await db.query<{ page: { total: number; items: { title: string; checklist_total: number; owner_id: string }[] } }>(
        'select public.personal_tasks_page($1::jsonb,1,25) as page',
        [JSON.stringify({ scope: 'all', search: '%', calendarFrom: '2026-12-01', calendarTo: '2026-12-31' })]);
      expect(result.rows[0].page.total).toBe(1);
      expect(result.rows[0].page.items[0]).toMatchObject({ title: 'literal % task', checklist_total: 1, owner_id: owner });
      const hidden = await db.query<{ page: { total: number } }>("select public.personal_tasks_page('{\"scope\":\"all\",\"search\":\"bulk-page-\"}',1,25) as page");
      expect(hidden.rows[0].page.total).toBe(0);
    });
  });
});
