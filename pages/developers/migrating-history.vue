<script setup lang="ts">
import { HISTORY_FILE_MAX_BYTES } from '~/utils/apiContract'

definePageMeta({ layout: 'developers' })
const { link, lang, tr, useDocHead } = useDevPortal()
useDocHead(
  tr('Migrating history', 'Migrar el historial'),
  tr(
    'Move a clinic’s past receipts, payments, clinical notes and files into QuiroFlow over the API. Migrated receipts never become facturas.',
    'Trae a QuiroFlow, por la API, los recibos, pagos, notas clínicas y archivos pasados de una clínica. Los recibos migrados nunca se convierten en facturas.',
  ),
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
    "body": "${tr('Lumbar pain, better than last week. Adjusted L4-L5.', 'Dolor lumbar, mejor que la semana pasada. Ajuste L4-L5.')}",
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

const endpoints = [
  {
    name: 'POST /history/invoices',
    type: 'billing_history:write',
    description: tr('A past receipt: its total, status and the day it was issued.', 'Un recibo pasado: su total, su estado y el día en que se emitió.'),
  },
  {
    name: 'POST /history/payments',
    type: 'billing_history:write',
    description: tr(
      'A past payment or refund, against a migrated invoice or left unallocated.',
      'Un pago o una devolución pasados, contra un recibo migrado o sin asignar.',
    ),
  },
  {
    name: 'POST /history/notes',
    type: 'clinical_history:write',
    description: tr('A clinical note, on a visit or on the patient’s history.', 'Una nota clínica, en una visita o en el historial del paciente.'),
  },
  {
    name: 'POST /history/files',
    type: 'clinical_history:write',
    description: tr(
      'A file for the patient’s Files: a scan, an X-ray, a report.',
      'Un archivo para la pestaña Archivos del paciente: un escaneo, una radiografía, un informe.',
    ),
  },
]
</script>

<template>
  <DevportalPage
    :title="tr('Migrating history', 'Migrar el historial')"
    :lead="tr(
      'Bring a clinic’s past into QuiroFlow from the software it is leaving: receipts, the payments against them, clinical notes and patient files, each on its original date.',
      'Trae a QuiroFlow el pasado de una clínica desde el programa que deja: recibos, los pagos de esos recibos, notas clínicas y archivos de pacientes, cada uno en su fecha original.',
    )"
  >
    <template v-if="lang === 'es'">
      <DevportalCallout>
        <strong>Un invoice migrado nunca es una factura.</strong> Es un recibo (lo que QuiroFlow muestra como <em>Recibo</em>) que se guarda
        como registro del pasado. No se numera en la serie de la clínica, no se firma, no se envía a la AEAT y nunca entra en la cadena de
        VeriFactu. Las facturas que la clínica emitió en su programa anterior siguen en los registros de ese programa, que la clínica conserva
        como exige la ley.
      </DevportalCallout>

      <h2>Qué son estos endpoints</h2>
      <p>
        Cuatro endpoints <code>POST</code> bajo <code>/history</code>. Escriben los mismos registros que escriben los importadores de QuiroFlow
        cuando una clínica llega desde PracticeHub o Quirocitas, y los marcan igual: como importados. Así el resto de QuiroFlow los trata como
        trata el historial importado. Las automatizaciones y los recordatorios de pago los ignoran, el libro de cuentas y el saldo del paciente
        los incluyen en sus fechas, y la línea de tiempo muestra una nota migrada como importada, no como algo que alguien ha hecho hoy.
      </p>
      <DevportalParams :params="endpoints" />
      <p>
        Todos son solo para el pasado: una fecha futura se rechaza con <code>400</code>. Las fechas pueden ser un día
        (<code>2021-05-04</code>, que se queda en ese día en cualquier zona horaria) o una marca de tiempo ISO 8601 completa. Los permisos van
        aparte del resto a propósito, y aparte entre sí: una migración de facturación no necesita acceso clínico. Para crear un token, mira
        <NuxtLink :to="link('authentication')">Autenticación</NuxtLink>.
      </p>

      <h2>Orden de trabajo</h2>
      <p>Cada registro apunta a los anteriores, así que escríbelos en este orden:</p>
      <ol>
        <li>Pacientes, con <code>POST /patients</code>, guardando el id de cada uno.</li>
        <li>
          Visitas pasadas, con <code>POST /appointments</code> y <code>status</code> <code>completed</code>, <code>no_show</code> o
          <code>cancelled</code>.
        </li>
        <li>Recibos, y después los pagos de esos recibos.</li>
        <li>Notas (con el <code>appointment_id</code> de la visita cuando la nota es de una visita) y archivos.</li>
      </ol>

      <h2>Repetir una migración</h2>
      <p>
        <code>external_reference</code> es obligatorio en cada escritura de historial: es tu id del registro en el sistema anterior. Es único en
        cada clínica, así que enviar el mismo registro otra vez da un <code>409 conflict</code> y no escribe nada. Una migración que se queda a
        medias se puede volver a ejecutar desde el principio. Una <NuxtLink :to="link('idempotency')">Idempotency-Key</NuxtLink> también
        funciona en estos endpoints, incluida la subida de archivos (el reintento se reconoce por sus partes, no por el boundary del multipart),
        pero lo que te protege entre ejecuciones es <code>external_reference</code>.
      </p>

      <h2>Invoices (recibos)</h2>
      <DevportalCode :code="invoice" language="curl" />
      <p>
        <code>status</code> es obligatorio y se queda tal como lo envías: <code>paid</code>, <code>unpaid</code> o <code>void</code>. Un pago
        escrito después no lo cambia, porque marcar hoy un recibo como pagado les diría a los webhooks y a las automatizaciones de la clínica que
        hoy ha entrado dinero. Envía <code>unpaid</code> solo para lo que el paciente de verdad aún debe: aparece en su saldo.
        <code>number</code> es el número del sistema anterior y, si no lo envías, toma el valor de <code>external_reference</code>.
      </p>

      <h2>Pagos</h2>
      <DevportalCode :code="payment" language="curl" />
      <p>
        Con <code>invoice_id</code>, el pago liquida ese recibo y toma su paciente. El recibo tiene que ser uno migrado, nunca uno emitido en
        QuiroFlow. Sin él, envía <code>patient_id</code>: el pago queda sin asignar, que es como QuiroFlow guarda el dinero pagado por
        adelantado, como las sesiones de un bono aún sin usar. Un <code>amount_cents</code> negativo es una devolución. <code>method</code> es la
        clave de uno de los métodos de pago de la clínica (<code>cash</code>, <code>card</code>, <code>other</code> o uno que hayan añadido);
        <code>credit</code> se rechaza, porque gastar un crédito que ya se tenía no es dinero que entra y contaría esos euros dos veces.
      </p>

      <h2>Notas clínicas</h2>
      <DevportalCode :code="note" language="curl" />
      <p>
        Con <code>appointment_id</code>, la nota va en esa visita. Sin él, va en el historial del paciente. El campo <code>kind</code> de la
        respuesta dice cuál (<code>visit_note</code> o <code>history_note</code>). Las notas no tienen autor en QuiroFlow: quien las escribió en
        el sistema anterior no es un usuario de QuiroFlow.
      </p>

      <h2>Archivos</h2>
      <DevportalCode :code="file" language="curl" />
      <p>
        Se envían como <code>multipart/form-data</code>: el archivo en una parte llamada <code>file</code>, los demás campos como partes de
        texto, y <code>metadata</code>, si la envías, como una cadena JSON. Se acepta cualquier tipo, hasta {{ maxMb }} MB por archivo. El
        archivo llega a la pestaña Archivos del paciente y se comprime y se le genera una miniatura como a cualquier subida en QuiroFlow, así que
        el <code>size_bytes</code> de la respuesta es el tamaño guardado.
      </p>

      <h2>Acceso clínico</h2>
      <p>
        Las notas y los archivos son datos clínicos. Además del permiso <code>clinical_history:write</code>, la persona que creó el token tiene
        que ser propietaria, o tener un rol que pueda ver y editar las notas de visita, y seguir en el equipo. Si no, la llamada da un
        <code>403</code> que lo explica. Quien no podría abrir las notas de un paciente en QuiroFlow no puede dar a una integración los medios
        para escribirlas.
      </p>

      <h2>Lo que no hace</h2>
      <p>
        Nada de facturas, nunca, como se dice arriba. Todavía no hay bonos, membresías ni planes de cuidados. No hay modificaciones ni borrados:
        un registro escrito por error lo corrige la clínica en QuiroFlow. Lo que hayas escrito se lee con los endpoints de siempre:
        <code>GET /invoices</code>, <code>GET /payments</code>.
      </p>
    </template>
    <template v-else>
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
      <DevportalParams :params="endpoints" />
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
    </template>
  </DevportalPage>
</template>
