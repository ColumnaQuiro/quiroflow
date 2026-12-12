<script setup lang="ts">
definePageMeta({ layout: 'developers' })
const { link, useDocHead } = useDevPortal()
useDocHead(
  'Booking appointments',
  'Find free slots, the calendar rules a QuiroFlow booking is held to, and what happens when two bookings race for the same slot.',
  'booking',
)

const availability = `GET /api/public/v1/availability
  ?clinic_id=8a2d…
  &appointment_type_id=3f7b…
  &practitioner_id=9b1f…        ← optional
  &from=2027-03-01
  &to=2027-03-14`

const book = `POST /api/public/v1/appointments
Idempotency-Key: 2e8d4b71-0c5a-4f3e-b9d2-6a1f8c3e5d07

{
  "patient_id": "0b4e9f3a-…",
  "clinic_id": "8a2d…",
  "practitioner_id": "9b1f…",
  "appointment_type_id": "3f7b…",
  "starts_at": "2027-03-01T08:00:00.000Z",
  "note": "Booked from the website",
  "metadata": { "campaign": "spring" }
}`

const conflict = `HTTP/1.1 409 Conflict

{
  "error": {
    "status": 409,
    "code": "conflict",
    "message": "This practitioner already has an appointment from 2027-03-01T08:00:00+00:00 to 2027-03-01T08:30:00+00:00. Call GET /availability to find a free slot.",
    "field": "starts_at",
    "request_id": "…"
  }
}`

const race = `async function bookFirstFreeSlot(patientId, clinicId, typeId, from, to) {
  const { data } = await api.get("/availability", { clinic_id: clinicId, appointment_type_id: typeId, from, to });
  const slots = data.days.flatMap((day) => day.slots);

  for (const slot of slots.slice(0, 3)) {
    const res = await api.post("/appointments", {
      patient_id: patientId,
      clinic_id: clinicId,
      practitioner_id: slot.practitioner_id,
      appointment_type_id: typeId,
      starts_at: slot.starts_at,
    }, { idempotencyKey: crypto.randomUUID() });

    if (res.status === 201) return res.body.data;
    if (res.status !== 409) throw new Error(res.body.error.message);
    // 409: someone else got there first. Try the next slot.
  }
  return null; // Ask for availability again, or show the person the choices.
}`

const reschedule = `PATCH /api/public/v1/appointments/c41e…

{ "starts_at": "2027-03-02T09:00:00.000Z" }`
</script>

