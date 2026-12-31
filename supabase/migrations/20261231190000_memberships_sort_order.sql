-- Settings -> Memberships: the plans are put in order by hand, as bonos and
-- appointment types already are. Backfilled alphabetically, which is how they
-- were listed until now, so nothing moves until someone drags one; a new plan
-- goes to the end. Nullable for the same reason as appointment_types.sort_order
-- (20260925140512): a default cannot say "after the last one".
alter table public.memberships add column sort_order integer;

update public.memberships m
set sort_order = r.n
from (
  select id, row_number() over (partition by account_id order by lower(btrim(name)), created_at, id) as n
  from public.memberships
) r
where r.id = m.id;

create or replace function public.memberships_sort_order_default()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if new.sort_order is null then
    select coalesce(max(sort_order), 0) + 1 into new.sort_order
    from memberships where account_id = new.account_id;
  end if;
  return new;
end;
$function$;

revoke execute on function public.memberships_sort_order_default() from public, anon, authenticated;

create trigger memberships_sort_order_default
  before insert on public.memberships
  for each row execute function public.memberships_sort_order_default();

-- One statement, so a reorder lands whole or not at all. Security invoker: the
-- table's own policies decide who may, as for any other edit of a plan.
create or replace function public.reorder_memberships(p_ids uuid[])
returns void
language sql
security invoker
set search_path to 'public'
as $function$
  update memberships
  set sort_order = array_position(p_ids, id)
  where id = any(p_ids) and sort_order is distinct from array_position(p_ids, id);
$function$;

revoke all on function public.reorder_memberships(uuid[]) from public, anon;
grant execute on function public.reorder_memberships(uuid[]) to authenticated;

-- Where a plan sits in the list is not a change worth a line in the activity
-- log; its name, price and period still are.
drop trigger if exists trg_audit_memberships on public.memberships;
create trigger trg_audit_memberships after insert or update or delete on public.memberships
  for each row execute function public.fn_audit_log('membership', 'sort_order');
