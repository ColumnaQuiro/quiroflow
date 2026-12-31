-- Three things the Inbox list needs to read like WhatsApp's.
--
-- 1. inbox_conversations.last_activity_at: when somebody last wrote, on either
--    side. last_at is the newest message whatever it is, so a morning of
--    automatic reminders lifted every reminded patient above the ones who had
--    actually written. An automatic send still shows as the row's last
--    message; it no longer moves the row. A conversation holding nothing but
--    automatic sends stands where its first one put it.
--    Written by the receptionist counts as activity: it is an answer.
--
-- 2. inbox_unread_message_counts(): how many messages are waiting in each
--    conversation, for the number in the row's badge. Theirs, since I read it
--    and since somebody here last answered.
--
-- 3. An automatic send no longer marks a conversation as read. Unread looked
--    at the newest message alone, so a patient who wrote and then got their
--    reminder stopped showing as unread with nobody having answered.
--    waiting_since says since when they wait: their last message, when nothing
--    but automatic sends came after it. Unread is that, not read by me.

-- What nobody typed: an automation's step, WhatsApp's own away reply, or the
-- confirmation, reminder and recall templates the crons send. One sent by hand
-- from the app is marked origin = 'team'.
create or replace function public.inbox_is_automatic_send(
  p_direction text, p_origin text, p_rule_id uuid, p_action_id uuid, p_template_name text, p_purpose text
)
returns boolean
language sql
immutable
as $function$
  select p_direction = 'outbound' and (
    p_rule_id is not null
    or p_action_id is not null
    or coalesce(p_origin = 'auto_reply', false)
    or (p_template_name is not null
        and coalesce(p_purpose in ('confirmation', 'reminder', 'recall'), false)
        and p_origin is distinct from 'team')
  );
$function$;

-- Since when they wait for an answer, or null when nobody does. Whoever wrote
-- last, as always; and, under an automatic send, a message from 31 Dec 2026 on.
-- Older ones stay as each person left them: they would otherwise come back all
-- at once, up to 140 for one person, most of them weeks old.
create or replace function public.inbox_waiting_since(
  p_last_direction text, p_last_at timestamptz, p_last_inbound_at timestamptz, p_last_answered_at timestamptz
)
returns timestamptz
language sql
immutable
as $function$
  select case
    when p_last_direction = 'inbound' then p_last_at
    when p_last_inbound_at > coalesce(p_last_answered_at, '-infinity'::timestamptz)
     and p_last_inbound_at >= '2026-12-31 00:00:00+00'::timestamptz then p_last_inbound_at
  end;
$function$;

-- Nullable: a head written by the function this replaces, while this commits,
-- has none, and the view falls back to last_at for it.
alter table public.inbox_conversation_heads add column last_activity_at timestamptz, add column last_answered_at timestamptz;

