-- Reports > Sent forms: every form sent to a patient, how it went, and how
-- far the patient has got with it.
--
-- Until now patient_docs said only that a copy of a form was made and, later,
-- completed. It did not say whether the copy was ever sent (one copy is made,
-- sent, and sent again in every reminder), on which channel, nor whether the
-- patient had opened it. The desk could not tell "never looked at it" from
-- "stopped halfway", and had no way to withdraw a form sent by mistake.
--
--   patient_doc_sends           one row per send: channel, where to, who by.
--   patient_docs.first_opened_at  the patient's page showed it to them.
--   patient_docs.started_at       they wrote their first answer.
--   patient_docs.cancelled_at     the clinic withdrew it; the link stops working.

-- compat-ok: nothing embeds team_members from patient_docs, or patient_docs from team_members; the embeds the check lists are on other tables.
alter table public.patient_docs
  add column first_opened_at timestamptz,
  add column started_at timestamptz,
  add column cancelled_at timestamptz,
  add column cancelled_by uuid references public.team_members(id) on delete set null;

-- No patient_id, on purpose: a send belongs to its form. It follows the form
-- when two records are merged (merge_patients moves patient_docs) and goes
-- with it when a record is anonymised or deleted (on delete cascade).
--
-- Not audited either: it is itself a log, only ever added to.
create table public.patient_doc_sends (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  doc_id uuid not null references public.patient_docs(id) on delete cascade,
  -- 'link': copied, to paste somewhere else. 'unknown': made before sends were recorded.
  channel text not null check (channel in ('whatsapp', 'sms', 'email', 'link', 'unknown')),
  recipient text,
  sent_by uuid references public.team_members(id) on delete set null,
  automatic boolean not null default false,
  rule_id uuid references public.automation_rules(id) on delete set null,
  sent_at timestamptz not null default now()
);
create index patient_doc_sends_account_sent_idx on public.patient_doc_sends (account_id, sent_at desc);
create index patient_doc_sends_doc_sent_idx on public.patient_doc_sends (doc_id, sent_at desc);
create index patient_doc_sends_rule_idx on public.patient_doc_sends (rule_id) where rule_id is not null;
create index patient_doc_sends_sent_by_idx on public.patient_doc_sends (sent_by) where sent_by is not null;

alter table public.patient_doc_sends enable row level security;

-- Whoever can see the form can see how it was sent: the subquery runs under
-- patient_docs' own policies (patient scope, own-documents scope).
create policy "staff read patient_doc_sends" on public.patient_doc_sends for select
  using (
    account_id in (select public.my_member_account_ids())
    and exists (select 1 from public.patient_docs d where d.id = doc_id)
  );
create policy "staff record patient_doc_sends" on public.patient_doc_sends for insert
  with check (
    public.is_account_member(account_id)
    and not automatic
    and rule_id is null
    and (account_id, sent_by) in (select i.account_id, i.team_member_id from public.my_team_member_identities() i)
    and exists (select 1 from public.patient_docs d where d.id = doc_id and d.account_id = patient_doc_sends.account_id)
  );

select public.require_two_factor_on('public.patient_doc_sends');
select public.grant_data_api('public.patient_doc_sends');

-- The forms made before this, so the report does not start empty. All that is
-- known of them is when they were made and by whom. Imported history was
-- never sent from here, and a document that asks nothing was never a form.
insert into public.patient_doc_sends (account_id, doc_id, channel, sent_by, automatic, sent_at)
select d.account_id, d.id, 'unknown', d.created_by, false, d.created_at
from public.patient_docs d
where d.external_reference is null
  and d.patient_id is not null
  and d.fields @? '$[*] ? (@.type != "heading" && @.type != "text")';

-- A cancelled form takes no more answers, from the link or from a page that
-- was already open. On the table rather than in save_public_patient_doc, so
-- it holds for every way of writing one.
create or replace function public.patient_docs_refuse_cancelled()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.cancelled_at is not null and new.cancelled_at is not null
     and (new.fields is distinct from old.fields or new.completed_at is distinct from old.completed_at) then
    raise exception 'This document has been cancelled';
  end if;
  return new;
end;
$$;
create trigger trg_patient_docs_refuse_cancelled
  before update of fields, completed_at on public.patient_docs
  for each row execute function public.patient_docs_refuse_cancelled();

-- The patient's link: nothing at all for a cancelled form, which the page
-- shows as a link that is no longer valid. As 20261210140512 otherwise.
create or replace function public.get_public_patient_doc(p_token uuid)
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
    and d.cancelled_at is null
