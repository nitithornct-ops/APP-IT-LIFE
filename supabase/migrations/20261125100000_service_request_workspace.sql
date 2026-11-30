-- Preserve the form labels/types used when a request was submitted.
-- NULL identifies legacy requests whose historical definition is unavailable.
alter table public.service_requests
  add column form_schema_snapshot jsonb,
  add constraint service_requests_form_schema_snapshot_array
    check (form_schema_snapshot is null or jsonb_typeof(form_schema_snapshot) = 'array');

update public.service_requests r
set form_schema_snapshot = c.form_schema
from public.service_catalog c
where r.catalog_id = c.id and r.catalog_version = c.version;

create index service_requests_created_id_idx on public.service_requests (created_at desc, id desc);
create index service_requests_running_sla_idx on public.service_requests (due_at)
  where sla_paused_at is null and completed_at is null
    and status in ('รออนุมัติ', 'รอมอบหมาย', 'กำลังดำเนินการ', 'รอผู้ใช้งาน', 'รอผู้ให้บริการ');

-- Return distinct filter choices across the entire catalog, rather than the current page.
create function public.service_catalog_categories(available_only boolean default true)
returns table (category text)
language sql stable security invoker
set search_path = public
as $$
  select distinct c.category
  from public.service_catalog c
  where nullif(btrim(c.category), '') is not null
    and (
      (not available_only and (select public.has_permission('service_catalog.manage')))
      or (c.status = 'active' and c.effective_date <= (now() at time zone 'Asia/Bangkok')::date)
    )
  order by c.category;
$$;
revoke all on function public.service_catalog_categories(boolean) from public, anon;
grant execute on function public.service_catalog_categories(boolean) to authenticated, service_role;

-- Completed fulfillment must not generate overdue warnings while awaiting requester confirmation.
create or replace function public.dispatch_service_request_sla_escalations(p_now timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  warning_minutes integer := 60;
  escalate_on_breach boolean := true;
  candidate record;
  dispatch_id uuid;
  warning_count integer := 0;
  breach_count integer := 0;
  escalation_count integer := 0;
begin
  select greatest(5, least(1440, coalesce(nullif(value, '')::integer, 60)))
    into warning_minutes
  from public.system_settings
  where key = 'SLA_WARNING_MINUTES';
  warning_minutes := coalesce(warning_minutes, 60);

  select lower(coalesce(value, 'true')) = 'true'
    into escalate_on_breach
  from public.system_settings
  where key = 'SLA_ESCALATE_ON_BREACH';
  escalate_on_breach := coalesce(escalate_on_breach, true);

  for candidate in
    with milestones as (
      select request.id, request.service_code, request.service_name, request.summary,
        request.due_at, request.assignee_id, request.service_owner_id,
        case when p_now >= request.due_at then 'BREACHED' else 'WARNING' end as milestone
      from public.service_requests request
      where request.status in ('รออนุมัติ', 'รอมอบหมาย', 'กำลังดำเนินการ', 'รอผู้ใช้งาน', 'รอผู้ให้บริการ')
        and request.closed_at is null
        and request.completed_at is null
        and request.due_at is not null
        and request.sla_paused_at is null
        and request.due_at <= p_now + make_interval(mins => warning_minutes)
    ), recipients as (
      select milestone.*, milestone.assignee_id as recipient_id, 'assignee'::text as recipient_role
      from milestones as milestone
      where milestone.assignee_id is not null
      union all
      select milestone.*, milestone.service_owner_id, 'service_owner'::text
      from milestones as milestone
      where milestone.service_owner_id is not null
        and milestone.service_owner_id is distinct from milestone.assignee_id
      union all
      select milestone.*, admin_user.user_id, 'fallback_admin'::text
      from milestones as milestone
      cross join lateral (
        select distinct user_role.user_id
        from public.user_roles user_role
        join public.roles role on role.id = user_role.role_id and role.key = 'it_admin' and role.status = 'active'
        join public.profiles profile on profile.id = user_role.user_id and profile.status = 'active'
      ) admin_user
      where escalate_on_breach and milestone.milestone = 'BREACHED' and milestone.service_owner_id is null
    )
    select * from recipients
  loop
    dispatch_id := null;
    insert into public.service_request_sla_dispatches
      (request_id, milestone, due_at, recipient_id, recipient_role, dispatched_at, detail)
    values
      (candidate.id, candidate.milestone, candidate.due_at, candidate.recipient_id,
       candidate.recipient_role, p_now,
       jsonb_build_object('warningMinutes', warning_minutes, 'serviceCode', candidate.service_code))
    on conflict (request_id, milestone, recipient_id) do nothing
    returning id into dispatch_id;
    if dispatch_id is null then continue; end if;

    insert into public.notifications (recipient_id, type, title, body, link)
    values (
      candidate.recipient_id,
      case when candidate.milestone = 'BREACHED' then 'service_request_sla_breached' else 'service_request_sla_warning' end,
      case when candidate.milestone = 'BREACHED' then candidate.service_code || ' เกิน SLA แล้ว' else candidate.service_code || ' ใกล้ครบกำหนด SLA' end,
      candidate.summary, '/service-requests/' || candidate.id::text
    );
    if candidate.milestone = 'BREACHED' then
      breach_count := breach_count + 1;
      if candidate.recipient_role in ('service_owner', 'fallback_admin') then escalation_count := escalation_count + 1; end if;
    else
      warning_count := warning_count + 1;
    end if;
  end loop;
  return jsonb_build_object('warnings', warning_count, 'breaches', breach_count, 'escalations', escalation_count);
end;
$$;
revoke all on function public.dispatch_service_request_sla_escalations(timestamptz) from public, anon, authenticated;
grant execute on function public.dispatch_service_request_sla_escalations(timestamptz) to service_role;
