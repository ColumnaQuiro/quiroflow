<script setup lang="ts">
definePageMeta({ layout: 'developers' })
const { link, lang, tr, useDocHead } = useDevPortal()
useDocHead(
  tr('Quickstart', 'Inicio rápido'),
  tr(
    'From a new QuiroFlow API token to a booked appointment, one request at a time.',
    'Desde un token nuevo de la API de QuiroFlow hasta una cita reservada, petición a petición.',
  ),
  'quickstart',
)

const exportToken = `export QUIROFLOW_TOKEN="qf_live_…"`

const me = `curl https://app.quiroflow.com/api/public/v1/me \\
  -H "Authorization: Bearer $QUIROFLOW_TOKEN"`

const meResponse = `{
  "data": {
    "account": { "id": "5c0e…", "name": "Clínica Ejemplo" },
    "token": {
      "name": "Booking widget",
      "scopes": ["appointments:read", "appointments:write", "catalog:read", "patients:read", "patients:write"],
      "expires_at": null,
      …
    },
    "api_version": "v1",
    "rate_limit": { "requests": 120, "window_seconds": 60 }
  }
}`

const lookup = `curl "https://app.quiroflow.com/api/public/v1/patients/lookup?email=lucia@example.com" \\
  -H "Authorization: Bearer $QUIROFLOW_TOKEN"`

const lookupResponse = `{ "converted": true, "patient": { "id": "0b4e9f3a-…", "firstName": "Lucía", "lastName": "Ferrer", "email": "lucia@example.com" } }`

const create = `curl -X POST https://app.quiroflow.com/api/public/v1/patients \\
  -H "Authorization: Bearer $QUIROFLOW_TOKEN" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: 6f1c2a9e-3d4b-4c8a-9e21-7b5d0f3a8c64" \\
  -d '{
    "first_name": "Lucía",
    "last_name": "Ferrer",
    "email": "lucia@example.com",
    "phone": "+34600000000",
    "external_reference": "crm-1042"
  }'`

const catalog = `curl https://app.quiroflow.com/api/public/v1/clinics \\
  -H "Authorization: Bearer $QUIROFLOW_TOKEN"

curl https://app.quiroflow.com/api/public/v1/appointment-types \\
  -H "Authorization: Bearer $QUIROFLOW_TOKEN"`

const availability = `curl "https://app.quiroflow.com/api/public/v1/availability?clinic_id=8a2d…&appointment_type_id=3f7b…&from=2027-03-01&to=2027-03-05" \\
  -H "Authorization: Bearer $QUIROFLOW_TOKEN"`

const availabilityResponse = `{
  "data": {
    "clinic_id": "8a2d…",
    "timezone": "Europe/Madrid",
    "appointment_type_id": "3f7b…",
    "practitioners": [{ "id": "9b1f…", "full_name": "Marta Soler", "online_booking_enabled": true }],
    "days": [
      {
        "date": "2027-03-01",
        "slots": [
          { "starts_at": "2027-03-01T08:00:00.000Z", "ends_at": "2027-03-01T08:30:00.000Z", "practitioner_id": "9b1f…" },
          …
        ]
      },
      …
    ]
  }
}`

const book = `curl -X POST https://app.quiroflow.com/api/public/v1/appointments \\
  -H "Authorization: Bearer $QUIROFLOW_TOKEN" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: 2e8d4b71-0c5a-4f3e-b9d2-6a1f8c3e5d07" \\
  -d '{
    "patient_id": "0b4e9f3a-…",
    "clinic_id": "8a2d…",
    "practitioner_id": "9b1f…",
    "appointment_type_id": "3f7b…",
    "starts_at": "2027-03-01T08:00:00.000Z"
  }'`

const bookResponse = `HTTP/1.1 201 Created

{
  "data": {
    "id": "c41e…",
    "patient_id": "0b4e9f3a-…",
    "practitioner_id": "9b1f…",
    "starts_at": "2027-03-01T08:00:00.000Z",
    "ends_at": "2027-03-01T08:30:00.000Z",
    "status": "booked",
    "source": "api",
    …
  }
}`
</script>

