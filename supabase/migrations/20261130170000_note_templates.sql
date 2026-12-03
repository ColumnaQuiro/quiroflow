-- Note templates: the visit note in the shape each clinic gives it.
--
-- A visit note has been one text column holding four fixed sections
-- (Subjective / Objective / Action / Plan, utils/visitNote.ts). A clinic that
-- examines a new patient against its own list -- condition, the three kinds
-- of stress, lifestyle, medical history, the exam -- had nowhere to put that
-- list. In PracticeHub they built it as a "Practitioner" custom form, filled
-- it in beside the visit, and retyped into it what the patient had already
-- answered on the intake form. One clinic's 679 imported first-visit notes
-- are those forms, about 1,950 characters each; its notes written here
-- average 24.
--
-- So a note can now follow a template (Settings > Note templates): the same
-- blocks a patient form is built from (utils/docFields.ts), filled in by the
-- practitioner on My Day. SOAP stays as it is, and is what a visit with no
-- template gets.
--
-- Keyed by account, not patient: nothing for merge_patients or
-- anonymize_patient to move or remove. visit_notes has no patient_id either;
-- it reaches the patient through its appointment, as before.

create table public.note_templates (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  -- DocField[] (utils/docFields.ts), with no answers in it. A 'heading' block
  -- starts a section.
  fields jsonb not null default '[]'::jsonb check (jsonb_typeof(fields) = 'array'),
  -- The appointment types whose visits open this template on their own. Not a
  -- foreign key: an archived or deleted type simply stops matching.
  appointment_type_ids uuid[] not null default '{}',
  -- 'PH-form-template-<id>' for one imported from PracticeHub, and the names
  -- its form builder gave each field ("textarea-1694415542739"). A
  -- PracticeHub note does not say which form it was written on; it carries
  -- those names, and that is how the import finds its template.
  external_reference text,
  external_fields text[],
  created_by uuid references public.team_members(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index note_templates_account_idx on public.note_templates (account_id, name);
create unique index note_templates_account_external_reference
  on public.note_templates (account_id, external_reference)
  where external_reference is not null;

comment on table public.note_templates is
  'Clinic-defined visit note templates (Settings > Note templates). A note written on one keeps its own copy of the blocks in visit_notes.fields, so editing or deleting a template never changes a note.';

alter table public.note_templates enable row level security;

-- Everyone in the clinic reads them (My Day opens a visit on one); the people
-- who may change the clinic's set-up change them, as with care plan templates.
create policy "staff read note_templates" on public.note_templates for select
  using (account_id in (select public.my_member_account_ids()));
create policy "staff manage note_templates" on public.note_templates for all
  using (public.is_account_member(account_id) and public.has_permission(account_id, 'settings_access') and public.has_permission(account_id, 'clinic_config'))
  with check (public.is_account_member(account_id) and public.has_permission(account_id, 'settings_access') and public.has_permission(account_id, 'clinic_config'));

select public.require_two_factor_on('public.note_templates');
select public.grant_data_api('public.note_templates');

create or replace function public.note_templates_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
create trigger note_templates_touch
  before update on public.note_templates
  for each row execute function public.note_templates_touch();

-- Audit trail: a template decides what every practitioner is asked to record.
do $$
declare
  v_types text[];
begin
  select array_agg(distinct m[1]) into v_types
  from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '([a-z][a-z_]*)', 'g') m
  where c.conname = 'audit_logs_entity_type_check' and c.conrelid = 'public.audit_logs'::regclass
    and m[1] not in ('entity_type', 'text');
  v_types := array(select distinct x from unnest(coalesce(v_types, '{}') || array['note_template']) x order by 1);

  alter table public.audit_logs drop constraint audit_logs_entity_type_check;
  execute format('alter table public.audit_logs add constraint audit_logs_entity_type_check check (entity_type = any (%L::text[]))', v_types);
end;
$$;
create trigger trg_audit_note_templates after insert or update or delete on public.note_templates
  for each row execute function public.fn_audit_log('note_template', 'updated_at');

-- ---------------------------------------------------------------------------
-- The note itself.
--
-- `fields` is the note's own copy of the template's blocks with the answers
-- in them, and `template_name` what the template was called when the note was
-- written: a note has to read the same after its template is edited, renamed
-- or deleted, so it points back at the template only to find "the last note
-- written on this one".
--
-- `body` stays, and stays readable: a templated note writes it as plain
-- "Label: answer" lines under each section's heading. Everything that has
-- only ever known `body` -- the phone app already installed, the clinical
-- history PDF, the previous-visit card, a search -- goes on showing the whole
-- note.

-- compat-ok: the foreign key is visit_notes -> note_templates, a pair nothing embeds yet (note_templates is new in this file). The embed the check points at, pages/practitioner.vue's visit_notes(appointment_id), is appointments -> visit_notes, which still has the one relationship it had.
alter table public.visit_notes
  add column template_id uuid references public.note_templates(id) on delete set null,
  add column template_name text,
  add column fields jsonb check (fields is null or jsonb_typeof(fields) = 'array');

create index visit_notes_template_idx on public.visit_notes (template_id) where template_id is not null;

-- Something that only knows `body` can still rewrite it -- the phone app's
-- note box does. The blocks would then say one thing and the text another,
-- and the screens that prefer the blocks would show the old note. So a write
-- that changes the text and leaves the blocks untouched drops the blocks, and
-- with them the template they were of: the note becomes the text it now is.
-- A writer that knows about blocks sends both, and is left alone.
create or replace function public.visit_notes_fields_follow_body()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.fields is not null
     and new.body is distinct from old.body
     and new.fields is not distinct from old.fields then
    new.fields := null;
    new.template_id := null;
    new.template_name := null;
  end if;
  return new;
end;
$$;
create trigger visit_notes_fields_follow_body
  before update on public.visit_notes
  for each row execute function public.visit_notes_fields_follow_body();
