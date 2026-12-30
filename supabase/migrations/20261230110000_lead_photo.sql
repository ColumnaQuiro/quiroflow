-- The profile photo of a lead who wrote on Instagram, for the Inbox.
--
-- Meta's link to it stops working after a few days, so the webhook keeps a
-- small copy (server/utils/instagramPhoto.ts) in patient-photos, under
-- <account>/leads/<lead>/. The same bucket as a patient's own photo: it is an
-- avatar too, and the Inbox shows whichever of the two there is.
alter table public.leads
  add column photo_storage_path text,
  add column photo_checked_at timestamptz;

comment on column public.leads.photo_storage_path is
  'Our copy of their Instagram profile photo, in the patient-photos bucket. Null = none, or not read yet.';
comment on column public.leads.photo_checked_at is
  'When the photo counts as last read from Instagram; it is read again 30 days later, when they next write.';

-- storage_orphan_report: a lead's photo is not an orphan. Patched in place, so
-- nothing added to the function since is lost.
do $$
declare
  v_def text;
  v_old text := 'when ''patient-photos'' then not exists (';
begin
  select pg_get_functiondef('public.storage_orphan_report(uuid)'::regprocedure) into v_def;
  if position(v_old in v_def) = 0 then
    raise exception 'storage_orphan_report no longer reads patient-photos the way this migration expects';
  end if;
  execute replace(v_def, v_old, 'when ''patient-photos'' then not exists (
          select 1 from leads l where l.account_id = p_account_id and l.photo_storage_path = o.name
        ) and not exists (');
end;
$$;
