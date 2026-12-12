<script setup lang="ts">
import { HISTORY_FILE_MAX_BYTES } from '~/utils/apiContract'

definePageMeta({ layout: 'developers' })
const { link, useDocHead } = useDevPortal()
useDocHead(
  'Migrating history',
  'Move a clinic’s past receipts, payments, clinical notes and files into QuiroFlow over the API. Migrated receipts never become facturas.',
  'migrating-history',
)

const maxMb = HISTORY_FILE_MAX_BYTES / 1024 / 1024

const invoice = `curl -X POST https://app.quiroflow.com/api/public/v1/history/invoices \\
  -H "Authorization: Bearer $QUIROFLOW_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{
    "patient_id": "0b4e9f3a-…",
    "appointment_id": "7c1d2e4f-…",
    "number": "R-2021-0412",
    "total_cents": 4500,
    "status": "paid",
    "issued_at": "2021-05-04",
    "external_reference": "oldsystem-receipt-0412"
  }'`

const payment = `curl -X POST https://app.quiroflow.com/api/public/v1/history/payments \\
  -H "Authorization: Bearer $QUIROFLOW_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{
    "invoice_id": "5f8e9a0b-…",
    "amount_cents": 4500,
    "method": "card",
    "paid_at": "2021-05-04T10:12:00Z",
    "external_reference": "oldsystem-payment-9931"
  }'`

const note = `curl -X POST https://app.quiroflow.com/api/public/v1/history/notes \\
  -H "Authorization: Bearer $QUIROFLOW_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{
    "patient_id": "0b4e9f3a-…",
    "appointment_id": "7c1d2e4f-…",
    "body": "Lumbar pain, better than last week. Adjusted L4-L5.",
    "written_at": "2021-05-04T10:05:00Z",
    "external_reference": "oldsystem-note-5521"
  }'`

const file = `curl -X POST https://app.quiroflow.com/api/public/v1/history/files \\
  -H "Authorization: Bearer $QUIROFLOW_TOKEN" \\
  -F "file=@xray-2021-05-04.jpg;type=image/jpeg" \\
  -F "patient_id=0b4e9f3a-…" \\
  -F "created_at=2021-05-04" \\
  -F "is_xray=true" \\
  -F "external_reference=oldsystem-file-118"`
</script>

