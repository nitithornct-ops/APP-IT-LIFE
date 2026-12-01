-- All interactive role edits go through versioned, approval-aware commands.
-- Keep reads and user-role assignment permissions unchanged.
revoke insert, update, delete on public.roles, public.role_permissions, public.permissions from anon, authenticated;

create or replace function public.set_role_permissions_with_version(
  role_id_input uuid, permissions_input jsonb, actor_id_input uuid,
  change_summary_input text default null
)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  role_row public.roles;
  normalized jsonb;
begin
  select * into role_row from public.roles where id = role_id_input for update;
  if not found then raise exception using errcode = 'P0002', message = 'ROLE_NOT_FOUND'; end if;
  if role_row.is_system then raise exception using errcode = '23514', message = 'SYSTEM_ROLE_LOCKED'; end if;
  if jsonb_typeof(permissions_input) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'ROLE_PERMISSIONS_INVALID';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('permission_id', coalesce(x.permission_id, x."permissionId"), 'effect', x.effect)), '[]'::jsonb)
  into normalized from jsonb_to_recordset(permissions_input) x(permission_id uuid, "permissionId" uuid, effect text);
  if exists (
    select 1 from jsonb_to_recordset(normalized) x(permission_id uuid, effect text)
    left join public.permissions p on p.id = x.permission_id
    where p.id is null or p.status <> 'active' or x.effect is null or x.effect not in ('allow', 'deny')
  ) or (select count(*) <> count(distinct x.permission_id) from jsonb_to_recordset(normalized) x(permission_id uuid)) then
    raise exception using errcode = '22023', message = 'ROLE_PERMISSIONS_INVALID';
  end if;
  if exists (
    select 1 from (
      select permission_id, effect from public.role_permissions where role_id = role_id_input
    ) old_grants full join jsonb_to_recordset(normalized) proposed(permission_id uuid, effect text) using (permission_id)
    join public.permissions p on p.id = coalesce(old_grants.permission_id, proposed.permission_id)
    where p.is_privileged and old_grants.effect is distinct from proposed.effect
  ) then
    raise exception using errcode = '23514', message = 'ROLE_PERMISSION_APPROVAL_REQUIRED';
  end if;
  delete from public.role_permissions where role_id = role_id_input;
  insert into public.role_permissions(role_id, permission_id, effect, created_by, updated_by)
  select role_id_input, x.permission_id, x.effect, actor_id_input, actor_id_input
  from jsonb_to_recordset(normalized) x(permission_id uuid, effect text);
  update public.roles set version = version + 1, updated_by = actor_id_input where id = role_id_input returning * into role_row;
  insert into public.role_versions(role_id, version_number, snapshot, change_type, change_summary, created_by)
  values (role_id_input, role_row.version, public.build_role_snapshot(role_id_input), 'PERMISSIONS', coalesce(change_summary_input, 'แก้ไข Permission Matrix'), actor_id_input);
  return jsonb_build_object('saved', true, 'version', role_row.version);
end;
$$;

-- Cloning must not be an alternate way to introduce an unapproved sensitive grant.
-- Copy general permissions; the new role's sensitive permissions use the normal queue.
create or replace function public.clone_role_with_version(
  source_role_id_input uuid, key_input text, name_th_input text, name_en_input text,
  description_input text, scope_input text, owner_id_input uuid,
  review_frequency_input text, sensitive_role_input boolean, actor_id_input uuid
)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  source_role public.roles;
  role_row public.roles;
  omitted_count integer;
begin
  select * into source_role from public.roles where id = source_role_id_input for share;
  if not found then raise exception using errcode = 'P0002', message = 'ROLE_NOT_FOUND'; end if;
  if owner_id_input is not null and not exists (select 1 from public.profiles where id = owner_id_input and status = 'active') then
    raise exception using errcode = '23514', message = 'ROLE_OWNER_INACTIVE';
  end if;
  insert into public.roles(key, name_th, name_en, description, is_system, status, owner_id, scope, review_frequency, sensitive_role, version, created_by, updated_by)
  values (btrim(key_input), btrim(name_th_input), nullif(btrim(name_en_input), ''), nullif(btrim(description_input), ''), false, 'active', owner_id_input,
    nullif(btrim(scope_input), ''), review_frequency_input, sensitive_role_input, 1, actor_id_input, actor_id_input) returning * into role_row;
  select count(*) into omitted_count from public.role_permissions rp join public.permissions p on p.id = rp.permission_id
  where rp.role_id = source_role.id and p.is_privileged;
  insert into public.role_permissions(role_id, permission_id, effect, notes, created_by, updated_by)
  select role_row.id, rp.permission_id, rp.effect, rp.notes, actor_id_input, actor_id_input
  from public.role_permissions rp join public.permissions p on p.id = rp.permission_id
  where rp.role_id = source_role.id and not p.is_privileged and p.status = 'active';
  insert into public.role_versions(role_id, version_number, snapshot, change_type, change_summary, created_by)
  values (role_row.id, 1, public.build_role_snapshot(role_row.id), 'CLONE', 'สร้างจากบทบาท ' || source_role.name_th || '; สิทธิ์ระดับสูงต้องขออนุมัติแยก', actor_id_input);
  return to_jsonb(role_row) || jsonb_build_object('omittedPrivilegedCount', omitted_count);
