<script setup lang="ts">
definePageMeta({ layout: 'developers' })
const { lang, tr, useDocHead } = useDevPortal()
useDocHead(
  tr('Changelog', 'Registro de cambios'),
  tr('Changes to the QuiroFlow API, newest first.', 'Cambios en la API de QuiroFlow, los más recientes primero.'),
  'changelog',
)

interface ChangelogEntry {
  date: string
  version: string
  title: string
  changes: string[]
  es?: { title: string; changes: string[] }
}

// Newest first. Anything that would break an existing integration belongs
// under a new version, never here -- see Base URL & versioning.
//
// Give a new entry `es: { title, changes }` with its Spanish when you can.
// Without it the entry shows in English on /es/changelog.
const ENTRIES = [
  {
    date: '2026-12-12',
    version: 'v1',
    title: 'Guides',
    // Three items, not two: see the note on 2026-10-11 below.
    changes: [
      'New guides: a Quickstart from token to booked appointment, the Data model, Booking appointments, Security, Testing your integration, Migrating to QuiroFlow, and a Spanish–English glossary.',
      'The documentation is grouped in tabs across the top (Guides, API reference, AI tools), with each tab’s pages in the sidebar.',
      'No change to the API itself.',
    ],
    es: {
      title: 'Guías',
      changes: [
        'Guías nuevas: un Inicio rápido del token a la cita reservada, el Modelo de datos, Reservar citas, Seguridad, Probar tu integración, Migrar a QuiroFlow y un glosario español–inglés.',
        'La documentación se agrupa en pestañas arriba (Guías, Referencia de la API, Herramientas de IA), con las páginas de cada pestaña en la barra lateral.',
        'La API en sí no cambia.',
      ],
    },
  },
  {
    date: '2026-12-12',
    version: 'v1',
    title: 'Deleted records, metadata filters and a Postman collection',
    changes: [
      'GET /deleted lists the patients and appointments deleted since a time (ids, type and time only), so an integration that keeps a copy can remove them. A patient merged into another counts as deleted; a cancelled appointment does not.',
      'GET /patients and GET /appointments filter on metadata with metadata[key]=value: an exact match on the stored string, several keys ANDed.',
      'A Postman collection generated from the OpenAPI document, at /api/public/v1/postman.json, with the token as a collection variable.',
      'The request log in Settings → Developers exports to CSV, with the token and errors-only filters applied.',
    ],
    es: {
      title: 'Registros borrados, filtros por metadatos y una colección de Postman',
      changes: [
        'GET /deleted lista los pacientes y las citas borrados desde un momento dado (solo id, tipo y hora), para que una integración que guarda una copia pueda eliminarlos. Un paciente fusionado con otro cuenta como borrado; una cita cancelada, no.',
        'GET /patients y GET /appointments filtran por metadatos con metadata[clave]=valor: coincidencia exacta con el texto guardado; si hay varias claves, tienen que cumplirse todas.',
        'Una colección de Postman generada a partir del documento OpenAPI, en /api/public/v1/postman.json, con el token como variable de la colección.',
        'El registro de peticiones de Ajustes → Desarrolladores se exporta a CSV, con los filtros de token y de solo errores aplicados.',
      ],
    },
  },
  {
    date: '2026-12-12',
    version: 'v1',
    title: 'Connect an AI assistant to a clinic',
    changes: [
      'QuiroFlow is an MCP server at https://app.quiroflow.com/api/mcp. Claude, ChatGPT, Cursor or any MCP client signs in with OAuth as somebody on the team and reads patients, appointments and free times with that person’s role. Read only. See Connect an AI assistant.',
      'Who may connect one is a role permission, Connect AI assistants (owners have it; other roles start without it). Each person sees and disconnects theirs in Account settings.',
      'GET /availability is unchanged; it now shares its slot rules with the MCP server’s find_free_slots, so both offer the same times.',
    ],
    es: {
      title: 'Conecta un asistente de IA a una clínica',
      changes: [
        'QuiroFlow es un servidor MCP en https://app.quiroflow.com/api/mcp. Claude, ChatGPT, Cursor o cualquier cliente MCP inicia sesión con OAuth como alguien del equipo y lee pacientes, citas y huecos libres con el rol de esa persona. Solo lectura. Mira Conectar un asistente de IA.',
        'Quién puede conectar uno es un permiso del rol, Conectar asistentes de IA (los propietarios lo tienen; los demás roles empiezan sin él). Cada persona ve y desconecta los suyos en Ajustes de la cuenta.',
        'GET /availability no cambia; ahora comparte sus reglas de huecos con find_free_slots del servidor MCP, así que los dos ofrecen las mismas horas.',
      ],
    },
  },
  {
    date: '2026-12-12',
    version: 'v1',
    title: 'Migrating a clinic’s history',
    // One item, not two: see the 2026-10-11 entry.
    changes: [
      'POST /history/invoices, /history/payments, /history/notes and /history/files write a clinic’s past in from its old software, dated in the past and marked as imported, under two new scopes (billing_history:write and clinical_history:write). A migrated invoice is a receipt only: it never becomes a factura or enters the VeriFactu chain. See Migrating history.',
    ],
    es: {
      title: 'Migrar el historial de una clínica',
      changes: [
        'POST /history/invoices, /history/payments, /history/notes y /history/files traen el pasado de una clínica desde su programa anterior, con fechas pasadas y marcado como importado, con dos permisos nuevos (billing_history:write y clinical_history:write). Un invoice migrado es solo un recibo: nunca se convierte en factura ni entra en la cadena de VeriFactu. Mira Migrar el historial.',
      ],
    },
  },
  {
    date: '2026-12-11',
    version: 'v1',
    title: 'GET /me, safe retries and metadata',
    changes: [
      'GET /me returns the clinic account a token belongs to, the token’s scopes and expiry, and the rate limit. Any valid token may call it.',
      'Every POST accepts an Idempotency-Key header: a retry with the same key and body returns the first answer, marked Idempotent-Replayed, instead of creating something twice.',
      'Patients and appointments carry metadata, your own key/value pairs, on create, update, every response and every webhook.',
    ],
    es: {
      title: 'GET /me, reintentos seguros y metadatos',
      changes: [
        'GET /me devuelve la cuenta de la clínica a la que pertenece un token, los permisos y la caducidad del token, y el límite de uso. Puede llamarlo cualquier token válido.',
        'Todo POST acepta la cabecera Idempotency-Key: un reintento con la misma clave y el mismo cuerpo devuelve la primera respuesta, marcada con Idempotent-Replayed, en lugar de crear algo dos veces.',
        'Los pacientes y las citas llevan metadata, tus propios pares clave/valor, al crearlos y al actualizarlos, en cada respuesta y en cada webhook.',
      ],
    },
  },
  {
    date: '2026-11-13',
    version: 'v1',
    title: 'Booking rules, phone numbers and webhook payloads',
    changes: [
      'POST and PATCH /appointments refuse blocked time — a closure, a public holiday, a practitioner’s leave — and a room already taken, with 409, as GET /availability already left that time out.',
      'Cancelling through the API (DELETE, or PATCH to status cancelled) runs what a patient cancelling runs: the clinic’s cancellation automations, and the freed time offered to the waiting list.',
      'A duplicate external_reference on an appointment, or on a patient update, is a 409 instead of a 500.',
      'POST /patients reads phone_country_code as a two-letter country (ES) and defaults to the clinic’s own; local numbers were refused before. A dial code (+34) is still accepted.',
      'preferred_language accepts ca and fr as well as es and en.',
      'from and to on a list endpoint are refused with 400 instead of being ignored; filter on starts_at or created_at instead.',
      'A page past the last one returns an empty page instead of a 500.',
      'POST /whatsapp/send refuses a patient_id that is not one of the clinic’s patients.',
      'Webhook payloads carry the fields the REST resource publishes, and no internal or clinical fields. patient.updated is no longer sent for a change only to those.',
    ],
    es: {
      title: 'Reglas de reserva, teléfonos y payloads de los webhooks',
      changes: [
        'POST y PATCH /appointments rechazan con 409 el tiempo bloqueado (un cierre, un festivo, una ausencia del profesional) y una sala ya ocupada, igual que GET /availability ya dejaba fuera ese tiempo.',
        'Cancelar por la API (DELETE, o PATCH con status cancelled) hace lo mismo que cuando cancela un paciente: lanza las automatizaciones de cancelación de la clínica y ofrece el hueco liberado a la lista de espera.',
        'Un external_reference duplicado en una cita, o al actualizar un paciente, devuelve 409 en lugar de 500.',
        'POST /patients lee phone_country_code como un país de dos letras (ES) y, si no se indica, usa el de la clínica; antes se rechazaban los números locales. Se sigue aceptando un prefijo (+34).',
        'preferred_language acepta ca y fr, además de es y en.',
        'from y to en un endpoint de listado se rechazan con 400 en lugar de ignorarse; filtra por starts_at o created_at.',
        'Pedir una página posterior a la última devuelve una página vacía en lugar de un 500.',
        'POST /whatsapp/send rechaza un patient_id que no sea de un paciente de la clínica.',
        'Los payloads de los webhooks llevan los campos que publica el recurso REST, sin campos internos ni clínicos. patient.updated ya no se envía cuando el cambio afecta solo a esos campos.',
      ],
    },
  },
  {
    date: '2026-10-11',
    version: 'v1',
    title: 'Waiting list and bookings from elsewhere',
    // One item only because it was written as one. The old reason (a
    // two-string array read as an [en, es] pair) is gone:
    // scripts/i18n-extract.mjs skips the portal's files now.
    changes: [
      'DELETE /appointments offers the freed time to the waiting list when the clinic offers it automatically; and appointments.source can also be waitlist (a patient taking an offered slot) or receptionist (the AI receptionist).',
    ],
    es: {
      title: 'Lista de espera y reservas desde otros canales',
      changes: [
        'DELETE /appointments ofrece el hueco liberado a la lista de espera cuando la clínica lo hace de forma automática; y appointments.source también puede ser waitlist (un paciente que acepta un hueco ofrecido) o receptionist (la recepcionista con IA).',
      ],
    },
  },
  {
    date: '2026-10-03',
    version: 'v1',
    title: 'Practitioners at their own clinics',
    changes: ['A practitioner can only be booked at a clinic they work at (Settings → Team → Clinics), as GET /availability already offered.'],
    es: {
      title: 'Profesionales en sus propias clínicas',
      changes: [
        'Un profesional solo se puede reservar en una clínica en la que trabaja (Ajustes → Equipo → Clínicas), igual que GET /availability ya ofrecía.',
      ],
    },
  },
  {
    date: '2026-09-30',
    version: 'v1',
    title: 'One booking per slot',
    changes: [
      'The double-booking check and the write are one step, across every clinic of the account, so two parallel calls for one slot cannot both succeed; and an appointment booked through the API sends the patient the same confirmation an online booking does.',
    ],
    es: {
      title: 'Una reserva por hueco',
      changes: [
        'La comprobación de doble reserva y la escritura son un único paso, en todas las clínicas de la cuenta, así que dos llamadas en paralelo para el mismo hueco no pueden salir bien las dos; y una cita reservada por la API envía al paciente la misma confirmación que una reserva online.',
      ],
    },
  },
  {
    date: '2026-09-25',
    version: 'v1',
    title: 'Archived clinics and appointment types',
    changes: ['Archived clinics and appointment types are left out of the lists and cannot be booked.'],
    es: {
      title: 'Clínicas y tipos de cita archivados',
      changes: [
        'Las clínicas y los tipos de cita archivados quedan fuera de los listados y no se pueden reservar.',
      ],
    },
  },
  {
    date: '2026-09-14',
    version: 'v1',
    title: 'Leads',
    changes: [
      'POST /leads and the leads:write scope, for ad platforms and forms to post enquiries in, idempotent on external_id; and the whatsapp:webhook scope, for a forwarder relaying WhatsApp’s webhook to QuiroFlow.',
    ],
    es: {
      title: 'Leads',
      changes: [
        'POST /leads y el permiso leads:write, para que plataformas de anuncios y formularios envíen consultas, idempotente por external_id; y el permiso whatsapp:webhook, para un reenviador que pase a QuiroFlow el webhook de WhatsApp.',
      ],
    },
  },
  {
    date: '2026-09-07',
    version: 'v1.0.0',
    title: 'The API and this portal',
    changes: [
      'Read endpoints for patients, appointments, practitioners, clinics, appointment types, services, invoices and payments.',
      'Availability: free bookable slots, applying the same practitioner hours and durations as the clinic’s own booking page.',
      'Write endpoints for patients (create, update) and appointments (book, reschedule, cancel).',
      'Scoped tokens. Tokens now carry per-resource scopes instead of granting everything, and can be given an app name, a contact and an expiry.',
      'Rate limiting at 120 requests per minute per token, with X-RateLimit-* headers on every response.',
      'A consistent error envelope with a stable code, the offending field, and a request id that appears in the clinic’s usage log.',
      'Usage log in Settings → Developers → API & Tokens: the most recent API requests a clinic’s tokens made, with status and duration.',
      'A public OpenAPI 3.1 description at /api/public/v1/openapi.json.',
      'GET /patients/lookup now shares the same rate limiting, usage logging and error envelope as everything else. Its success response is unchanged; only its error bodies now use the standard shape.',
    ],
    es: {
      title: 'La API y este portal',
      changes: [
        'Endpoints de lectura para pacientes, citas, profesionales, clínicas, tipos de cita, servicios, recibos y pagos.',
        'Disponibilidad: huecos libres que se pueden reservar, con los mismos horarios y duraciones de cada profesional que aplica la página de reservas de la propia clínica.',
        'Endpoints de escritura para pacientes (crear, actualizar) y citas (reservar, cambiar de hora, cancelar).',
        'Tokens con permisos. Los tokens llevan ahora permisos por recurso en lugar de darlo todo, y se les puede poner un nombre de app, un contacto y una caducidad.',
        'Límite de uso de 120 peticiones por minuto y token, con cabeceras X-RateLimit-* en cada respuesta.',
        'Un formato de error uniforme, con un código estable, el campo que falla y un id de petición que aparece en el registro de uso de la clínica.',
        'Registro de uso en Ajustes → Desarrolladores → API y tokens: las peticiones más recientes que han hecho los tokens de una clínica, con su estado y su duración.',
        'Una descripción OpenAPI 3.1 pública en /api/public/v1/openapi.json.',
        'GET /patients/lookup comparte ahora el límite de uso, el registro de uso y el formato de error de todo lo demás. Su respuesta correcta no cambia; solo sus errores usan ahora el formato estándar.',
      ],
    },
  },
  {
    date: '2026-09-05',
    version: '—',
    title: 'Patient lookup',
    changes: [
      'GET /patients/lookup, to check whether a lead is already a patient by email or phone.',
      'The patients:read scope, granted to tokens created from then on.',
    ],
    es: {
      title: 'Búsqueda de pacientes',
      changes: [
        'GET /patients/lookup, para comprobar por email o teléfono si un lead ya es paciente.',
        'El permiso patients:read, que se concede a los tokens creados a partir de entonces.',
      ],
    },
  },
  {
    date: '2026-08-14',
    version: '—',
    title: 'WhatsApp sending',
    changes: [
      'POST /whatsapp/send, the first public endpoint, authenticated with a bearer token.',
      'Its camelCase fields (patientId, templateName, templateLanguage) still work; the snake_case spellings documented today are the preferred form.',
    ],
    es: {
      title: 'Envío por WhatsApp',
      changes: [
        'POST /whatsapp/send, el primer endpoint público, autenticado con un token bearer.',
        'Sus campos en camelCase (patientId, templateName, templateLanguage) siguen funcionando; la forma preferida es la snake_case que se documenta hoy.',
      ],
    },
  },
] satisfies ChangelogEntry[]

