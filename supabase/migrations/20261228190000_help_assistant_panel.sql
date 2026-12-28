-- The help assistant, back in the top bar as a side panel (web and staff
-- app), with conversations it remembers and a way to a person that is
-- answered where the QuiroFlow team already works: the Inbox.
--
-- 1. help_conversations groups help_assistant_messages, which were one
--    endless list per person. A message can now carry what the panel draws
--    besides text (steps, free slots, where to go), the screen it was asked
--    from, a screenshot, and whether it helped.
-- 2. A question passed to the team is still a support_conversations thread.
--    support_platform names the account that answers, and every message of a
--    thread is copied into that account's Inbox as channel 'support'; what is
--    answered there comes back as a support_messages row.

-- ---------------------------------------------------------- 1. conversations
create table public.help_conversations (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  team_member_id uuid not null references public.team_members(id) on delete cascade,
  -- The first question, as the list shows it.
  title text not null check (char_length(title) between 1 and 200),
  -- Set once it has been passed to the team: from then on the panel shows
  -- that thread's messages in this same conversation.
  support_conversation_id uuid references public.support_conversations(id) on delete set null,
  handed_over_at timestamptz,
  created_at timestamptz not null default now(),
  last_message_at timestamptz not null default now()
);
create index help_conversations_member_idx on public.help_conversations (team_member_id, last_message_at desc);
create index help_conversations_account_idx on public.help_conversations (account_id);
create index help_conversations_support_idx on public.help_conversations (support_conversation_id);

alter table public.help_conversations enable row level security;
-- Private to the person, as their messages are. Read only: the server writes
-- them (server/api/help), so a conversation cannot be pointed at a thread by
-- hand.
create policy "staff read own help_conversations" on public.help_conversations
  for select using (team_member_id in (select id from public.team_members where user_id = (select auth.uid()) and deleted_at is null));
select public.require_two_factor_on('public.help_conversations');
grant select on public.help_conversations to authenticated;
grant select, insert, update, delete on public.help_conversations to service_role;

alter table public.help_assistant_messages
  add column if not exists conversation_id uuid references public.help_conversations(id) on delete cascade,
  add column if not exists screen text,
  add column if not exists payload jsonb,
  add column if not exists image_path text,
  add column if not exists feedback text check (feedback in ('up', 'down'));
create index if not exists help_assistant_messages_conversation_idx
  on public.help_assistant_messages (conversation_id, created_at);

comment on column public.help_assistant_messages.payload is 'What the panel draws besides the text: utils/helpAnswer.ts HelpPayload.';
comment on column public.help_assistant_messages.image_path is 'A screenshot in the help-screenshots bucket. Deleted after 90 days (server/utils/helpScreenshots.ts): it may show a patient.';

-- Screenshots can show patients, so nobody reads the bucket directly: the
-- server signs a link for the person who sent it. No policy means no access.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('help-screenshots', 'help-screenshots', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- ---------------------------------------------------------- 2. to the Inbox
create table public.support_platform (
  singleton boolean primary key default true check (singleton),
  account_id uuid not null references public.accounts(id) on delete restrict
);
alter table public.support_platform enable row level security;
select public.require_two_factor_on('public.support_platform');
-- No policy: only the service role and the functions below read it.
select public.grant_data_api('public.support_platform');
comment on table public.support_platform is
  'The account whose Inbox receives the questions clinics pass to the QuiroFlow team. Service role only.';

-- QuiroFlow's own account. Matches nothing on a fresh database, where the
-- threads simply stay in support_conversations.
insert into public.support_platform (account_id)
select id from public.accounts where id = '6116e5fe-0a0a-4f1a-9a42-be0e2e3dc4e7'
on conflict do nothing;

-- Who answered, by name. author_email is the admin panel's.
alter table public.support_messages add column if not exists author_name text;
-- A screenshot sent with it, in help-screenshots; shown only to who sent it.
alter table public.support_messages add column if not exists image_path text;

alter table public.whatsapp_messages drop constraint if exists whatsapp_messages_channel_check;
alter table public.whatsapp_messages add constraint whatsapp_messages_channel_check
  check (channel in ('whatsapp', 'instagram', 'messenger', 'webchat', 'support'));

-- One direction only: support_messages is the thread, the Inbox row its copy.
-- A reply written in the Inbox is stored in support_messages
-- (server/api/support/reply.post.ts) and arrives in the Inbox through here
-- too, as does one written in the admin panel.
create or replace function public.support_messages_to_inbox()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_account uuid;
begin
  select account_id into v_account from support_platform;
  if v_account is null then return new; end if;
  insert into whatsapp_messages (account_id, channel, direction, status, external_contact_id, body_preview, created_at)
  values (
    v_account, 'support',
    case when new.direction = 'from_clinic' then 'inbound' else 'outbound' end,
    case when new.direction = 'from_clinic' then 'received' else 'sent' end,
    'support:' || new.conversation_id::text,
    new.body, new.created_at
  );
  return new;
end;
$$;
revoke all on function public.support_messages_to_inbox() from public, anon, authenticated;
create trigger support_messages_to_inbox after insert on public.support_messages
  for each row execute function public.support_messages_to_inbox();

-- Who is behind a 'support' conversation, for the Inbox's list: the clinic
-- and the person. Only for the platform account's own staff with the Inbox.
create or replace function public.support_inbox_contacts(p_conversation_ids uuid[])
returns table (conversation_id uuid, clinic_name text, person_name text)
language sql
stable
security definer
set search_path = public
as $$
  select c.id, a.name, tm.full_name
  from support_conversations c
  join accounts a on a.id = c.account_id
  left join team_members tm on tm.id = c.opened_by_team_member_id
  where c.id = any (p_conversation_ids)
    and public.mfa_satisfied()
    and exists (
      select 1 from support_platform sp
      where is_account_member(sp.account_id) and has_permission(sp.account_id, 'inbox_access')
    );
$$;
revoke all on function public.support_inbox_contacts(uuid[]) from public, anon;
grant execute on function public.support_inbox_contacts(uuid[]) to authenticated, service_role;
