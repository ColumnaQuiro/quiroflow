<script setup lang="ts">
definePageMeta({ layout: 'developers' })
const { link, useDocHead } = useDevPortal()
useDocHead(
  'Spanish–English glossary',
  'Bono, recibo, factura, ficha, alta, primera visita and the other Spanish clinic words an integrator meets in QuiroFlow.',
  'glossary',
)

// `term` is the Spanish, `meaning` the English explanation, `api` where it
// shows up in the API, if it does. Kept as objects with these three names:
// an { en, es } pair would be read as a string of the app to translate.
interface Term {
  term: string
  meaning: string
  api?: string
}

const GROUPS: { title: string; terms: Term[] }[] = [
  {
    title: 'Patients',
    terms: [
      { term: 'paciente', meaning: 'Patient.', api: '<code>/patients</code>' },
      { term: 'ficha', meaning: 'The patient’s record in the app: their details, visits, money and clinical notes on one screen.', api: 'A patient' },
      {
        term: 'alta',
        meaning:
          'Two different things. <em>Dar de alta</em> is to register someone: a new patient, a new member of staff. <em>Dar el alta</em> is to discharge a patient at the end of their care.',
        api: 'Registering is <code>POST /patients</code>; a discharge is not in the API',
      },
      { term: 'baja', meaning: '<em>Dar de baja</em> is to deactivate a record or unsubscribe someone. A <em>baja médica</em> is sick leave.', api: '<code>status: inactive</code> on a patient' },
      { term: 'menor, tutor', meaning: 'A minor, and the adult responsible for them.', api: '<code>is_minor</code>, <code>tutor_patient_id</code>' },
      { term: 'DNI, NIE, NIF', meaning: 'Spanish identity numbers: the DNI for citizens, the NIE for foreign residents, the NIF as a tax id (for a person it is the DNI or NIE).', api: '<code>national_id</code>' },
      { term: 'historia clínica, historial', meaning: 'The clinical history: notes, anamnesis, tests. Kept by QuiroFlow, not readable through the API.' },
      { term: 'consentimiento', meaning: 'Consent, such as to receive marketing or to be treated.', api: '<code>marketing_channels</code>' },
      {
        term: 'no contactar',
        meaning: '“Do not contact”: no campaigns, reminders or automatic messages. The clinic can still write to the person itself.',
        api: '<code>do_not_contact</code>',
      },
      { term: 'lead, interesado', meaning: 'Someone who has asked about the clinic but has not booked yet.', api: '<code>POST /leads</code>' },
    ],
  },
  {
    title: 'Visits',
    terms: [
      { term: 'cita', meaning: 'Appointment.', api: '<code>/appointments</code>' },
      { term: 'tipo de cita', meaning: 'Appointment type: what is booked, with its length and price.', api: '<code>/appointment-types</code>' },
      { term: 'primera visita', meaning: 'A patient’s first visit, usually a longer assessment. <em>Con oferta</em>: at a promotional price.', api: '<code>stage: first_visit</code>, <code>first_visit_offer</code>' },
      { term: 'informe', meaning: 'The visit, often the second, where the practitioner explains their findings and proposes a plan.', api: '<code>stage: report</code>' },
      { term: 'ajuste', meaning: 'A chiropractic adjustment; the ordinary visit of a course of care.', api: '<code>stage: adjustment</code>' },
      { term: 'revisión', meaning: 'A check-up or re-examination partway through a plan.', api: '<code>stage: revision</code>' },
      { term: 'mantenimiento', meaning: 'Maintenance care: visits spaced out once the plan is done.', api: '<code>stage: maintenance</code>' },
      { term: 'plan de cuidados', meaning: 'Care plan: how many visits, how often, and when the check-ups fall. Not in the API.' },
      { term: 'no presentado, no vino', meaning: 'No-show.', api: '<code>status: no_show</code>' },
      { term: 'anulada, cancelada', meaning: 'Cancelled.', api: '<code>status: cancelled</code>' },
      { term: 'lista de espera', meaning: 'Waiting list: patients who want an earlier time if one frees up.', api: '<code>source: waitlist</code>' },
      { term: 'recordatorio, confirmación', meaning: 'The reminder sent before a visit, and the confirmation sent when it is booked.' },
      { term: 'bloqueo, festivo, vacaciones', meaning: 'Time closed in the calendar: a block, a public holiday, leave.', api: 'Left out of <code>/availability</code>' },
    ],
  },
  {
    title: 'Money',
    terms: [
      { term: 'recibo', meaning: 'Receipt: the charge for a visit or a sale, what the patient owes. Not a fiscal document.', api: 'An invoice, <code>/invoices</code>' },
      { term: 'factura', meaning: 'The fiscal invoice Spanish law requires, issued for a payment and sent to the tax agency under VeriFactu.', api: 'Not in the API' },
      { term: 'factura simplificada, completa', meaning: 'A simplified factura, without the patient’s tax id and address, and a full one, with them.' },
      { term: 'rectificativa', meaning: 'A corrective factura, the only way to fix one already issued.' },
      { term: 'VeriFactu', meaning: 'The Spanish tax agency’s system for invoicing software: each factura is chained to the previous one by a hash and sent to the agency.' },
      { term: 'AEAT, Hacienda', meaning: 'The Spanish tax agency.' },
      { term: 'IVA', meaning: 'VAT.', api: '<code>tax_rate</code> on services' },
      { term: 'bono', meaning: 'A prepaid pack of sessions, such as ten adjustments for a set price. Can be shared within a family.', api: 'Its sale is a payment with no <code>invoice_id</code>' },
      { term: 'membresía, cuota', meaning: 'Membership, and its regular fee.', api: 'Its fee is a payment with no <code>invoice_id</code>' },
      { term: 'cobro, cobrar', meaning: 'Taking a payment.' },
      { term: 'pago', meaning: 'Payment: money received.', api: '<code>/payments</code>' },
      { term: 'saldo, deuda, a cuenta', meaning: 'Balance; what is owed; money paid ahead.', api: '<code>balance_cents</code>' },
      { term: 'reembolso, devolución', meaning: 'Refund.', api: '<code>is_refund</code>' },
      { term: 'domiciliación', meaning: 'Direct debit from a bank account (SEPA).' },
      { term: 'caja, cerrar caja', meaning: 'The cash drawer, and counting it at the end of the day.' },
      { term: 'gestoría', meaning: 'The outside firm that keeps a clinic’s accounts and files its taxes.' },
    ],
  },
  {
    title: 'The clinic',
    terms: [
      { term: 'clínica, centro, sede', meaning: 'Clinic: one location of the practice.', api: '<code>/clinics</code>' },
      { term: 'profesional', meaning: 'Practitioner: whoever sees patients, whatever their profession.', api: '<code>/practitioners</code>' },
      { term: 'quiropráctico, fisioterapeuta', meaning: 'Chiropractor, physiotherapist.' },
      { term: 'sala, camilla', meaning: 'Treatment room; treatment table.', api: '<code>room_id</code>' },
      { term: 'recepción', meaning: 'The front desk. <em>Recepcionista IA</em> is QuiroFlow’s AI receptionist, which answers on WhatsApp.', api: '<code>source: receptionist</code>' },
      { term: 'propietario', meaning: 'The owner of the clinic account.', api: '<code>is_owner</code>' },
      { term: 'Ajustes', meaning: 'Settings, in the app’s menu. <em>Ajustes → Desarrolladores</em> is where tokens and webhooks are.' },
    ],
  },
]
</script>

