<script setup lang="ts">
import { RATE_LIMIT_REQUESTS, RATE_LIMIT_WINDOW_SECONDS } from '~/utils/apiContract'

definePageMeta({ layout: 'developers' })
const { link, lang, tr, useDocHead } = useDevPortal()
useDocHead(
  tr('Migrating to QuiroFlow', 'Migrar a QuiroFlow'),
  tr(
    'What Settings › Import brings into QuiroFlow without code, from PracticeHub, Quirocitas, QuiroHiro, Stripe or a spreadsheet, and what to move over the API.',
    'Lo que Ajustes › Importar trae a QuiroFlow sin código desde PracticeHub, Quirocitas, QuiroHiro, Stripe o una hoja de cálculo, y lo que conviene pasar por la API.',
  ),
  'migrating',
)

// What each importer in Settings › Import (pages/settings/import.vue) reads.
const IMPORTERS = computed(() => [
  {
    name: 'PracticeHub',
    how: tr('Its API key and the clinic’s PracticeHub address.', 'Su clave de API y la dirección de PracticeHub de la clínica.'),
    brings: tr(
      'Patients, appointment types and appointments; the ledger of invoices and payments as PracticeHub held them, and each invoice’s original PDF; bonos with their sessions, family sharing and autopay; products; treatment notes, care plans, patient logs, sticky notes, form responses with their signed PDFs, exercises and files. Direct debit mandates in the clinic’s GoCardless account are paired with their patients.',
      'Pacientes, tipos de cita y citas; el libro mayor de facturas y pagos tal como lo tenía PracticeHub, con el PDF original de cada factura; bonos con sus sesiones, uso compartido en familia y pago automático; productos; notas de tratamiento, planes de cuidados, registros de pacientes, notas adhesivas, respuestas de formularios con sus PDF firmados, ejercicios y archivos. Las domiciliaciones de la cuenta de GoCardless de la clínica se emparejan con sus pacientes.',
    ),
  },
  {
    name: 'Quirocitas',
    how: tr(
      'The clinic’s Quirocitas address and a staff login. QuiroFlow reads it page by page, on its own server.',
      'La dirección de Quirocitas de la clínica y el acceso de un miembro del equipo. QuiroFlow la lee página a página, en su propio servidor.',
    ),
    brings: tr(
      'Patients, appointments, clinical history and follow-up calls, files and photos, bonos, and the cash ledger and invoices.',
      'Pacientes, citas, historial clínico y llamadas de seguimiento, archivos y fotos, bonos, y el libro de caja y las facturas.',
    ),
  },
  {
    name: 'QuiroHiro',
    how: tr('A read-only key created in QuiroHiro.', 'Una clave de solo lectura creada en QuiroHiro.'),
    brings: tr(
      'Patients, appointments, clinical records and notes, and payments and bonos for a clinic that charged through QuiroHiro.',
      'Pacientes, citas, fichas clínicas y notas, y pagos y bonos si la clínica cobraba a través de QuiroHiro.',
    ),
  },
  {
    name: 'Stripe',
    how: tr('The clinic’s Stripe account, connected in Settings › Payments.', 'La cuenta de Stripe de la clínica, conectada en Ajustes › Pagos.'),
    brings: tr(
      'Memberships charged as Stripe subscriptions, each paired with its patient and kept in step from then on.',
      'Las membresías cobradas como suscripciones de Stripe, cada una emparejada con su paciente y sincronizada desde ese momento.',
    ),
  },
  {
    name: tr('Another system', 'Otro sistema'),
    how: tr('A CSV or Excel file.', 'Un archivo CSV o Excel.'),
    brings: tr('Patients.', 'Pacientes.'),
  },
])

const patient = `curl -X POST https://app.quiroflow.com/api/public/v1/patients \\
  -H "Authorization: Bearer $QUIROFLOW_TOKEN" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: old-system-patient-4821" \\
  -d '{
    "first_name": "Lucía",
    "last_name": "Ferrer",
    "email": "lucia@example.com",
    "phone": "612345678",
    "phone_country_code": "ES",
    "date_of_birth": "1984-05-02",
    "national_id": "12345678Z",
    "preferred_language": "es",
    "external_reference": "old-4821",
    "metadata": { "migrated_from": "old-system" }
  }'`

