-- Edits and decisions lock the same DPIA row. Returning a DPIA for correction
-- preserves its identity and audit history instead of requiring a replacement.
revoke insert, update, delete on public.privacy_dpia_assessments from anon, authenticated;
create function public.save_governance_dpia(record_id_input uuid, payload_input jsonb, expected_updated_at_input timestamptz)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare current_row public.privacy_dpia_assessments;
begin
  perform app_private.require_allowed_session();
  if not public.has_permission('privacy.manage') then raise exception using errcode = '42501', message = 'DPIA_PERMISSION_REQUIRED'; end if;
  select * into current_row from public.privacy_dpia_assessments where id = record_id_input for update;
  if not found then raise exception using errcode = 'P0002', message = 'DPIA_NOT_FOUND'; end if;
  if expected_updated_at_input is null or current_row.updated_at is distinct from expected_updated_at_input then
    raise exception using errcode = '40001', message = 'DPIA_VERSION_CONFLICT';
  end if;
  if current_row.status not in ('ร่าง','ต้องแก้ไข') then raise exception using errcode = '23514', message = 'DPIA_NOT_EDITABLE'; end if;
  update public.privacy_dpia_assessments set
    ropa_id = (payload_input->>'ropaId')::uuid,
    data_asset_id = nullif(payload_input->>'dataAssetId','')::uuid,
    screening_result = payload_input->>'screeningResult', risk_level = payload_input->>'riskLevel',
    owner = nullif(btrim(payload_input->>'owner'),''), due_date = nullif(payload_input->>'dueDate','')::date,
    processing_description = payload_input->>'processingDescription', necessity_proportionality = payload_input->>'necessityProportionality',
    safeguards = payload_input->>'safeguards', residual_risk = payload_input->>'residualRisk',
    evidence_url = nullif(payload_input->>'evidenceUrl',''), updated_by = auth.uid()
  where id = record_id_input returning * into current_row;
  insert into public.audit_logs(actor_id, action, module, target_table, target_id, detail)
  values (auth.uid(), 'UPDATE', 'governance.privacy', 'privacy_dpia_assessments', record_id_input::text, jsonb_build_object('entity','dpia','status',current_row.status));
  return to_jsonb(current_row);
end;
$$;

create function public.transition_governance_dpia(record_id_input uuid, action_input text, expected_updated_at_input timestamptz, comment_input text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare current_row public.privacy_dpia_assessments; previous_status text; actor_email text;
begin
  perform app_private.require_allowed_session();
  if not public.has_permission('privacy.manage') then raise exception using errcode = '42501', message = 'DPIA_PERMISSION_REQUIRED'; end if;
  select * into current_row from public.privacy_dpia_assessments where id = record_id_input for update;
  if not found then raise exception using errcode = 'P0002', message = 'DPIA_NOT_FOUND'; end if;
  if expected_updated_at_input is null or current_row.updated_at is distinct from expected_updated_at_input then
    raise exception using errcode = '40001', message = 'DPIA_VERSION_CONFLICT';
  end if;
  previous_status := current_row.status;
  select email into actor_email from public.profiles where id = auth.uid();
  if action_input = 'submit-dpia' and current_row.status in ('ร่าง','ต้องแก้ไข') then
    update public.privacy_dpia_assessments set status = 'รอตรวจ', requested_by_id = auth.uid(), requested_by_email = actor_email,
      submitted_at = now(), approved_by_id = null, approved_by_email = null, approved_at = null, updated_by = auth.uid()
    where id = record_id_input returning * into current_row;
  elsif action_input in ('approve-dpia','reject-dpia') and current_row.status = 'รอตรวจ' then
    if current_row.created_by = auth.uid() or current_row.requested_by_id = auth.uid() then
      raise exception using errcode = '23514', message = 'DPIA_SEGREGATION_OF_DUTIES';
    end if;
    if action_input = 'reject-dpia' and nullif(btrim(comment_input),'') is null then
      raise exception using errcode = '22023', message = 'DPIA_REJECTION_REASON_REQUIRED';
    end if;
    update public.privacy_dpia_assessments set status = case action_input when 'approve-dpia' then 'อนุมัติ' else 'ต้องแก้ไข' end,
      approval_comment = case action_input when 'reject-dpia' then btrim(comment_input) else null end,
      approved_by_id = auth.uid(), approved_by_email = actor_email, approved_at = now(), updated_by = auth.uid()
    where id = record_id_input returning * into current_row;
  else raise exception using errcode = '23514', message = 'DPIA_INVALID_TRANSITION'; end if;
  insert into public.audit_logs(actor_id, actor_email, action, module, target_table, target_id, detail)
  values (auth.uid(), actor_email, upper(replace(action_input,'-','_')), 'governance.privacy', 'privacy_dpia_assessments', record_id_input::text,
    jsonb_build_object('from',previous_status,'to',current_row.status,'comment',nullif(btrim(comment_input),'')));
  return to_jsonb(current_row);
end;
$$;
revoke all on function public.save_governance_dpia(uuid, jsonb, timestamptz), public.transition_governance_dpia(uuid, text, timestamptz, text) from public, anon;
grant execute on function public.save_governance_dpia(uuid, jsonb, timestamptz), public.transition_governance_dpia(uuid, text, timestamptz, text) to authenticated;

notify pgrst, 'reload schema';
