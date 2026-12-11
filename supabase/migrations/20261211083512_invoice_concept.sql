-- What a factura's line says for a service or a bono: «1 visita de ajuste
-- quiropráctico de subluxaciones vertebrales (CIE-11: ME93.Y)» rather than the
-- short name the calendar shows («Ajuste»). Professional associations ask for
-- descriptive concepts on health invoices, and a clinic that also offers
-- physiotherapy needs a different one per service -- so it lives on the type
-- and the bono, not on the account.
--
-- Optional: empty means the name, which is what every factura said until now.
-- Read when a factura is issued (utils/invoiceConcept.ts) and copied into
-- facturas.description, so changing it later never touches an issued factura.

alter table public.appointment_types add column if not exists invoice_concept text;
alter table public.packages add column if not exists invoice_concept text;

alter table public.appointment_types drop constraint if exists appointment_types_invoice_concept_length;
alter table public.appointment_types add constraint appointment_types_invoice_concept_length
  check (invoice_concept is null or char_length(invoice_concept) <= 300);
alter table public.packages drop constraint if exists packages_invoice_concept_length;
alter table public.packages add constraint packages_invoice_concept_length
  check (invoice_concept is null or char_length(invoice_concept) <= 300);
