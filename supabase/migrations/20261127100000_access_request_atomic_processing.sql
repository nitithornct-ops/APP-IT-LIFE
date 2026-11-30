-- Fulfillment, the registry and audit must commit together. The row lock also
-- makes an identical retry safe after a response is lost.
create or replace function public.process_access_request_atomic(
  access_request_id_input uuid,
  success_input boolean,
  comment_input text default null,
  evidence_input text default null,
  request_id_input text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  current_request public.access_requests%rowtype;
  updated_request public.access_requests%rowtype;
  subject_id uuid;
  approved_by_id uuid;
  action_time timestamptz := now();
  review_time timestamptz;
  action_comment text := nullif(btrim(comment_input), '');
  action_evidence text := nullif(btrim(evidence_input), '');
begin
  perform app_private.require_allowed_session();
  if actor_id is null or public.has_permission('access_request.process') is distinct from true then
    raise exception using errcode = '42501', message = 'ACCESS_REQUEST_PROCESS_DENIED';
  end if;
  if success_input is null or length(action_comment) > 500 or length(action_evidence) > 1000
     or (success_input and action_evidence is null) then
    raise exception using errcode = '23514', message = 'ACCESS_REQUEST_PROCESS_INPUT_INVALID';
  end if;

  select * into current_request from public.access_requests
    where id = access_request_id_input for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'ACCESS_REQUEST_NOT_FOUND';
  end if;
  approved_by_id := coalesce(current_request.approved_by, current_request.approver_id);
  if approved_by_id = actor_id then
    raise exception using errcode = '42501', message = 'ACCESS_REQUEST_SOD_APPROVER_OPERATOR';
  end if;

  if current_request.it_action_at is not null
     and current_request.it_handler_id = actor_id
     and current_request.it_success is not distinct from success_input
     and current_request.it_comment is not distinct from action_comment
     and current_request.evidence_after_grant is not distinct from action_evidence
     and ((success_input and current_request.status = 'เสร็จสิ้น')
       or (not success_input and current_request.status = 'รอส่วนงานไอทีดำเนินการ')) then
    return jsonb_build_object('request', to_jsonb(current_request), 'replayed', true);
  end if;
  if current_request.status <> 'รอส่วนงานไอทีดำเนินการ' then
    raise exception using errcode = '23514', message = 'ACCESS_REQUEST_NOT_PENDING_IT';
  end if;

  subject_id := coalesce(current_request.subject_user_id, current_request.requester_id);
  if success_input then
    -- Serialize grants for the same subject, including legacy entries without an item.
    perform id from public.profiles where id = subject_id for update;
    if current_request.request_type = 'เพิกถอนสิทธิ์' then
      update public.user_access_registry
        set status = 'revoked', notes = 'เพิกถอนตามคำขอ ' || access_request_id_input,
            updated_by = actor_id
        where user_id = subject_id and status in ('active', 'scheduled', 'suspended')
          and ((current_request.access_item_id is not null and access_item_id = current_request.access_item_id)
            or (current_request.access_item_id is null and system_id = current_request.system_id));
    else
      if exists (
        select 1 from public.user_access_registry
        where user_id = subject_id and status in ('active', 'scheduled')
          and ((current_request.access_item_id is not null and access_item_id = current_request.access_item_id)
            or (current_request.access_item_id is null and system_id = current_request.system_id
              and access_level = current_request.access_level))
      ) then
        raise exception using errcode = '23505', message = 'ACCESS_ALREADY_GRANTED';
      end if;
      review_time := least(action_time + interval '180 days', current_request.expires_at);
      insert into public.user_access_registry(
        user_id, system_id, access_item_id, access_level, permission_actions,
        temporary_access, start_at, expires_at, data_classification, privileged_access,
        business_reason, system_owner_id, approved_by, lifecycle_event,
        evidence_after_grant, granted_by, grant_date, last_review_date,
        next_review_due, status, source_request_id, created_by
      ) values (
        subject_id, current_request.system_id, current_request.access_item_id, current_request.access_level,
        current_request.requested_actions, current_request.temporary_access, current_request.start_at,
        current_request.expires_at, current_request.data_classification, current_request.privileged_access,
        coalesce(current_request.business_reason, current_request.reason), current_request.system_owner_id,
        approved_by_id, current_request.lifecycle_event, action_evidence, actor_id, action_time,
        action_time, review_time,
        case when current_request.start_at > action_time then 'scheduled' else 'active' end,
        access_request_id_input, actor_id
      );
    end if;
  end if;

  update public.access_requests set
    it_handler_id = actor_id, it_action_at = action_time, it_success = success_input,
    it_comment = action_comment, evidence_after_grant = action_evidence,
    status = case when success_input then 'เสร็จสิ้น' else 'รอส่วนงานไอทีดำเนินการ' end,
    review_due = review_time, updated_by = actor_id
    where id = access_request_id_input returning * into updated_request;
  insert into public.audit_logs(actor_id, actor_email, action, module, target_table, target_id, detail, result, request_id)
    values (actor_id, (select email from public.profiles where id = actor_id), 'IT_PROCESS',
      'access_request', 'access_requests', access_request_id_input::text,
      jsonb_build_object('success', success_input), 'success', request_id_input);
  -- Existing notification triggers apply delivery rules and queue LINE in this
  -- transaction too, so a retry cannot lose or duplicate the completion notice.
  insert into public.notifications(recipient_id, type, title, link)
    values (current_request.requester_id,
      case when success_input then 'access_request_completed' else 'access_request_failed' end,
      case when success_input then 'คำขอสิทธิ์ดำเนินการเสร็จสิ้น' else 'คำขอสิทธิ์ดำเนินการไม่สำเร็จ' end,
      '/access-requests/' || access_request_id_input);
  return jsonb_build_object('request', to_jsonb(updated_request), 'replayed', false);
end;
$$;

revoke all on function public.process_access_request_atomic(uuid,boolean,text,text,text) from public, anon;
grant execute on function public.process_access_request_atomic(uuid,boolean,text,text,text) to authenticated;