// An entry's Spanish when the page is Spanish and the entry has one.
const SHOWN = computed(() =>
  ENTRIES.map((entry) => {
    const text = lang.value === 'es' && entry.es ? entry.es : entry
    return { date: entry.date, version: entry.version, title: text.title, changes: text.changes }
  }),
)
</script>

<template>
  <DevportalPage
    :title="tr('Changelog', 'Registro de cambios')"
    :lead="tr(
      'What changed in the API, newest first. Breaking changes ship as a new version, never here.',
      'Qué ha cambiado en la API, de lo más reciente a lo más antiguo. Los cambios incompatibles salen en una versión nueva, nunca aquí.',
    )"
  >
    <div class="space-y-8">
      <section v-for="entry in SHOWN" :key="`${entry.date} ${entry.title}`">
        <h2 class="!mt-0 text-[16px] font-semibold text-ink-900">{{ entry.title }}</h2>
        <p class="mt-1 text-[12.5px] tabular-nums text-ink-faint">
          <time>{{ entry.date }}</time><template v-if="entry.version !== '—'"> · {{ entry.version }}</template>
        </p>
        <ul class="mt-2.5 space-y-1.5 pl-4 text-[14px] leading-relaxed text-ink-muted2" style="list-style: disc">
          <li v-for="change in entry.changes" :key="change">{{ change }}</li>
        </ul>
      </section>
    </div>
  </DevportalPage>
</template>