<template>
  <DevportalPage
    :title="tr('Quickstart', 'Inicio rápido')"
    :lead="tr(
      'Five steps from a new token to a booked appointment: check the token, find or create the patient, find a free slot, and book it.',
      'Cinco pasos desde un token nuevo hasta una cita reservada: comprueba el token, busca o crea al paciente, encuentra un hueco libre y resérvalo.',
    )"
  >
    <template v-if="lang === 'es'">
      <p>
        Todo usa <code>curl</code>, así que puedes seguirlo en un terminal antes de escribir código. Los ids aparecen acortados con
        <code>…</code>; usa los completos de tus propias respuestas. Pruébalo con una clínica de prueba, no con una real: mira
        <NuxtLink :to="link('testing')">Probar tu integración</NuxtLink>.
      </p>

      <h2>1. Consigue un token</h2>
      <p>
        En QuiroFlow, ve a <strong>Ajustes → Desarrolladores → API y tokens</strong> y crea un token con estos permisos:
        <code>patients:read</code>, <code>patients:write</code>, <code>appointments:read</code>, <code>appointments:write</code> y
        <code>catalog:read</code>. El token se muestra una sola vez. Guárdalo en una variable de entorno, nunca en tu código:
      </p>
      <DevportalCode :code="exportToken" language="bash" />

      <h2>2. Comprueba el token</h2>
      <p>
        <code>GET /me</code> te dice a qué cuenta de clínica pertenece el token y qué puede hacer. Es la forma más barata de saber que el
        token funciona.
      </p>
      <DevportalCode :code="me" language="curl" />
      <DevportalCode :code="meResponse" language="json" />
      <p>
        Un <code>401</code> aquí significa que el token está mal escrito, se ha revocado o ha caducado. Mira
        <NuxtLink :to="link('authentication')">Autenticación</NuxtLink>.
      </p>

      <h2>3. Busca o crea al paciente</h2>
      <p>
        Una cita siempre es para un paciente que ya existe, así que primero busca a la persona. <code>GET /patients/lookup</code> la encuentra
        por email (sin distinguir mayúsculas de minúsculas) o por teléfono:
      </p>
      <DevportalCode :code="lookup" language="curl" />
      <DevportalCode :code="lookupResponse" language="json" />
      <p>
        Este endpoint es anterior al resto de la API, así que su respuesta no va dentro de <code>data</code> y sus campos están en camelCase.
        Si <code>converted</code> es <code>false</code>, crea al paciente:
      </p>
      <DevportalCode :code="create" language="curl" />
      <p>
        La respuesta es un <code>201</code> con el paciente nuevo en <code>data</code>; guarda <code>data.id</code>. Dos detalles hacen que
        puedas repetir esta petición sin riesgo. La <code>Idempotency-Key</code> hace que un reintento reciba la misma respuesta en vez de
        crear un segundo paciente (mira <NuxtLink :to="link('idempotency')">Reintentos seguros</NuxtLink>). Y <code>external_reference</code>
        es tu propio id para la persona, así que un segundo paciente con el mismo valor se rechaza con un <code>409</code>. La próxima vez,
        encuéntralo con <code>GET /patients?external_reference=crm-1042</code>.
      </p>

      <h2>4. Encuentra un hueco libre</h2>
      <p>
        La disponibilidad se pide para una clínica y un tipo de cita. Consulta sus ids una vez y guárdalos; casi nunca cambian:
      </p>
      <DevportalCode :code="catalog" language="curl" />
      <p>Después pide los huecos libres en un rango de fechas de hasta 62 días:</p>
      <DevportalCode :code="availability" language="curl" />
      <DevportalCode :code="availabilityResponse" language="json" />
      <p>
        Todas las horas están en UTC. <code>timezone</code> es la zona horaria de la clínica, para mostrarle las horas a una persona. Cada
        hueco ya tiene la duración del tipo de cita e indica qué profesional está libre a esa hora. Cómo se calculan los huecos está en
        <NuxtLink :to="link('booking')">Reservar citas</NuxtLink>.
      </p>

      <h2>5. Resérvalo</h2>
      <p>Envía el paciente, la clínica, el tipo de cita, y el <code>starts_at</code> y el <code>practitioner_id</code> del hueco:</p>
      <DevportalCode :code="book" language="curl" />
      <DevportalCode :code="bookResponse" language="http" />
      <p>
        La hora de fin sale del tipo de cita, con la duración propia del profesional para ese tipo si la clínica la ha configurado. La cita ya
        está en la agenda de la clínica, marcada como creada desde la API, y el paciente recibe la misma confirmación que envía una reserva
        online.
      </p>
      <DevportalCallout>
        Si otra persona reserva esa hora entre los pasos 4 y 5, la reserva se rechaza con un <code>409</code> y no se guarda nada. Vuelve a
        pedir la disponibilidad y ofrece el siguiente hueco. En Reservar citas se explica por qué, de dos reservas para el mismo hueco, solo
        una puede salir adelante.
      </DevportalCallout>

      <h2>Siguientes pasos</h2>
      <ul>
        <li>
          Suscríbete a <code>appointment.updated</code> para saber cuándo la clínica mueve o cancela la cita: mira
          <NuxtLink :to="link('webhooks')">Webhooks</NuxtLink>.
        </li>
        <li>Cambia la hora con <code>PATCH /appointments/{id}</code> y cancela con <code>DELETE /appointments/{id}</code>.</li>
        <li>
          Antes de salir a producción, repasa la lista de comprobación de <NuxtLink :to="link('security')">Seguridad</NuxtLink> y consulta
          todos los endpoints en <NuxtLink :to="link('reference')">Endpoints</NuxtLink>.
        </li>
      </ul>
    </template>
    <template v-else>
      <p>
        Everything here uses <code>curl</code>, so you can follow along in a terminal before writing any code. Ids are shortened with
        <code>…</code>; use the full ones from your own responses. Try it against a test clinic, not a real one: see
        <NuxtLink :to="link('testing')">Testing your integration</NuxtLink>.
      </p>

      <h2>1. Get a token</h2>
      <p>
        In QuiroFlow, go to <strong>Settings → Developers → API &amp; Tokens</strong> and create a token with these scopes:
        <code>patients:read</code>, <code>patients:write</code>, <code>appointments:read</code>, <code>appointments:write</code> and
        <code>catalog:read</code>. The token is shown once. Keep it in an environment variable, never in your code:
      </p>
      <DevportalCode :code="exportToken" language="bash" />

      <h2>2. Check the token</h2>
      <p>
        <code>GET /me</code> says which clinic account the token belongs to and what it may do. It is the cheapest way to know the token
        works.
      </p>
      <DevportalCode :code="me" language="curl" />
      <DevportalCode :code="meResponse" language="json" />
      <p>
        A <code>401</code> here means the token was mistyped, revoked or has expired. See
        <NuxtLink :to="link('authentication')">Authentication</NuxtLink>.
      </p>

      <h2>3. Find or create the patient</h2>
      <p>
        An appointment is always for a patient who already exists, so look the person up first. <code>GET /patients/lookup</code> matches an
        email (ignoring case) or a phone number:
      </p>
      <DevportalCode :code="lookup" language="curl" />
      <DevportalCode :code="lookupResponse" language="json" />
      <p>
        This endpoint is older than the rest of the API, so its answer is not wrapped in <code>data</code> and its fields are in camelCase. When
        <code>converted</code> is <code>false</code>, create the patient:
      </p>
      <DevportalCode :code="create" language="curl" />
      <p>
        The response is <code>201</code> with the new patient in <code>data</code>; keep <code>data.id</code>. Two details make this safe to
        run again: the <code>Idempotency-Key</code> turns a retry into the same answer instead of a second patient (see
        <NuxtLink :to="link('idempotency')">Safe retries</NuxtLink>), and <code>external_reference</code> is your own id for the person, so a
        second patient with the same value is refused with <code>409</code>. Next time, find them with
        <code>GET /patients?external_reference=crm-1042</code>.
      </p>

      <h2>4. Find a free slot</h2>
      <p>
        Availability is asked for one clinic and one appointment type. Look up their ids once and keep them; they rarely change:
      </p>
      <DevportalCode :code="catalog" language="curl" />
      <p>Then ask for the free slots in a range of dates, of up to 62 days:</p>
      <DevportalCode :code="availability" language="curl" />
      <DevportalCode :code="availabilityResponse" language="json" />
      <p>
        Every time is in UTC. <code>timezone</code> is the clinic's, for showing the times to a person. Each slot already has the length of the
        appointment type and names the practitioner who is free then. How slots are worked out is in
        <NuxtLink :to="link('booking')">Booking appointments</NuxtLink>.
      </p>

      <h2>5. Book it</h2>
      <p>Send the patient, the clinic, the type, and the slot's <code>starts_at</code> and <code>practitioner_id</code>:</p>
      <DevportalCode :code="book" language="curl" />
      <DevportalCode :code="bookResponse" language="http" />
      <p>
        The end time comes from the appointment type, using the practitioner's own length for it where the clinic has set one. The appointment
        is now in the clinic's calendar, marked as coming from the API, and the patient gets the same confirmation an online booking sends.
      </p>
      <DevportalCallout>
        If someone else books that time between steps 4 and 5, the booking is refused with <code>409</code> and nothing is written. Ask for
        availability again and offer the next slot. Booking appointments explains why exactly one of two bookings for a slot can succeed.
      </DevportalCallout>

      <h2>Next steps</h2>
      <ul>
        <li>
          Subscribe to <code>appointment.updated</code> so you know when the clinic moves or cancels the visit: see
          <NuxtLink :to="link('webhooks')">Webhooks</NuxtLink>.
        </li>
        <li>Reschedule with <code>PATCH /appointments/{id}</code> and cancel with <code>DELETE /appointments/{id}</code>.</li>
        <li>
          Read the <NuxtLink :to="link('security')">Security</NuxtLink> checklist before you go live, and every endpoint in
          <NuxtLink :to="link('reference')">Endpoints</NuxtLink>.
        </li>
      </ul>
    </template>
  </DevportalPage>
</template>
