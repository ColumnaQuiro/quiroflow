<script setup lang="ts">
definePageMeta({ layout: 'developers' })
const { link, lang, tr, useDocHead } = useDevPortal()
useDocHead(
  tr('Booking appointments', 'Reservar citas'),
  tr(
    'Find free slots, the calendar rules a QuiroFlow booking is held to, and what happens when two bookings race for the same slot.',
    'Busca huecos libres, conoce las reglas de la agenda que cumple toda reserva en QuiroFlow y qué pasa cuando dos reservas compiten por el mismo hueco.',
  ),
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

const race = computed(() => `async function bookFirstFreeSlot(patientId, clinicId, typeId, from, to) {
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
    // ${tr('409: someone else got there first. Try the next slot.', '409: otra persona ha llegado antes. Prueba el siguiente hueco.')}
  }
  return null; // ${tr('Ask for availability again, or show the person the choices.', 'Vuelve a pedir la disponibilidad, o enséñale las opciones a la persona.')}
}`)

const reschedule = `PATCH /api/public/v1/appointments/c41e…

{ "starts_at": "2027-03-02T09:00:00.000Z" }`
</script>

<template>
  <DevportalPage
    :title="tr('Booking appointments', 'Reservar citas')"
    :lead="tr(
      'Ask for free slots, book one, and handle the moment when someone else books it first. The API applies the same rules as the clinic\'s own calendar and booking page.',
      'Pide los huecos libres, reserva uno y gestiona el momento en que otra persona lo reserva antes. La API aplica las mismas reglas que la agenda de la clínica y su página de reservas.',
    )"
  >
    <template v-if="lang === 'es'">
      <p>
        Reservar son dos peticiones: <code>GET /availability</code> para ver qué está libre y <code>POST /appointments</code> para quedarte
        con un hueco. Leer la disponibilidad requiere el permiso <code>appointments:read</code>; reservar, mover y cancelar requieren
        <code>appointments:write</code>. El <NuxtLink :to="link('quickstart')">Inicio rápido</NuxtLink> recorre las dos con curl.
      </p>

      <h2>Huecos libres</h2>
    </template>
    <template v-else>
      <p>
        Booking is two requests: <code>GET /availability</code> to see what is free, and <code>POST /appointments</code> to take a slot. Reading
        availability needs <code>appointments:read</code>; booking, moving and cancelling need <code>appointments:write</code>. The
        <NuxtLink :to="link('quickstart')">Quickstart</NuxtLink> walks through both with curl.
      </p>

      <h2>Free slots</h2>
    </template>
    <DevportalCode :code="availability" language="http" />
    <DevportalParams
      :params="[
        {
          name: 'clinic_id',
          type: 'uuid',
          required: true,
          description: tr('The location. <code>GET /clinics</code> lists them.', 'La clínica. <code>GET /clinics</code> las lista.'),
        },
        {
          name: 'appointment_type_id',
          type: 'uuid',
          required: true,
          description: tr(
            'What is being booked. Its length decides the slots. An archived type is refused.',
            'Lo que se reserva. Su duración marca los huecos. Un tipo archivado se rechaza.',
          ),
        },
        {
          name: 'practitioner_id',
          type: 'uuid',
          description: tr(
            'Only this practitioner. Without it, every practitioner who works at the clinic and does this type.',
            'Solo este profesional. Sin él, todos los profesionales que trabajan en la clínica y hacen este tipo de cita.',
          ),
        },
        {
          name: 'from, to',
          type: 'date',
          required: true,
          description: tr(
            'Calendar dates, <code>YYYY-MM-DD</code>, both included. At most 62 days apart.',
            'Fechas de calendario, <code>YYYY-MM-DD</code>, las dos incluidas. Como mucho, 62 días entre una y otra.',
          ),
        },
      ]"
    />
    <template v-if="lang === 'es'">
      <p>
        La respuesta lista los profesionales que se han tenido en cuenta y, para cada día, sus huecos libres en UTC, cada uno con el profesional
        que está libre. También trae la <code>timezone</code> de la clínica, para mostrarle las horas a una persona. Un día sin nada libre trae
        una lista vacía.
      </p>

      <h2>Reglas de la agenda</h2>
      <p>Un hueco solo se ofrece si se cumple todo esto:</p>
      <ul>
        <li>
          <strong>El profesional trabaja a esa hora.</strong> Manda su propio horario semanal, incluidos los horarios distintos en cada clínica y
          los cambios puntuales de un solo día. El horario de apertura de la clínica solo se usa para un profesional que nunca ha configurado el
          suyo.
        </li>
        <li>
          <strong>El profesional trabaja en esta clínica</strong> (Ajustes → Equipo) y hace este tipo de cita, si la clínica limita el tipo a
          algunos profesionales.
        </li>
        <li>
          <strong>La cita cabe en el hueco.</strong> Los huecos van uno detrás de otro según la duración de la cita, con la duración propia del
          profesional para ese tipo si la clínica la ha configurado. Así, cada hueco que se ofrece se puede reservar tal cual.
        </li>
        <li>
          <strong>No hay nada más a esa hora.</strong> Ni otra cita del profesional, en ninguna de las clínicas de la cuenta, porque no puede
          estar en dos sitios a la vez. Ni un bloqueo en la agenda: un cierre o un festivo en esta clínica, o una ausencia del profesional en
          cualquier sitio. Las citas canceladas no ocupan tiempo.
        </li>
        <li><strong>Todavía no ha empezado.</strong></li>
      </ul>
      <p>
        También se ofrecen los profesionales que la clínica no muestra en su página pública de reservas, porque un token actúa en nombre de la
        clínica. Cada profesional trae <code>online_booking_enabled</code>: si estás construyendo algo que usan los pacientes, ofrece solo
        aquellos para los que vale <code>true</code>.
      </p>

      <h2>Reservar un hueco</h2>
    </template>
    <template v-else>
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
    </template>
    <DevportalCode :code="book" language="http" />
    <template v-if="lang === 'es'">
      <p>
        <code>patient_id</code>, <code>clinic_id</code> y <code>starts_at</code> son obligatorios, y el paciente tiene que existir ya: la API
        nunca crea un paciente de paso. La cita necesita una duración, que sale de <code>ends_at</code> o, lo más habitual, de
        <code>appointment_type_id</code>. Envía también <code>practitioner_id</code>: una cita sin profesional no está en la agenda de nadie, así
        que nunca se comprueba si choca con otra.
      </p>
      <p>Una reserva se rechaza, sin escribir nada, cuando:</p>
    </template>
    <template v-else>
      <p>
        <code>patient_id</code>, <code>clinic_id</code> and <code>starts_at</code> are required, and the patient must already exist: the API
        never creates a patient as a side effect. The appointment needs a length, from <code>ends_at</code> or, more usually, from
        <code>appointment_type_id</code>. Send <code>practitioner_id</code> as well: an appointment without one is in nobody's diary, so it is
        never checked for clashes.
      </p>
      <p>A booking is refused, and nothing is written, when:</p>
    </template>
    <DevportalParams
      :params="[
        {
          name: '409 · starts_at',
          type: 'conflict',
          description: tr(
            'The practitioner already has an appointment then, or the time is blocked in the calendar.',
            'El profesional ya tiene una cita a esa hora, o la hora está bloqueada en la agenda.',
          ),
        },
        {
          name: '409 · room_id',
          type: 'conflict',
          description: tr('The room you sent is already taken then.', 'La sala que has enviado ya está ocupada a esa hora.'),
        },
        {
          name: '400 · practitioner_id',
          type: 'invalid_request',
          description: tr(
            'The practitioner does not work at this clinic, or has left.',
            'El profesional no trabaja en esta clínica, o ya no forma parte del equipo.',
          ),
        },
        {
          name: '400 · appointment_type_id',
          type: 'invalid_request',
          description: tr('The type is archived and can no longer be booked.', 'El tipo está archivado y ya no se puede reservar.'),
        },
        {
          name: '400 · patient_id',
          type: 'invalid_request',
          description: tr(
            'The patient is marked “do not contact”. Bookings for them are made in QuiroFlow, by a person.',
            'El paciente está marcado como «no contactar». Sus citas las reserva una persona, en QuiroFlow.',
          ),
        },
      ]"
    />
    <template v-if="lang === 'es'">
      <p>
        Una reserva con estado <code>booked</code> le envía al paciente la misma confirmación que una reserva online, y después llegan los
        recordatorios de la clínica. Su <code>source</code> es <code>api</code>, así que la clínica puede distinguirla de sus propias reservas.
      </p>

      <h2>Cuando otra persona reserva el hueco antes</h2>
      <p>
        La disponibilidad es una foto de un momento. Entre que la lees y reservas, recepción, la página de reservas de la clínica, la app del
        paciente u otra integración pueden quedarse con la misma hora. QuiroFlow no se fía de la foto: la comprobación de choques y la escritura
        ocurren en una sola transacción de la base de datos (<code>save_appointment_if_free</code>), con un bloqueo por profesional que usan
        todas las formas de reservar. De dos reservas para el mismo profesional a la misma hora, sale bien exactamente una. La otra recibe un
        <code>409</code>:
      </p>
    </template>
    <template v-else>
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
    </template>
    <DevportalCode :code="conflict" language="http" />
    <template v-if="lang === 'es'">
      <p>
        La única excepción es un tipo de cita en el que la clínica atiende a varios pacientes a la vez, como una sesión de grupo: las reservas de
        ese mismo tipo, a la misma hora de inicio y con el mismo profesional, salen bien hasta que se llenan las plazas. La clínica fija el
        número de plazas en el tipo, y puede fijar uno distinto para cada profesional. Aun así, <code>GET /availability</code> solo ofrece esa
        hora mientras está vacía.
      </p>
      <p>
        Un <code>409</code> en <code>starts_at</code> es definitivo para esa hora. Repetir la misma petición no cambia la respuesta, así que no
        lo hagas. Vuelve a pedir la disponibilidad y ofrece el siguiente hueco, o prueba el siguiente de los que ya tienes:
      </p>
    </template>
    <template v-else>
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
    </template>
    <DevportalCode :code="race" language="javascript" />
    <template v-if="lang === 'es'">
      <p>
        Usa un <code>Idempotency-Key</code> nuevo para cada hueco que pruebes, y la misma clave cuando reintentes un intento porque se agotó el
        tiempo de espera. Así, si reintentas una reserva que sí se hizo, recibes otra vez tu propio <code>201</code> y no un <code>409</code> por
        tu propia cita. Mira <NuxtLink :to="link('idempotency')">Reintentos seguros</NuxtLink>.
      </p>

      <h2>Mover y cancelar</h2>
    </template>
    <template v-else>
      <p>
        Use a fresh <code>Idempotency-Key</code> for each slot you try, and the same key when you retry one attempt after a timeout. That way a
        retry of a booking that did go through returns your own <code>201</code> again instead of a <code>409</code> about your own
        appointment. See <NuxtLink :to="link('idempotency')">Safe retries</NuxtLink>.
      </p>

      <h2>Moving and cancelling</h2>
    </template>
    <DevportalCode :code="reschedule" language="http" />
    <template v-if="lang === 'es'">
      <p>
        <code>PATCH /appointments/{id}</code> mueve una cita, cambia su profesional, su tipo o su sala, o cambia su estado. Un cambio de hora o
        de profesional pasa las mismas comprobaciones que una reserva nueva, y lo mismo ocurre al recuperar una cita cancelada. Al profesional
        se le avisa cuando se mueve una de sus visitas.
      </p>
      <p>
        <code>DELETE /appointments/{id}</code> cancela: pone <code>status</code> a <code>cancelled</code> y conserva la cita, porque las
        cancelaciones forman parte del historial de la clínica. Hace lo mismo que cuando cancela un paciente: se avisa al profesional, arrancan
        las automatizaciones de cancelación de la clínica y el hueco liberado se ofrece a la lista de espera si la clínica lo hace
        automáticamente. Cancelar dos veces no es un error.
      </p>
      <p>
        <code>status</code> es <code>booked</code>, <code>completed</code>, <code>cancelled</code> o <code>no_show</code>. Una cita que se
        escribe ya como <code>completed</code> o <code>cancelled</code>, por ejemplo el historial copiado de otro sistema, no envía confirmación
        ni tiene en cuenta los bloqueos de la agenda.
      </p>

      <h2>Mantenerte al día con la agenda</h2>
      <p>
        La clínica también mueve y cancela citas. Suscríbete a <code>appointment.created</code>, <code>appointment.updated</code> y
        <code>appointment.deleted</code> en lugar de consultar la API cada poco, y vuelve a leer la cita cuando necesites su estado exacto en
        ese momento. Mira <NuxtLink :to="link('webhooks')">Webhooks</NuxtLink>.
      </p>
    </template>
    <template v-else>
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
    </template>
  </DevportalPage>
</template>
