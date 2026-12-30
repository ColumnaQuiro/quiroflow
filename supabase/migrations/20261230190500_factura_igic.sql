-- The tax on a clinic's facturas follows the clinic: IVA, or IGIC in the
-- Canary Islands.
--
-- Everything that issued, printed or sent a factura assumed IVA. The Canaries
-- are outside the territory of the IVA (art. 3.Dos Ley 37/1992) and have
-- their own tax, so a clinic there was citing a law that does not apply to it,
-- and its VERI*FACTU records said Impuesto 01 where the AEAT asks for 03.
--
-- Two columns, for the reason given in 20260917180639: which tax a factura
-- carries is a fact about the day it was issued, what a clinic charges under
-- is a fact about today.
--
--   accounts.factura_tax_type   what the clinic chose. Null: it has not, and
--                               its fiscal address decides (factura_tax_type_of).
--   facturas.tax_type           what the factura was issued under. Every one
--                               issued before this is IVA, which is what it
--                               says and what its record says. Their hashes do
--                               not move: the tax is not among the hashed fields.
--
-- IPSI (Ceuta and Melilla) is not here. Those clinics stay as they were.

alter table accounts
  add column factura_tax_type text
  constraint accounts_factura_tax_type_check check (factura_tax_type in ('iva', 'igic'));

comment on column accounts.factura_tax_type is
  'The tax this clinic''s facturas carry: iva or igic. Null: not chosen, so it goes by the fiscal address (factura_tax_type_of). Guarded as billing_config by the factura\_% line of accounts_settings_permission.';

alter table facturas
  add column tax_type text not null default 'iva'
  constraint facturas_tax_type_check check (tax_type in ('iva', 'igic'));

comment on column facturas.tax_type is
  'The tax this factura was issued under. Set by fill_factura_tax_type on insert, never by the caller, and fixed from then on.';
comment on column facturas.tax_rate_bp is
  'Rate of tax_type in basis points (2100 = 21%). Zero when exempt.';
comment on column facturas.tax_exemption_code is
  'AEAT CausaExencion (L10), read with tax_type. IVA: E1 art.20, E2 art.21, E3 art.22, E4 art.23/24, E5 art.25, E6 other. IGIC: E1 the exemptions of the DLeg 1/2025 (health care is its art.11), E4 art.13 and E8 other of Ley 20/1991, E5 art.25 and E6 art.47 of Ley 19/1994, E7 the small business regime. Null when taxed.';

-- E7 and E8 exist for the IGIC only (AEAT, Validaciones 1.2.2, 15.5).
alter table facturas drop constraint facturas_tax_exemption_code_check;
alter table facturas add constraint facturas_tax_exemption_code_check check (
  tax_exemption_code is null
  or tax_exemption_code in ('E1', 'E2', 'E3', 'E4', 'E5', 'E6')
  or (tax_type = 'igic' and tax_exemption_code in ('E7', 'E8'))
);
alter table accounts drop constraint accounts_factura_tax_exemption_code_check;
alter table accounts add constraint accounts_factura_tax_exemption_code_check check (
  factura_tax_exemption_code is null
  or factura_tax_exemption_code in ('E1', 'E2', 'E3', 'E4', 'E5', 'E6')
  or (factura_tax_type is not distinct from 'igic' and factura_tax_exemption_code in ('E7', 'E8'))
);

-- Which tax an account's next factura carries.
--
-- Not chosen: by the postcode of the taxpayer's address, the oldest clinic's,
-- as fill_factura_issuer picks who issues. 35 is Las Palmas, 38 Santa Cruz de
-- Tenerife. The time zone answers only when the address has no postcode.
-- Mirrored by clinicIsCanary() in utils/subscriptionTax.ts.
--
-- An account that charges a rate and has not chosen stays on IVA: that rate
-- was typed as an IVA rate, and 21 % is not an IGIC one.
--
-- Security invoker: a member reads their own account's through the API, and
-- the trigger below runs it as the owner.
create or replace function public.factura_tax_type_of(p_account_id uuid)
returns text
language sql
stable
set search_path to 'public', 'pg_temp'
as $$
  select case
    when a.factura_tax_type is not null then a.factura_tax_type
    when a.factura_tax_exemption_code is null then 'iva'
    when coalesce(c.country, 'ES') <> 'ES' then 'iva'
    when c.postcode is not null then case when c.postcode ~ '^(35|38)' then 'igic' else 'iva' end
    when c.timezone = 'Atlantic/Canary' then 'igic'
    else 'iva'
  end
  from accounts a
  left join lateral (
    select k.country, k.timezone,
      (select m[1] from regexp_matches(k.address, '\m(\d{5})\M', 'g') with ordinality as x(m, n) order by n desc limit 1) as postcode
    from clinics k
    where k.account_id = a.id
    order by k.created_at
    limit 1
  ) c on true
  where a.id = p_account_id
$$;

revoke all on function public.factura_tax_type_of(uuid) from public, anon;
grant execute on function public.factura_tax_type_of(uuid) to authenticated, service_role;

-- The database sets it, so no way of issuing one can forget to: the desk, the
-- webhooks, and the functions that rectify all insert as they did. A
-- rectificativa carries the tax of what it corrects: an IVA factura refunded
-- after the clinic moved to IGIC is corrected in IVA.
create or replace function public.fill_factura_tax_type()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
begin
  new.tax_type := coalesce(
    (select f.tax_type from facturas f where f.id = new.rectifies_factura_id),
    factura_tax_type_of(new.account_id),
    'iva'
  );
  return new;
end;
$$;

create trigger facturas_fill_tax_type
  before insert on facturas
  for each row execute function public.fill_factura_tax_type();

create or replace function public.facturas_tax_type_is_frozen()
returns trigger
language plpgsql
set search_path to 'public', 'pg_temp'
as $$
begin
  raise exception 'The tax of factura % was fixed when it was issued and cannot be changed; issue a rectificativa instead.', old.number
    using errcode = 'check_violation';
end;
$$;

create trigger facturas_tax_type_frozen
  before update on facturas
  for each row when (new.tax_type is distinct from old.tax_type)
  execute function public.facturas_tax_type_is_frozen();

revoke execute on function public.fill_factura_tax_type() from public, anon, authenticated;
revoke execute on function public.facturas_tax_type_is_frozen() from public, anon, authenticated;

-- What a product can be sold at: the IVA rates and the IGIC ones (art. 32 of
-- the DLeg 1/2025). Which of the two sets a clinic is offered is the app's.
alter table services_products drop constraint services_products_product_tax_rate;
alter table services_products add constraint services_products_product_tax_rate
  check (kind <> 'product' or tax_rate in (0, 1, 3, 4, 5, 7, 9.5, 10, 15, 20, 21));