end;
$$;

-- Validate the complete proposed matrix and derive the review summary in the DB.
create function public.request_role_permission_change(
  role_id_input uuid, base_version_input integer, permissions_input jsonb,
  changes_input jsonb, actor_id_input uuid, approver_id_input uuid, reason_input text
)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  role_row public.roles;
  normalized jsonb;
  canonical_changes jsonb;
  request_row public.role_permission_change_requests;
begin
  select * into role_row from public.roles where id = role_id_input for update;
  if not found then raise exception using errcode = 'P0002', message = 'ROLE_NOT_FOUND'; end if;
  if role_row.is_system then raise exception using errcode = '23514', message = 'SYSTEM_ROLE_LOCKED'; end if;
  if role_row.version <> base_version_input then raise exception using errcode = '40001', message = 'ROLE_PERMISSION_REQUEST_STALE'; end if;
  if actor_id_input = approver_id_input then raise exception using errcode = '23514', message = 'ROLE_PERMISSION_SELF_APPROVAL_FORBIDDEN'; end if;
  if not exists (select 1 from public.profiles where id = approver_id_input and status = 'active') or not exists (
    select 1 from app_private.resolve_permissions(approver_id_input) where permission_key = 'role.manage' and effective_effect = 'allow'
  ) then raise exception using errcode = '23514', message = 'ROLE_PERMISSION_APPROVER_NOT_ELIGIBLE'; end if;
  if nullif(btrim(reason_input), '') is null or length(reason_input) > 1500 or jsonb_typeof(permissions_input) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'ROLE_PERMISSIONS_INVALID';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('permission_id', coalesce(x.permission_id, x."permissionId"), 'effect', x.effect)), '[]'::jsonb)
  into normalized from jsonb_to_recordset(permissions_input) x(permission_id uuid, "permissionId" uuid, effect text);
  if exists (
    select 1 from jsonb_to_recordset(normalized) x(permission_id uuid, effect text) left join public.permissions p on p.id = x.permission_id
    where p.id is null or p.status <> 'active' or x.effect is null or x.effect not in ('allow', 'deny')
  ) or (select count(*) <> count(distinct x.permission_id) from jsonb_to_recordset(normalized) x(permission_id uuid)) then
    raise exception using errcode = '22023', message = 'ROLE_PERMISSIONS_INVALID';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'permission_id', p.id, 'permission_key', p.key, 'from', coalesce(old_grants.effect, 'none'),
    'to', coalesce(proposed.effect, 'none'), 'is_privileged', p.is_privileged) order by p.key), '[]'::jsonb)
  into canonical_changes
  from (select permission_id, effect from public.role_permissions where role_id = role_id_input) old_grants
  full join jsonb_to_recordset(normalized) proposed(permission_id uuid, effect text) using (permission_id)
  join public.permissions p on p.id = coalesce(old_grants.permission_id, proposed.permission_id)
  where old_grants.effect is distinct from proposed.effect;
  if not exists (select 1 from jsonb_array_elements(canonical_changes) x where (x->>'is_privileged')::boolean) then
    raise exception using errcode = '23514', message = 'ROLE_PERMISSION_APPROVAL_NOT_REQUIRED';
  end if;
  if jsonb_typeof(changes_input) is distinct from 'array' or jsonb_array_length(changes_input) <> jsonb_array_length(canonical_changes)
     or exists (select 1 from jsonb_array_elements(canonical_changes) x where not changes_input @> jsonb_build_array(x)) then
    raise exception using errcode = '40001', message = 'ROLE_PERMISSION_REQUEST_CHANGES_INVALID';
  end if;
  insert into public.role_permission_change_requests(role_id, base_version, requested_by, approver_id, proposed_permissions, changes, reason)
  values (role_id_input, base_version_input, actor_id_input, approver_id_input, normalized, canonical_changes, btrim(reason_input)) returning * into request_row;
  return to_jsonb(request_row);
