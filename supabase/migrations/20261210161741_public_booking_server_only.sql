-- The public booking and the class waitlist can only be reached through the
-- server, where each address is rate limited.
--
-- /api/public-booking/book limited one address to 20 bookings in ten
-- minutes, but create_public_booking was executable by anon, so anybody with
-- the public key (it is in every page) could call it through PostgREST and
-- skip the limit. join_public_class_waitlist was called straight from the
-- page with no limit at all. Each call to either can create a patient.
--
-- Both routes call these with the service role since the release that
-- shipped /api/public-booking/waitlist. This must not be applied before that
-- release is live: the page in production before it calls the waitlist
-- function as anon, and the booking route calls the booking one as anon.
--
-- compat-ok: revoking execute removes no object; callers moved to the service role first
revoke execute on function public.create_public_booking(text, uuid, uuid, uuid, timestamptz, text, text, text, text, text, text, text) from public, anon, authenticated;
revoke execute on function public.join_public_class_waitlist(text, uuid, text, text, text, text, text) from public, anon, authenticated;

grant execute on function public.create_public_booking(text, uuid, uuid, uuid, timestamptz, text, text, text, text, text, text, text) to service_role;
grant execute on function public.join_public_class_waitlist(text, uuid, text, text, text, text, text) to service_role;
