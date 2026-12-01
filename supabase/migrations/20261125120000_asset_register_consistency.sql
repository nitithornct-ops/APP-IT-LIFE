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
      if v_assignment.id is not null then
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

-- Aggregates cover every matching asset, independently of list pagination.
-- Security invoker retains the caller's RLS; PM counts also require PM access.
create or replace function public.asset_register_summary(p_filters jsonb default '{}'::jsonb)
returns jsonb language sql stable security invoker set search_path = public
as $$
  with dates as (select (now() at time zone 'Asia/Bangkok')::date as today),
  filtered as (
    select a.* from public.assets a cross join dates d
    where public.has_permission('asset.view')
      and (nullif(p_filters->>'status', '') is null or a.status = p_filters->>'status')
      and (nullif(p_filters->>'categoryId', '') is null or a.category_id = (p_filters->>'categoryId')::uuid)
      and (nullif(p_filters->>'departmentId', '') is null or a.department_id = (p_filters->>'departmentId')::uuid)
      and (nullif(p_filters->>'ownerEmployeeId', '') is null
        or (p_filters->>'ownerEmployeeId' = 'unassigned' and a.owner_employee_id is null)
        or a.owner_employee_id::text = p_filters->>'ownerEmployeeId')
      and (nullif(p_filters->>'location', '') is null or a.location ilike '%' || (p_filters->>'location') || '%')
      and (nullif(p_filters->>'search', '') is null or a.name ilike '%' || (p_filters->>'search') || '%'
        or a.asset_code ilike '%' || (p_filters->>'search') || '%' or a.serial_number ilike '%' || (p_filters->>'search') || '%')
      and (nullif(p_filters->>'warranty', '') is null
        or (p_filters->>'warranty' = 'expiring' and a.warranty_expire between d.today and d.today + 60)
        or (p_filters->>'warranty' = 'expired' and a.warranty_expire < d.today)
        or (p_filters->>'warranty' = 'none' and a.warranty_expire is null))
  )
  select jsonb_build_object(
    'total', count(*),
    'available', count(*) filter (where status = 'พร้อมใช้งาน' and lifecycle_status in ('ready', 'returned')),
    'pending', count(*) filter (where lifecycle_status in ('ordered', 'received')),
    'inUse', count(*) filter (where status = 'ใช้งานอยู่'),
    'maintenance', count(*) filter (where status = 'ซ่อมบำรุง'),
    'retired', count(*) filter (where status = 'จำหน่าย/เลิกใช้'),
    'lost', count(*) filter (where status = 'สูญหาย'),
    'warrantyExpiring', count(*) filter (where warranty_expire between (select today from dates) and (select today + 60 from dates)),
    'warrantyExpired', count(*) filter (where warranty_expire < (select today from dates)),
    'activeLoans', count(*) filter (where status = 'ใช้งานอยู่' and loan_date is not null),
    'overdueLoans', count(*) filter (where status = 'ใช้งานอยู่' and loan_due_date < (select today from dates)),
    'pendingMaintenance', case when public.has_permission('maintenance.view') then
      (select count(*) from public.maintenance_plans m where m.asset_id in (select id from filtered)
        and m.status in ('วางแผน', 'กำลังดำเนินการ')) else null end
  ) from filtered;
$$;
revoke all on function public.asset_register_summary(jsonb) from public, anon;
grant execute on function public.asset_register_summary(jsonb) to authenticated;