end;
$$;
revoke all on function public.request_role_permission_change(uuid, integer, jsonb, jsonb, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.request_role_permission_change(uuid, integer, jsonb, jsonb, uuid, uuid, text) to service_role;

-- The original implementation still performs the locked, atomic apply. Keep it
-- private and recheck the approver's current eligibility at the public boundary.
alter function public.decide_role_permission_change_request(uuid, uuid, text, text) set schema app_private;
revoke all on function app_private.decide_role_permission_change_request(uuid, uuid, text, text) from public, anon, authenticated, service_role;
create function public.decide_role_permission_change_request(request_id_input uuid, actor_id_input uuid, decision_input text, comment_input text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from app_private.resolve_permissions(actor_id_input) where permission_key = 'role.manage' and effective_effect = 'allow') then
    raise exception using errcode = '42501', message = 'ROLE_PERMISSION_APPROVER_NOT_ELIGIBLE';
  end if;
  return app_private.decide_role_permission_change_request(request_id_input, actor_id_input, decision_input, comment_input);
end;
$$;
revoke all on function public.decide_role_permission_change_request(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.decide_role_permission_change_request(uuid, uuid, text, text) to service_role;

-- Serialize every operation that can remove an active super administrator.
create function public.assert_active_super_admin_remains(target_user_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform pg_advisory_xact_lock(174944, 1);
  if exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id where ur.user_id = target_user_id and r.key = 'super_admin')
     and not exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id join public.profiles p on p.id = ur.user_id
       where ur.user_id <> target_user_id and r.key = 'super_admin' and r.status = 'active' and p.status = 'active' and p.account_deleted_at is null
         and p.employment_status not in ('terminated','retired')
         and not exists (select 1 from public.employees e where e.id = p.employee_id and (e.status <> 'active' or e.employment_status in ('terminated','retired')))) then
    raise exception using errcode = '23514', message = 'LAST_SUPER_ADMIN';
  end if;
end;
$$;
revoke all on function public.assert_active_super_admin_remains(uuid) from public, anon, authenticated;
grant execute on function public.assert_active_super_admin_remains(uuid) to service_role;

create function public.guard_active_super_admin_profile()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if (old.status = 'active' and new.status <> 'active')
     or (old.employment_status not in ('terminated','retired') and new.employment_status in ('terminated','retired')) then
    perform public.assert_active_super_admin_remains(old.id);
  end if;
  return new;
end;
$$;
create trigger guard_active_super_admin_profile before update of status, employment_status, employee_id on public.profiles
for each row execute function public.guard_active_super_admin_profile();
revoke all on function public.guard_active_super_admin_profile() from public, anon, authenticated;

create or replace function public.prevent_last_super_admin_removal()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from public.roles where id = old.role_id and key = 'super_admin') then
      perform public.assert_active_super_admin_remains(old.user_id);
    end if;
    return old;
  end if;
  if (new.role_id is distinct from old.role_id or new.user_id is distinct from old.user_id)
     and exists (select 1 from public.roles where id = old.role_id and key = 'super_admin') then
    perform public.assert_active_super_admin_remains(old.user_id);
  end if;
  return new;
end;
$$;
drop trigger trg_prevent_last_super_admin_removal on public.user_roles;
create trigger trg_prevent_last_super_admin_removal before delete or update on public.user_roles
for each row execute function public.prevent_last_super_admin_removal();

