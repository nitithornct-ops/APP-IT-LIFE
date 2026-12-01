-- Database state is authoritative. Auth bans are a durable, retryable projection.
create table public.account_auth_sync_jobs (
  user_id uuid primary key references auth.users(id) on delete cascade,
  desired_status text not null check (desired_status in ('active','inactive')),
  revision uuid not null default gen_random_uuid(),
  lease_id uuid,
  locked_until timestamptz,
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.account_auth_sync_jobs enable row level security;
create policy require_active_verified_session on public.account_auth_sync_jobs as restrictive for all to authenticated
using ((select app_private.session_is_allowed())) with check ((select app_private.session_is_allowed()));
revoke all on public.account_auth_sync_jobs from anon, authenticated;
grant all on public.account_auth_sync_jobs to service_role;
create index account_auth_sync_due_idx on public.account_auth_sync_jobs(next_attempt_at) where attempts < 8;

create function public.queue_account_auth_sync(user_id_input uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform 1 from public.profiles where id = user_id_input for update;
  insert into public.account_auth_sync_jobs(user_id, desired_status)
  select p.id, case when p.employment_status in ('terminated','retired') or exists (
    select 1 from public.employees e where e.id = p.employee_id and (e.status <> 'active' or e.employment_status in ('terminated','retired'))
  ) then 'inactive' else p.status end from public.profiles p where p.id = user_id_input and p.account_deleted_at is null
  on conflict (user_id) do update set desired_status = excluded.desired_status, revision = gen_random_uuid(),
    lease_id = null, locked_until = null, attempts = 0, next_attempt_at = now(), last_error = null, updated_at = now();
end;
$$;

create function public.normalize_profile_employment_access()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.employment_status in ('terminated','retired') or exists (
    select 1 from public.employees e where e.id = new.employee_id and (e.status <> 'active' or e.employment_status in ('terminated','retired'))
  ) then
    if old.status <> 'active' and new.status = 'active' then
      raise exception using errcode = '23514', message = 'ACCOUNT_EMPLOYMENT_INACTIVE';
    end if;
    new.status := 'inactive';
  end if;
  return new;
end;
$$;
create trigger a_normalize_profile_employment_access before update of status, employment_status, employee_id on public.profiles
for each row execute function public.normalize_profile_employment_access();

create function public.project_account_status()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.account_deleted_at is not null then
    delete from public.account_auth_sync_jobs where user_id = new.id;
    return new;
  end if;
  if new.status is distinct from old.status then
    perform public.queue_account_auth_sync(new.id);
  end if;
  if new.status = 'inactive' then
    update public.user_access_registry set status = 'suspended', updated_by = new.updated_by where user_id = new.id and status = 'active';
    if new.employment_status in ('terminated','retired') then
      update public.approval_group_members set status = 'inactive', updated_by = new.updated_by where user_id = new.id and status = 'active';
      update public.access_group_members set status = 'inactive', updated_by = new.updated_by where user_id = new.id and status = 'active';
      update public.user_permission_overrides set status = 'inactive', updated_by = new.updated_by where user_id = new.id and effect = 'allow' and status = 'active';
    end if;
  end if;
  return new;
end;
$$;
create trigger project_account_status after update of status, employment_status, employee_id, account_deleted_at on public.profiles
for each row execute function public.project_account_status();

create or replace function public.deactivate_user_access(
  user_id_input uuid, actor_id_input uuid, actor_email_input text, reason_input text, request_id_input text
)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare active_entry_ids uuid[];
begin
  if nullif(btrim(reason_input), '') is null or length(reason_input) > 1000 then
    raise exception using errcode = '22023', message = 'DEACTIVATION_REASON_INVALID';
  end if;
  perform 1 from public.profiles where id = user_id_input for update;
  if not found then raise exception using errcode = 'P0002', message = 'USER_NOT_FOUND'; end if;
  select coalesce(array_agg(id), '{}'::uuid[]) into active_entry_ids from public.user_access_registry where user_id = user_id_input and status = 'active';
  update public.profiles set status = 'inactive', updated_by = actor_id_input where id = user_id_input;
  update public.user_access_registry set status = 'suspended', notes = 'พ้นสภาพ: ' || btrim(reason_input), updated_by = actor_id_input where id = any(active_entry_ids);
  perform public.queue_account_auth_sync(user_id_input);
  insert into public.audit_logs(actor_id, actor_email, action, module, target_table, target_id, detail, result, request_id)
  values (actor_id_input, actor_email_input, 'DEACTIVATE_USER', 'access_registry', 'profiles', user_id_input::text,
    jsonb_build_object('suspendedCount', cardinality(active_entry_ids)), 'success', request_id_input);
  return jsonb_build_object('suspendedCount', cardinality(active_entry_ids));
end;
$$;

create function public.normalize_employee_terminal_status()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.employment_status in ('terminated','retired') then new.status := 'inactive'; end if;
  if new.status = 'inactive' and old.status = 'active' then
    if new.end_date > (now() at time zone 'Asia/Bangkok')::date then
      raise exception using errcode = '23514', message = 'EMPLOYEE_FUTURE_LEAVER_REQUIRES_LIFECYCLE';
    end if;
    if new.employment_status not in ('terminated','retired') then new.employment_status := 'terminated'; end if;
    new.end_date := coalesce(new.end_date, (now() at time zone 'Asia/Bangkok')::date);
  end if;
  return new;
end;
$$;
create trigger a_normalize_employee_terminal_status before update of status, employment_status, end_date on public.employees
for each row execute function public.normalize_employee_terminal_status();

create function public.suspend_employee_accounts()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.status = 'inactive' or new.employment_status in ('terminated','retired') then
    update public.profiles set status = 'inactive', employment_status = case when new.employment_status = 'retired' then 'retired' else 'terminated' end,
      updated_by = new.updated_by
    where account_deleted_at is null and (employee_id = new.id or (employee_id is null and employee_code = old.employee_code));
    perform public.reclaim_software_licenses_for_employee(new.id, new.updated_by, 'พนักงานพ้นสภาพ');
  end if;
  return new;
end;
$$;
create trigger zz_suspend_employee_accounts after update of status, employment_status on public.employees
for each row execute function public.suspend_employee_accounts();

-- The asset return trigger participates in the same transaction as every entry path.
create or replace function public.auto_return_employee_assets_on_offboarding()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if old.status = 'active' and new.status = 'inactive' then
    perform public.bulk_return_employee_assets(new.id, coalesce(new.end_date, (now() at time zone 'Asia/Bangkok')::date), null, 'พนักงานพ้นสภาพ');
  end if;
  return new;
end;
$$;
drop trigger trg_auto_return_employee_assets_on_offboarding on public.employees;
create trigger trg_auto_return_employee_assets_on_offboarding after update of status, employment_status on public.employees
for each row execute function public.auto_return_employee_assets_on_offboarding();
drop trigger trg_profiles_unlink_line_account on public.profiles;
create trigger trg_profiles_unlink_line_account after update of status, employment_status, employee_id on public.profiles
for each row execute function public.unlink_line_account_on_profile_lifecycle();

-- Also deny stale accounts left by an earlier application version.
create or replace function app_private.session_is_allowed()
returns boolean language sql stable security definer set search_path = pg_catalog, public as $$
  select exists (
    select 1 from public.profiles p where p.id = auth.uid() and p.status = 'active' and p.account_deleted_at is null
    and p.employment_status not in ('terminated','retired')
    and not exists (select 1 from public.employees e where e.id = p.employee_id and (e.status <> 'active' or e.employment_status in ('terminated','retired')))
    and (not p.mfa_enabled or coalesce(auth.jwt()->>'aal','') = 'aal2')
  );
$$;
create or replace function public.my_profile()
returns table (
  id uuid, employee_code text, full_name text, email text, username text, phone text,
  department_id uuid, position_id uuid, supervisor_id uuid, status text, avatar_url text,
  employee_id uuid, mfa_enabled boolean, timezone text, preferred_language text, notification_in_app_enabled boolean,
  created_at timestamptz, updated_at timestamptz, onboarding_completed_at timestamptz, onboarding_dismissed_at timestamptz
)
language sql stable security definer set search_path = public, pg_temp as $$
  select p.id, p.employee_code, p.full_name, p.email, p.username, p.phone, p.department_id, p.position_id, p.supervisor_id,
    case when p.account_deleted_at is not null or p.employment_status in ('terminated','retired') or exists (
      select 1 from public.employees e where e.id = p.employee_id and (e.status <> 'active' or e.employment_status in ('terminated','retired'))
    ) then 'inactive' else p.status end, p.avatar_url, p.employee_id, p.mfa_enabled, p.timezone, p.preferred_language,
    p.notification_in_app_enabled, p.created_at, p.updated_at, p.onboarding_completed_at, p.onboarding_dismissed_at
  from public.profiles p where p.id = auth.uid();
$$;

create function public.claim_account_auth_sync(user_id_input uuid default null, batch_size_input integer default 25)
returns setof public.account_auth_sync_jobs language plpgsql security definer set search_path = public, pg_temp as $$
begin
  return query with due as (
    select j.user_id from public.account_auth_sync_jobs j join public.profiles p on p.id = j.user_id
    where (user_id_input is null or j.user_id = user_id_input) and p.account_deleted_at is null
      and j.attempts < 8 and j.next_attempt_at <= now() and (j.locked_until is null or j.locked_until < now())
    order by j.next_attempt_at limit least(greatest(batch_size_input, 1), 100) for update of j skip locked
  ) update public.account_auth_sync_jobs j set lease_id = gen_random_uuid(), locked_until = now() + interval '2 minutes',
    attempts = j.attempts + 1, updated_at = now() from due where j.user_id = due.user_id returning j.*;
end;
$$;
create function public.finish_account_auth_sync(user_id_input uuid, revision_input uuid, lease_id_input uuid, error_input text default null)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if error_input is null then
    delete from public.account_auth_sync_jobs where user_id = user_id_input and revision = revision_input and lease_id = lease_id_input;
  else
    update public.account_auth_sync_jobs set lease_id = null, locked_until = null, last_error = left(error_input, 200),
      next_attempt_at = now() + make_interval(secs => least(3600, (30 * power(2, attempts - 1))::integer)), updated_at = now()
    where user_id = user_id_input and revision = revision_input and lease_id = lease_id_input;
  end if;
  if not found then
    -- An older external Auth call may have finished after the latest projection.
    -- Requeue authoritative state even if that newer job was already acknowledged.
    perform public.queue_account_auth_sync(user_id_input);
    return false;
  end if;
  return true;
end;
$$;

alter table public.employee_lifecycle_events
  add column command_payload jsonb,
  add column execution_applied_at timestamptz,
  add column execution_attempts integer not null default 0,
  add column execution_error text;
create unique index employee_lifecycle_one_open_command on public.employee_lifecycle_events(employee_id, event_type, effective_date)
where command_payload is not null and status in ('PENDING','PROCESSING');
-- Block direct edits that could silently change a scheduled command or its outcome.
revoke insert, update, delete on public.employee_lifecycle_events, public.employee_lifecycle_actions from anon, authenticated;

create function public.request_employee_lifecycle(employee_id_input uuid, payload_input jsonb, actor_id_input uuid, actor_email_input text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  employee_row public.employees;
  event_row public.employee_lifecycle_events;
  department_row public.departments;
  position_row public.positions;
  event_type_input text := payload_input->>'eventType';
  effective_date_input date := (payload_input->>'effectiveDate')::date;
  normalized jsonb := payload_input;
begin
  select * into employee_row from public.employees where id = employee_id_input for update;
  if not found then raise exception using errcode = 'P0002', message = 'EMPLOYEE_NOT_FOUND'; end if;
  if not exists (select 1 from app_private.resolve_permissions(actor_id_input) where permission_key = 'employee.manage' and effective_effect = 'allow') then
    raise exception using errcode = '42501', message = 'EMPLOYEE_PERMISSION_REQUIRED';
  end if;
  if event_type_input is null or event_type_input not in ('JOINER','MOVER','LEAVER') or effective_date_input is null or nullif(btrim(payload_input->>'reason'), '') is null then
    raise exception using errcode = '22023', message = 'EMPLOYEE_LIFECYCLE_INVALID';
  end if;
  if payload_input->>'managerEmployeeId' = employee_id_input::text then raise exception using errcode = '23514', message = 'EMPLOYEE_MANAGER_SELF_INVALID'; end if;
  if nullif(payload_input->>'managerEmployeeId', '') is not null and not exists (
    select 1 from public.employees where id = (payload_input->>'managerEmployeeId')::uuid and status = 'active'
  ) then raise exception using errcode = '23514', message = 'EMPLOYEE_MANAGER_INACTIVE'; end if;
  if payload_input->>'newDepartmentId' is not null or nullif(btrim(payload_input->>'newDepartment'), '') is not null then
    select * into department_row from public.departments where status = 'active' and (
      id = (payload_input->>'newDepartmentId')::uuid or (payload_input->>'newDepartmentId' is null and name_th = btrim(payload_input->>'newDepartment'))
    );
    if not found then raise exception using errcode = '23514', message = 'DEPARTMENT_NOT_FOUND'; end if;
    normalized := normalized || jsonb_build_object('newDepartmentId', department_row.id);
  end if;
  if payload_input->>'newPositionId' is not null or nullif(btrim(payload_input->>'newPosition'), '') is not null then
    select * into position_row from public.positions where status = 'active' and (
      id = (payload_input->>'newPositionId')::uuid or (payload_input->>'newPositionId' is null and name_th = btrim(payload_input->>'newPosition'))
    );
    if not found then raise exception using errcode = '23514', message = 'POSITION_NOT_FOUND'; end if;
    normalized := normalized || jsonb_build_object('newPositionId', position_row.id);
  end if;
  insert into public.employee_lifecycle_events(lifecycle_code, employee_id, employee_code, employee_name, employee_email, event_type,
    effective_date, new_department, new_position, reason, notes, requested_by_id, requested_by_email, created_by, updated_by, command_payload)
  values ('JML-' || upper(replace(gen_random_uuid()::text, '-', '')), employee_row.id, employee_row.employee_code,
    concat_ws(' ', employee_row.prefix_th, employee_row.first_name_th, employee_row.last_name_th), employee_row.email, event_type_input,
    effective_date_input, department_row.name_th, position_row.name_th, btrim(payload_input->>'reason'), payload_input->>'notes',
    actor_id_input, actor_email_input, actor_id_input, actor_id_input, normalized) returning * into event_row;
  insert into public.employee_lifecycle_actions(lifecycle_event_id, target_type)
  select event_row.id, target from unnest(array['user','access','asset','license','approval_group']) target;
  return to_jsonb(event_row);
end;
$$;

create function public.execute_employee_lifecycle(event_id_input uuid, retry_input boolean default false)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  event_row public.employee_lifecycle_events;
  employee_row public.employees;
  account_ids uuid[];
  accounts_count integer;
  assets_count integer;
  licenses_count integer;
  access_count integer;
  approval_count integer;
  failure_code text;
begin
  select * into event_row from public.employee_lifecycle_events where id = event_id_input for update;
  if not found or event_row.command_payload is null then raise exception using errcode = 'P0002', message = 'EMPLOYEE_LIFECYCLE_NOT_FOUND'; end if;
  if event_row.execution_applied_at is not null or event_row.status in ('COMPLETED','CANCELLED')
    or event_row.effective_date > (now() at time zone 'Asia/Bangkok')::date
    or (event_row.execution_attempts >= 3 and not retry_input) then
    return jsonb_build_object('event', to_jsonb(event_row), 'accountIds', '[]'::jsonb);
  end if;
  update public.employee_lifecycle_events set status = 'PROCESSING', execution_attempts = execution_attempts + 1, execution_error = null where id = event_id_input;
  begin
    select * into employee_row from public.employees where id = event_row.employee_id for update;
    select coalesce(array_agg(p.id), '{}'::uuid[]) into account_ids from public.profiles p where p.account_deleted_at is null
      and (p.employee_id = employee_row.id or (p.employee_id is null and p.employee_code = employee_row.employee_code));
    accounts_count := cardinality(account_ids);
    select count(*) into assets_count from public.employee_assignments where employee_id = employee_row.id and status in ('ครอบครอง','ส่งซ่อม');
    select count(*) into licenses_count from public.software_license_allocations where employee_id = employee_row.id and assignee_type = 'user' and status = 'assigned';
    select count(*) into access_count from public.user_access_registry where user_id = any(account_ids) and status = 'active';
    select count(*) into approval_count from public.approval_group_members where user_id = any(account_ids) and status = 'active';
    update public.employees set
      manager_employee_id = case when event_row.command_payload ? 'managerEmployeeId' then (event_row.command_payload->>'managerEmployeeId')::uuid else manager_employee_id end,
      department_id = case when event_row.event_type = 'MOVER' and event_row.command_payload ? 'newDepartmentId' then (event_row.command_payload->>'newDepartmentId')::uuid else department_id end,
      position_id = case when event_row.event_type = 'MOVER' and event_row.command_payload ? 'newPositionId' then (event_row.command_payload->>'newPositionId')::uuid else position_id end,
      status = case event_row.event_type when 'JOINER' then 'active' when 'LEAVER' then 'inactive' else status end,
      employment_status = case event_row.event_type when 'JOINER' then 'active' when 'LEAVER' then 'terminated' else employment_status end,
      start_date = case when event_row.event_type = 'JOINER' then event_row.effective_date else start_date end,
      end_date = case event_row.event_type when 'JOINER' then null when 'LEAVER' then event_row.effective_date else end_date end,
      updated_by = event_row.requested_by_id where id = employee_row.id;
    if event_row.event_type = 'JOINER' then
      update public.profiles set employee_id = employee_row.id, status = 'active', employment_status = 'active', updated_by = event_row.requested_by_id where id = any(account_ids);
    elsif event_row.event_type = 'LEAVER' and employee_row.status <> 'active' then
      perform public.bulk_return_employee_assets(employee_row.id, event_row.effective_date, null, event_row.reason);
    end if;
    update public.employee_lifecycle_actions set
      status = case when target_type = 'user' then
        case when exists (select 1 from public.account_auth_sync_jobs where user_id = any(account_ids)) then 'PENDING' when accounts_count = 0 then 'SKIPPED' else 'COMPLETED' end
        when event_row.event_type = 'LEAVER' then 'COMPLETED' else 'PENDING' end,
      affected_count = case target_type when 'user' then accounts_count when 'access' then access_count when 'asset' then assets_count when 'license' then licenses_count else approval_count end,
      detail = case when target_type = 'user' then jsonb_build_object('accountIds', to_jsonb(account_ids), 'message', 'ซิงก์สถานะบัญชีเข้าสู่ระบบ')
        when event_row.event_type = 'LEAVER' then jsonb_build_object('message', 'ดำเนินการในฐานข้อมูลเรียบร้อยแล้ว')
        else jsonb_build_object('message', 'รอดำเนินการและทบทวนในโมดูลที่เกี่ยวข้อง') end,
      error_message = null, started_at = now(), completed_at = case when target_type <> 'user' and event_row.event_type = 'LEAVER' then now() else null end
    where lifecycle_event_id = event_id_input;
    update public.employee_lifecycle_events set execution_applied_at = now(),
      status = case when exists (select 1 from public.employee_lifecycle_actions where lifecycle_event_id = event_id_input and status = 'PENDING') then 'PROCESSING' else 'COMPLETED' end,
      completed_at = case when event_row.event_type = 'LEAVER' and not exists (select 1 from public.account_auth_sync_jobs where user_id = any(account_ids)) then now() else null end
    where id = event_id_input;
    insert into public.audit_logs(actor_id, actor_email, action, module, target_table, target_id, detail, result)
    values (event_row.requested_by_id, event_row.requested_by_email, 'LIFECYCLE', 'employee', 'employee_lifecycle_events', event_id_input::text,
      jsonb_build_object('eventType', event_row.event_type, 'employeeId', employee_row.id, 'effectiveDate', event_row.effective_date), 'success');
  exception when others then
    failure_code := case when sqlerrm in ('LAST_SUPER_ADMIN','ACCOUNT_EMPLOYMENT_INACTIVE','EMPLOYEE_FUTURE_LEAVER_REQUIRES_LIFECYCLE') then sqlerrm else 'EMPLOYEE_LIFECYCLE_APPLY_FAILED' end;
    update public.employee_lifecycle_events set status = 'FAILED', execution_error = failure_code where id = event_id_input;
    update public.employee_lifecycle_actions set status = 'FAILED', error_message = failure_code, completed_at = now() where lifecycle_event_id = event_id_input;
  end;
  select * into event_row from public.employee_lifecycle_events where id = event_id_input;
  return jsonb_build_object('event', to_jsonb(event_row), 'accountIds', case when event_row.execution_applied_at is null then '[]'::jsonb else to_jsonb(account_ids) end);
end;
$$;

create function public.refresh_employee_lifecycle_auth()
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare action_row record;
begin
  for action_row in select a.id, a.lifecycle_event_id, a.detail from public.employee_lifecycle_actions a
    join public.employee_lifecycle_events e on e.id = a.lifecycle_event_id
    where e.execution_applied_at is not null and a.target_type = 'user' and a.status in ('PENDING','FAILED')
    and a.detail ? 'accountIds' order by e.updated_at limit 100
  loop
    if not exists (select 1 from public.account_auth_sync_jobs j where action_row.detail->'accountIds' @> to_jsonb(array[j.user_id])) then
      update public.employee_lifecycle_actions set status = 'COMPLETED', error_message = null, completed_at = now() where id = action_row.id;
    elsif exists (select 1 from public.account_auth_sync_jobs j where action_row.detail->'accountIds' @> to_jsonb(array[j.user_id]) and j.last_error is not null) then
      update public.employee_lifecycle_actions set status = 'FAILED', error_message = 'ACCOUNT_AUTH_SYNC_PENDING', completed_at = null where id = action_row.id;
    end if;
    update public.employee_lifecycle_events e set status = case
      when exists (select 1 from public.employee_lifecycle_actions a where a.lifecycle_event_id = e.id and a.status = 'FAILED') then 'FAILED'
      when exists (select 1 from public.employee_lifecycle_actions a where a.lifecycle_event_id = e.id and a.status = 'PENDING') then 'PROCESSING' else 'COMPLETED' end,
      completed_at = case when not exists (select 1 from public.employee_lifecycle_actions a where a.lifecycle_event_id = e.id and a.status in ('PENDING','FAILED')) then now() else null end
    where e.id = action_row.lifecycle_event_id;
  end loop;
end;
$$;

create function public.cancel_employee_lifecycle(event_id_input uuid, employee_id_input uuid, actor_id_input uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare event_row public.employee_lifecycle_events;
begin
  select * into event_row from public.employee_lifecycle_events where id = event_id_input and employee_id = employee_id_input for update;
  if not found or event_row.command_payload is null then raise exception using errcode = 'P0002', message = 'EMPLOYEE_LIFECYCLE_NOT_FOUND'; end if;
  if event_row.execution_applied_at is not null or event_row.status not in ('PENDING','FAILED') then
    raise exception using errcode = '23514', message = 'EMPLOYEE_LIFECYCLE_ALREADY_STARTED';
  end if;
  if not exists (select 1 from app_private.resolve_permissions(actor_id_input) where permission_key = 'employee.manage' and effective_effect = 'allow') then
    raise exception using errcode = '42501', message = 'EMPLOYEE_PERMISSION_REQUIRED';
  end if;
  update public.employee_lifecycle_events set status = 'CANCELLED', completed_at = now(), updated_by = actor_id_input where id = event_id_input;
  update public.employee_lifecycle_actions set status = 'SKIPPED', completed_at = now(), error_message = null,
    detail = jsonb_build_object('message', 'ยกเลิกก่อนเริ่มดำเนินการ') where lifecycle_event_id = event_id_input;
  insert into public.audit_logs(actor_id, action, module, target_table, target_id, detail, result)
  values (actor_id_input, 'CANCEL_LIFECYCLE', 'employee', 'employee_lifecycle_events', event_id_input::text,
    jsonb_build_object('employeeId', employee_id_input), 'success');
end;
$$;

-- Apply explicit grants after all functions have been declared.
revoke all on function public.queue_account_auth_sync(uuid), public.normalize_profile_employment_access(), public.project_account_status(),
  public.normalize_employee_terminal_status(), public.suspend_employee_accounts(), public.claim_account_auth_sync(uuid, integer),
  public.finish_account_auth_sync(uuid, uuid, uuid, text), public.request_employee_lifecycle(uuid, jsonb, uuid, text),
  public.execute_employee_lifecycle(uuid, boolean), public.refresh_employee_lifecycle_auth() from public, anon, authenticated;
revoke all on function public.cancel_employee_lifecycle(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.queue_account_auth_sync(uuid), public.claim_account_auth_sync(uuid, integer),
  public.finish_account_auth_sync(uuid, uuid, uuid, text), public.request_employee_lifecycle(uuid, jsonb, uuid, text),
  public.execute_employee_lifecycle(uuid, boolean), public.refresh_employee_lifecycle_auth() to service_role;
grant execute on function public.cancel_employee_lifecycle(uuid, uuid, uuid) to service_role;

-- The asset commands added after the original session-boundary migration must
-- enter the same explicit boundary before their existing permission checks.
do $$
declare signature text; definition text;
begin
  foreach signature in array array[
    'public.create_asset_loan(uuid,uuid,uuid,date,date,text,text,jsonb,integer,boolean,text,uuid,uuid,text)',
    'public.return_asset_loan(uuid,date,uuid,text,text,text,text,text)',
    'public.asset_register_command(uuid,text,jsonb)'
  ] loop
    select pg_get_functiondef(signature::regprocedure) into definition;
    if position('app_private.require_allowed_session()' in definition) = 0 then
      execute regexp_replace(definition, E'\\mbegin\\M', E'begin\n  perform app_private.require_allowed_session();', 'i');
    end if;
  end loop;
end;
$$;
