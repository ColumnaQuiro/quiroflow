-- lpad(n, 4, '0') pads a short number and CUTS a long one: the receipt after
-- INV-9999 was INV-1000, and so were the nine after it. Receipts carry no
-- unique index, so they were saved repeated; a factura's number does, so
-- next_factura_number skipped candidate after candidate, spending the series.
-- Receipts never start again at New Year, and Settings lets a clinic carry on
-- from another program's number, so any busy clinic gets there.
--
-- Patched in place: each is long, and restated by other migrations.
do $$
declare
  v_fn regprocedure;
  v_def text;
  v_new text;
begin
  for v_fn in
    select p.oid::regprocedure from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in ('next_invoice_number', 'next_factura_number', 'create_public_booking', 'lead_for_attributed_booking')
  loop
    v_def := pg_get_functiondef(v_fn);
    v_new := v_def;
    v_new := replace(v_new, 'lpad(v_number::text, 4, ''0'')', 'lpad(v_number::text, greatest(4, length(v_number::text)), ''0'')');
    v_new := replace(v_new, 'lpad((next_number - 1)::text, 4, ''0'')', 'lpad((next_number - 1)::text, greatest(4, length((next_number - 1)::text)), ''0'')');
    v_new := replace(v_new, 'lpad((v_count + 1)::text, 4, ''0'')', 'lpad((v_count + 1)::text, greatest(4, length((v_count + 1)::text)), ''0'')');
    if v_new = v_def then
      raise exception '% no longer pads its numbers the way this migration expects', v_fn;
    end if;
    execute v_new;
  end loop;
end;
$$;
