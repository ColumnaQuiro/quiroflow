-- A form is saved while the patient writes it.
--
-- The answers only reached the clinic with "Submit". A first-visit form of a
-- hundred questions takes half an hour; a patient who closed the page, or
-- whose submit was refused by a question they did not see, lost all of it and
-- the clinic saw nothing. One said she had sent hers and there was no trace.
--
-- The page now calls this every few seconds with the answers that changed. It
-- is save_public_patient_doc without completing: the same rules on what a
-- link may write (20261003134945), and the same refusal once completed.
-- Nothing reaches the patient's record until the form is submitted.
--
-- A draft is not audited: a row in audit_logs carries the whole form before
-- and after, and one every few seconds would bury the log. Submitting it, and
-- everything staff do to it, is audited as before.
--
-- get_public_patient_doc already returns an open form with its values, which
-- is how the patient finds their answers again from the same link. It still
-- returns nothing of a completed one.

create or replace function public.save_public_patient_doc_draft(p_token uuid, p_fields jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform set_config('quiroflow.doc_draft', '1', true);
  perform public.save_public_patient_doc(p_token, p_fields, false);
  perform set_config('quiroflow.doc_draft', '', true);
end;
$$;

revoke execute on function public.save_public_patient_doc_draft(uuid, jsonb) from public;
grant execute on function public.save_public_patient_doc_draft(uuid, jsonb) to anon, authenticated;

drop trigger trg_audit_patient_docs on public.patient_docs;
create trigger trg_audit_patient_docs after insert or update or delete on public.patient_docs
  for each row
  when (coalesce(current_setting('quiroflow.doc_draft', true), '') <> '1')
  execute function public.fn_audit_log('patient_doc');
