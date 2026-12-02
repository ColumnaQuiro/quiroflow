-- Growth > AI receptionist > What it knows > "Mejoras sugeridas".
--
-- The receptionist hands a conversation to a person when it does not know
-- the answer, and a person from the clinic then answers it in the Inbox. That
-- answer was the fact the receptionist was missing, and nothing ever told it:
-- the next patient asking "¿hay sitio para aparcar?" was handed over again.
-- Across 21 Nov - 1 Dec 2026 about 45% of conversations at the two busiest
-- clinics ended with a handover. Columnaquiro's were read every morning by
-- hand and turned into knowledge cards; no other clinic had that.
--
-- Once a week (Monday 07:00 in the clinic's zone, riding on same-day-cron,
-- server/utils/receptionistSuggestions.ts) a model reads the week's handovers
-- and the times the team wrote right after the receptionist, and proposes
-- changes to the cards: a new card, lines added to a card, or a line
-- corrected. The clinic approves, edits or dismisses each one. Nothing
-- reaches the receptionist until somebody approves it.
--
-- What a suggestion carries as evidence (asked, team_said, ai_said) is the
-- model's paraphrase, told to leave out names, numbers, dates and health
-- details; conversation_keys are the Inbox's keys (a patient id, or
-- lead:<id>) for "Ver las conversaciones", text like inbox_notes', not a
-- foreign key. The evidence is cleared 30 days after a suggestion is decided
-- -- the title and lines stay, so a dismissed one is not suggested again.
--
-- Written only by the server (service role, after requireReceptionist): the
-- change it makes to the cards is a write to receptionist_config, which has
-- its own audit trigger (20261101074218_audit_receptionist_settings.sql).

create table public.receptionist_suggestions (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  kind text not null check (kind in ('new_card', 'add_lines', 'correct_line')),
  -- The knowledge card it changes (receptionist_config.knowledge[].id); null for a new card.
  card_id text,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  add_lines text[] not null default '{}',
  -- correct_line: the lines of the card it replaces, exactly as written there.
  remove_lines text[] not null default '{}',
  asked text[] not null default '{}',
  team_said text,
  ai_said text,
  -- How many conversations it comes from.
  times integer not null default 1 check (times >= 1),
  conversation_keys text[] not null default '{}',
  status text not null default 'pending' check (status in ('pending', 'applied', 'dismissed')),
  dismiss_reason text check (dismiss_reason in ('wrong', 'team_answers', 'one_off')),
  decided_at timestamptz,
  decided_by uuid references public.team_members(id) on delete set null,
  created_at timestamptz not null default now()
);

create index receptionist_suggestions_account_status on public.receptionist_suggestions (account_id, status, created_at desc);
create index receptionist_suggestions_decided_by on public.receptionist_suggestions (decided_by);

alter table public.receptionist_suggestions enable row level security;
create policy "receptionist settings read receptionist_suggestions" on public.receptionist_suggestions
  for select
  using (is_account_member(account_id) and has_permission(account_id, 'communication_config'));
select public.require_two_factor_on('public.receptionist_suggestions');
-- RLS has a read policy only: the server writes, with the service role.
select public.grant_data_api('public.receptionist_suggestions');

-- When an account's suggestions were last looked for, so the weekly run
-- happens once per Monday however many ticks fall in its window, and the
-- page can say when it last looked.
create table public.receptionist_suggestion_runs (
  account_id uuid primary key references public.accounts(id) on delete cascade,
  -- The clinic-local date the weekly run claimed.
  ran_on date,
  ran_at timestamptz,
  episodes integer not null default 0,
  suggested integer not null default 0
);

alter table public.receptionist_suggestion_runs enable row level security;
create policy "receptionist settings read receptionist_suggestion_runs" on public.receptionist_suggestion_runs
  for select
  using (is_account_member(account_id) and has_permission(account_id, 'communication_config'));
select public.require_two_factor_on('public.receptionist_suggestion_runs');
select public.grant_data_api('public.receptionist_suggestion_runs');
