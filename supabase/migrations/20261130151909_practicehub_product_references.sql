-- PracticeHub's products (its /billable_items of type "product") come across
-- into services_products with kind = 'product' (utils/practicehubImport/
-- products.ts). Each one keeps "PH-product-<id>" here, so the import run
-- again finds what it brought the first time -- even after the product has
-- been renamed here -- and brings only what is new.
--
-- No patient_id, and services_products already has its audit trigger, its
-- RLS and the two-factor policy: one nullable column changes none of that.

alter table public.services_products add column external_reference text;

create unique index services_products_external_reference
  on public.services_products (account_id, external_reference)
  where external_reference is not null;