-- Keep the document-backed loan workflow on the same availability and disposal rules.
create or replace function public.create_asset_loan(
  p_asset_id uuid,
  p_borrower_employee_id uuid,
  p_approver_employee_id uuid,
  p_borrowed_at date,
  p_due_at date,
  p_purpose text,
  p_condition_before text,
  p_companion_equipment jsonb default '[]'::jsonb,
  p_reminder_days_before integer default 3,
  p_borrower_acknowledged boolean default false,
  p_borrower_acknowledgement_name text default null,
  p_reminder_recipient_id uuid default null,
  p_department_id uuid default null,
  p_location text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_asset record;
  v_borrower record;
  v_approver record;
  v_loan_id uuid;
  v_department_id uuid;
  v_reminder_recipient_id uuid;
  v_borrower_name text;
begin
  if v_user_id is null or not public.has_permission('asset.transfer') then
    raise exception using errcode = '42501', message = 'ASSET_LOAN_PERMISSION_REQUIRED';
  end if;
  if p_borrowed_at is null or p_due_at is null or p_due_at < p_borrowed_at then
    raise exception using errcode = '22023', message = 'ASSET_LOAN_DATE_RANGE_INVALID';
  end if;
  if nullif(btrim(coalesce(p_purpose, '')), '') is null then
    raise exception using errcode = '22023', message = 'ASSET_LOAN_PURPOSE_REQUIRED';
  end if;
  if nullif(btrim(coalesce(p_condition_before, '')), '') is null then
    raise exception using errcode = '22023', message = 'ASSET_LOAN_CONDITION_BEFORE_REQUIRED';
  end if;
  if coalesce(jsonb_typeof(p_companion_equipment), '') <> 'array' then
    raise exception using errcode = '22023', message = 'ASSET_LOAN_COMPANION_EQUIPMENT_INVALID';
  end if;
  if coalesce(p_reminder_days_before, -1) not between 0 and 30 then
    raise exception using errcode = '22023', message = 'ASSET_LOAN_REMINDER_INVALID';
  end if;
  if p_borrower_acknowledged is distinct from true
    or nullif(btrim(coalesce(p_borrower_acknowledgement_name, '')), '') is null then
    raise exception using errcode = '22023', message = 'ASSET_LOAN_ACKNOWLEDGEMENT_REQUIRED';
  end if;

  select * into v_asset
  from public.assets
  where id = p_asset_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'ASSET_NOT_FOUND';
  end if;
  if v_asset.status <> 'พร้อมใช้งาน'
    or v_asset.lifecycle_status not in ('ready', 'returned')
    or exists (select 1 from public.employee_assignments where asset_id = p_asset_id and status in ('ครอบครอง', 'ส่งซ่อม'))
    or v_asset.owner_employee_id is not null
    or exists (select 1 from public.asset_loans where asset_id = p_asset_id and status = 'active') then
    raise exception using errcode = 'P0001', message = 'ASSET_NOT_AVAILABLE';
  end if;

  select id, department_id, first_name_th, last_name_th into v_borrower
  from public.employees where id = p_borrower_employee_id and status = 'active';
  if not found then
    raise exception using errcode = 'P0002', message = 'BORROWER_NOT_FOUND';
  end if;
  select id into v_approver
  from public.employees where id = p_approver_employee_id and status = 'active';
  if not found then
    raise exception using errcode = 'P0002', message = 'APPROVER_NOT_FOUND';
  end if;

  v_department_id := coalesce(p_department_id, v_borrower.department_id);
  v_reminder_recipient_id := coalesce(p_reminder_recipient_id, v_user_id);
  v_borrower_name := btrim(concat(v_borrower.first_name_th, ' ', v_borrower.last_name_th));

  insert into public.asset_loans (
    asset_id, borrower_employee_id, approver_employee_id, borrowed_at, due_at,
    purpose, condition_before, companion_equipment, borrower_acknowledged,
    borrower_acknowledged_at, borrower_acknowledgement_name, reminder_recipient_id,
    reminder_days_before, created_by
  ) values (
    p_asset_id, p_borrower_employee_id, p_approver_employee_id, p_borrowed_at, p_due_at,
    btrim(p_purpose), btrim(p_condition_before), coalesce(p_companion_equipment, '[]'::jsonb), true,
    now(), btrim(coalesce(p_borrower_acknowledgement_name, v_borrower_name)),
    v_reminder_recipient_id, p_reminder_days_before, v_user_id
  ) returning id into v_loan_id;

  update public.assets
  set status = 'ใช้งานอยู่',
      lifecycle_status = 'checked_out',
      owner_employee_id = p_borrower_employee_id,
      department_id = v_department_id,
      location = coalesce(nullif(btrim(p_location), ''), v_asset.location),
      loan_date = p_borrowed_at,
      loan_due_date = p_due_at,
      updated_by = v_user_id
  where id = p_asset_id;

  insert into public.asset_movements (
    asset_id, action_type, from_employee_id, to_employee_id, department_id, location,
    status_label, notes, due_date, condition, created_by
  ) values (
    p_asset_id, 'Assign', v_asset.owner_employee_id, p_borrower_employee_id,
    v_department_id, coalesce(nullif(btrim(p_location), ''), v_asset.location),
    'ยืม/ใช้งาน', btrim(p_purpose), p_due_at, btrim(p_condition_before), v_user_id
  );

  insert into public.asset_lifecycle_events (
    asset_id, from_status, to_status, notes, performed_by, metadata
  ) values (
    p_asset_id, coalesce(v_asset.lifecycle_status, 'ready'), 'checked_out',
    btrim(p_purpose), v_user_id, jsonb_build_object('assetLoanId', v_loan_id)
  );

  insert into public.asset_loan_reminders (loan_id, recipient_id, remind_at)
  values (
    v_loan_id,
    v_reminder_recipient_id,
    (((p_due_at - p_reminder_days_before)::timestamp + time '09:00:00') at time zone 'Asia/Bangkok')
  );

  return jsonb_build_object('loan_id', v_loan_id);
end;
$$;

create or replace function public.return_asset_loan(
  p_loan_id uuid,
  p_returned_at date,
  p_return_receiver_employee_id uuid,
  p_condition_after text,
  p_return_outcome text default 'good',
  p_damage_notes text default null,
  p_return_notes text default null,
  p_location text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_loan record;
  v_receiver record;
  v_next_status text;
  v_next_lifecycle text;
  v_location text := coalesce(nullif(btrim(p_location), ''), 'คลัง IT');
begin
  if v_user_id is null or not public.has_permission('asset.transfer') then
    raise exception using errcode = '42501', message = 'ASSET_LOAN_PERMISSION_REQUIRED';
  end if;
  if p_returned_at is null or nullif(btrim(coalesce(p_condition_after, '')), '') is null then
    raise exception using errcode = '22023', message = 'ASSET_LOAN_RETURN_DETAILS_REQUIRED';
  end if;
  if p_return_outcome is null or p_return_outcome not in ('good', 'damaged', 'lost') then
    raise exception using errcode = '22023', message = 'ASSET_LOAN_RETURN_OUTCOME_INVALID';
  end if;
  if p_return_outcome = 'lost' and not public.has_permission('asset.dispose') then
    raise exception using errcode = '42501', message = 'ASSET_DISPOSE_PERMISSION_REQUIRED';
  end if;
  if p_return_outcome in ('damaged', 'lost')
    and nullif(btrim(coalesce(p_damage_notes, '')), '') is null then
    raise exception using errcode = '22023', message = 'ASSET_LOAN_DAMAGE_DETAILS_REQUIRED';
  end if;

  select l.*, a.asset_code, a.name as asset_name, a.owner_employee_id as asset_owner_employee_id,
    a.lifecycle_status as asset_lifecycle_status
  into v_loan
  from public.asset_loans l
  join public.assets a on a.id = l.asset_id
  where l.id = p_loan_id
  for update of l, a;
  if not found then
    raise exception using errcode = 'P0002', message = 'ASSET_LOAN_NOT_FOUND';
  end if;
  if v_loan.status <> 'active' then
    raise exception using errcode = 'P0001', message = 'ASSET_LOAN_ALREADY_RETURNED';
  end if;
  if p_returned_at < v_loan.borrowed_at then
    raise exception using errcode = '22023', message = 'ASSET_LOAN_RETURN_DATE_INVALID';
  end if;

  select id into v_receiver
  from public.employees where id = p_return_receiver_employee_id and status = 'active';
  if not found then
    raise exception using errcode = 'P0002', message = 'RETURN_RECEIVER_NOT_FOUND';
  end if;

  if p_return_outcome = 'good' then
    v_next_status := 'พร้อมใช้งาน';
    v_next_lifecycle := 'returned';
  elsif p_return_outcome = 'damaged' then
    v_next_status := 'ซ่อมบำรุง';
    v_next_lifecycle := 'repair';
  else
    v_next_status := 'สูญหาย';
    v_next_lifecycle := 'disposed';
  end if;

  update public.asset_loans
  set status = 'returned', returned_at = p_returned_at,
      return_receiver_employee_id = p_return_receiver_employee_id,
      condition_after = btrim(p_condition_after), return_outcome = p_return_outcome,
      damage_notes = nullif(btrim(coalesce(p_damage_notes, '')), ''),
      return_notes = nullif(btrim(coalesce(p_return_notes, '')), '')
  where id = p_loan_id;

  update public.assets
  set status = v_next_status, lifecycle_status = v_next_lifecycle,
      disposed_at = case when p_return_outcome = 'lost' then p_returned_at else disposed_at end,
      disposal_reason = case when p_return_outcome = 'lost' then btrim(p_damage_notes) else disposal_reason end,
      owner_employee_id = null, department_id = null, location = v_location,
      loan_date = null, loan_due_date = null, updated_by = v_user_id
  where id = v_loan.asset_id;

  insert into public.asset_movements (
    asset_id, action_type, from_employee_id, to_employee_id, location, status_label,
    notes, due_date, condition, created_by
  ) values (
    v_loan.asset_id, 'Return', v_loan.borrower_employee_id, p_return_receiver_employee_id,
    v_location,
    case p_return_outcome when 'good' then 'คืนแล้ว' when 'damaged' then 'คืนแล้ว / ชำรุด' else 'คืนแล้ว / สูญหาย' end,
    coalesce(nullif(btrim(p_damage_notes), ''), nullif(btrim(p_return_notes), '')),
    v_loan.due_at, btrim(p_condition_after), v_user_id
  );

  insert into public.asset_lifecycle_events (
    asset_id, from_status, to_status, notes, performed_by, metadata
  ) values (
    v_loan.asset_id, coalesce(v_loan.asset_lifecycle_status, 'checked_out'), v_next_lifecycle,
    coalesce(nullif(btrim(p_damage_notes), ''), nullif(btrim(p_return_notes), ''), btrim(p_condition_after)),
    v_user_id, jsonb_build_object('assetLoanId', p_loan_id, 'returnOutcome', p_return_outcome)
  );

  update public.asset_loan_reminders
  set status = 'cancelled'
  where loan_id = p_loan_id and status = 'pending';

  return jsonb_build_object('loan_id', p_loan_id, 'asset_status', v_next_status, 'lifecycle_status', v_next_lifecycle);
end;
$$;

