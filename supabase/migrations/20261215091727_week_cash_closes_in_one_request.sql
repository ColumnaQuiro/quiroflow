-- A week's cash closes in one request.
--
-- The calendar's "Cierres de la semana" (composables/useWeekCloses.ts) read
-- the week's cash shifts, payments and bono sessions as three requests every
-- time the week changed: ~1,230 times a day each on 14 Dec 2026, 3,700
-- requests on a two-core database where requests fired together queue
-- behind each other. One security-invoker function answers all three from
-- the caller's own policies, exactly as the three selects did: cash_shifts
-- still needs payments_allocate, and without it the shifts come back empty.
--
-- No page cap: the selects were paged by 1,000 because the API caps a
-- select there and a week's payments can pass it; a jsonb value is not cut.
create or replace function public.week_cash_closes(p_account_id uuid, p_from timestamptz, p_to timestamptz)
returns jsonb
language sql
stable
set search_path to 'public'
as $function$
  select jsonb_build_object(
    'shifts', coalesce((
      select jsonb_agg(to_jsonb(s) order by s.opened_at) from (
        select opened_at, closed_at, note, counted_cash_cents, expected_cash_cents, late_closed_at
        from cash_shifts
        where account_id = p_account_id and opened_at >= p_from and opened_at < p_to
      ) s
    ), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(to_jsonb(p) order by p.paid_at) from (
        select amount_cents, method, paid_at
        from payments
        where account_id = p_account_id and paid_at >= p_from and paid_at < p_to
      ) p
    ), '[]'::jsonb),
    'bono_session_times', coalesce((
      select jsonb_agg(used_at order by used_at)
      from package_sessions
      where account_id = p_account_id and used_at >= p_from and used_at < p_to
    ), '[]'::jsonb)
  )
$function$;

revoke all on function public.week_cash_closes(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.week_cash_closes(uuid, timestamptz, timestamptz) to authenticated;
