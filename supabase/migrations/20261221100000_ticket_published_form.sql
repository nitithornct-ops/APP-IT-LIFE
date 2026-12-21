-- Store the published revision and requester inputs in the same insert as the ticket.
alter table public.tickets
  add column intake_template_id uuid,
  add column intake_template_version integer,
  add column intake_values jsonb not null default '{}'::jsonb,
  add constraint ticket_intake_version_fk foreign key (intake_template_id, intake_template_version)
    references public.form_template_versions(template_id, version) match full,
  add constraint ticket_intake_object check (jsonb_typeof(intake_values) = 'object' and octet_length(intake_values::text) <= 100000);
