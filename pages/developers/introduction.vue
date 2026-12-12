<script setup lang="ts">
definePageMeta({ layout: 'developers' })
const { link, lang, tr, useDocHead } = useDevPortal()

useDocHead(
  tr('Introduction', 'Introducción'),
  tr(
    'Build on QuiroFlow: read patients, appointments, invoices and free slots, and book appointments from your own software.',
    'Integra con QuiroFlow: lee pacientes, citas, recibos y huecos libres, y reserva citas desde tu propio software.',
  ),
  'introduction',
)

const quickstart = `curl https://app.quiroflow.com/api/public/v1/appointments \\
  -H "Authorization: Bearer qf_live_..."`

const CAPABILITIES = computed(() => [
  {
    title: tr('Book from anywhere', 'Reserva desde donde quieras'),
    body: tr(
      'Find free slots with the availability endpoint, then create the appointment. The same practitioner hours, per-practitioner durations and double-booking checks the clinic’s own calendar applies.',
      'Busca huecos libres con el endpoint de disponibilidad y crea la cita. Se aplican los mismos horarios de cada profesional, sus duraciones y las comprobaciones de doble reserva que aplica la agenda de la clínica.',
    ),
    to: 'reference',
  },
  {
    title: tr('Keep records in sync', 'Mantén los datos sincronizados'),
    body: tr(
      'Read and write patients and appointments, and read invoices and payments. Store your own identifier on a patient or an appointment with external_reference and look it up again by that.',
      'Lee y escribe pacientes y citas, y lee recibos y pagos. Guarda tu propio identificador en un paciente o una cita con external_reference y búscalo después por él.',
    ),
    to: 'reference',
  },
  {
    title: tr('React to changes', 'Entérate de los cambios'),
    body: tr(
      'Subscribe a webhook endpoint and receive an HMAC-signed POST when a patient, appointment or invoice changes — instead of polling for it.',
      'Suscribe un endpoint de webhook y recibe un POST firmado con HMAC cuando cambia un paciente, una cita o un recibo, en lugar de consultar la API una y otra vez.',
    ),
    to: 'webhooks',
  },
])
</script>

