-- Quick text: a clinic's short sentences, added to a visit note with one tap
-- (the buttons above the note) or by typing "/" and the phrase's name in any
-- box of it. Settings > Quick text; utils/notePhrases.ts.
--
-- Asked for by a US clinic coming from Pure Chiro Notes, whose "macros" did
-- this: press EXAM and "The member came in for an initial chiropractic new
-- client detailed exam…" is written for you. A note template
-- (note_templates) is the shape a note opens in; a phrase goes wherever the
-- cursor is, in any note, as often as it is wanted.
--
-- Keyed by account, not patient: nothing for merge_patients or
-- anonymize_patient to move or remove.

create table public.note_phrases (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  -- What the button says and what follows "/" ("EXAM", "ROF").
  name text not null check (length(btrim(name)) between 1 and 40),
  body text not null check (length(btrim(body)) between 1 and 4000),
  -- Where a tapped phrase goes when no box of the note has had the cursor.
  -- Null: the note's first box.
  section text check (section in ('Subjective', 'Objective', 'Action', 'Plan')),
  -- The appointment types whose notes show it as a button; empty, every
  -- type. Not a foreign key: an archived or deleted type simply stops
  -- matching. "/" finds every phrase whatever the visit.
  appointment_type_ids uuid[] not null default '{}',
  created_by uuid references public.team_members(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index note_phrases_account_idx on public.note_phrases (account_id, name);
create index note_phrases_created_by_idx on public.note_phrases (created_by);

comment on table public.note_phrases is
  'Quick text (Settings > Quick text): short sentences added to a visit note from a button or by typing "/" and the name. A note keeps the words, not a link to the phrase.';

alter table public.note_phrases enable row level security;

-- Everyone in the clinic reads them (they write the notes); the people who
-- may change the clinic's set-up change them, as with note templates.
create policy "staff read note_phrases" on public.note_phrases for select
  using (account_id in (select public.my_member_account_ids()));
create policy "staff manage note_phrases" on public.note_phrases for all
  using (public.is_account_member(account_id) and public.has_permission(account_id, 'settings_access') and public.has_permission(account_id, 'clinic_config'))
  with check (public.is_account_member(account_id) and public.has_permission(account_id, 'settings_access') and public.has_permission(account_id, 'clinic_config'));

select public.require_two_factor_on('public.note_phrases');
select public.grant_data_api('public.note_phrases');

create or replace function public.note_phrases_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
create trigger note_phrases_touch
  before update on public.note_phrases
  for each row execute function public.note_phrases_touch();

-- Audit trail: a clinic setting, and words that end up in clinical notes.
do $$
declare
  v_types text[];
begin
  select array_agg(distinct m[1]) into v_types
  from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '([a-z][a-z_]*)', 'g') m
  where c.conname = 'audit_logs_entity_type_check' and c.conrelid = 'public.audit_logs'::regclass
    and m[1] not in ('entity_type', 'text');
  v_types := array(select distinct x from unnest(coalesce(v_types, '{}') || array['note_phrase']) x order by 1);

  alter table public.audit_logs drop constraint audit_logs_entity_type_check;
  execute format('alter table public.audit_logs add constraint audit_logs_entity_type_check check (entity_type = any (%L::text[]))', v_types);
end;
$$;
create trigger trg_audit_note_phrases after insert or update or delete on public.note_phrases
  for each row execute function public.fn_audit_log('note_phrase', 'updated_at');