<template>
  <DevportalPage
    title="Booking appointments"
    lead="Ask for free slots, book one, and handle the moment when someone else books it first. The API applies the same rules as the clinic's own calendar and booking page."
  >
    <p>
      Booking is two requests: <code>GET /availability</code> to see what is free, and <code>POST /appointments</code> to take a slot. Reading
      availability needs <code>appointments:read</code>; booking, moving and cancelling need <code>appointments:write</code>. The
      <NuxtLink :to="link('quickstart')">Quickstart</NuxtLink> walks through both with curl.
    </p>

    <h2>Free slots</h2>
    <DevportalCode :code="availability" language="http" />
    <DevportalParams
      :params="[
        { name: 'clinic_id', type: 'uuid', required: true, description: 'The location. <code>GET /clinics</code> lists them.' },
        { name: 'appointment_type_id', type: 'uuid', required: true, description: 'What is being booked. Its length decides the slots. An archived type is refused.' },
        { name: 'practitioner_id', type: 'uuid', description: 'Only this practitioner. Without it, every practitioner who works at the clinic and does this type.' },
        { name: 'from, to', type: 'date', required: true, description: 'Calendar dates, <code>YYYY-MM-DD</code>, both included. At most 62 days apart.' },
      ]"
    />
    <p>
      The answer lists the practitioners considered and, for each day, its free slots in UTC, each with the practitioner who is free. The
      clinic's <code>timezone</code> comes with it, for showing the times to a person. A day with nothing free has an empty list.
    </p>

    <h2>Calendar rules</h2>
    <p>A slot is offered only when all of these hold:</p>
    <ul>
      <li>
        <strong>The practitioner works then.</strong> Their own weekly hours decide, including different hours at each location and one-off
        changes for a single day. The clinic's opening hours are used only for a practitioner who has never set their own.
      </li>
      <li><strong>The practitioner works at this clinic</strong> (Settings → Team), and does this appointment type, if the clinic limits the type to some practitioners.</li>
      <li>
        <strong>The slot fits the appointment.</strong> Slots follow one another at the appointment's length, using the practitioner's own
        length for the type where the clinic has set one, so every slot offered can be booked as it is.
      </li>
      <li>
        <strong>Nothing else is there.</strong> Not another appointment of the practitioner, at any of the account's clinics, since they
        cannot be in two places. Not a block in the calendar: a closure or public holiday at this clinic, or the practitioner's leave
        anywhere. Cancelled appointments do not hold time.
      </li>
      <li><strong>It has not started yet.</strong></li>
    </ul>
    <p>
      Practitioners the clinic does not show on its public booking page are offered too, because a token acts for the clinic. Each
      practitioner comes with <code>online_booking_enabled</code>: if you are building something patients use, offer only those for whom it
      is <code>true</code>.
    </p>

    <h2>Booking a slot</h2>
    <DevportalCode :code="book" language="http" />
    <p>
      <code>patient_id</code>, <code>clinic_id</code> and <code>starts_at</code> are required, and the patient must already exist: the API
      never creates a patient as a side effect. The appointment needs a length, from <code>ends_at</code> or, more usually, from
      <code>appointment_type_id</code>. Send <code>practitioner_id</code> as well: an appointment without one is in nobody's diary, so it is
      never checked for clashes.
    </p>
    <p>A booking is refused, and nothing is written, when:</p>
    <DevportalParams
      :params="[
        { name: '409 · starts_at', type: 'conflict', description: 'The practitioner already has an appointment then, or the time is blocked in the calendar.' },
        { name: '409 · room_id', type: 'conflict', description: 'The room you sent is already taken then.' },
        { name: '400 · practitioner_id', type: 'invalid_request', description: 'The practitioner does not work at this clinic, or has left.' },
        { name: '400 · appointment_type_id', type: 'invalid_request', description: 'The type is archived and can no longer be booked.' },
        { name: '400 · patient_id', type: 'invalid_request', description: 'The patient is marked “do not contact”. Bookings for them are made in QuiroFlow, by a person.' },
      ]"
    />
    <p>
      A booking with status <code>booked</code> sends the patient the same confirmation an online booking does, and the clinic's reminders
      follow. Its <code>source</code> is <code>api</code>, so the clinic can tell it apart from its own bookings.
    </p>

    <h2>When someone else books the slot first</h2>
    <p>
      Availability is a picture of one moment. Between reading it and booking, the front desk, the clinic's booking page, the patient app or
      another integration may take the same time. QuiroFlow does not rely on the picture: the check for a clash and the write happen in one
      database transaction (<code>save_appointment_if_free</code>), under a lock per practitioner that every way of booking takes. Of two
      bookings for the same practitioner at the same time, exactly one succeeds. The other gets a <code>409</code>:
    </p>
    <DevportalCode :code="conflict" language="http" />
    <p>
      The one exception is an appointment type the clinic sees several patients at once for, such as a group session: bookings of that same
      type at the same start, with the same practitioner, succeed until its places are full. The clinic sets the number of places on the type,
      and can set a different one for each practitioner. <code>GET /availability</code> still offers such a time only while it is
      empty.
    </p>
    <p>
      A <code>409</code> on <code>starts_at</code> is final for that time. Retrying the same request will not change the answer, so do not.
      Ask for availability again and offer the next slot, or try the next one you already have:
    </p>
    <DevportalCode :code="race" language="javascript" />
    <p>
      Use a fresh <code>Idempotency-Key</code> for each slot you try, and the same key when you retry one attempt after a timeout. That way a
      retry of a booking that did go through returns your own <code>201</code> again instead of a <code>409</code> about your own
      appointment. See <NuxtLink :to="link('idempotency')">Safe retries</NuxtLink>.
    </p>

    <h2>Moving and cancelling</h2>
    <DevportalCode :code="reschedule" language="http" />
    <p>
      <code>PATCH /appointments/{id}</code> moves an appointment, changes its practitioner, type or room, or sets its status. A change of time
      or practitioner is held to the same checks as a new booking, and so is bringing back a cancelled appointment. The practitioner is told
      when one of their visits is moved.
    </p>
    <p>
      <code>DELETE /appointments/{id}</code> cancels: it sets <code>status</code> to <code>cancelled</code> and keeps the appointment, since
      cancellations are part of the clinic's record. It runs what a patient cancelling runs: the practitioner is told, the clinic's
      cancellation automations start, and the freed time is offered to the waiting list when the clinic does that automatically. Cancelling
      twice is not an error.
    </p>
    <p>
      <code>status</code> is one of <code>booked</code>, <code>completed</code>, <code>cancelled</code> or <code>no_show</code>. An
      appointment written as already <code>completed</code> or <code>cancelled</code>, such as history copied from another system, sends no
      confirmation and is not held to calendar blocks.
    </p>

    <h2>Staying in step with the calendar</h2>
    <p>
      The clinic moves and cancels appointments too. Subscribe to <code>appointment.created</code>, <code>appointment.updated</code> and
      <code>appointment.deleted</code> instead of polling, and read the appointment back when the exact current state matters. See
      <NuxtLink :to="link('webhooks')">Webhooks</NuxtLink>.
    </p>
  </DevportalPage>
</template>
