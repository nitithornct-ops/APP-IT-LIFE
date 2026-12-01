-- Task creation and recurrence must commit with their children, including retries.
-- Existing task rows and duplicate legacy occurrences are preserved.
-- Release order: apply this migration, then deploy API, then deploy web.
create table public.task_creation_requests (
  owner_id uuid not null references public.profiles(id) on delete cascade,
  request_id uuid not null,
  payload jsonb not null,
  task_id uuid references public.personal_tasks(id) on delete cascade,
  primary key (owner_id, request_id)
);
alter table public.task_creation_requests enable row level security;
create policy task_creation_requests_all_own on public.task_creation_requests
  for all to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy require_active_verified_session on public.task_creation_requests as restrictive for all to authenticated
  using ((select app_private.session_is_allowed())) with check ((select app_private.session_is_allowed()));
revoke all on public.task_creation_requests from anon;
grant select, insert, update, delete on public.task_creation_requests to authenticated;

create or replace function public.create_personal_task(
  p_task jsonb, p_checklist jsonb default '[]'::jsonb,
  p_reminder jsonb default null, p_request_id uuid default gen_random_uuid()
)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  actor uuid := auth.uid();
  request_row public.task_creation_requests%rowtype;
  task_row public.personal_tasks%rowtype;
  requested_payload jsonb := jsonb_build_object('task', p_task, 'checklist', p_checklist, 'reminder', p_reminder);
  final_status text := coalesce(p_task->>'status', 'ต้องทำ');
  item jsonb;
  item_index integer := 0;
