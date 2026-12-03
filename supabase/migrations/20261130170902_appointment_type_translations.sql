-- Each appointment type's name and description in English and French, for
-- the booking page in those languages.
--
-- The page speaks Spanish, English and French (utils/bookingLanguage.ts),
-- but a service is whatever the clinic typed: a patient reading the page in
-- English still chose between "Primera visita" and "Revisión". The words are
-- made by AI when a type is saved (server/utils/serviceTranslate.ts), and
-- the clinic sees and corrects them in Settings -> Appointment types.
--
-- appointment_types.online_translations, null for none (every row today):
--
--   { "from": { "name": "Primera visita", "description": "..." | null },
--     "en":   { "name": "First visit",    "description": "..." | null },
--     "fr":   { "name": "Première visite", "description": "..." | null } }
--
-- "from" is the name and description the translations were made from. When
-- the clinic renames the type, they no longer match and the page shows the
-- Spanish rather than a translation of the old name, until the next save or
-- the booking page's own fill (server/api/public-booking/
-- service-translations.post.ts) makes new ones. utils/serviceTranslations.ts
-- is where that comparison lives.
--
-- No new table and no patient_id; trg_audit_appointment_types records the
-- change like any other column of the type.

alter table public.appointment_types
  add column if not exists online_translations jsonb;

alter table public.appointment_types
  drop constraint if exists appointment_types_online_translations_check;
alter table public.appointment_types
  add constraint appointment_types_online_translations_check
  check (
    online_translations is null
    or (jsonb_typeof(online_translations) = 'object' and octet_length(online_translations::text) <= 12000)
  );

comment on column public.appointment_types.online_translations is 'The type''s name and online_description in English and French for the booking page: {from:{name,description}, en:{...}, fr:{...}}. Used only while "from" matches the current name and description; null for none.';

-- What the booking page reads beside get_appointment_type_slots_per_day,
-- rather than by restating get_public_booking_info. Anon's, like the booking
-- page: one object per type that is offered online and has one.
create or replace function public.get_appointment_type_translations(p_type_ids uuid[])
returns table(appointment_type_id uuid, online_translations jsonb)
language sql
stable
security definer
set search_path to 'public'
as $function$
  select t.id, t.online_translations
  from appointment_types t
  where t.id = any(p_type_ids)
    and t.online_booking_enabled
    and t.archived_at is null
    and t.online_translations is not null;
$function$;

revoke all on function public.get_appointment_type_translations(uuid[]) from public;
grant execute on function public.get_appointment_type_translations(uuid[]) to anon, authenticated, service_role;
