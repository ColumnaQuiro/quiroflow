-- The home widget's "still to collect on this month's bonos" takes a
-- Quirocitas plazo off a Quirocitas bono a second time.
--
-- An imported bono's owed_cents is the old system's own outstanding figure,
-- already net of every payment made there, so only money taken here comes
-- off it (utils/bonoOwed.ts). The widget restates that rule in SQL and, like
-- the TypeScript until this change, knew only PracticeHub's payments
-- ('phpay-'). Quirocitas' come in as 'QC-pay-', and the first plazo of every
-- Quirocitas bono is linked to it, so each one read a plazo less than owed:
-- one clinic's open bonos summed 7,831 EUR where Quirocitas said 24,152.
--
-- It also matches the TypeScript on the other side now: an imported payment
-- linked to a bono SOLD here does pay it, since nothing was netted from that
-- bono's figure. The widget used to leave a 'phpay-' payment out there too.
--
-- Patched in place, as 20261111191500 did for its time zone check, rather
-- than restated: the rest of the function stays exactly what production
-- runs, and a definition that no longer has the line this expects stops the
-- migration instead of being overwritten.
do $$
declare
  v_def text;
  v_old constant text := $old$sum(p.amount_cents) filter (where coalesce(p.external_reference, '') not like 'phpay-%') as here_cents$old$;
  v_new constant text := $new$sum(p.amount_cents) filter (where b.external_reference is null or not (coalesce(p.external_reference, '') like 'phpay-%' or coalesce(p.external_reference, '') like 'QC-pay-%')) as here_cents$new$;
begin
  select pg_get_functiondef('public.get_home_widget(uuid, text)'::regprocedure) into v_def;
  if position(v_old in v_def) > 0 then
    execute replace(v_def, v_old, v_new);
  elsif position($q$like 'QC-pay-%'$q$ in v_def) = 0 then
    raise exception 'get_home_widget no longer sums bono payments the way this migration expects';
  end if;
end $$;