begin
  if actor is null then raise exception 'TASK_AUTH_REQUIRED' using errcode = '42501'; end if;
  if p_request_id is null or jsonb_typeof(p_task) is distinct from 'object'
    or jsonb_typeof(p_checklist) is distinct from 'array' or jsonb_array_length(p_checklist) > 50 then
    raise exception 'TASK_CREATE_INPUT_INVALID' using errcode = '22023';
  end if;

  -- The conflicting INSERT waits for the first transaction, then FOR UPDATE
  -- serializes retries using this key. Failed transactions leave no request row.
  insert into public.task_creation_requests(owner_id, request_id, payload)
  values (actor, p_request_id, requested_payload) on conflict do nothing;
  select * into strict request_row from public.task_creation_requests
    where owner_id = actor and request_id = p_request_id for update;
  if request_row.payload is distinct from requested_payload then
    raise exception 'TASK_CREATE_REQUEST_CONFLICT' using errcode = '22023';
  end if;
  if request_row.task_id is not null then
    select * into strict task_row from public.personal_tasks where id = request_row.task_id;
    return to_jsonb(task_row);
  end if;

  insert into public.personal_tasks (
    owner_id, title, description, task_type, category, priority, status,
    start_date, start_time, due_date, due_time, progress, estimate_hours, actual_hours,
    blocked_reason, tags, notes, sort_order, recurrence, recurrence_rule,
    recurrence_end_date, created_by, updated_by
  ) values (
    actor, p_task->>'title', p_task->>'description', coalesce(p_task->>'task_type', 'general'),
    coalesce(p_task->>'category', 'งานทั่วไป'), coalesce(p_task->>'priority', 'ปกติ'),
    case when final_status in ('เสร็จแล้ว', 'ยกเลิก') then 'ต้องทำ' else final_status end,
    nullif(p_task->>'start_date', '')::date, nullif(p_task->>'start_time', '')::time,
    nullif(p_task->>'due_date', '')::date, nullif(p_task->>'due_time', '')::time,
    coalesce((p_task->>'progress')::smallint, 0), (p_task->>'estimate_hours')::numeric,
    (p_task->>'actual_hours')::numeric, p_task->>'blocked_reason', p_task->>'tags', p_task->>'notes',
    (extract(epoch from clock_timestamp()) * 1000)::bigint,
    coalesce(p_task->>'recurrence', 'ไม่ทำซ้ำ'), nullif(p_task->'recurrence_rule', 'null'::jsonb),
    nullif(p_task->>'recurrence_end_date', '')::date, actor, actor
  ) returning * into task_row;

  for item in select value from jsonb_array_elements(p_checklist) loop
    if jsonb_typeof(item) <> 'string' or char_length(btrim(item #>> '{}')) not between 1 and 300 then
      raise exception 'TASK_CHECKLIST_INVALID' using errcode = '22023';
    end if;
    insert into public.task_subtasks(task_id, owner_id, title, sort_order)
    values (task_row.id, actor, btrim(item #>> '{}'), item_index);
    item_index := item_index + 1;
  end loop;
  if p_reminder is not null and p_reminder <> 'null'::jsonb then
    if task_row.due_date is null or final_status in ('เสร็จแล้ว', 'ยกเลิก') then
      raise exception 'TASK_REMINDER_NOT_ALLOWED' using errcode = '22023';
    end if;
    insert into public.task_reminders(task_id, owner_id, remind_at, preset)
    values (task_row.id, actor, (p_reminder->>'remind_at')::timestamptz, p_reminder->>'preset');
  end if;
  -- Complete only after the children exist so the recurrence trigger copies them.
  if final_status in ('เสร็จแล้ว', 'ยกเลิก') then
    update public.personal_tasks set status = final_status,
      completed_at = case when final_status = 'เสร็จแล้ว' then now() else null end
      where id = task_row.id returning * into task_row;
  end if;
  update public.task_creation_requests set task_id = task_row.id
    where owner_id = actor and request_id = p_request_id;
  return to_jsonb(task_row);
end;
$$;
revoke all on function public.create_personal_task(jsonb, jsonb, jsonb, uuid) from public, anon;
grant execute on function public.create_personal_task(jsonb, jsonb, jsonb, uuid) to authenticated;

-- A successor belongs to an occurrence, independently of later due-date edits.
alter table public.personal_tasks add column recurrence_source_id uuid
  references public.personal_tasks(id) on delete set null;
create unique index personal_tasks_recurrence_source_unique
  on public.personal_tasks(recurrence_source_id) where recurrence_source_id is not null;

create or replace function public.next_personal_task_due(p_due date, p_rule jsonb)
returns date language plpgsql immutable set search_path = public as $$
declare
  frequency text := p_rule->>'frequency';
  step integer := (p_rule->>'interval')::integer;
  target date;
  month_start date;
  target_day integer := coalesce((p_rule->>'dayOfMonth')::integer, extract(day from p_due)::integer);
  target_month integer := coalesce((p_rule->>'monthOfYear')::integer, extract(month from p_due)::integer);
  shifts integer := 0;
begin
  if p_due is null or p_rule is null then return null; end if;
  if step is null or step not between 1 and 99 then raise exception 'TASK_RECURRENCE_INVALID'; end if;
  if frequency = 'daily' then
    target := p_due + step;
    if jsonb_array_length(coalesce(p_rule->'weekdays', '[]'::jsonb)) > 0 then
      while not (p_rule->'weekdays' @> to_jsonb(array[extract(dow from target)::integer])) loop
        target := target + 1;
        shifts := shifts + 1;
        if shifts > 7 then raise exception 'TASK_RECURRENCE_WEEKDAYS_INVALID'; end if;
      end loop;
    end if;
    return target;
  elsif frequency = 'weekly' then return p_due + step * 7;
  elsif frequency = 'monthly' then
    month_start := (date_trunc('month', p_due) + make_interval(months => step))::date;
  elsif frequency = 'yearly' then
    month_start := make_date(extract(year from p_due)::integer + step, target_month, 1);
  else raise exception 'TASK_RECURRENCE_INVALID'; end if;
  return month_start + least(target_day, extract(day from month_start + interval '1 month - 1 day')::integer) - 1;
end;
$$;

revoke all on function public.next_personal_task_due(date, jsonb) from public, anon;
grant execute on function public.next_personal_task_due(date, jsonb) to authenticated, service_role;

create or replace function public.ensure_personal_task_successor(p_task_id uuid)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  source public.personal_tasks%rowtype;
  successor uuid;
  next_due date;
  root_id uuid;
  source_due_at timestamptz;
  next_due_at timestamptz;
begin
  select * into source from public.personal_tasks where id = p_task_id for update;
  if not found or source.status <> 'เสร็จแล้ว' or source.recurrence = 'ไม่ทำซ้ำ' then return null; end if;
  select id into successor from public.personal_tasks where recurrence_source_id = source.id;
  if found then return successor; end if;
  next_due := public.next_personal_task_due(source.due_date, source.recurrence_rule);
  if next_due is null or (source.recurrence_end_date is not null and next_due > source.recurrence_end_date) then return null; end if;
  root_id := coalesce(source.recurring_parent_id, source.id);

  -- Adopt an occurrence created by an older application version. Do not delete
  -- or rewrite any legacy duplicates; the source identity protects future writes.
  select id into successor from public.personal_tasks
    where owner_id = source.owner_id and recurring_parent_id = root_id
      and due_date = next_due and recurrence_source_id is null and id <> source.id
    order by created_at, id limit 1 for update;
  if found then
    update public.personal_tasks set recurrence_source_id = source.id where id = successor;
    return successor;
  end if;

  insert into public.personal_tasks (
    owner_id, title, description, task_type, category, priority, status, start_date, start_time,
    due_date, due_time, progress, tags, notes, estimate_hours, sort_order, recurrence,
    recurrence_rule, recurrence_end_date, recurring_parent_id, recurrence_source_id, created_by
  ) values (
    source.owner_id, source.title, source.description, source.task_type, source.category, source.priority,
    'ต้องทำ', case when source.start_date is not null then next_due + (source.start_date - source.due_date) end,
    source.start_time, next_due, source.due_time, 0, source.tags, source.notes, source.estimate_hours,
    (extract(epoch from clock_timestamp()) * 1000)::bigint, source.recurrence, source.recurrence_rule,
    source.recurrence_end_date, root_id, source.id, source.owner_id
  ) returning id into successor;
  insert into public.task_subtasks(task_id, owner_id, title, status, due_date, sort_order, notes)
    select successor, source.owner_id, title, 'ต้องทำ',
      case when due_date is not null then next_due + (due_date - source.due_date) end, sort_order, notes
    from public.task_subtasks where task_id = source.id and status <> 'ยกเลิก';
  source_due_at := (source.due_date + coalesce(source.due_time, '09:00'::time)) at time zone 'Asia/Bangkok';
  next_due_at := (next_due + coalesce(source.due_time, '09:00'::time)) at time zone 'Asia/Bangkok';
  insert into public.task_reminders(task_id, owner_id, remind_at, preset)
    select successor, source.owner_id, next_due_at - (source_due_at - remind_at), preset
    from public.task_reminders where task_id = source.id and status <> 'cancelled';
  return successor;
end;
$$;
revoke all on function public.ensure_personal_task_successor(uuid) from public, anon;
grant execute on function public.ensure_personal_task_successor(uuid) to authenticated, service_role;

create or replace function public.personal_task_status_effects()
returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if new.status = 'เสร็จแล้ว' and old.status is distinct from new.status then
    perform public.ensure_personal_task_successor(new.id);
  end if;
  if new.status in ('เสร็จแล้ว', 'ยกเลิก') then
    update public.task_reminders set status = 'cancelled', snoozed_until = null
      where task_id = new.id and status in ('pending', 'snoozed');
  end if;
  return new;
end;
$$;
create trigger trg_personal_task_status_effects after update of status on public.personal_tasks
  for each row execute function public.personal_task_status_effects();

create or replace function public.personal_tasks_overview()
returns jsonb language sql stable security invoker set search_path = public as $$
  select jsonb_build_object(
    'total', count(*), 'recurring', count(*) filter (where recurrence <> 'ไม่ทำซ้ำ'),
    'summary', jsonb_build_object(
      'open', count(*) filter (where status not in ('เสร็จแล้ว', 'ยกเลิก')),
      'today', count(*) filter (where status not in ('เสร็จแล้ว', 'ยกเลิก') and due_date = (now() at time zone 'Asia/Bangkok')::date),
      'dueSoon', count(*) filter (where status not in ('เสร็จแล้ว', 'ยกเลิก') and due_date between (now() at time zone 'Asia/Bangkok')::date and (now() at time zone 'Asia/Bangkok')::date + 3),
      'overdue', count(*) filter (where status not in ('เสร็จแล้ว', 'ยกเลิก') and due_date < (now() at time zone 'Asia/Bangkok')::date),
      'completed', count(*) filter (where status = 'เสร็จแล้ว'),
      'inProgress', count(*) filter (where status = 'กำลังทำ'),
      'averageProgress', coalesce(round(avg(progress)), 0)
    )
  ) from public.personal_tasks where owner_id = auth.uid();
$$;

create or replace function public.personal_tasks_page(p_filters jsonb default '{}'::jsonb, p_page integer default 1, p_page_size integer default 25)
returns jsonb language sql stable security invoker set search_path = public as $$
  with filtered as materialized (
    select task.* from public.personal_tasks task
    where owner_id = auth.uid()
      and (nullif(p_filters->>'status', '') is null or status = p_filters->>'status')
      and (nullif(p_filters->>'priority', '') is null or priority = p_filters->>'priority')
      and (nullif(p_filters->>'taskType', '') is null or task_type = p_filters->>'taskType')
      and (nullif(p_filters->>'category', '') is null or category = p_filters->>'category')
      and (nullif(p_filters->>'search', '') is null or strpos(lower(concat_ws(' ', task_no, title, description, category, tags)), lower(p_filters->>'search')) > 0)
      and (nullif(p_filters->>'dueFrom', '') is null or due_date >= (p_filters->>'dueFrom')::date)
      and (nullif(p_filters->>'dueTo', '') is null or due_date <= (p_filters->>'dueTo')::date)
      and (nullif(p_filters->>'calendarFrom', '') is null or due_date >= (p_filters->>'calendarFrom')::date)
      and (nullif(p_filters->>'calendarTo', '') is null or due_date <= (p_filters->>'calendarTo')::date)
      and case coalesce(p_filters->>'scope', 'focus')
        when 'focus' then status not in ('เสร็จแล้ว', 'ยกเลิก')
        when 'today' then status not in ('เสร็จแล้ว', 'ยกเลิก') and due_date <= (now() at time zone 'Asia/Bangkok')::date
        when 'todayOnly' then status not in ('เสร็จแล้ว', 'ยกเลิก') and due_date = (now() at time zone 'Asia/Bangkok')::date
        when 'inProgress' then status = 'กำลังทำ'
        when 'recurring' then recurrence <> 'ไม่ทำซ้ำ'
        when 'completed' then status = 'เสร็จแล้ว'
        when 'overdue' then status not in ('เสร็จแล้ว', 'ยกเลิก') and due_date < (now() at time zone 'Asia/Bangkok')::date
        when 'dueSoon' then status not in ('เสร็จแล้ว', 'ยกเลิก') and due_date between (now() at time zone 'Asia/Bangkok')::date and (now() at time zone 'Asia/Bangkok')::date + 3
        when 'next7' then status not in ('เสร็จแล้ว', 'ยกเลิก') and due_date between (now() at time zone 'Asia/Bangkok')::date and (now() at time zone 'Asia/Bangkok')::date + 7
        else true end
  ), totals as (
    select count(*) as total, greatest(1, least(100, p_page_size)) as size from filtered
  ), pagination as (
    select *, greatest(1, ceil(total::numeric / size)::integer) as pages,
      least(greatest(1, p_page), greatest(1, ceil(total::numeric / size)::integer)) as page from totals
  ), page_rows as (
    select task.* from filtered task
    order by case when status in ('เสร็จแล้ว', 'ยกเลิก') then 1 else 0 end,
      due_date nulls last, case priority when 'เร่งด่วน' then 0 when 'สูง' then 1 when 'ปกติ' then 2 else 3 end,
      due_time nulls last, updated_at desc, id
    limit (select size from pagination) offset (select (page - 1)::bigint * size from pagination)
  )
  select jsonb_build_object('total', total, 'page', page, 'pageSize', size, 'totalPages', pages,
    'items', coalesce((select jsonb_agg(to_jsonb(task) || jsonb_build_object(
      'due_days', task.due_date - (now() at time zone 'Asia/Bangkok')::date,
      'checklist_total', (select count(*) from public.task_subtasks where task_id = task.id and status <> 'ยกเลิก'),
      'checklist_completed', (select count(*) from public.task_subtasks where task_id = task.id and status = 'เสร็จแล้ว'),
      'subtasks', '[]'::jsonb, 'links', '[]'::jsonb, 'progressLogs', '[]'::jsonb,
      'dependencies', '[]'::jsonb, 'relations', '[]'::jsonb,
      'reminders', coalesce((select jsonb_agg(to_jsonb(reminder)) from public.task_reminders reminder where task_id = task.id), '[]'::jsonb)
    )) from page_rows task), '[]'::jsonb)) from pagination;
$$;
revoke all on function public.personal_tasks_overview() from public, anon;
revoke all on function public.personal_tasks_page(jsonb, integer, integer) from public, anon;
grant execute on function public.personal_tasks_overview() to authenticated;
grant execute on function public.personal_tasks_page(jsonb, integer, integer) to authenticated;