-- As in 20261012114339, with last_activity_at and last_answered_at.
create or replace function public.refresh_inbox_head(p_account_id uuid, p_key text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  key_patient uuid := case
    when p_key ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_key::uuid
  end;
begin
  -- One refresh per conversation at a time, so two messages arriving together
  -- cannot each write a head that misses the other. Held to the end of the
  -- transaction; the statements below then see what the other committed.
  perform pg_advisory_xact_lock(hashtextextended('inbox_head:' || p_account_id::text || ':' || p_key, 0));

  delete from inbox_conversation_heads where account_id = p_account_id and conversation_key = p_key;

  insert into inbox_conversation_heads (
    account_id, conversation_key, lead_only, patient_id, phone_number, external_contact_id,
    last_message_id, last_channel, last_direction, last_status, last_body, last_template_name, last_media_type,
    last_at, last_inbound_at, any_phone, any_external_id, last_activity_at, last_answered_at
  )
  select distinct on (lead_only)
    p_account_id, p_key, lead_only, patient_id, phone_number, external_contact_id,
    id, channel, direction, status, body, template_name, media_type,
    created_at,
    max(created_at) filter (where direction = 'inbound') over w,
    max(phone_number) over w,
    max(external_contact_id) over w,
    coalesce(max(created_at) filter (where not automatic) over w, min(created_at) over w),
    max(created_at) filter (where direction = 'outbound' and not automatic) over w
  from (
    select m.id, (m.lead_id is not null and m.patient_id is null) as lead_only, m.patient_id, m.phone_number, m.external_contact_id,
           m.channel, m.direction, m.status, m.body_preview as body, m.template_name, m.media_type, m.created_at,
           inbox_is_automatic_send(m.direction, m.origin, m.rule_id, m.automation_action_id, m.template_name, m.purpose) as automatic
      from whatsapp_messages m
     where m.account_id = p_account_id
       and coalesce(m.patient_id::text, m.phone_number, m.external_contact_id, 'unknown') = p_key
    union all
    select a.id, false, a.patient_id, null, null, 'in_app', a.direction, 'sent', a.body, null, null, a.created_at, false
      from patient_app_messages a
     where a.account_id = p_account_id and a.patient_id = key_patient
  ) msgs
  window w as (partition by lead_only)
  order by lead_only, created_at desc;
end;
$function$;

revoke all on function public.refresh_inbox_head(uuid, text) from public, anon, authenticated;

update public.inbox_conversation_heads h
   set last_activity_at = f.at, last_answered_at = f.answered_at
  from (
    select account_id, conversation_key, lead_only,
           coalesce(max(created_at) filter (where not automatic), min(created_at)) as at,
           max(created_at) filter (where direction = 'outbound' and not automatic) as answered_at
      from (
        select m.account_id, coalesce(m.patient_id::text, m.phone_number, m.external_contact_id, 'unknown') as conversation_key,
               (m.lead_id is not null and m.patient_id is null) as lead_only, m.direction, m.created_at,
               public.inbox_is_automatic_send(m.direction, m.origin, m.rule_id, m.automation_action_id, m.template_name, m.purpose) as automatic
          from public.whatsapp_messages m
        union all
        select a.account_id, a.patient_id::text, false, a.direction, a.created_at, false
          from public.patient_app_messages a
      ) msgs
     group by account_id, conversation_key, lead_only
  ) f
 where h.account_id = f.account_id and h.conversation_key = f.conversation_key and h.lead_only = f.lead_only;

-- As in 20261012114339, with last_activity_at and waiting_since added at the
-- end, and unread read from the latter.
create or replace view public.inbox_conversations
  with (security_invoker = true)
  as
  with me as (
    select m.account_id, m.team_member_id from public.my_inbox_members() m
  ),
  included as (
    select h.* from inbox_conversation_heads h
     where not h.lead_only or h.account_id not in (select public.inbox_growth_account_ids())
  ),
  heads as (
    select distinct on (account_id, conversation_key) *
      from included
     order by account_id, conversation_key, last_at desc
  ),
  facts as (
    select account_id, conversation_key,
           max(last_inbound_at) as last_inbound_at,
           max(any_phone) as any_phone,
           max(any_external_id) as any_external_id,
           max(coalesce(last_activity_at, last_at)) as last_activity_at,
           max(last_answered_at) as last_answered_at
      from included
     group by account_id, conversation_key
  )
  select
    h.account_id,
    h.conversation_key,
    h.patient_id,
    coalesce(h.phone_number, f.any_phone) as phone_number,
    coalesce(h.external_contact_id, f.any_external_id) as external_contact_id,
    p.first_name,
    p.last_name,
    p.search_name,
    h.last_channel,
    h.last_direction,
    h.last_status,
    h.last_body,
    h.last_template_name,
    h.last_media_type,
    h.last_at,
    f.last_inbound_at,
    ia.team_member_id as assigned_to,
    r.last_read_at as my_last_read_at,
    ((wa.waiting_since is not null and (r.last_read_at is null or r.last_read_at < wa.waiting_since))
      or coalesce(r.last_read_at = 'epoch'::timestamptz, false)
      or (s.snoozed_until <= now() and (r.last_read_at is null or r.last_read_at < s.snoozed_until))) as unread_for_me,
    (ar.conversation_key is not null) as my_archived,
    coalesce(lb.label_ids, '{}'::uuid[]) as my_label_ids,
    case when s.snoozed_until > now() and (f.last_inbound_at is null or f.last_inbound_at <= s.created_at)
         then s.snoozed_until end as my_snoozed_until,
    coalesce(s.snoozed_until <= now() and (r.last_read_at is null or r.last_read_at < s.snoozed_until), false) as my_follow_up,
    case when s.snoozed_until <= now() and (r.last_read_at is null or r.last_read_at < s.snoozed_until)
         then greatest(h.last_at, s.snoozed_until) else h.last_at end as my_sort_at,
    f.last_activity_at,
    wa.waiting_since
  from heads h
  join facts f on f.account_id = h.account_id and f.conversation_key = h.conversation_key
  cross join lateral (
    select inbox_waiting_since(h.last_direction, h.last_at, f.last_inbound_at, f.last_answered_at) as waiting_since
  ) wa
  left join me on me.account_id = h.account_id
  left join patients p on p.id = h.patient_id
  left join inbox_assignments ia on ia.account_id = h.account_id and ia.conversation_key = h.conversation_key
  left join inbox_reads r on r.team_member_id = me.team_member_id and r.conversation_key = h.conversation_key
  left join inbox_snoozes s on s.team_member_id = me.team_member_id and s.conversation_key = h.conversation_key
  left join whatsapp_conversation_archives ar on ar.team_member_id = me.team_member_id and ar.conversation_key = h.conversation_key
  left join lateral (
    select array_agg(cl.label_id) as label_ids
      from whatsapp_conversation_labels cl
     where cl.team_member_id = me.team_member_id and cl.conversation_key = h.conversation_key
  ) lb on true;

-- Asked for the unread rows only. Security definer because the lookup is by
-- whatsapp_messages_inbox_key_idx, an expression Postgres will not use under
-- the table's row policies; who may ask is the first line of the query, the
-- same rule those policies spell out (Inbox access, two-factor passed).
create or replace function public.inbox_unread_message_counts(p_account_id uuid, p_keys text[])
returns table (conversation_key text, unread integer)
language sql
stable
security definer
set search_path to 'public'
as $function$
  with me as (
    select m.account_id, m.team_member_id
      from my_inbox_members() m
     where m.account_id = p_account_id and mfa_satisfied()
  ),
  keys as (
    select distinct k as key,
           case when k ~* '^(lead:)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then replace(k, 'lead:', '')::uuid end as id,
           k like 'lead:%' as is_lead
      from unnest(p_keys[1:500]) k
  ),
  growth as materialized (
    select p_account_id in (select inbox_growth_account_ids()) as leads_apart
  )
  select k.key, n.unread
    from me
   cross join growth g
   cross join keys k
    left join inbox_reads r on r.team_member_id = me.team_member_id and r.conversation_key = k.key
   cross join lateral (
     select count(*) filter (
              where msgs.direction = 'inbound'
                and msgs.created_at > coalesce(r.last_read_at, '-infinity')
                and msgs.created_at > coalesce(msgs.answered_at, '-infinity'))::integer as unread
       from (
         select x.direction, x.created_at, max(x.created_at) filter (where x.direction = 'outbound' and not x.automatic) over () as answered_at
           from (
             select m.direction, m.created_at, inbox_is_automatic_send(m.direction, m.origin, m.rule_id, m.automation_action_id, m.template_name, m.purpose) as automatic
               from whatsapp_messages m
              where not k.is_lead and m.account_id = me.account_id
                and coalesce(m.patient_id::text, m.phone_number, m.external_contact_id, 'unknown') = k.key
                and (m.lead_id is null or m.patient_id is not null or not g.leads_apart)
             union all
             select m.direction, m.created_at, inbox_is_automatic_send(m.direction, m.origin, m.rule_id, m.automation_action_id, m.template_name, m.purpose)
               from whatsapp_messages m
              where k.is_lead and m.account_id = me.account_id and m.lead_id = k.id and m.patient_id is null
             union all
             select a.direction, a.created_at, false
               from patient_app_messages a
              where not k.is_lead and a.account_id = me.account_id and a.patient_id = k.id
           ) x
       ) msgs
   ) n
   -- Marked unread by hand (the epoch): a dot, not a count of what was read.
   where r.last_read_at is distinct from 'epoch'::timestamptz
     and n.unread > 0;
$function$;

revoke all on function public.inbox_unread_message_counts(uuid, text[]) from public, anon;
grant execute on function public.inbox_unread_message_counts(uuid, text[]) to authenticated;

-- The same two times, when somebody last wrote and since when they wait, for a
-- Growth account's lead threads, which are listed by /api/growth/conversations
-- and not by the view. Read by that route, after its own check of who is asking.
create or replace function public.inbox_lead_activity(p_account_id uuid)
returns table (lead_id uuid, last_activity_at timestamptz, waiting_since timestamptz)
language sql
stable
security invoker
set search_path to 'public'
as $function$
  select x.lead_id,
         coalesce(max(x.created_at) filter (where not x.automatic), min(x.created_at)),
         inbox_waiting_since(
           (array_agg(x.direction order by x.created_at desc))[1], max(x.created_at),
           max(x.created_at) filter (where x.direction = 'inbound'),
           max(x.created_at) filter (where x.direction = 'outbound' and not x.automatic))
    from (
      select m.lead_id, m.direction, m.created_at,
             inbox_is_automatic_send(m.direction, m.origin, m.rule_id, m.automation_action_id, m.template_name, m.purpose) as automatic
        from whatsapp_messages m
       where m.account_id = p_account_id and m.lead_id is not null and m.patient_id is null
    ) x
   group by x.lead_id;
$function$;

revoke all on function public.inbox_lead_activity(uuid) from public, anon, authenticated;
grant execute on function public.inbox_lead_activity(uuid) to service_role;
