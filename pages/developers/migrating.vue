<script setup lang="ts">
import { RATE_LIMIT_REQUESTS, RATE_LIMIT_WINDOW_SECONDS } from '~/utils/apiContract'

definePageMeta({ layout: 'developers' })
const { link, useDocHead } = useDevPortal()
useDocHead(
  'Migrating to QuiroFlow',
  'What Settings › Import brings into QuiroFlow without code, from PracticeHub, Quirocitas, QuiroHiro, Stripe or a spreadsheet, and what to move over the API.',
  'migrating',
)

// What each importer in Settings › Import (pages/settings/import.vue) reads.
const IMPORTERS = [
  {
    name: 'PracticeHub',
    how: 'Its API key and the clinic’s PracticeHub address.',
    brings:
      'Patients, appointment types and appointments; the ledger of invoices and payments as PracticeHub held them, and each invoice’s original PDF; bonos with their sessions, family sharing and autopay; products; treatment notes, care plans, patient logs, sticky notes, form responses with their signed PDFs, exercises and files. Direct debit mandates in the clinic’s GoCardless account are paired with their patients.',
  },
  {
    name: 'Quirocitas',
    how: 'The clinic’s Quirocitas address and a staff login. QuiroFlow reads it page by page, on its own server.',
    brings: 'Patients, appointments, clinical history and follow-up calls, files and photos, bonos, and the cash ledger and invoices.',
  },
  {
    name: 'QuiroHiro',
    how: 'A read-only key created in QuiroHiro.',
    brings: 'Patients, appointments, clinical records and notes, and payments and bonos for a clinic that charged through QuiroHiro.',
  },
  {
    name: 'Stripe',
    how: 'The clinic’s Stripe account, connected in Settings › Payments.',
    brings: 'Memberships charged as Stripe subscriptions, each paired with its patient and kept in step from then on.',
  },
  {
    name: 'Another system',
    how: 'A CSV or Excel file.',
    brings: 'Patients.',
  },
]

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
    title="Migrating to QuiroFlow"
    lead="Most clinics move to QuiroFlow without anyone writing code. Start with what Settings › Import does, and use the API for what it does not."
  >
    <h2>Settings › Import, without code</h2>
    <p>
      In QuiroFlow, <strong>Settings › Import</strong> (<em>Ajustes › Importar</em>) reads the clinic's old system and brings its records
      in. It runs on QuiroFlow's servers, so the page can be closed while it works, and it ends with a check of what arrived and what did not.
    </p>
    <div class="my-4 overflow-x-auto rounded-card border border-line">
      <table class="w-full min-w-[560px] text-[12.5px]">
        <thead>
          <tr class="border-b border-line-row text-left text-[12px] text-ink-faint">
            <th class="w-[18%] px-3 py-2 font-normal">From</th>
            <th class="w-[28%] px-3 py-2 font-normal">Needs</th>
            <th class="px-3 py-2 font-normal">Brings in</th>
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
    <DevportalCode :code="patient" language="curl" />
    <p>
      Put the old system's id in <code>external_reference</code>. It is unique within the account, so sending the same patient twice is
      refused with <code>409</code> and the message names the existing patient's id: update it with <code>PATCH</code> instead. An
      <code>Idempotency-Key</code> built from the old id makes a retry after a timeout safe as well. A local phone number is read in the
      country you give in <code>phone_country_code</code>, or the clinic's own.
    </p>

    <h3>3. Appointments</h3>
    <DevportalCode :code="history" language="curl" />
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
  </DevportalPage>
</template>
