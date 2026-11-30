-- Snapshots belong to their creator and retain the source permissions used to
-- produce them. Each inner array contains alternative permissions for a source.
create function app_private.report_source_scope(report_key_input text)
returns jsonb language sql immutable set search_path = '' as $$
  select case report_key_input
    when 'service-desk' then '[["ticket.view"]]'::jsonb
    when 'requests-workflows' then '[["service_request.view"],["access_request.view"],["workflow.view"]]'::jsonb
    when 'assets-operations' then '[["asset.view"],["maintenance.view"],["inventory.view"],["license.view"]]'::jsonb
    when 'asset-custody' then '[["employee.manage","asset.view"]]'::jsonb
    when 'asset-verification' then '[["asset.view"]]'::jsonb
    when 'security-resilience' then '[["incident.view"],["vulnerability.view"],["backup.view"]]'::jsonb
    when 'governance-compliance' then '[["risk.view"],["compliance.view"],["audit_management.view"],["evidence.view"]]'::jsonb
    when 'executive-pack' then '[["ticket.view"],["service_request.view"],["access_request.view"],["workflow.view"],["asset.view"],["maintenance.view"],["inventory.view"],["license.view"],["employee.manage","asset.view"],["incident.view"],["vulnerability.view"],["backup.view"],["risk.view"],["compliance.view"],["audit_management.view"],["evidence.view"]]'::jsonb
    else null end;
$$;

create function app_private.report_scope_for_user(report_key_input text, actor_id_input uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(source.value), '[]'::jsonb)
  from jsonb_array_elements(app_private.report_source_scope(report_key_input)) source
  where exists (
    select 1 from jsonb_array_elements_text(source.value) permission
    join app_private.resolve_permissions(actor_id_input) effective on effective.permission_key = permission.value
    where effective.effective_effect = 'allow'
  );
$$;
revoke all on function app_private.report_scope_for_user(text, uuid) from public, anon, authenticated;

create function app_private.report_scope_is_allowed(scope_input jsonb)
returns boolean language plpgsql stable security invoker set search_path = '' as $$
declare source jsonb;
begin
  if scope_input is null or jsonb_typeof(scope_input) <> 'array' then return false; end if;
  for source in select value from jsonb_array_elements(scope_input) loop
    if jsonb_typeof(source) <> 'array' or jsonb_array_length(source) = 0 then return false; end if;
    if not exists (select 1 from jsonb_array_elements_text(source) p where public.has_permission(p.value)) then return false; end if;
  end loop;
  return true;
end;
$$;
revoke all on function app_private.report_source_scope(text), app_private.report_scope_is_allowed(jsonb) from public, anon, authenticated;
grant execute on function app_private.report_source_scope(text), app_private.report_scope_is_allowed(jsonb) to service_role;

create function public.report_snapshot_sources_allowed(report_key_input text, scope_input jsonb)
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  if not app_private.session_is_allowed() then return false; end if;
  perform app_private.require_allowed_session();
  return app_private.report_scope_is_allowed(coalesce(scope_input, app_private.report_source_scope(report_key_input)));
end;
$$;
revoke all on function public.report_snapshot_sources_allowed(text, jsonb) from public, anon;
grant execute on function public.report_snapshot_sources_allowed(text, jsonb) to authenticated;

alter table public.report_snapshots add column source_permissions jsonb
  check (source_permissions is null or jsonb_typeof(source_permissions) = 'array');
alter table public.report_schedules add column source_permissions jsonb not null default '[]'::jsonb
  check (jsonb_typeof(source_permissions) = 'array');
alter table public.report_schedules add column archived_at timestamptz;
revoke delete on public.report_schedules from authenticated;

-- Legacy snapshots lack a reliable source manifest. Keep their data intact and
-- conservatively require every potential source of that report until recreated.
drop policy report_snapshots_select_with_report on public.report_snapshots;
create policy report_snapshots_select_own_sources on public.report_snapshots for select to authenticated
using (created_by = auth.uid() and public.has_permission('report.view')
  and public.report_snapshot_sources_allowed(report_key, source_permissions));
create policy report_schedules_select_own_sources on public.report_schedules as restrictive for select to authenticated
using (created_by = auth.uid() and public.has_permission('report.view'));
-- A creator may stop a schedule after a source permission is withdrawn. Run
-- artifacts still require access to the immutable snapshot that produced them,
-- rather than the schedule's editable report key or current filters.
create policy report_schedule_runs_readable_snapshot on public.report_schedule_runs as restrictive for select to authenticated
using ((snapshot_id is null and artifact_drive_url is null)
  or exists (select 1 from public.report_snapshots snapshot where snapshot.id = snapshot_id));

