-- Opening a visit, in one request.
--
-- A click on a visit opens its window (CalendarCheckoutDialog): the visit
-- (AppointmentPanel), the charge (VisitCheckout, useVisitCharging), the forms
-- still to fill (CheckoutPending) and the next visit. Each piece read its own
-- facts, so one click was ~20 small requests, several of them one after the
-- other: the type's visit mode twice, its stage, the room, the latest plan and
-- the visits after it, the patient's counts, next visit, unpaid receipts,
-- moves and phone (twice), whether WhatsApp reaches them, whether they are a
-- minor, their pending forms, the audit trail, the services list, the visit's
-- times, its bono session, its receipts, and the receipt's lines, payments and
-- third-party charges. Production edge logs on 14-15 Dec 2026 had each of them
-- ~800-1,400 times a day, ~55-80 ms apiece of mostly fixed overhead, queueing
-- on a two-core database.
--
-- This answers all of it at once. Security invoker: every read below is the
-- caller's own, under the same row-level security (two-factor and clinic
-- scope included) as the requests it replaces. Rows are returned raw, as those
-- requests returned them, and read in the composables exactly as before.
--
-- p_parts narrows it for a reload, where one piece changed (a payment, a
-- check-in, an edit): null is everything; otherwise any of 'appointment',
-- 'facts', 'patient', 'charging', 'services', 'activity', 'plan'. A part not
-- asked for comes back null.

