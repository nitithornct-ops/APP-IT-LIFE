-- Private origin metadata keeps quick transfers separate from approved employee handovers.
create table app_private.asset_register_assignments (
  assignment_id uuid primary key references public.employee_assignments(id) on delete cascade
);
revoke all on app_private.asset_register_assignments from public, anon, authenticated;
grant all on app_private.asset_register_assignments to service_role;

-- Asset commands lock the asset before checking custody and commit the asset,
-- employee register and history together. No existing records are rewritten.
create or replace function public.asset_register_command(
  p_asset_id uuid, p_command text, p_values jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_current public.assets%rowtype;
  v_next public.assets%rowtype;
  v_assignment public.employee_assignments%rowtype;
  v_loan_id uuid;
  v_employee public.employees%rowtype;
  v_target uuid;
  v_to text := p_values->>'toStatus';
  v_status text := p_values->>'status';
  v_notes text := nullif(btrim(coalesce(p_values->>'notes', p_values->>'remark', '')), '');
  v_location text := nullif(btrim(p_values->>'location'), '');
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_return_date date;
  v_action text;
  v_label text;
  v_vendor_id uuid := nullif(p_values->>'vendorId', '')::uuid;
  v_vendor_name text := nullif(btrim(p_values->>'vendorName'), '');
begin
  if v_actor is null or not public.has_permission('asset.view') then
    raise exception using errcode = '42501', message = 'ASSET_COMMAND_PERMISSION_REQUIRED';
  end if;
  if p_command in ('assign', 'return', 'transfer', 'repair-send', 'repair-return') then
    if not public.has_permission('asset.transfer') then
      raise exception using errcode = '42501', message = 'ASSET_COMMAND_PERMISSION_REQUIRED';
    end if;
  elsif p_command = 'dispose' or (p_command = 'lifecycle' and v_to = 'disposed')
     or (p_command = 'status' and v_status in ('จำหน่าย/เลิกใช้', 'สูญหาย')) then
    if not public.has_permission('asset.dispose') then
      raise exception using errcode = '42501', message = 'ASSET_DISPOSE_PERMISSION_REQUIRED';
    end if;
  elsif p_command in ('lifecycle', 'status', 'location') then
    if not public.has_permission('asset.update') then
      raise exception using errcode = '42501', message = 'ASSET_COMMAND_PERMISSION_REQUIRED';
    end if;
  else
    raise exception using errcode = '22023', message = 'ASSET_COMMAND_INVALID';
  end if;

  select * into v_current from public.assets where id = p_asset_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'ASSET_NOT_FOUND';
  end if;
  if v_current.lifecycle_status = 'disposed' or v_current.status in ('จำหน่าย/เลิกใช้', 'สูญหาย') then
    raise exception using errcode = 'P0001', message = 'ASSET_RETIRED';
  end if;
  v_next := v_current;
  select id into v_loan_id from public.asset_loans where asset_id = p_asset_id and status = 'active';
  select * into v_assignment from public.employee_assignments
    where asset_id = p_asset_id and status in ('ครอบครอง', 'ส่งซ่อม') for update;

  -- Rich loans must be returned through return_asset_loan, preserving receiver,
  -- condition and damage evidence. Location-only changes keep custody intact.
  if v_loan_id is not null and p_command <> 'location' then
    raise exception using errcode = 'P0001', message = 'ASSET_ACTIVE_LOAN';
  end if;

  if p_command = 'assign' then
    if v_current.status <> 'พร้อมใช้งาน' or v_current.lifecycle_status not in ('ready', 'returned')
       or v_current.owner_employee_id is not null or v_assignment.id is not null then
      raise exception using errcode = 'P0001', message = 'ASSET_NOT_AVAILABLE';
    end if;
    v_target := nullif(p_values->>'toEmployeeId', '')::uuid;
    select * into v_employee from public.employees where id = v_target and status = 'active';
    if not found then raise exception using errcode = 'P0002', message = 'EMPLOYEE_NOT_FOUND'; end if;
    v_next.owner_employee_id := v_target;
    v_next.department_id := coalesce(nullif(p_values->>'departmentId', '')::uuid, v_employee.department_id);
    v_next.status := 'ใช้งานอยู่';
    v_next.lifecycle_status := 'checked_out';
    v_next.loan_date := v_today;
    v_next.loan_due_date := nullif(p_values->>'dueDate', '')::date;
    if v_next.loan_due_date < v_today then
      raise exception using errcode = '22023', message = 'ASSET_DUE_DATE_INVALID';
    end if;
    v_action := 'Assign'; v_label := 'ยืม/มอบหมาย';
  elsif p_command = 'return' then
    if p_values->>'returnOutcome' is not null and p_values->>'returnOutcome' not in ('good', 'damaged', 'lost') then
      raise exception using errcode = '22023', message = 'ASSET_RETURN_OUTCOME_INVALID';
    end if;
    if v_current.owner_employee_id is null and v_assignment.id is null then
      raise exception using errcode = 'P0001', message = 'ASSET_NOT_CHECKED_OUT';
    end if;
    v_return_date := coalesce(nullif(p_values->>'returnedAt', '')::date, v_today);
    if v_return_date < coalesce(v_assignment.checkout_date, v_current.loan_date) then
      raise exception using errcode = '22023', message = 'ASSET_RETURN_DATE_INVALID';
    end if;
    if p_values->>'returnOutcome' = 'lost' and not public.has_permission('asset.dispose') then
      raise exception using errcode = '42501', message = 'ASSET_DISPOSE_PERMISSION_REQUIRED';
    end if;
    if p_values->>'returnOutcome' in ('damaged', 'lost') and nullif(btrim(p_values->>'damageNotes'), '') is null then
      raise exception using errcode = '22023', message = 'ASSET_RETURN_DAMAGE_REQUIRED';
    end if;
    if nullif(p_values->>'returnReceiverEmployeeId', '') is not null and not exists (
      select 1 from public.employees where id = (p_values->>'returnReceiverEmployeeId')::uuid and status = 'active'
    ) then
      raise exception using errcode = 'P0002', message = 'EMPLOYEE_NOT_FOUND';
    end if;
    update public.employee_assignments set status = case when p_values->>'returnOutcome' = 'lost' then 'สูญหาย' else 'คืนแล้ว' end, returned_date = v_return_date,
      return_date = v_return_date, return_reason = concat_ws(E'\n', nullif(btrim(p_values->>'damageNotes'), ''), v_notes), returned_by = v_actor, updated_by = v_actor
      where id = v_assignment.id;
    v_next.owner_employee_id := null; v_next.department_id := null;
    v_next.status := 'พร้อมใช้งาน'; v_next.lifecycle_status := 'returned';
    if p_values->>'returnOutcome' = 'damaged' then
      v_next.status := 'ซ่อมบำรุง'; v_next.lifecycle_status := 'repair';
    elsif p_values->>'returnOutcome' = 'lost' then
      v_next.status := 'สูญหาย'; v_next.lifecycle_status := 'disposed';
      v_next.disposed_at := v_return_date; v_next.disposal_reason := btrim(p_values->>'damageNotes');
    end if;
    v_next.loan_date := null; v_next.loan_due_date := null;
    v_location := coalesce(v_location, 'คลัง IT');
    v_action := 'Return'; v_label := case p_values->>'returnOutcome' when 'damaged' then 'คืนแล้ว / ชำรุด' when 'lost' then 'คืนแล้ว / สูญหาย' else 'คืนแล้ว' end;
    v_notes := concat_ws(E'\n', nullif(btrim(p_values->>'damageNotes'), ''), v_notes);
  elsif p_command = 'transfer' then
    if v_current.status <> 'ใช้งานอยู่' or v_current.owner_employee_id is null then
      raise exception using errcode = 'P0001', message = 'ASSET_NOT_CHECKED_OUT';
    end if;
    v_target := nullif(p_values->>'toEmployeeId', '')::uuid;
    if v_target is not null and v_target <> v_current.owner_employee_id then
      if v_assignment.id is not null and not exists (
        select 1 from app_private.asset_register_assignments where assignment_id = v_assignment.id
      ) then
        raise exception using errcode = 'P0001', message = 'ASSET_EMPLOYEE_ASSIGNMENT_ACTIVE';
      end if;
      select * into v_employee from public.employees where id = v_target and status = 'active';
      if not found then raise exception using errcode = 'P0002', message = 'EMPLOYEE_NOT_FOUND'; end if;
      v_next.owner_employee_id := v_target;
      v_next.department_id := v_employee.department_id;
    end if;
    v_next.department_id := coalesce(nullif(p_values->>'departmentId', '')::uuid, v_next.department_id);
    if p_values ? 'dueDate' then v_next.loan_due_date := nullif(p_values->>'dueDate', '')::date; end if;
    if v_next.loan_due_date < v_current.loan_date then
      raise exception using errcode = '22023', message = 'ASSET_DUE_DATE_INVALID';
    end if;
    v_next.lifecycle_status := 'checked_out';
    v_action := 'Transfer'; v_label := 'โอนย้าย';
  elsif p_command = 'repair-send' then
    if v_current.lifecycle_status not in ('ready', 'returned', 'checked_out') then
      raise exception using errcode = 'P0001', message = 'ASSET_STATE_INVALID';
    end if;
    if v_vendor_id is not null then
      select name into v_vendor_name from public.vendors where id = v_vendor_id and status = 'Active';
      if not found then raise exception using errcode = 'P0002', message = 'VENDOR_NOT_FOUND'; end if;
    end if;
    v_next.status := 'ซ่อมบำรุง'; v_next.lifecycle_status := 'repair';
    update public.employee_assignments set status = 'ส่งซ่อม', updated_by = v_actor where id = v_assignment.id;
    v_action := 'ส่งซ่อม'; v_label := 'ส่งซ่อม';
  elsif p_command = 'repair-return' then
    if v_current.lifecycle_status <> 'repair' then
      raise exception using errcode = 'P0001', message = 'ASSET_STATE_INVALID';
    end if;
    if v_current.owner_employee_id is not null then
      v_next.status := 'ใช้งานอยู่'; v_next.lifecycle_status := 'checked_out';
      update public.employee_assignments set status = 'ครอบครอง', updated_by = v_actor where id = v_assignment.id;
    else
      v_next.status := 'พร้อมใช้งาน'; v_next.lifecycle_status := 'returned';
      v_next.loan_date := null; v_next.loan_due_date := null; v_next.department_id := null;
      v_location := coalesce(v_location, 'คลัง IT');
    end if;
    v_action := 'รับคืนจากซ่อม'; v_label := 'ซ่อมเสร็จ';
  elsif p_command = 'location' then
    if v_location is null then raise exception using errcode = '22023', message = 'ASSET_LOCATION_REQUIRED'; end if;
    v_action := 'Transfer'; v_label := 'ย้ายสถานที่';
  else
    -- Custody transitions have their own commands; changing a badge must never
    -- fabricate a checkout or erase a real custodian.
    if p_command = 'status' then
      if v_status in ('จำหน่าย/เลิกใช้', 'สูญหาย') then v_to := 'disposed';
      elsif v_status = 'พร้อมใช้งาน' then v_to := 'ready';
      else raise exception using errcode = 'P0001', message = 'ASSET_USE_ACTION_ENDPOINT'; end if;
    elsif p_command = 'dispose' then v_to := 'disposed'; end if;
    if v_to = 'disposed' then
      if v_notes is null then raise exception using errcode = '22023', message = 'ASSET_DISPOSAL_REASON_REQUIRED'; end if;
      if v_current.lifecycle_status not in ('ready', 'returned') or v_current.owner_employee_id is not null
         or v_assignment.id is not null then
        raise exception using errcode = 'P0001', message = 'ASSET_RETURN_BEFORE_DISPOSE';
      end if;
      v_next.status := case when v_status = 'สูญหาย' then 'สูญหาย' else 'จำหน่าย/เลิกใช้' end;
      v_next.disposed_at := v_today; v_next.disposal_reason := v_notes;
      v_next.loan_date := null; v_next.loan_due_date := null;
      v_action := 'Retire'; v_label := v_next.status;
    elsif (v_current.lifecycle_status = 'ordered' and v_to = 'received')
       or (v_current.lifecycle_status in ('ready', 'received', 'returned') and v_to = 'ready') then
      if v_current.owner_employee_id is not null or v_assignment.id is not null then
        raise exception using errcode = 'P0001', message = 'ASSET_NOT_AVAILABLE';
      end if;
      v_next.status := 'พร้อมใช้งาน'; v_action := 'Status';
      v_label := case when v_to = 'received' then 'รับเข้า' else 'พร้อมใช้' end;
    else
      raise exception using errcode = 'P0001', message = 'ASSET_USE_ACTION_ENDPOINT';
    end if;
    v_next.lifecycle_status := v_to;
  end if;

  update public.assets set status = v_next.status, lifecycle_status = v_next.lifecycle_status,
    owner_employee_id = v_next.owner_employee_id, department_id = v_next.department_id,
    loan_date = v_next.loan_date, loan_due_date = v_next.loan_due_date,
    location = coalesce(v_location, v_next.location), disposed_at = v_next.disposed_at,
    disposal_reason = v_next.disposal_reason, updated_by = v_actor where id = p_asset_id;
  -- Keep quick asset assignments visible to employee offboarding in this transaction.
  if p_command = 'assign' or (p_command = 'transfer' and v_next.owner_employee_id is distinct from v_current.owner_employee_id) then
    if v_assignment.id is not null then
      update public.employee_assignments set status = 'คืนแล้ว', returned_date = v_today, return_date = v_today,
        return_reason = 'โอนย้ายผู้ถือครองผ่านทะเบียนทรัพย์สิน', returned_by = v_actor, updated_by = v_actor
      where id = v_assignment.id;
    end if;
    insert into public.employee_assignments (
      employee_id, category, item_name, asset_id, asset_code, custodian_employee_id, assigned_user_employee_id,
      status, assigned_date, checkout_date, manager_approval_status, notes, created_by, updated_by
    ) values (
      v_next.owner_employee_id,
      case when v_current.asset_type = 'Endpoint' then 'Computer'
        when v_current.asset_type = 'Software/License' then 'Software'
        when v_current.asset_type in ('Server','Network Device') then 'Network' else 'อื่นๆ' end,
      v_current.name, p_asset_id, v_current.asset_code, v_next.owner_employee_id, v_next.owner_employee_id,
      'ครอบครอง', v_today, v_today, 'pending', v_notes, v_actor, v_actor
    ) returning id into v_assignment.id;
    insert into app_private.asset_register_assignments(assignment_id) values (v_assignment.id);
  end if;
  insert into public.asset_movements (asset_id, action_type, from_employee_id, to_employee_id,
    department_id, location, status_label, notes, due_date, condition, vendor_id, vendor_name, created_by)
    values (p_asset_id, v_action, v_current.owner_employee_id,
      case when p_command = 'return' then nullif(p_values->>'returnReceiverEmployeeId', '')::uuid else v_next.owner_employee_id end,
      v_next.department_id, coalesce(v_location, v_next.location), v_label, v_notes, v_next.loan_due_date,
      coalesce(p_values->>'conditionAfter', p_values->>'condition'), v_vendor_id, v_vendor_name, v_actor);
  if v_current.lifecycle_status is distinct from v_next.lifecycle_status then
    insert into public.asset_lifecycle_events (asset_id, from_status, to_status, notes, performed_by, related_ticket_id, event_date)
      values (p_asset_id, v_current.lifecycle_status, v_next.lifecycle_status, v_notes, v_actor,
        nullif(p_values->>'relatedTicketId', '')::uuid, coalesce(nullif(p_values->>'eventDate', '')::timestamptz, now()));
  end if;
  return jsonb_build_object('id', p_asset_id, 'assetCode', v_current.asset_code,
    'status', v_next.status, 'lifecycleStatus', v_next.lifecycle_status);
end;
$$;
revoke all on function public.asset_register_command(uuid, text, jsonb) from public, anon;
grant execute on function public.asset_register_command(uuid, text, jsonb) to authenticated;