update public.report_schedules
set source_permissions = app_private.report_scope_for_user(report_key, created_by);

create function app_private.guard_report_schedule_sources()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.archived_at is not null then new.enabled := false; end if;
  if current_setting('role', true) = 'authenticated' then
    if new.created_by is distinct from auth.uid() or not public.has_permission('report.view')
       or not public.has_permission('report.schedule')
       or (new.enabled and new.save_to_drive and not public.has_permission('report.export')) then
      raise exception using errcode = '42501', message = 'REPORT_SCHEDULE_PERMISSION_REQUIRED';
    end if;
    if tg_op = 'INSERT' or new.report_key is distinct from old.report_key then
      new.source_permissions := app_private.report_scope_for_user(new.report_key, auth.uid());
    else
      new.source_permissions := old.source_permissions;
    end if;
    if (tg_op = 'INSERT' or new.enabled) and (jsonb_array_length(new.source_permissions) = 0
       or not app_private.report_scope_is_allowed(new.source_permissions)) then
      raise exception using errcode = '42501', message = 'REPORT_SOURCE_PERMISSION_REQUIRED';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function app_private.guard_report_schedule_sources() from public, anon, authenticated;
create trigger guard_report_schedule_sources before insert or update on public.report_schedules
for each row execute function app_private.guard_report_schedule_sources();