<template>
  <DevportalPage
    title="Spanish–English glossary"
    lead="The Spanish words clinics use, and QuiroFlow shows them, with what each means and where it turns up in the API."
  >
    <p>
      The API speaks English, but the clinics you work with speak Spanish, and so does the app their staff use. When a clinic asks you about
      its <em>bonos</em> or why a <em>recibo</em> is not a <em>factura</em>, this page is the translation. How the records fit together is in
      <NuxtLink :to="link('data-model')">Data model</NuxtLink>.
    </p>

    <template v-for="group in GROUPS" :key="group.title">
      <h2>{{ group.title }}</h2>
      <div class="my-4 overflow-x-auto rounded-card border border-line">
        <table class="w-full min-w-[560px] text-[12.5px]">
          <thead>
            <tr class="border-b border-line-row text-left text-[12px] text-ink-faint">
              <th class="w-[24%] px-3 py-2 font-normal">Spanish</th>
              <th class="px-3 py-2 font-normal">Meaning</th>
              <th class="w-[28%] px-3 py-2 font-normal">In the API</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-line-row">
            <tr v-for="row in group.terms" :key="row.term" class="align-top">
              <td class="px-3 py-2 text-ink-900">{{ row.term }}</td>
              <!-- eslint-disable-next-line vue/no-v-html -- authored copy, not user input -->
              <td class="px-3 py-2 leading-relaxed text-ink-muted2" v-html="row.meaning" />
              <!-- eslint-disable-next-line vue/no-v-html -- authored copy, not user input -->
              <td class="px-3 py-2 leading-relaxed text-ink-muted2" v-html="row.api ?? '—'" />
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </DevportalPage>
</template>
