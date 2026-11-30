-- Apply before the API that uses these read RPCs. No existing rows are changed.
-- Ownership is evaluated in PostgreSQL, before count/order/pagination, instead
-- of passing a truncated list of assignment owners back through PostgREST.
create or replace function public.employee_register_rows(p_filters jsonb default '{}'::jsonb)
returns setof public.employees
language sql stable security invoker set search_path = public
as $$
  select e.*
  from public.employees e
  where (select public.has_permission('employee.manage'))
    and (nullif(p_filters->>'status', '') is null or e.status = p_filters->>'status')
    and (nullif(p_filters->>'departmentId', '') is null or e.department_id = (p_filters->>'departmentId')::uuid)
    and (nullif(p_filters->>'search', '') is null
      or e.employee_code ilike '%' || (p_filters->>'search') || '%'
      or e.first_name_th ilike '%' || (p_filters->>'search') || '%'
      or e.last_name_th ilike '%' || (p_filters->>'search') || '%'
      or e.nickname ilike '%' || (p_filters->>'search') || '%'
      or e.email ilike '%' || (p_filters->>'search') || '%')
    and (nullif(p_filters->>'ownership', '') is null
      or (p_filters->>'ownership' = 'with' and exists (
        select 1 from public.employee_assignments a
        where a.employee_id = e.id and a.status in ('ครอบครอง', 'ส่งซ่อม')
      ))
      or (p_filters->>'ownership' = 'without' and not exists (
        select 1 from public.employee_assignments a
        where a.employee_id = e.id and a.status in ('ครอบครอง', 'ส่งซ่อม')
      )));
$$;

-- One JSON result is not subject to the API's row cap. All fields use the same
-- statement snapshot. The existing personnel API permits employee.manage to
-- read lifecycle history, while the event table's RLS requires operations.view.
-- Expose only aggregates here after has_permission's active/MFA session check;
-- do not broaden direct access to that table or accept a caller-supplied actor.
-- A lifecycle read error fails the request; it must never be reported as zero.
create or replace function public.employee_register_overview()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  perform app_private.require_allowed_session();
  if not public.has_permission('employee.manage') then
    raise exception using errcode = '42501', message = 'EMPLOYEE_REGISTER_PERMISSION_REQUIRED';
  end if;
  return (
    with assignments as materialized (
      select employee_id, count(*) as item_count
      from public.employee_assignments
      where status in ('ครอบครอง', 'ส่งซ่อม')
      group by employee_id
    )
    select jsonb_build_object(
      'total', (select count(*) from public.employees),
      'active', (select count(*) from public.employees where status = 'active'),
      'employeesWithAssignments', count(*),
      'assignmentTotal', coalesce(sum(item_count), 0),
      'assignmentCounts', coalesce(jsonb_object_agg(employee_id, item_count), '{}'::jsonb),
      'pendingLifecycle', (select count(*) from public.employee_lifecycle_events where status in ('PENDING', 'PROCESSING'))
    ) from assignments
  );
end;
$$;

revoke all on function public.employee_register_rows(jsonb), public.employee_register_overview() from public, anon;
grant execute on function public.employee_register_rows(jsonb), public.employee_register_overview() to authenticated;
