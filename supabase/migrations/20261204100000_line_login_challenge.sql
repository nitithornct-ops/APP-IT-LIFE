-- Reuse the one-time login broker for LINE without sharing the password-login flow.
alter table public.login_challenges drop constraint if exists login_challenges_flow_check;
alter table public.login_challenges
  add constraint login_challenges_flow_check check (flow in ('internal', 'vendor', 'line'));
