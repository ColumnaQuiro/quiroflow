-- "Solo leads de anuncios": the receptionist answers on its own only people
-- who came from an ad (a Facebook/Instagram lead form, or a click-to-WhatsApp
-- ad: cameFromAd, utils/receptionistLeadOrigin.ts). Anyone else who writes --
-- a stranger messaging the number, a patient -- is left to the team.
--
-- A clinic coming from an agency receptionist had exactly that: it worked the
-- ad leads and nothing else. answers_patients (20261216085929) already keeps
-- it away from patients; this narrows the leads too. Default false: nothing
-- changes for anyone.
alter table public.receptionist_config
  add column if not exists ad_leads_only boolean not null default false;

comment on column public.receptionist_config.ad_leads_only is
  'true = the receptionist answers only leads that came from an ad; other leads and patients are left to the team.';