-- A decision and the actual revocations commit together. No client may bypass SoD,
-- change the snapshot, or overwrite an already decided review directly.
revoke insert, update, delete on public.user_access_reviews from anon, authenticated;
create function public.create_user_access_review(target_user_id uuid, reviewer_id_input uuid, due_at_input timestamptz, actor_id_input uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare result public.user_access_reviews;
begin
  if reviewer_id_input in (target_user_id, actor_id_input) then raise exception using errcode = '23514', message = 'USER_ACCESS_REVIEW_SELF_REVIEW_FORBIDDEN'; end if;
  if not exists (select 1 from public.profiles where id = target_user_id and account_deleted_at is null) then
    raise exception using errcode = 'P0002', message = 'USER_NOT_FOUND';
  end if;
  if reviewer_id_input is not null and not exists (
    select 1 from app_private.resolve_permissions(reviewer_id_input) where permission_key = 'role.manage' and effective_effect = 'allow'
  ) then raise exception using errcode = '23514', message = 'USER_ACCESS_REVIEW_REVIEWER_INVALID'; end if;
  insert into public.user_access_reviews(user_id, reviewer_id, due_at, snapshot, requested_by)
  select target_user_id, reviewer_id_input, coalesce(due_at_input, now() + interval '90 days'),
    coalesce(jsonb_agg(to_jsonb(ep)), '[]'::jsonb), actor_id_input
  from app_private.resolve_permissions(target_user_id) ep returning * into result;
  return to_jsonb(result);
end;
$$;

create function public.decide_user_access_review(review_id_input uuid, target_user_id uuid, actor_id_input uuid, status_input text, note_input text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  review_row public.user_access_reviews;
  role_count integer := 0;
  group_count integer := 0;
  override_count integer := 0;
  registry_count integer := 0;
begin
  perform 1 from public.profiles where id = target_user_id for update;
  select * into review_row from public.user_access_reviews where id = review_id_input and user_id = target_user_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'USER_ACCESS_REVIEW_NOT_FOUND'; end if;
  if status_input not in ('approved','revoked','exception') then raise exception using errcode = '22023', message = 'USER_ACCESS_REVIEW_DECISION_INVALID'; end if;
  if review_row.user_id = actor_id_input or review_row.requested_by = actor_id_input
     or (review_row.reviewer_id is not null and review_row.reviewer_id <> actor_id_input) then
    raise exception using errcode = '42501', message = 'USER_ACCESS_REVIEW_SELF_REVIEW_FORBIDDEN';
  end if;
  if review_row.status <> 'pending' then raise exception using errcode = '23514', message = 'USER_ACCESS_REVIEW_ALREADY_DECIDED'; end if;
  if not exists (select 1 from app_private.resolve_permissions(actor_id_input) where permission_key = 'role.manage' and effective_effect = 'allow') then
    raise exception using errcode = '42501', message = 'USER_ACCESS_REVIEW_PERMISSION_REQUIRED';
  end if;
  if status_input = 'revoked' then
    perform public.assert_active_super_admin_remains(target_user_id);
    delete from public.user_roles where user_id = target_user_id;
    get diagnostics role_count = row_count;
    update public.access_group_members set status = 'inactive', updated_by = actor_id_input where user_id = target_user_id and status = 'active';
    get diagnostics group_count = row_count;
    update public.user_permission_overrides set status = 'inactive', updated_by = actor_id_input where user_id = target_user_id and effect = 'allow' and status = 'active';
    get diagnostics override_count = row_count;
    update public.user_access_registry set status = 'revoked', updated_by = actor_id_input where user_id = target_user_id and status in ('active','suspended');
    get diagnostics registry_count = row_count;
    if exists (select 1 from app_private.resolve_permissions(target_user_id) where effective_effect = 'allow') then
      raise exception using errcode = '23514', message = 'USER_ACCESS_REVIEW_REVOKE_INCOMPLETE';
    end if;
  end if;
  update public.user_access_reviews set status = status_input, decision_note = nullif(btrim(note_input), ''), decided_at = now(),
    reviewer_id = coalesce(reviewer_id, actor_id_input) where id = review_id_input returning * into review_row;
  insert into public.audit_logs(actor_id, action, module, target_table, target_id, detail, result)
  values (actor_id_input, 'DECIDE_ACCESS_REVIEW', 'user_access_review', 'user_access_reviews', review_id_input::text,
    jsonb_build_object('userId', target_user_id, 'status', status_input, 'rolesRemoved', role_count, 'groupsDisabled', group_count, 'overridesDisabled', override_count, 'registryRevoked', registry_count), 'success');
  return to_jsonb(review_row) || jsonb_build_object('revocation', jsonb_build_object('rolesRemoved', role_count, 'groupsDisabled', group_count, 'overridesDisabled', override_count, 'registryRevoked', registry_count));
end;
$$;
revoke all on function public.create_user_access_review(uuid, uuid, timestamptz, uuid) from public, anon, authenticated;
revoke all on function public.decide_user_access_review(uuid, uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.create_user_access_review(uuid, uuid, timestamptz, uuid) to service_role;
grant execute on function public.decide_user_access_review(uuid, uuid, uuid, text, text) to service_role;

-- Serialize grants to the same account with review revocation. A concurrent
-- assignment must finish before the review or start after its committed result.
create function public.lock_account_permission_sources()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare target_ids uuid[];
begin
  if tg_op = 'INSERT' then target_ids := array[new.user_id];
  elsif tg_op = 'DELETE' then target_ids := array[old.user_id];
  else target_ids := array[old.user_id, new.user_id]; end if;
  perform 1 from public.profiles where id = any(target_ids) order by id for update;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
create trigger lock_account_permission_sources before insert or update or delete on public.user_roles
for each row execute function public.lock_account_permission_sources();
create trigger lock_account_permission_sources before insert or update or delete on public.access_group_members
for each row execute function public.lock_account_permission_sources();
create trigger lock_account_permission_sources before insert or update or delete on public.user_permission_overrides
for each row execute function public.lock_account_permission_sources();
revoke all on function public.lock_account_permission_sources() from public, anon, authenticated;