create or replace function public.appointment_open(p_appointment_id uuid, p_parts text[] default null)
returns jsonb
language sql
stable
security invoker
set search_path to 'public'
as $function$
  with appt as (
    select a.id, a.patient_id, a.appointment_type_id, a.room_id, a.starts_at, a.ends_at, a.checked_in_at
    from appointments a
    where a.id = p_appointment_id
  ),
  part as (
    select
      p_parts is null or 'appointment' = any(p_parts) as appointment,
      p_parts is null or 'facts' = any(p_parts) as facts,
      p_parts is null or 'patient' = any(p_parts) as patient,
      p_parts is null or 'charging' = any(p_parts) as charging,
      p_parts is null or 'services' = any(p_parts) as services,
      p_parts is null or 'activity' = any(p_parts) as activity,
      p_parts is null or 'plan' = any(p_parts) as plan
  ),
  -- The patient's latest plan, as the window reads it (by when it was made).
  latest_plan as (
    select cp.id, cp.name, cp.frequency_value, cp.frequency_unit, cp.visits_per_period, cp.total_visits, cp.started_at, cp.visit_markers, cp.next_phases
    from care_plans cp
    join appt on appt.patient_id = cp.patient_id
    where (select plan from part)
    order by cp.created_at desc
    limit 1
  )
  select case when not exists (select 1 from appt) then null else jsonb_build_object(
    -- useVideoVisit, CheckoutDialog (stage, room), useVisitCharging (timing).
    'appointment', case when (select appointment from part) then (
      select jsonb_build_object(
        'starts_at', appt.starts_at,
        'checked_in_at', appt.checked_in_at,
        'visit_mode', t.visit_mode,
        'stage', t.stage,
        'room_name', (select r.name from calendar_resources r where r.id = appt.room_id)
      )
      from appt
      left join appointment_types t on t.id = appt.appointment_type_id
    ) end,

    -- useAppointmentFacts: what the hover card and the panel's header state.
    'facts', case when (select facts from part) then (
      select jsonb_build_object(
        'visits', (
          select count(*) from appointments a
          where a.patient_id = appt.patient_id and a.status = 'completed' and a.deleted_at is null
        ),
        'next_visit_at', (
          select a.starts_at from appointments a
          where a.patient_id = appt.patient_id and a.status = 'booked' and a.deleted_at is null
            and a.id <> appt.id and a.starts_at > now()
          order by a.starts_at
          limit 1
        ),
        'unpaid', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', i.id,
            'total_cents', i.total_cents,
            'created_at', i.created_at,
            'appointments', case when ia.id is null then null else jsonb_build_object(
              'starts_at', ia.starts_at,
              'appointment_types', (select jsonb_build_object('name', it.name) from appointment_types it where it.id = ia.appointment_type_id)
            ) end
          ) order by i.created_at)
          from invoices i
          left join appointments ia on ia.id = i.appointment_id
          where i.patient_id = appt.patient_id and i.status = 'unpaid' and i.is_refund = false
        ), '[]'::jsonb),
        'reschedules', coalesce((
          select jsonb_agg(jsonb_build_object('from_starts_at', r.from_starts_at, 'to_starts_at', r.to_starts_at, 'created_at', r.created_at) order by r.created_at desc)
          from appointment_reschedules r
          where r.appointment_id = appt.id
        ), '[]'::jsonb)
      )
      from appt
    ) end,

    -- The patient: their first number (the facts' phone and the forms'
    -- WhatsApp), whether WhatsApp reaches them, whether they are a minor, and
    -- the forms they still have to fill. Also sent with 'facts', which needs
    -- the number.
    'patient', case when (select patient from part) or (select facts from part) then (
      select jsonb_build_object(
        'phone', (
          select jsonb_build_object('country_code', n.country_code, 'number', n.number)
          from patient_contact_numbers n
          where n.patient_id = appt.patient_id
          order by n.created_at
          limit 1
        ),
        'is_minor', p.is_minor,
        'whatsapp_unreachable_since', case when p.id is null then null else public.whatsapp_unreachable_since(p) end,
        'pending_docs', case when (select patient from part) then coalesce((
          select jsonb_agg(to_jsonb(d) order by d.created_at desc) from (
            select pd.id, pd.title, pd.language, pd.public_token, pd.created_at, pd.fields
            from patient_docs pd
            where pd.patient_id = appt.patient_id and pd.completed_at is null
            order by pd.created_at desc
            limit 10
          ) d
        ), '[]'::jsonb) end
      )
      from appt
      left join patients p on p.id = appt.patient_id
    ) end,

    -- useVisitCharging: the visit's bono session and every receipt on it, each
    -- with what the billing panel shows of it. Lines, payments and pending
    -- third-party charges come with every receipt that is not void or a
    -- refund, the ones the panel picks from.
    'charging', case when (select charging from part) then (
      select jsonb_build_object(
        'package_session', (
          select jsonb_build_object(
            'amount_cents', ps.amount_cents,
            'package_purchases', (select jsonb_build_object('package_name', pp.package_name) from package_purchases pp where pp.id = ps.package_purchase_id)
          )
          from package_sessions ps
          where ps.appointment_id = appt.id
          limit 1
        ),
        'invoices', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', i.id,
            'invoice_number', i.invoice_number,
            'status', i.status,
            'total_cents', i.total_cents,
            'is_refund', i.is_refund,
            'created_at', i.created_at,
            'lines', case when i.status = 'void' or i.is_refund then null else coalesce((
              select jsonb_agg(jsonb_build_object(
                'id', l.id, 'description', l.description, 'quantity', l.quantity, 'price_cents', l.price_cents,
                'service_id', l.service_id, 'package_purchase_id', l.package_purchase_id,
                'list_price_cents', l.list_price_cents, 'price_change_reason', l.price_change_reason
              ))
              from invoice_line_items l
              where l.invoice_id = i.id
            ), '[]'::jsonb) end,
            'payments', case when i.status = 'void' or i.is_refund then null else coalesce((
              select jsonb_agg(jsonb_build_object('id', pa.id, 'amount_cents', pa.amount_cents, 'method', pa.method, 'paid_at', pa.paid_at) order by pa.paid_at desc)
              from payments pa
              where pa.invoice_id = i.id
            ), '[]'::jsonb) end,
            'pending_third_party', case when i.status = 'void' or i.is_refund then null else (
              select count(*) from third_party_charges tp where tp.invoice_id = i.id and tp.status = 'pending'
            ) end
          ) order by i.created_at desc)
          from invoices i
          where i.appointment_id = appt.id
        ), '[]'::jsonb)
      )
      from appt
    ) end,

    -- The services a visit can add (useVisitCharging's list).
    'services', case when (select services from part) then coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'price_cents', s.price_cents) order by s.name)
      from services_products s
    ), '[]'::jsonb) end,

    -- The panel's trail, as appointment_panel reads it.
    'activity', case when (select activity from part) then coalesce((
      select jsonb_agg(jsonb_build_object(
        'summary', l.summary,
        'created_at', l.created_at,
        'actor', l.actor,
        'team_members', (select jsonb_build_object('full_name', m.full_name) from team_members m where m.id = l.team_member_id)
      ) order by l.created_at)
      from audit_logs l
      where l.entity_type = 'appointment'
        and l.entity_id = p_appointment_id
    ), '[]'::jsonb) end,

    -- CheckoutDialog's "Próxima cita": the plan, where this visit sits on it
    -- (the rule care_plan_marked_visits numbers visits by), and the visits
    -- already booked after this one.
    'plan', case when (select plan from part) then (
      select jsonb_build_object(
        'care_plan', (select to_jsonb(lp) from latest_plan lp),
        'visit_number', (
          select count(*)
          from appointments a, latest_plan lp
          where a.patient_id = appt.patient_id
            and a.deleted_at is null
            and a.status not in ('cancelled', 'no_show')
            and a.starts_at >= lp.started_at
            and a.starts_at <= appt.starts_at
        ),
        'future', coalesce((
          select jsonb_agg(f.j order by f.starts_at) from (
            select a.starts_at, jsonb_build_object(
              'id', a.id,
              'starts_at', a.starts_at,
              'ends_at', a.ends_at,
              'appointment_types', (select jsonb_build_object('name', ft.name, 'color', ft.color) from appointment_types ft where ft.id = a.appointment_type_id),
              'team_members', (select jsonb_build_object('full_name', fm.full_name) from team_members fm where fm.id = a.practitioner_id)
            ) as j
            from appointments a
            where a.patient_id = appt.patient_id
              and a.status = 'booked'
              and a.deleted_at is null
              and a.starts_at > greatest(now(), appt.ends_at)
            order by a.starts_at
            limit 6
          ) f
        ), '[]'::jsonb)
      )
      from appt
    ) end
  ) end;
$function$;

revoke all on function public.appointment_open(uuid, text[]) from public, anon;
grant execute on function public.appointment_open(uuid, text[]) to authenticated, service_role;
