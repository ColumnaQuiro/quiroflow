-- A public form link now says which language the document is written in, so
-- the page can declare it (<html lang>) instead of the interface language of
-- whoever opens it.
--
-- A patient with a phone in Catalan opened a Spanish form under lang="en":
-- the interface fell back to English for any language it does not have, and
-- the page said so over the Spanish text. Chrome then offered to translate
-- "from English" into Catalan and left every Spanish word as it was. The
-- clinic heard about a form "half Spanish, half Catalan, full of spelling
-- mistakes".
--
-- patient_docs.language is the translation the form was sent in (en, fr, ca),
-- or null for the clinic's own words, which are Spanish
-- (utils/docTranslations.ts). Only a key is added: an older page reading this
-- ignores it.

create or replace function get_public_patient_doc(p_token uuid)
returns jsonb
language sql
security definer
stable
set search_path = public
as $$
  select jsonb_build_object(
    'title', case when d.completed_at is null then d.title end,
    'fields', case when d.completed_at is null then d.fields else '[]'::jsonb end,
    'completed_at', d.completed_at,
    'account_name', a.name,
    'language', coalesce(d.language, 'es')
  )
  from patient_docs d
  join accounts a on a.id = d.account_id
  where d.public_token = p_token
$$;

revoke execute on function get_public_patient_doc(uuid) from public;
grant execute on function get_public_patient_doc(uuid) to anon, authenticated;