<template>
  <DevportalPage
    title="Migrating history"
    lead="Bring a clinic’s past into QuiroFlow from the software it is leaving: receipts, the payments against them, clinical notes and patient files, each on its original date."
  >
    <DevportalCallout>
      <strong>A migrated invoice is never a factura.</strong> It is a receipt (what QuiroFlow shows as a <em>Recibo</em>) kept as a record of the
      past. It is not numbered in the clinic’s own series, not signed, not sent to the AEAT, and it never enters the VeriFactu chain. The
      facturas the clinic issued in its old software stay in that software’s records, which the clinic keeps as the law requires.
    </DevportalCallout>

    <h2>What these endpoints are</h2>
    <p>
      Four <code>POST</code> endpoints under <code>/history</code>. They write the same records QuiroFlow’s own importers write when a clinic moves
      over from PracticeHub or Quirocitas, and mark them the same way: as imported. So the rest of QuiroFlow treats them as it treats
      imported history. Automations and payment reminders ignore them, the patient’s ledger and balance include them on their own dates, and
      the timeline shows a migrated note as imported rather than as something someone did today.
    </p>
    <DevportalParams
      :params="[
        { name: 'POST /history/invoices', type: 'billing_history:write', description: 'A past receipt: its total, status and the day it was issued.' },
        { name: 'POST /history/payments', type: 'billing_history:write', description: 'A past payment or refund, against a migrated invoice or left unallocated.' },
        { name: 'POST /history/notes', type: 'clinical_history:write', description: 'A clinical note, on a visit or on the patient’s history.' },
        { name: 'POST /history/files', type: 'clinical_history:write', description: 'A file for the patient’s Files: a scan, an X-ray, a report.' },
      ]"
    />
    <p>
      Every one is for the past only: a date in the future is refused with <code>400</code>. Dates can be a day (<code>2021-05-04</code>, kept on
      that day in any timezone) or a full ISO 8601 timestamp. The scopes are separate from the rest on purpose, and separate from each other: a
      billing migration needs no clinical access. See <NuxtLink :to="link('authentication')">Authentication</NuxtLink> for making a token.
    </p>

    <h2>Order of work</h2>
    <p>Each record points at the ones before it, so write them in this order:</p>
    <ol>
      <li>Patients, with <code>POST /patients</code>, keeping each one’s id.</li>
      <li>Past visits, with <code>POST /appointments</code> and <code>status</code> <code>completed</code>, <code>no_show</code> or <code>cancelled</code>.</li>
      <li>Invoices, then the payments against them.</li>
      <li>Notes (with the visit’s <code>appointment_id</code> when the note belongs to a visit), and files.</li>
    </ol>

    <h2>Re-running a migration</h2>
    <p>
      <code>external_reference</code> is required on every history write: your id for the record in the old system. It is unique per clinic, so
      sending the same record again is a <code>409 conflict</code> and writes nothing. A migration that stops halfway can be run again from the
      top. An <NuxtLink :to="link('idempotency')">Idempotency-Key</NuxtLink> works on these endpoints too, the file upload included (a retry is
      matched on its parts, not on the multipart boundary), but <code>external_reference</code> is what protects you across runs.
    </p>

    <h2>Invoices (receipts)</h2>
    <DevportalCode :code="invoice" language="curl" />
    <p>
      <code>status</code> is required and stays as you send it: <code>paid</code>, <code>unpaid</code> or <code>void</code>. A payment written
      later does not change it, because marking a receipt paid today would tell the clinic’s webhooks and automations that money arrived today.
      Send <code>unpaid</code> only for what the patient really still owes: it shows on their balance. <code>number</code> is the old system’s
      number and defaults to <code>external_reference</code>.
    </p>

    <h2>Payments</h2>
    <DevportalCode :code="payment" language="curl" />
    <p>
      With <code>invoice_id</code> the payment settles that invoice and takes its patient. The invoice must be a migrated one, never one raised
      in QuiroFlow. Without it, send <code>patient_id</code>: the payment stays unallocated, which is how QuiroFlow keeps money paid ahead, such
      as bono sessions not used yet. A negative <code>amount_cents</code> is a refund. <code>method</code> is the key of one of the clinic’s
      payment methods (<code>cash</code>, <code>card</code>, <code>other</code>, or one they added); <code>credit</code> is refused, because
      spending credit already held is not money arriving and would count those euros twice.
    </p>

    <h2>Clinical notes</h2>
    <DevportalCode :code="note" language="curl" />
    <p>
      With <code>appointment_id</code> the note goes on that visit. Without it, it goes on the patient’s history. The response’s
      <code>kind</code> says which (<code>visit_note</code> or <code>history_note</code>). Notes have no author in QuiroFlow: whoever wrote them
      in the old system is not a QuiroFlow user.
    </p>

    <h2>Files</h2>
    <DevportalCode :code="file" language="curl" />
    <p>
      Sent as <code>multipart/form-data</code>: the file in a part named <code>file</code>, the other fields as text parts, and
      <code>metadata</code>, if you send it, as a JSON string. Any type is accepted, up to {{ maxMb }} MB per file. The file lands in the
      patient’s Files tab and is compressed and given a thumbnail as an upload in QuiroFlow is, so <code>size_bytes</code> in the response is
      the stored size.
    </p>

    <h2>Clinical access</h2>
    <p>
      Notes and files are clinical. Besides the <code>clinical_history:write</code> scope, the person who made the token must be an owner, or
      have a role that can see and edit visit notes, and still be on the team. If not, the call is a <code>403</code> that says so. Someone who
      could not open a patient’s notes in QuiroFlow cannot hand an integration the means to write them.
    </p>

    <h2>What it does not do</h2>
    <p>
      No facturas, ever, as above. No bonos, memberships or care plans yet. No updates or deletes: a record written by mistake is corrected
      by the clinic in QuiroFlow. Reading what you wrote works through the usual endpoints: <code>GET /invoices</code>, <code>GET /payments</code>.
    </p>
  </DevportalPage>
</template>
