-- Reports › Leads (pages/reports/leads.vue): what happened to each lead of a
-- period, with the two times the report shows beside the funnel.
--
-- growth_lead_progress() answers yes or no -- was it messaged, booked,
-- attended -- and the Growth dashboard and the Reports funnel count from it.
-- The leads report needs WHEN as well:
--
--   first_contact_at     -- the first message that reached them (a WhatsApp
--                           sent, delivered or read, or an email that did not
--                           fail or bounce), for "time to first contact".
--   first_appointment_*  -- their first visit on or after the day they came
--                           in, and whether they came to it, for the list.
--
-- The yes/no columns are repeated, worked out exactly as
-- growth_lead_progress() does, so the report reads one function and its
-- funnel still counts the way Growth's does. That function is left alone.
--
-- Security invoker, like growth_lead_progress(): the caller's own RLS
-- (two-factor included) decides what it sees, and it creates no table.

create or replace function public.growth_lead_report(p_account_id uuid, p_since timestamptz, p_until timestamptz default null)
returns table (
  lead_id uuid,
  contacted boolean,
  booked boolean,
  attended boolean,
  appointment_due boolean,
  first_contact_at timestamptz,
  first_appointment_at timestamptz,
  first_appointment_attended boolean
)
language sql
stable
security invoker
set search_path to 'public'
as $function$
  select l.id,
         c.first_at is not null,
         a.first_at is not null,
         exists (
           select 1 from appointments x
            where x.patient_id = l.patient_id
              and x.deleted_at is null
              and x.starts_at >= date_trunc('day', l.created_at)
              and x.status not in ('cancelled', 'no_show')
              and (x.checked_in_at is not null or x.status = 'completed')
         ),
         exists (
           select 1 from appointments x
            where x.patient_id = l.patient_id
              and x.deleted_at is null
              and x.starts_at >= date_trunc('day', l.created_at)
              and x.starts_at < now()
         ),
         c.first_at,
         a.first_at,
         a.came
    from leads l
    left join lateral (
      select least(
               (select min(w.created_at) from whatsapp_messages w
                 where w.lead_id = l.id
                   and w.direction = 'outbound'
                   and w.status in ('sent', 'delivered', 'read')),
               (select min(e.sent_at) from email_messages e
                 where e.lead_id = l.id
                   and not e.dry_run
                   and e.failed_at is null
                   and e.bounced_at is null)
             ) as first_at
    ) c on true
    -- Any appointment counts as booked, a cancelled one included, as in
    -- growth_lead_progress(): it was booked, and the show rate is where not
    -- turning up is counted.
    left join lateral (
      select x.starts_at as first_at,
             (x.status not in ('cancelled', 'no_show') and (x.checked_in_at is not null or x.status = 'completed')) as came
        from appointments x
       where x.patient_id = l.patient_id
         and x.deleted_at is null
         and x.starts_at >= date_trunc('day', l.created_at)
       order by x.starts_at
       limit 1
    ) a on true
   where l.account_id = p_account_id
     and l.deleted_at is null
     and l.created_at >= p_since
     and (p_until is null or l.created_at <= p_until);
$function$;

revoke all on function public.growth_lead_report(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.growth_lead_report(uuid, timestamptz, timestamptz) to authenticated;