$$;
revoke execute on function public.get_public_patient_doc(uuid) from public;
grant execute on function public.get_public_patient_doc(uuid) to anon, authenticated;

-- Called by the page once it is on screen, not by the read above: WhatsApp
-- and email providers fetch a link to preview it, and that is not the patient.
-- Nor is somebody of the clinic opening it from the record to check it.
-- updated_at stays as it was: it says whether anyone has answered
-- (utils/formCopy.ts). Not audited, like a draft (20261230100900).
create or replace function public.mark_public_patient_doc_opened(p_token uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform set_config('quiroflow.doc_draft', '1', true);
  update patient_docs d
  set first_opened_at = now()
  where d.public_token = p_token
    and d.first_opened_at is null
    and d.completed_at is null
    and d.cancelled_at is null
    and not exists (select 1 from team_members m where m.account_id = d.account_id and m.user_id = auth.uid());
  perform set_config('quiroflow.doc_draft', '', true);
end;
$$;
revoke execute on function public.mark_public_patient_doc_opened(uuid) from public;
grant execute on function public.mark_public_patient_doc_opened(uuid) to anon, authenticated;

-- As 20261230100900, and it notes when the first answer was written.
create or replace function public.save_public_patient_doc_draft(p_token uuid, p_fields jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform set_config('quiroflow.doc_draft', '1', true);
  perform public.save_public_patient_doc(p_token, p_fields, false);
  update patient_docs set started_at = now() where public_token = p_token and started_at is null;
  perform set_config('quiroflow.doc_draft', '', true);
end;
$$;
revoke execute on function public.save_public_patient_doc_draft(uuid, jsonb) from public;
grant execute on function public.save_public_patient_doc_draft(uuid, jsonb) to anon, authenticated;

-- The report: one row per form sent, with its latest send. security_invoker,
-- so each person sees the forms they could open from the patient's record.
create view public.sent_forms
with (security_invoker = true)
as
select
  d.id,
  d.account_id,
  d.patient_id,
  btrim(concat_ws(' ', p.first_name, p.last_name)) as patient_name,
  d.title,
  d.template_id,
  d.language,
  d.public_token,
  s.channel,
  s.recipient,
  s.sent_at,
  case
    when d.cancelled_at is not null then 'cancelled'
    when d.completed_at is not null then 'completed'
    when d.started_at is not null then 'started'
    when d.first_opened_at is not null then 'opened'
    else 'pending'
  end as status
from public.patient_doc_sends s
join public.patient_docs d on d.id = s.doc_id
join public.patients p on p.id = d.patient_id
where not exists (
  select 1 from public.patient_doc_sends later
  where later.doc_id = s.doc_id and (later.sent_at, later.id) > (s.sent_at, s.id)
);
select public.grant_data_api('public.sent_forms');

-- How many of each status, for the tabs: one read instead of five.
create or replace function public.sent_forms_counts(p_from timestamptz, p_to timestamptz, p_template_id uuid default null, p_search text default null)
returns table (status text, total bigint)
language sql
stable
security invoker
set search_path = public
as $$
  select f.status, count(*)
  from sent_forms f
  where f.account_id in (select my_member_account_ids())
    and f.sent_at between p_from and p_to
    and (p_template_id is null or f.template_id = p_template_id)
    and (coalesce(p_search, '') = '' or f.patient_name ilike '%' || p_search || '%' or f.recipient ilike '%' || p_search || '%')
  group by f.status
$$;
revoke execute on function public.sent_forms_counts(timestamptz, timestamptz, uuid, text) from public, anon;
grant execute on function public.sent_forms_counts(timestamptz, timestamptz, uuid, text) to authenticated, service_role;

-- A cancelled form is not pending: the calendar's warning
-- (20261020065435) and the visit's window (20261215091659) leave it out.
create or replace function public.pending_forms(p public.patients)
returns integer
language sql
stable
as $$
  select count(*)::integer
  from public.patient_docs d
  where d.account_id = p.account_id
    and d.patient_id = p.id
    and d.completed_at is null
    and d.cancelled_at is null
    and d.fields @? '$[*] ? (@.type != "heading" && @.type != "text")'
$$;

-- As 20261215091659, with the one condition on pending_docs.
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
            where pd.patient_id = appt.patient_id and pd.completed_at is null and pd.cancelled_at is null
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
