-- A LINE identity gets an application account only after an explicit registration.
-- Old notification-only links do not automatically become login credentials.
alter table public.line_sessions add column if not exists browser_binding_hash text;

alter table public.line_users
  add column if not exists line_sso_user_id uuid references public.profiles(id) on delete set null,
  add column if not exists line_sso_enabled_at timestamptz,
  add column if not exists line_sso_consent_ip text,
  add column if not exists line_sso_consent_user_agent text;

alter table public.line_users
  add constraint line_sso_matches_link check (line_sso_user_id is null or (linked_user_id is not null and line_sso_user_id = linked_user_id));

create function public.clear_line_sso_on_unlink()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if old.linked_user_id is not null and new.linked_user_id is distinct from old.linked_user_id then
    new.line_sso_user_id := null;
  end if;
  return new;
end;
$$;
create trigger line_sso_on_unlink before update of linked_user_id on public.line_users
for each row execute function public.clear_line_sso_on_unlink();
revoke all on function public.clear_line_sso_on_unlink() from public, anon, authenticated;

-- The unguessable ID is sent only between the trusted Worker and Auth Admin.
-- Completed records also prevent a suspended/unlinked identity from registering again.
create table public.line_account_registrations (
  id uuid primary key default gen_random_uuid(),
  line_user_id uuid not null unique references public.line_users(id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9._-]{3,32}$'),
  base_username text not null check (base_username ~ '^[a-z]{1,30}\.[a-z]$'),
  full_name text not null check (length(btrim(full_name)) between 2 and 160),
  first_name_en text not null,
  last_name_en text not null,
  department text,
  claimed_employee_code text,
  phone text,
  consent_ip text,
  consent_user_agent text,
  status text not null default 'pending' check (status in ('pending', 'completed')),
  user_id uuid references public.profiles(id) on delete set null,
  expires_at timestamptz not null default now() + interval '15 minutes',
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
alter table public.line_account_registrations enable row level security;
revoke all on public.line_account_registrations from public, anon, authenticated;
grant all on public.line_account_registrations to service_role;

-- Lock the LINE identity first, in the same order used by the Auth trigger.
-- A retry reuses its reservation; a collision can request the next username.
create function public.prepare_line_account_registration(
  line_user_id_input uuid, base_username_input text, full_name_input text,
  first_name_en_input text, last_name_en_input text, department_input text,
  claimed_employee_code_input text, phone_input text, consent_ip_input text,
  consent_user_agent_input text, retry_username_input boolean default false
)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  line_row public.line_users;
  registration public.line_account_registrations;
  candidate text;
  suffix text;
  attempt integer;
begin
  select * into line_row from public.line_users where id = line_user_id_input for update;
  if not found or line_row.link_status = 'Suspended' or line_row.unlinked_reason in ('profile_inactive', 'employee_terminated') then
    raise exception using errcode = '23514', message = 'LINE_REGISTRATION_NOT_ALLOWED';
  end if;
  select * into registration from public.line_account_registrations where line_user_id = line_user_id_input for update;
  if found and registration.status = 'completed' then
    return jsonb_build_object('status', 'completed', 'userId', registration.user_id, 'username', registration.username);
  end if;
  if line_row.linked_user_id is not null then
    raise exception using errcode = '23514', message = 'LINE_ACCOUNT_ALREADY_LINKED';
  end if;
  if registration.id is not null and registration.expires_at <= now() then
    delete from public.line_account_registrations where id = registration.id;
    registration := null;
  end if;
  if registration.id is not null and not retry_username_input then
    if registration.base_username = base_username_input and registration.full_name = btrim(full_name_input)
      and registration.first_name_en = btrim(first_name_en_input) and registration.last_name_en = btrim(last_name_en_input)
      and registration.department is not distinct from nullif(btrim(department_input), '')
      and registration.claimed_employee_code is not distinct from nullif(btrim(claimed_employee_code_input), '')
      and registration.phone is not distinct from nullif(btrim(phone_input), '') then
      return jsonb_build_object('status', 'pending', 'id', registration.id, 'username', registration.username);
    end if;
    delete from public.line_account_registrations where id = registration.id;
    registration := null;
  end if;
  if registration.id is not null then
    base_username_input := registration.base_username;
  end if;
  if base_username_input !~ '^[a-z]{1,30}\.[a-z]$' then
    raise exception using errcode = '23514', message = 'LINE_USERNAME_INVALID';
  end if;
  for attempt in 1..10000 loop
    suffix := case when attempt = 1 then '' else attempt::text end;
    candidate := left(split_part(base_username_input, '.', 1), 30 - length(suffix)) || '.' || right(base_username_input, 1) || suffix;
    if retry_username_input and candidate = registration.username then continue; end if;
    if exists (select 1 from public.profiles p where lower(p.username) = candidate)
      or exists (select 1 from public.line_account_registrations r where r.username = candidate and r.id is distinct from registration.id) then
      continue;
    end if;
    begin
      if registration.id is null then
        insert into public.line_account_registrations (
          line_user_id, username, base_username, full_name, first_name_en, last_name_en,
          department, claimed_employee_code, phone, consent_ip, consent_user_agent
        ) values (
          line_user_id_input, candidate, base_username_input, btrim(full_name_input), btrim(first_name_en_input), btrim(last_name_en_input),
          nullif(btrim(department_input), ''), nullif(btrim(claimed_employee_code_input), ''), nullif(btrim(phone_input), ''),
          nullif(btrim(consent_ip_input), ''), nullif(left(consent_user_agent_input, 500), '')
        ) returning * into registration;
      else
        update public.line_account_registrations set username = candidate where id = registration.id returning * into registration;
      end if;
      return jsonb_build_object('status', 'pending', 'id', registration.id, 'username', registration.username);
    exception when unique_violation then
      -- Another request reserved this username; try the next suffix.
      continue;
    end;
  end loop;
  raise exception using errcode = '23514', message = 'LINE_USERNAME_UNAVAILABLE';
end;
$$;
revoke all on function public.prepare_line_account_registration(uuid,text,text,text,text,text,text,text,text,text,boolean) from public, anon, authenticated;
grant execute on function public.prepare_line_account_registration(uuid,text,text,text,text,text,text,text,text,text,boolean) to service_role;

-- Account, role, registration and LINE link are committed by Auth in one transaction.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  registration_id uuid;
  registration public.line_account_registrations;
  line_row public.line_users;
  basic_role_id uuid;
begin
  if new.raw_user_meta_data ->> 'account_type' = 'vendor_portal' then return new; end if;
  if new.raw_user_meta_data ->> 'line_registration_id' is null then
    insert into public.profiles (id, email, full_name, username, status, mfa_enabled)
    values (new.id, new.email, coalesce(new.raw_user_meta_data ->> 'full_name', new.email),
      nullif(btrim(lower(new.raw_user_meta_data ->> 'username')), ''), 'active', false);
    return new;
  end if;

  registration_id := (new.raw_user_meta_data ->> 'line_registration_id')::uuid;
  select * into registration from public.line_account_registrations where id = registration_id;
  if not found then raise exception using errcode = '23514', message = 'LINE_REGISTRATION_INVALID'; end if;
  select * into line_row from public.line_users where id = registration.line_user_id for update;
  select * into registration from public.line_account_registrations where id = registration_id for update;
  if not found or registration.status <> 'pending' or registration.expires_at <= now()
    or line_row.linked_user_id is not null or line_row.link_status = 'Suspended'
    or registration.username <> lower(btrim(coalesce(new.raw_user_meta_data ->> 'username', '')))
    or new.email <> registration.username || '@no-email.invalid' then
    raise exception using errcode = '23514', message = 'LINE_REGISTRATION_INVALID';
  end if;
  select id into basic_role_id from public.roles where key = 'user' and status = 'active';
  if basic_role_id is null then raise exception using errcode = '23514', message = 'LINE_USER_ROLE_UNAVAILABLE'; end if;

  insert into public.profiles (id, email, full_name, username, status, mfa_enabled, phone, account_source, last_password_change_at)
  values (new.id, new.email, registration.full_name, registration.username, 'active', false, registration.phone, 'sso', now());
  insert into public.user_roles (user_id, role_id) values (new.id, basic_role_id);
  update public.line_users set
    linked_user_id = new.id, line_sso_user_id = new.id, linked_at = now(),
    unlinked_at = null, unlinked_reason = null, full_name = registration.full_name,
    department = registration.department, employee_code = registration.claimed_employee_code,
    updated_by = new.id, link_consent_version = 'line-system-login-v1', link_consent_at = now(),
    link_consent_ip = registration.consent_ip, link_consent_user_agent = registration.consent_user_agent,
    line_sso_enabled_at = now(), line_sso_consent_ip = registration.consent_ip,
    line_sso_consent_user_agent = registration.consent_user_agent
  where id = line_row.id;
  update public.line_account_registrations set status = 'completed', user_id = new.id, completed_at = now() where id = registration.id;
  return new;
end;
$$;
