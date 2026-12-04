-- "Tomar el control" for a patient's conversation, as a lead's already had
-- (leads.ai_state = 'paused'): a person takes the conversation off the
-- receptionist and it writes nothing there -- no reply, no draft, no
-- follow-up -- until somebody hands it back.
--
-- Until now a patient's thread had no such switch: a person replying kept
-- the receptionist quiet for an hour (autoReplyHeldBack), and after that it
-- answered again. A clinic dealing with something delicate by hand asked to
-- switch it off for that one conversation (4 Dec 2026).
--
-- One row per paused conversation; deleting it hands the conversation back.
-- Keyed by conversation_key like the Inbox's other per-conversation tables
-- (inbox_reply_drafts, inbox_notes) -- the patient's id for a patient's
-- thread -- so no patient_id column and nothing for merge_patients or
-- anonymize_patient to move: a pause left on a merged duplicate silences
-- nobody, and holds nothing personal.
--
-- paused_by is who took it, shown in the banner ("Ana ha tomado el
-- control") so a second person sees it is already someone's. It must be the
-- person inserting the row: the policy checks it, so nobody can pause in a
-- colleague's name.

create table public.inbox_ai_pauses (
  account_id uuid not null references public.accounts(id) on delete cascade,
  conversation_key text not null,
  paused_by uuid references public.team_members(id) on delete set null,
  paused_at timestamptz not null default now(),
  primary key (account_id, conversation_key)
);

alter table public.inbox_ai_pauses enable row level security;
create policy "inbox staff read inbox_ai_pauses" on public.inbox_ai_pauses
  for select
  using (is_account_member(account_id) and has_permission(account_id, 'inbox_access'));
create policy "inbox staff pause inbox_ai_pauses" on public.inbox_ai_pauses
  for insert
  with check (is_account_member(account_id) and has_permission(account_id, 'inbox_access') and paused_by = current_team_member_id(account_id));
create policy "inbox staff hand back inbox_ai_pauses" on public.inbox_ai_pauses
  for delete
  using (is_account_member(account_id) and has_permission(account_id, 'inbox_access'));
select public.require_two_factor_on('public.inbox_ai_pauses');

-- The Data API grants (service_role too: the receptionist's tick reads it).
-- There is no update policy, so a pause is only ever created or removed.
select public.grant_data_api('public.inbox_ai_pauses');