-- Only the backend may establish a scheduled actor. SECURITY INVOKER is
-- intentional: PostgREST's authenticator may SET ROLE authenticated, so all
-- source reads then use the same RLS policies as an interactive request. No
-- service-role table read is used to assemble the scheduled dataset.
create function public.read_scheduled_report_source(
  actor_id_input uuid, source_input text default null,
  from_input timestamptz default null, to_input timestamptz default null,
  owner_ids_input uuid[] default null, start_input integer default 0, end_input integer default 499
)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  previous_role text := current_user;
  previous_claims text := current_setting('request.jwt.claims', true);
  previous_sub text := current_setting('request.jwt.claim.sub', true);
  previous_test_actor text := current_setting('app.current_user_id', true);
  permission_keys text[]; date_column text; owner_column text; current_state boolean;
  supplement text := '''{}''::jsonb'; owner_predicate text := 'true'; result jsonb;
begin
  if previous_role <> 'service_role' or actor_id_input is null
     or start_input < 0 or end_input < start_input or end_input - start_input >= 500 then
    raise exception using errcode = '42501', message = 'REPORT_SCHEDULE_READER_DENIED';
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', actor_id_input, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('request.jwt.claim.sub', actor_id_input::text, true);
  -- Used only by the local auth.uid() test stub; real Supabase reads signed-claim settings above.
  perform set_config('app.current_user_id', actor_id_input::text, true);
  perform set_config('role', 'authenticated', true);
  if not public.has_permission('report.view') or not public.has_permission('report.schedule') then
    raise exception using errcode = '42501', message = 'REPORT_SCHEDULE_ACTOR_INACTIVE_OR_REVOKED';
  end if;
  if source_input is null then
    select jsonb_build_object('permissions', coalesce(jsonb_agg(permission_key), '[]'::jsonb)) into result from public.my_permissions();
  else
    select permissions, date_key, owner_key, is_current into permission_keys, date_column, owner_column, current_state
    from (values
      ('tickets', array['ticket.view'], 'created_at', 'assignee_id', false),
      ('service_requests', array['service_request.view'], 'created_at', 'assignee_id', false),
      ('access_requests', array['access_request.view'], 'created_at', 'it_handler_id', false),
      ('workflow_instances', array['workflow.view'], 'created_at', 'requester_id', false),
      ('assets', array['asset.view'], 'created_at', 'owner_employee_id', true),
      ('maintenance_plans', array['maintenance.view'], 'created_at', 'technician_id', true),
      ('inventory_items', array['inventory.view'], 'created_at', null, true),
      ('software_licenses', array['license.view'], 'created_at', null, true),
      ('employee_assignments', array['employee.manage','asset.view'], 'created_at', 'employee_id', true),
      ('asset_verifications', array['asset.view'], 'scanned_at', 'actual_custodian_employee_id', false),
      ('incidents', array['incident.view'], 'created_at', 'assignee_id', false),
      ('vulnerability_findings', array['vulnerability.view'], 'created_at', 'owner_id', false),
      ('backup_logs', array['backup.view'], 'created_at', 'operator_id', false),
      ('recovery_tests', array['backup.view'], 'created_at', 'tester_id', false),
      ('governance_risks', array['risk.view'], 'created_at', null, true),
      ('compliance_obligations', array['compliance.view'], 'created_at', null, true),
      ('audit_findings', array['audit_management.view'], 'created_at', null, true),
      ('governance_evidence_items', array['evidence.view'], 'created_at', null, true)
    ) sources(table_key, permissions, date_key, owner_key, is_current) where table_key = source_input;
    if permission_keys is null or not exists (select 1 from unnest(permission_keys) p where public.has_permission(p)) then
      raise exception using errcode = '42501', message = 'REPORT_SOURCE_PERMISSION_REQUIRED';
    end if;
    if owner_column is not null then owner_predicate := format('($3 is null or r.%I = any($3))', owner_column);
    elsif owner_ids_input is not null then owner_predicate := 'false'; end if;
    if current_state then from_input := null; to_input := null; end if;
    case source_input
      when 'tickets' then supplement := 'jsonb_build_object(''ticket_categories'', (select jsonb_build_object(''name'', c.name) from public.ticket_categories c where c.id = p.category_id))';
      when 'access_requests' then supplement := 'jsonb_build_object(''access_control_item'', (select jsonb_build_object(''kind'', c.kind, ''name'', c.name) from public.access_control_items c where c.id = p.access_item_id))';
      when 'employee_assignments' then supplement := 'jsonb_build_object(''asset'', (select jsonb_build_object(''asset_code'', a.asset_code) from public.assets a where a.id = p.asset_id))';
      when 'asset_verifications' then supplement := 'jsonb_build_object(''asset'', (select jsonb_build_object(''asset_code'', a.asset_code, ''name'', a.name) from public.assets a where a.id = p.asset_id), ''campaign'', (select jsonb_build_object(''campaign_code'', c.campaign_code, ''name'', c.name) from public.asset_verification_campaigns c where c.id = p.campaign_id))';
      else null;
    end case;
    execute format($query$
      with eligible as materialized (
        select r.* from public.%1$I r where ($1 is null or r.%2$I >= $1) and ($2 is null or r.%2$I < $2) and %3$s
      ), page as (select * from eligible order by %2$I desc, id desc offset $4 limit $5)
      select jsonb_build_object('data', coalesce((select jsonb_agg(to_jsonb(p) || %4$s order by p.%2$I desc, p.id desc) from page p), '[]'::jsonb),
        'count', (select count(*) from eligible),
        'lastUpdatedAt', (select max(to_jsonb(r)->> 'updated_at') from public.%1$I r))
    $query$, source_input, date_column, owner_predicate, supplement)
    into result using from_input, to_input, owner_ids_input, start_input, end_input - start_input + 1;
  end if;
  perform set_config('role', previous_role, true);
  perform set_config('request.jwt.claims', coalesce(previous_claims, ''), true);
  perform set_config('request.jwt.claim.sub', coalesce(previous_sub, ''), true);
  perform set_config('app.current_user_id', coalesce(previous_test_actor, ''), true);
  return result;
exception when others then
  perform set_config('role', previous_role, true);
  perform set_config('request.jwt.claims', coalesce(previous_claims, ''), true);
  perform set_config('request.jwt.claim.sub', coalesce(previous_sub, ''), true);
  perform set_config('app.current_user_id', coalesce(previous_test_actor, ''), true);
  raise;
end;
$$;
revoke all on function public.read_scheduled_report_source(uuid, text, timestamptz, timestamptz, uuid[], integer, integer) from public, anon, authenticated;
grant execute on function public.read_scheduled_report_source(uuid, text, timestamptz, timestamptz, uuid[], integer, integer) to service_role;

-- Recheck at the durable boundaries too: an old Worker must not save an
-- unscoped dataset during rollout, or upload after the owner's access changes.
create function app_private.scheduled_report_actor_allowed(actor_id_input uuid, scope_input jsonb, require_export_input boolean)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare permitted text[]; source jsonb;
begin
  if not exists (select 1 from public.profiles p where p.id = actor_id_input and p.status = 'active' and p.account_deleted_at is null
    and p.employment_status not in ('terminated','retired') and not exists (
      select 1 from public.employees e where e.id = p.employee_id and (e.status <> 'active' or e.employment_status in ('terminated','retired'))
    )) then return false; end if;
  select coalesce(array_agg(permission_key), '{}'::text[]) into permitted from app_private.resolve_permissions(actor_id_input) where effective_effect = 'allow';
  if not ('report.view' = any(permitted) and 'report.schedule' = any(permitted))
     or (require_export_input and not 'report.export' = any(permitted)) then return false; end if;
  if scope_input is null or jsonb_typeof(scope_input) <> 'array' or jsonb_array_length(scope_input) = 0 then return false; end if;
  for source in select value from jsonb_array_elements(scope_input) loop
    if jsonb_typeof(source) <> 'array' or jsonb_array_length(source) = 0 then return false; end if;
    if not exists (select 1 from jsonb_array_elements_text(source) p where p.value = any(permitted)) then return false; end if;
  end loop;
  return true;
end;
$$;
revoke all on function app_private.scheduled_report_actor_allowed(uuid, jsonb, boolean) from public, anon, authenticated;

create or replace function public.persist_scheduled_report_snapshot(run_id_input uuid, claim_token_input uuid, snapshot_input jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare run_row public.report_schedule_runs%rowtype; schedule_row public.report_schedules;
  saved_row public.report_snapshots; snapshot_id_result uuid; manifest jsonb;
begin
  select * into run_row from public.report_schedule_runs where id = run_id_input for update;
  if not found or run_row.status <> 'running' or run_row.claim_token is distinct from claim_token_input
     or run_row.lease_until is null or run_row.lease_until <= now()
     or coalesce(run_row.recovery_phase not in ('preparing', 'snapshot_ready'), true) then
    raise exception 'REPORT_SCHEDULE_LEASE_LOST';
  end if;
  select * into schedule_row from public.report_schedules where id = run_row.schedule_id;
  if run_row.snapshot_id is not null then
    select * into saved_row from public.report_snapshots where id = run_row.snapshot_id;
    if saved_row.created_by is distinct from schedule_row.created_by or not app_private.scheduled_report_actor_allowed(schedule_row.created_by,
      coalesce(saved_row.source_permissions, app_private.report_source_scope(saved_row.report_key)), false) then
      raise exception using errcode = '42501', message = 'REPORT_SCHEDULE_ACTOR_INACTIVE_OR_REVOKED';
    end if;
    return run_row.snapshot_id;
  end if;
  manifest := snapshot_input->'source_permissions';
  if manifest is null or jsonb_typeof(manifest) <> 'array' or jsonb_array_length(manifest) = 0 then
    raise exception using errcode = '42501', message = 'REPORT_SCHEDULE_SOURCE_MANIFEST_REQUIRED';
  end if;
  if nullif(snapshot_input->>'created_by','')::uuid is distinct from schedule_row.created_by
     or snapshot_input->>'report_key' is distinct from schedule_row.report_key
     or not app_private.scheduled_report_actor_allowed(schedule_row.created_by, manifest, false) then
    raise exception using errcode = '42501', message = 'REPORT_SCHEDULE_ACTOR_INACTIVE_OR_REVOKED';
  end if;
  insert into public.report_snapshots(report_key, snapshot_kind, title, period_start, period_end, filters, dataset, generated_at, created_by, source_permissions)
  values (snapshot_input->>'report_key', snapshot_input->>'snapshot_kind', snapshot_input->>'title',
    nullif(snapshot_input->>'period_start','')::date, nullif(snapshot_input->>'period_end','')::date,
    snapshot_input->'filters', snapshot_input->'dataset', (snapshot_input->>'generated_at')::timestamptz,
    nullif(snapshot_input->>'created_by','')::uuid, snapshot_input->'source_permissions') returning id into snapshot_id_result;
  update public.report_schedule_runs set snapshot_id = snapshot_id_result, recovery_phase = 'snapshot_ready' where id = run_id_input;
  return snapshot_id_result;
end;
$$;

create or replace function public.begin_scheduled_report_upload(run_id_input uuid, claim_token_input uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare run_row public.report_schedule_runs; schedule_row public.report_schedules; snapshot_row public.report_snapshots;
begin
  select * into run_row from public.report_schedule_runs where id = run_id_input and status = 'running' and claim_token = claim_token_input
    and lease_until > now() and recovery_phase = 'snapshot_ready' and snapshot_id is not null for update;
  if not found then return false; end if;
  select * into schedule_row from public.report_schedules where id = run_row.schedule_id;
  select * into snapshot_row from public.report_snapshots where id = run_row.snapshot_id;
  if snapshot_row.created_by is distinct from schedule_row.created_by or not app_private.scheduled_report_actor_allowed(schedule_row.created_by,
    coalesce(snapshot_row.source_permissions, app_private.report_source_scope(snapshot_row.report_key)), true) then return false; end if;
  update public.report_schedule_runs set recovery_phase = 'uploading' where id = run_id_input;
  return true;
end;
$$;

notify pgrst, 'reload schema';