<template>
  <DevportalPage
    title="QuiroFlow API"
    :lead="tr(
      'A REST API over the data in a QuiroFlow clinic: patients, appointments, availability, practitioners, invoices and payments — plus webhooks and WhatsApp sending.',
      'Una API REST sobre los datos de una clínica en QuiroFlow: pacientes, citas, disponibilidad, profesionales, recibos y pagos, además de webhooks y envío por WhatsApp.',
    )"
  >
    <template v-if="lang === 'es'">
      <p>
        La API es REST sobre HTTPS. Las peticiones y las respuestas van en JSON, las fechas en UTC con formato ISO 8601 y los importes,
        siempre, en un número entero de céntimos. Puedes usarla desde cualquier lenguaje que tenga un cliente HTTP.
      </p>
    </template>
    <template v-else>
      <p>
        The API is REST over HTTPS. Requests and responses are JSON, timestamps are UTC ISO 8601, and money is always an integer number of
        cents. You can use it from any language with an HTTP client.
      </p>
    </template>

    <DevportalCode :code="quickstart" language="curl" />

    <h2>{{ tr('What you can build', 'Qué puedes construir') }}</h2>
    <div class="mt-3 grid gap-3 sm:grid-cols-3">
      <NuxtLink
        v-for="item in CAPABILITIES"
        :key="item.title"
        :to="link(item.to)"
        class="block rounded-card border border-line bg-surface p-4 no-underline shadow-card transition hover:border-line-controlHover"
      >
        <p class="text-[13.5px] font-normal text-ink-900">{{ item.title }}</p>
        <p class="mt-1.5 text-[12.5px] leading-relaxed text-ink-muted2">{{ item.body }}</p>
      </NuxtLink>
    </div>

    <template v-if="lang === 'es'">
      <h2>Primeros pasos</h2>
      <ol>
        <li>
          En QuiroFlow, entra en <strong>Ajustes → Desarrolladores → API y tokens</strong> y crea un token con los permisos que necesite tu
          integración. El token se muestra una sola vez.
        </li>
        <li>
          Envíalo en cada petición como <code>Authorization: Bearer &lt;token&gt;</code>. Lo tienes explicado en
          <NuxtLink :to="link('authentication')">Autenticación</NuxtLink>.
        </li>
        <li>
          Llama a un endpoint. En <NuxtLink :to="link('reference')">Endpoints</NuxtLink> están todos, y con la
          <a href="/api/public/v1/openapi.json">especificación OpenAPI</a> puedes generar un cliente automáticamente. Para probar peticiones a
          mano, importa la <a href="/api/public/v1/postman.json">colección de Postman</a> y pon tu token en su variable <code>apiToken</code>.
        </li>
      </ol>

      <DevportalCallout tone="warning">
        Un token actúa en nombre de toda la cuenta de la clínica, no de un miembro del equipo. Quien lo tenga puede leer datos de pacientes y
        reservar citas como esa clínica, así que trátalo como una contraseña: guárdalo en el servidor, no lo metas nunca en una app móvil ni
        en el código del front-end, y revócalo en cuanto sospeches que se ha filtrado.
      </DevportalCallout>

      <h2>Lo que esta API todavía no hace</h2>
      <p>
        Mejor que conozcas los límites ahora que tropezarte con ellos después. En la v1 no se pueden leer las notas clínicas, los documentos
        del paciente ni los archivos subidos, ni por la API ni en los payloads de los webhooks; no se pueden crear recibos, pagos ni
        devoluciones actuales (los pasados sí se pueden migrar: mira <NuxtLink :to="link('migrating-history')">Migrar el historial</NuxtLink>);
        no hay acceso a las facturas (las facturas fiscales de VeriFactu): los <code>invoices</code> de la API son los <em>recibos</em> que
        ves en QuiroFlow; y no hay endpoints para bonos, membresías ni planes de cuidados. La lectura es amplia; la escritura se limita a
        pacientes, citas, leads, mensajes de WhatsApp e historial migrado.
      </p>
      <p>
        Si tu integración necesita alguna de esas cosas, cuéntanos qué estás construyendo: el orden lo marca lo que de verdad está frenando a
        la gente.
      </p>

      <h2>Ayuda</h2>
      <p>
        Escríbenos a <a href="mailto:hola@quiroflow.com">hola@quiroflow.com</a>. Cada respuesta lleva la cabecera
        <code>X-QuiroFlow-Request-Id</code>: si nos la pasas, encontramos la petición exacta en el registro de la clínica y casi cualquier
        duda se resuelve en un solo mensaje.
      </p>
    </template>

    <template v-else>
      <h2>Getting started</h2>
      <ol>
        <li>
          In QuiroFlow, go to <strong>Settings → Developers → API &amp; Tokens</strong> (in Spanish: <em>Ajustes → Desarrolladores → API y tokens</em>) and create a token, choosing the scopes your integration needs. The token
          is shown once.
        </li>
        <li>
          Send it on every request as <code>Authorization: Bearer &lt;token&gt;</code> — see
          <NuxtLink :to="link('authentication')">Authentication</NuxtLink>.
        </li>
        <li>
          Call an endpoint. <NuxtLink :to="link('reference')">Endpoints</NuxtLink> lists every one, and the machine-readable
          <a href="/api/public/v1/openapi.json">OpenAPI spec</a> will generate a client for you. To try requests by hand, import the
          <a href="/api/public/v1/postman.json">Postman collection</a> and put your token in its <code>apiToken</code> variable.
        </li>
      </ol>

      <DevportalCallout tone="warning">
        A token acts for a whole clinic account and is not tied to a member of staff. Anyone holding it can read patient data and book
        appointments as that clinic, so treat it like a password: keep it server-side, never ship it in a mobile app or front-end bundle, and
        revoke it the moment it might have leaked.
      </DevportalCallout>

      <h2>What this API does not do yet</h2>
      <p>
        Being explicit about the edges saves you finding them the hard way. In v1 there is no reading of clinical notes, patient documents or
        uploaded files — neither through the API nor in webhook payloads; no writing of current invoices, payments or refunds (past ones can be
        migrated in: see <NuxtLink :to="link('migrating-history')">Migrating history</NuxtLink>); no access to facturas (the VeriFactu fiscal
        invoices) — the invoices here are the receipts QuiroFlow shows as <em>Recibos</em>; and no endpoints for packages, memberships or care
        plans. Reading is broad; writing is limited to patients, appointments, leads, WhatsApp messages and migrated history.
      </p>
      <p>
        If your integration needs one of those, say what you're building — the ordering is driven by what people are actually blocked on.
      </p>

      <h2>Getting help</h2>
      <p>
        Email <a href="mailto:hola@quiroflow.com">hola@quiroflow.com</a>. Every response carries an
        <code>X-QuiroFlow-Request-Id</code> header — quoting it lets us find the exact request in the clinic's log, which turns most questions
        into a one-message answer.
      </p>
    </template>
  </DevportalPage>
</template>
