-- A clinic starts with no care plan templates. Until now every new account
-- got one called «Mantenimiento» (one a month, no end) from the trigger
-- 20261122170149_care_plan_templates.sql added, so the list in Settings >
-- Care plans was never empty and every clinic found a template it had not
-- made. Each clinic makes the templates it wants.
--
-- Nothing else changes: a clinic with no maintenance template already reads
-- as «Plan de mantenimiento: Ninguno» in Settings, and the review at the end
-- of a plan falls back to the cadence on accounts (utils/planRenewal.ts,
-- maintenanceConfig), as it does for a clinic that deleted the template.
--
-- Templates that already exist stay as they are, including the seeded ones:
-- they are the clinic's now, and some have been edited or chosen as the
-- maintenance plan. Removing them is a separate decision.

-- compat-ok: seed_maintenance_template and its trigger function are only
-- called by the trigger dropped here; no application code calls them.
drop trigger if exists accounts_seed_maintenance_template on public.accounts;
drop function if exists public.seed_maintenance_template_for_new_account();
drop function if exists public.seed_maintenance_template(uuid);
