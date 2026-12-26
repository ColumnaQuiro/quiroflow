-- The WhatsApp Business app's automatic messages (the greeting, "we are
-- closed for the holidays") reach us as messages the clinic sent from its
-- phone, and read as a person having answered: the receptionist then left the
-- patient with neither a draft nor a task (24 Dec 2026). They are stored with
-- an origin of their own, told apart when they arrive
-- (utils/receptionistAwayMessage.ts). Rows already stored stay as they are.
alter table public.whatsapp_messages drop constraint if exists whatsapp_messages_origin_check;
alter table public.whatsapp_messages add constraint whatsapp_messages_origin_check
  check (origin is null or origin = any (array['business_app'::text, 'history'::text, 'team'::text, 'auto_reply'::text]));

comment on column public.whatsapp_messages.origin is
  'Null for messages QuiroFlow sent or received. business_app = sent from the WhatsApp Business app (Coexistence echo); auto_reply = that app''s own automatic message; history = imported chat history; team = a template a person sent by hand.';