const history = `curl -X POST https://app.quiroflow.com/api/public/v1/appointments \\
  -H "Authorization: Bearer $QUIROFLOW_TOKEN" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: old-system-visit-99120" \\
  -d '{
    "patient_id": "0b4e9f3a-…",
    "clinic_id": "8a2d…",
    "practitioner_id": "9b1f…",
    "appointment_type_id": "3f7b…",
    "starts_at": "2025-11-04T16:00:00Z",
    "ends_at": "2025-11-04T16:30:00Z",
    "status": "completed",
    "external_reference": "old-visit-99120"
  }'`

const perHour = Math.floor((3600 / RATE_LIMIT_WINDOW_SECONDS) * RATE_LIMIT_REQUESTS)
</script>

<template>
  <DevportalPage
    :title="tr('Migrating to QuiroFlow', 'Migrar a QuiroFlow')"
    :lead="tr(
      'Most clinics move to QuiroFlow without anyone writing code. Start with what Settings › Import does, and use the API for what it does not.',
      'La mayoría de las clínicas se pasan a QuiroFlow sin que nadie escriba código. Empieza por lo que hace Ajustes › Importar y usa la API para lo que no hace.',
    )"
  >
    <template v-if="lang === 'es'">
      <h2>Ajustes › Importar, sin código</h2>
      <p>
        En QuiroFlow, <strong>Ajustes › Importar</strong> lee el sistema anterior de la clínica y trae sus registros. Funciona en los servidores
        de QuiroFlow, así que puedes cerrar la página mientras trabaja. Al terminar, comprueba qué ha llegado y qué no.
      </p>
    </template>
    <template v-else>
      <h2>Settings › Import, without code</h2>
      <p>
        In QuiroFlow, <strong>Settings › Import</strong> (<em>Ajustes › Importar</em>) reads the clinic's old system and brings its records
        in. It runs on QuiroFlow's servers, so the page can be closed while it works, and it ends with a check of what arrived and what did not.
      </p>
    </template>
    <div class="my-4 overflow-x-auto rounded-card border border-line">
      <table class="w-full min-w-[560px] text-[12.5px]">
        <thead>
          <tr class="border-b border-line-row text-left text-[12px] text-ink-faint">
            <th class="w-[18%] px-3 py-2 font-normal">{{ tr('From', 'Desde') }}</th>
            <th class="w-[28%] px-3 py-2 font-normal">{{ tr('Needs', 'Necesita') }}</th>
            <th class="px-3 py-2 font-normal">{{ tr('Brings in', 'Trae') }}</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-line-row">
          <tr v-for="row in IMPORTERS" :key="row.name" class="align-top">
            <td class="px-3 py-2 text-ink-900">{{ row.name }}</td>
            <td class="px-3 py-2 leading-relaxed text-ink-muted2">{{ row.how }}</td>
            <td class="px-3 py-2 leading-relaxed text-ink-muted2">{{ row.brings }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <template v-if="lang === 'es'">
      <p>
        Los pacientes llegan primero, porque todo lo demás se empareja con un paciente. Cada registro importado guarda el id del sistema
        anterior en <code>external_reference</code>. Así, si vuelves a ejecutar la importación, el registro se reconoce en vez de duplicarse, y
        puedes encontrarlo por la API.
      </p>
      <p>
        Las facturas pasadas llegan como registros del sistema anterior, y el importador de PracticeHub guarda sus PDF originales en la ficha de
        cada paciente. QuiroFlow no emite facturas nuevas por ellas: una factura se emite una sola vez, en el sistema que cobró el pago. Mira
        <NuxtLink :to="link('data-model')">Modelo de datos</NuxtLink>.
      </p>
      <DevportalCallout tone="success">
        Si el sistema de la clínica no está en la lista, escríbenos a <a href="mailto:hola@quiroflow.com">hola@quiroflow.com</a> antes de
        escribir código. A lo mejor basta con un archivo de exportación.
      </DevportalCallout>

      <h2>Por la API</h2>
      <p>
        Usa la API para un sistema que el importador no lee, o para mantener otro sistema sincronizado mientras la clínica usa los dos. Con ella
        puedes escribir pacientes y citas, también las pasadas, y después el historial que las rodea: recibos pasados, los pagos de esos
        recibos, notas clínicas y archivos, cada uno en su fecha original. Eso tiene sus propios endpoints y permisos, que se explican en
        <NuxtLink :to="link('migrating-history')">Migrar el historial</NuxtLink>. Los bonos y las membresías todavía no se pueden escribir por
        la API: tráelos con Ajustes › Importar o pregúntanos.
      </p>

      <h3>1. Prepara el catálogo en QuiroFlow</h3>
      <p>
        Las clínicas, los profesionales y los tipos de cita se crean en los Ajustes de QuiroFlow, no por la API. Créalos primero, lee sus ids con
        <code>GET /clinics</code>, <code>GET /practitioners</code> y <code>GET /appointment-types</code>, y haz corresponder con ellos los ids
        del sistema anterior.
      </p>

      <h3>2. Pacientes</h3>
    </template>
    <template v-else>
      <p>
        Patients come in first, because everything else is matched to a patient. Each imported record keeps the old system's id in
        <code>external_reference</code>, so running the import again matches it instead of making a copy, and you can find it through the
        API.
      </p>
      <p>
        Past invoices arrive as the old system's records, and the PracticeHub importer files their original PDFs with each patient. QuiroFlow
        does not issue new facturas for them: a factura is issued once, by the system that took the payment. See
        <NuxtLink :to="link('data-model')">Data model</NuxtLink>.
      </p>
      <DevportalCallout tone="success">
        If the clinic's system is not on the list, write to <a href="mailto:hola@quiroflow.com">hola@quiroflow.com</a> before writing code. An
        export file may be all it takes.
      </DevportalCallout>

      <h2>Over the API</h2>
      <p>
        Use the API for a system the importer does not read, or to keep another system in step while the clinic uses both. Through it you can
        write patients and appointments, including past ones, and then the history around them: past receipts, the payments against them,
        clinical notes and files, each on its original date. That has its own endpoints and scopes, described in
        <NuxtLink :to="link('migrating-history')">Migrating history</NuxtLink>. Bonos and memberships cannot be written through the API yet;
        bring them in through Settings › Import, or ask us.
      </p>

      <h3>1. Set up the catalog in QuiroFlow</h3>
      <p>
        Clinics, practitioners and appointment types are created in QuiroFlow's Settings, not through the API. Create them first, then read
        their ids with <code>GET /clinics</code>, <code>GET /practitioners</code> and <code>GET /appointment-types</code>, and map the old
        system's ids to them.
      </p>

      <h3>2. Patients</h3>
    </template>
    <DevportalCode :code="patient" language="curl" />
    <template v-if="lang === 'es'">
      <p>
        Pon el id del sistema anterior en <code>external_reference</code>. Es único dentro de la cuenta, así que si envías el mismo paciente dos
        veces se rechaza con un <code>409</code> y el mensaje da el id del paciente que ya existe: actualízalo con <code>PATCH</code>. Una
        <code>Idempotency-Key</code> construida a partir del id antiguo también hace seguro reintentar tras un timeout. Un teléfono sin prefijo
        se lee en el país que indiques en <code>phone_country_code</code> o, si no, en el de la clínica.
      </p>

      <h3>3. Citas</h3>
    </template>
    <template v-else>
      <p>
        Put the old system's id in <code>external_reference</code>. It is unique within the account, so sending the same patient twice is
        refused with <code>409</code> and the message names the existing patient's id: update it with <code>PATCH</code> instead. An
        <code>Idempotency-Key</code> built from the old id makes a retry after a timeout safe as well. A local phone number is read in the
        country you give in <code>phone_country_code</code>, or the clinic's own.
      </p>

      <h3>3. Appointments</h3>
    </template>
    <DevportalCode :code="history" language="curl" />
    <template v-if="lang === 'es'">
      <p>
        Las visitas pasadas entran con su estado real (<code>completed</code>, <code>no_show</code> o <code>cancelled</code>) y con
        <code>starts_at</code> y <code>ends_at</code>, porque la duración de una visita antigua puede no coincidir con la del tipo de cita
        actual. Escritas así, no envían nada al paciente y no se comprueban contra los bloqueos del calendario.
      </p>
      <p>
        Sí se comprueba que no se solapen: si el sistema anterior tiene dos visitas del mismo profesional a la misma hora, la segunda se rechaza
        con un <code>409</code>. Apunta esos casos y resuélvelos con la clínica.
      </p>
      <DevportalCallout tone="warning">
        Una cita futura escrita como <code>booked</code> envía una confirmación al paciente, igual que cualquier otra reserva. Si pasas por la
        API la agenda futura de una clínica, escribirás a todos los pacientes que haya en ella. Acuerda con la clínica cuándo debe pasar eso, o
        pregúntanos antes.
      </DevportalCallout>

      <h3>4. Ritmo y orden</h3>
      <ul>
        <li>
          Un token puede hacer {{ RATE_LIMIT_REQUESTS }} peticiones cada {{ RATE_LIMIT_WINDOW_SECONDS }} segundos, unas
          {{ perHour.toLocaleString('es-ES') }} por hora. Calcula en horas la migración de una clínica grande y, ante un <code>429</code>,
          espera lo que indique <code>Retry-After</code>.
        </li>
        <li>Escribe los pacientes antes que sus citas, y el historial antes que lo futuro.</li>
        <li>
          Empieza con diez registros y revísalos en QuiroFlow con la clínica antes de enviar el resto. Mira
          <NuxtLink :to="link('testing')">Probar tu integración</NuxtLink>.
        </li>
        <li>
          Marca lo que escribas con <code>metadata</code>, por ejemplo <code>{ "migrated_from": "old-system" }</code>, para distinguirlo de lo
          que la clínica cree después.
        </li>
      </ul>

      <h3>5. Usar los dos sistemas durante un tiempo</h3>
      <p>
        Mientras la clínica siga usando el sistema anterior, suscríbete a los <NuxtLink :to="link('webhooks')">webhooks</NuxtLink> de QuiroFlow
        para llevar los cambios de vuelta, y usa <code>external_reference</code> para encontrar cada registro en los dos lados. Para ponerte al
        día con los registros nuevos tras una pausa, filtra por <code>created_at=gte:</code> con la última vez que miraste, y pide a
        <code>GET /deleted</code> lo que se haya borrado o fusionado mientras tanto. Mira
        <NuxtLink :to="link('sync')">Sincronización</NuxtLink>.
      </p>
    </template>
    <template v-else>
      <p>
        Past visits go in with their real status, <code>completed</code>, <code>no_show</code> or <code>cancelled</code>, and with both
        <code>starts_at</code> and <code>ends_at</code>, since an old visit's length may not match today's appointment type. Written that way,
        they send the patient nothing and are not held to calendar blocks.
      </p>
      <p>
        They are still checked for clashes: if the old system has two visits for one practitioner at the same time, the second is refused with
        <code>409</code>. Keep a list of those and settle them with the clinic.
      </p>
      <DevportalCallout tone="warning">
        An upcoming appointment written as <code>booked</code> sends the patient a confirmation, exactly like any other booking. Moving a
        clinic's future diary over the API messages every patient in it. Agree with the clinic when that should happen, or ask us first.
      </DevportalCallout>

      <h3>4. Pace and order</h3>
      <ul>
        <li>
          A token may make {{ RATE_LIMIT_REQUESTS }} requests every {{ RATE_LIMIT_WINDOW_SECONDS }} seconds, about {{ perHour.toLocaleString('en') }}
          an hour. Plan a large clinic in hours, and wait for <code>Retry-After</code> on a <code>429</code>.
        </li>
        <li>Write patients before their appointments, and history before the future.</li>
        <li>
          Start with ten records and check them in QuiroFlow with the clinic before sending the rest. See
          <NuxtLink :to="link('testing')">Testing your integration</NuxtLink>.
        </li>
        <li>
          Tag what you write with <code>metadata</code>, such as <code>{ "migrated_from": "old-system" }</code>, so it can be told apart from
          what the clinic creates afterwards.
        </li>
      </ul>

      <h3>5. Running both systems for a while</h3>
      <p>
        While the clinic still uses the old system, subscribe to QuiroFlow's <NuxtLink :to="link('webhooks')">webhooks</NuxtLink> to carry
        changes back, and use <code>external_reference</code> to find each record on either side. To catch up on new records after a pause,
        filter on <code>created_at=gte:</code> and the time you last looked, and ask <code>GET /deleted</code> for what was deleted or merged in
        the meantime; see <NuxtLink :to="link('sync')">Keeping in sync</NuxtLink>.
      </p>
    </template>
  </DevportalPage>
</template>
