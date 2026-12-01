-- A revoked review must also cancel grants queued for future activation.
create or replace function public.decide_user_access_review(review_id_input uuid, target_user_id uuid, actor_id_input uuid, status_input text, note_input text)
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
    update public.user_access_registry set status = 'revoked', updated_by = actor_id_input where user_id = target_user_id and status in ('active','suspended','scheduled');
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
