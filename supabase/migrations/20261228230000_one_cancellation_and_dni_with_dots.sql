-- Two small repairs, each patched into the function as it stands so nothing
-- else in it is restated from an older copy. Either raises if the text it
-- expects is not there.

-- 1. A patient cancelling twice at once (a double tap, a retry on a bad
--    connection) cancelled once but was told "cancelled" both times: both
--    calls read the visit as booked. server/api/portal/appointments/cancel
--    then ran everything after it twice, and the freed slot was offered to
--    two people on the waitlist. The row is locked while it is read, so the
--    second call waits and answers already_cancelled.
do $$
declare
  v_def text := pg_get_functiondef('public.cancel_patient_appointment(uuid)'::regprocedure);
  v_old text := 'where id = p_appointment_id and patient_id = v_patient_id and deleted_at is null;';
begin
  if position(v_old in v_def) = 0 then
    raise exception 'cancel_patient_appointment is not the version this migration patches';
  end if;
  execute replace(v_def, v_old, 'where id = p_appointment_id and patient_id = v_patient_id and deleted_at is null
  for update;');
end;
$$;

-- 2. A DNI or NIE typed as it is printed ("12.345.678-Z", "12345678 Z") found
--    nobody: it is stored as 12345678Z. The dots, dashes and spaces go before
--    it is searched, as they already do for a phone number.
do $$
declare
  v_def text := pg_get_functiondef('public.patients_matching(jsonb, uuid)'::regprocedure);
  v_old text := 'if v_q ~ ''^[0-9[:space:]+()./-]+$'' and v_q ~ ''[0-9]'' then';
begin
  if position(v_old in v_def) = 0 then
    raise exception 'patients_matching is not the version this migration patches';
  end if;
  execute replace(v_def, v_old, 'if v_q ~* ''^([xyz][[:space:].-]*)?[0-9][0-9[:space:].-]{5,}[a-z]$''
     and length(regexp_replace(v_q, ''[^0-9a-zA-Z]'', '''', ''g'')) = 9 then
    v_q := regexp_replace(v_q, ''[^0-9a-zA-Z]'', '''', ''g'');
  end if;
  ' || v_old);
end;
$$;
