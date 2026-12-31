-- A form question can be linked to one of the clinic's own patient fields
-- (Settings > Patient record > Fields), not only to a column of patients.
--
-- A US clinic asks "What is your state?" on every intake form and there is no
-- such column; adding one would answer that question and none of the next.
-- The clinic makes a "State" field and links the question to it:
-- DocField.patientField holds 'attr_<key>', the same token the field already
-- has as a merge field, and completing the form writes the answer to
-- patient_attribute_values.
--
-- A trigger, as patient_docs_record_sms_consent is (20261217205801), and not
-- one more branch of save_public_patient_doc: it does not restate that
-- function. The link is read from the stored block, then from the template
-- the document came from; both are written by staff, never by the caller.
--
-- Which question can fill which field is utils/patientAttributes.ts
-- (attributeKindsForBlock); keep the two in step. An answer that does not
-- fit its field is left on the form and skipped here: a patient's form is
-- never refused over it. An empty answer never clears what the record holds.

create or replace function public.patient_docs_fill_custom_fields()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_block jsonb;
  v_link text;
  v_attr public.patient_attributes;
  v_type text;
  v_value text;
  v_place int;
begin
  if new.completed_at is null or new.patient_id is null or jsonb_typeof(new.fields) is distinct from 'array' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.completed_at is not null then
    return new;
  end if;

  for v_block in select f from jsonb_array_elements(new.fields) f loop
    v_type := v_block->>'type';
    if v_type is null or v_type not in ('short_text', 'long_text', 'date', 'choice', 'checkbox') then
      continue;
    end if;

    v_link := coalesce(
      v_block->>'patientField',
      (select tf->>'patientField'
         from public.doc_templates t
         cross join lateral jsonb_array_elements(case when jsonb_typeof(t.fields) = 'array' then t.fields else '[]'::jsonb end) tf
        where t.id = new.template_id and tf->>'id' = v_block->>'id'
        limit 1));
    if v_link is null or left(v_link, 5) <> 'attr_' then
      continue;
    end if;

    select * into v_attr from public.patient_attributes a
     where a.account_id = new.account_id and a.key = substr(v_link, 6) and a.archived_at is null;
    if not found then
      continue;
    end if;

    -- A box left unticked is not a "no": it says nothing.
    if v_type = 'checkbox' then
      if v_attr.kind <> 'boolean' or v_block->'value' is distinct from 'true'::jsonb then
        continue;
      end if;
      v_value := 'true';
    else
      if jsonb_typeof(v_block->'value') is distinct from 'string' then
        continue;
      end if;
      v_value := btrim(v_block->>'value');
      if v_value = '' then
        continue;
      end if;

      if v_type = 'date' then
        if v_attr.kind <> 'date' then continue; end if;
      elsif v_type = 'choice' then
        if v_attr.kind not in ('choice', 'text', 'long_text') then continue; end if;
        -- Answered on a translated copy: kept in the original's wording.
        if jsonb_typeof(v_block->'sourceOptions') = 'array' and jsonb_typeof(v_block->'options') = 'array' then
          select (o.ord - 1)::int into v_place
            from jsonb_array_elements_text(v_block->'options') with ordinality o(txt, ord)
           where btrim(o.txt) = v_value limit 1;
          if found then
            v_value := coalesce(btrim(v_block->'sourceOptions'->>v_place), v_value);
          end if;
        end if;
      elsif v_attr.kind = 'number' then
        -- "1,200" is a thousand to some and one and a bit to others: left out.
        if v_value ~ '^-?[0-9]{1,3}(,[0-9]{3})+$' then continue; end if;
        v_value := replace(v_value, ',', '.');
      elsif v_attr.kind = 'text' then
        v_value := btrim(regexp_replace(v_value, '[[:cntrl:]]+', ' ', 'g'));
      elsif v_attr.kind <> 'long_text' then
        continue;
      end if;
    end if;

    -- patient_attribute_values_check decides whether the value is one the
    -- field takes; a refusal is about this answer only.
    begin
      insert into public.patient_attribute_values as v (account_id, patient_id, attribute_id, value)
      values (new.account_id, new.patient_id, v_attr.id, v_value)
      on conflict (patient_id, attribute_id) do update
        set value = excluded.value, updated_by = null
        where v.value is distinct from excluded.value;
    exception
      when raise_exception or check_violation or data_exception then
        null;
    end;
  end loop;
  return new;
end;
$$;

revoke execute on function public.patient_docs_fill_custom_fields() from public, anon, authenticated;

create trigger trg_patient_docs_fill_custom_fields
  after insert or update of completed_at on public.patient_docs
  for each row execute function public.patient_docs_fill_custom_fields();
