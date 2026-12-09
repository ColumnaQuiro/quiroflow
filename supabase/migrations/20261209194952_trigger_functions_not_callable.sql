-- Trigger functions are not something anybody calls.
--
-- Every function in public is created executable by PUBLIC, so the 31
-- SECURITY DEFINER trigger functions (seed_*, patients_drop_*_on_anonymize,
-- appointments_*, ...) showed up in Supabase's advisor as "callable by
-- signed-out users". They are not, in practice: Postgres refuses to call a
-- trigger function outside a trigger. But the grant is noise that hides the
-- functions in that list that really are public, so it goes.
--
-- Firing a trigger does not check EXECUTE (only CREATE TRIGGER does), so a
-- trigger keeps running for every role whose statement fires it. Checked on
-- 9 Dec 2026: a trigger whose function anon could not execute still
-- rewrote anon's insert.
--
-- A trigger function created after this one gets the default grant back;
-- that is harmless for the same reason.
do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.prorettype = 'trigger'::regtype
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end
$$;
