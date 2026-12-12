<script setup lang="ts">
definePageMeta({ layout: 'developers' })
const { link, lang, tr, useDocHead } = useDevPortal()
useDocHead(
  tr('Spanish–English glossary', 'Glosario español–inglés'),
  tr(
    'Bono, recibo, factura, ficha, alta, primera visita and the other Spanish clinic words an integrator meets in QuiroFlow.',
    'Bono, recibo, factura, ficha, alta, primera visita y las demás palabras de clínica que encuentras en QuiroFlow, con su nombre en inglés y en la API.',
  ),
  'glossary',
)

// `term` is the Spanish, `meaning` the explanation, `api` where it shows up in
// the API, if it does. Kept as objects with these three names: an { en, es }
// pair (or an `fooEs` beside `foo`) would be read as a string of the app to
// translate. The page's own language goes through tr() inline instead: on the
// English page `meaning` explains the Spanish word in English; on the Spanish
// page it explains it in Spanish and names the English word the API uses.
interface Term {
  term: string
  meaning: string
  api?: string
}

const GROUPS = computed<{ title: string; terms: Term[] }[]>(() => [
  {
    title: tr('Patients', 'Pacientes'),
    terms: [
      { term: 'paciente', meaning: tr('Patient.', 'En inglés, <em>patient</em>.'), api: '<code>/patients</code>' },
      { term: 'ficha', meaning: tr('The patient’s record in the app: their details, visits, money and clinical notes on one screen.', 'En inglés, <em>patient record</em>: los datos del paciente en la app, con sus visitas, su dinero y sus notas clínicas en una sola pantalla.'), api: tr('A patient', 'Un paciente (<em>patient</em>)') },
      {
        term: 'alta',
        meaning:
          tr('Two different things. <em>Dar de alta</em> is to register someone: a new patient, a new member of staff. <em>Dar el alta</em> is to discharge a patient at the end of their care.', 'Dos cosas distintas. <em>Dar de alta</em> es registrar a alguien, como un paciente nuevo o un nuevo miembro del equipo (en inglés, <em>register</em>). <em>Dar el alta</em> es terminar los cuidados de un paciente (en inglés, <em>discharge</em>).'),
        api: tr('Registering is <code>POST /patients</code>; a discharge is not in the API', 'Registrar es <code>POST /patients</code>; el alta médica no está en la API'),
      },
      { term: 'baja', meaning: tr('<em>Dar de baja</em> is to deactivate a record or unsubscribe someone. A <em>baja médica</em> is sick leave.', '<em>Dar de baja</em> es desactivar un registro o quitar a alguien de una lista (en inglés, <em>deactivate</em> o <em>unsubscribe</em>). Una <em>baja médica</em> es <em>sick leave</em>.'), api: tr('<code>status: inactive</code> on a patient', '<code>status: inactive</code> en un paciente') },
      { term: 'menor, tutor', meaning: tr('A minor, and the adult responsible for them.', 'En inglés, <em>minor</em> y <em>guardian</em>: un menor de edad y el adulto responsable de él.'), api: '<code>is_minor</code>, <code>tutor_patient_id</code>' },
      { term: 'DNI, NIE, NIF', meaning: tr('Spanish identity numbers: the DNI for citizens, the NIE for foreign residents, the NIF as a tax id (for a person it is the DNI or NIE).', 'Los números de identidad españoles: el DNI para los ciudadanos, el NIE para los residentes extranjeros y el NIF como número fiscal (para una persona es su DNI o NIE). En inglés, <em>national id</em> y <em>tax id</em>.'), api: '<code>national_id</code>' },
      { term: 'historia clínica, historial', meaning: tr('The clinical history: notes, anamnesis, tests. Kept by QuiroFlow, not readable through the API.', 'En inglés, <em>clinical history</em>: notas, anamnesis, pruebas. La guarda QuiroFlow y no se puede leer a través de la API.') },
      { term: 'consentimiento', meaning: tr('Consent, such as to receive marketing or to be treated.', 'En inglés, <em>consent</em>: por ejemplo, para recibir comunicaciones comerciales o para recibir tratamiento.'), api: '<code>marketing_channels</code>' },
      {
        term: 'no contactar',
        meaning: tr('“Do not contact”: no campaigns, reminders or automatic messages. The clinic can still write to the person itself.', 'En inglés, <em>do not contact</em>: ni campañas, ni recordatorios, ni mensajes automáticos. La clínica sí puede seguir escribiendo a la persona directamente.'),
        api: '<code>do_not_contact</code>',
      },
      { term: 'lead, interesado', meaning: tr('Someone who has asked about the clinic but has not booked yet.', 'En inglés, <em>lead</em>: alguien que ha preguntado por la clínica pero todavía no ha reservado.'), api: '<code>POST /leads</code>' },
    ],
  },
  {
    title: tr('Visits', 'Visitas'),
    terms: [
      { term: 'cita', meaning: tr('Appointment.', 'En inglés, <em>appointment</em>.'), api: '<code>/appointments</code>' },
      { term: 'tipo de cita', meaning: tr('Appointment type: what is booked, with its length and price.', 'En inglés, <em>appointment type</em>: lo que se reserva, con su duración y su precio.'), api: '<code>/appointment-types</code>' },
      { term: 'primera visita', meaning: tr('A patient’s first visit, usually a longer assessment. <em>Con oferta</em>: at a promotional price.', 'En inglés, <em>first visit</em>: la primera visita de un paciente, normalmente una valoración más larga. <em>Con oferta</em>: a precio promocional.'), api: '<code>stage: first_visit</code>, <code>first_visit_offer</code>' },
      { term: 'informe', meaning: tr('The visit, often the second, where the practitioner explains their findings and proposes a plan.', 'En inglés, <em>report</em>: la visita, a menudo la segunda, en la que el profesional explica lo que ha encontrado y propone un plan.'), api: '<code>stage: report</code>' },
      { term: 'ajuste', meaning: tr('A chiropractic adjustment; the ordinary visit of a course of care.', 'En inglés, <em>adjustment</em>: el ajuste quiropráctico, la visita habitual de un plan de cuidados.'), api: '<code>stage: adjustment</code>' },
      { term: 'revisión', meaning: tr('A check-up or re-examination partway through a plan.', 'En inglés, <em>re-examination</em> o <em>check-up</em>: una revisión a mitad de un plan.'), api: '<code>stage: revision</code>' },
      { term: 'mantenimiento', meaning: tr('Maintenance care: visits spaced out once the plan is done.', 'En inglés, <em>maintenance care</em>: visitas más espaciadas una vez terminado el plan.'), api: '<code>stage: maintenance</code>' },
      { term: 'plan de cuidados', meaning: tr('Care plan: how many visits, how often, and when the check-ups fall. Not in the API.', 'En inglés, <em>care plan</em>: cuántas visitas, cada cuánto y cuándo tocan las revisiones. No está en la API.') },
      { term: 'no presentado, no vino', meaning: tr('No-show.', 'En inglés, <em>no-show</em>.'), api: '<code>status: no_show</code>' },
      { term: 'anulada, cancelada', meaning: tr('Cancelled.', 'En inglés, <em>cancelled</em>.'), api: '<code>status: cancelled</code>' },
      { term: 'lista de espera', meaning: tr('Waiting list: patients who want an earlier time if one frees up.', 'En inglés, <em>waiting list</em>: pacientes que quieren una hora antes si se libera alguna.'), api: '<code>source: waitlist</code>' },
      { term: 'recordatorio, confirmación', meaning: tr('The reminder sent before a visit, and the confirmation sent when it is booked.', 'En inglés, <em>reminder</em> y <em>confirmation</em>: el aviso que se envía antes de una visita y el que se envía al reservarla.') },
      { term: 'bloqueo, festivo, vacaciones', meaning: tr('Time closed in the calendar: a block, a public holiday, leave.', 'En inglés, <em>block</em>, <em>public holiday</em> y <em>leave</em>: tiempo cerrado en la agenda.'), api: tr('Left out of <code>/availability</code>', 'Se excluye de <code>/availability</code>') },
    ],
  },
  {
    title: tr('Money', 'Dinero'),
    terms: [
      { term: 'recibo', meaning: tr('Receipt: the charge for a visit or a sale, what the patient owes. Not a fiscal document.', 'En inglés, <em>receipt</em>, aunque la API lo llama <em>invoice</em>: el cargo de una visita o una venta, lo que debe el paciente. No es un documento fiscal.'), api: tr('An invoice, <code>/invoices</code>', 'Una <em>invoice</em>, <code>/invoices</code>') },
      { term: 'factura', meaning: tr('The fiscal invoice Spanish law requires, issued for a payment and sent to the tax agency under VeriFactu.', 'En inglés, <em>invoice</em> en sentido fiscal, pero no es lo que la API llama <em>invoice</em>. Es la factura que exige la ley española, emitida por un pago y enviada a la AEAT con VeriFactu.'), api: tr('Not in the API', 'No está en la API') },
      { term: 'factura simplificada, completa', meaning: tr('A simplified factura, without the patient’s tax id and address, and a full one, with them.', 'En inglés, <em>simplified invoice</em> y <em>full invoice</em>: la simplificada no lleva el NIF ni la dirección del paciente; la completa, sí.') },
      { term: 'rectificativa', meaning: tr('A corrective factura, the only way to fix one already issued.', 'En inglés, <em>corrective invoice</em>: la única forma de corregir una factura ya emitida.') },
      { term: 'VeriFactu', meaning: tr('The Spanish tax agency’s system for invoicing software: each factura is chained to the previous one by a hash and sent to the agency.', 'El sistema de la AEAT para el software de facturación: cada factura se encadena a la anterior con un hash y se envía a la AEAT. En inglés se llama igual.') },
      { term: 'AEAT, Hacienda', meaning: tr('The Spanish tax agency.', 'La Agencia Tributaria. En inglés, <em>Spanish tax agency</em>.') },
      { term: 'IVA', meaning: tr('VAT.', 'En inglés, <em>VAT</em>.'), api: tr('<code>tax_rate</code> on services', '<code>tax_rate</code> en los servicios') },
      { term: 'bono', meaning: tr('A prepaid pack of sessions, such as ten adjustments for a set price. Can be shared within a family.', 'En inglés, <em>package</em>: un paquete de sesiones pagado por adelantado, como diez ajustes por un precio cerrado. Se puede compartir dentro de una familia.'), api: tr('Its sale is a payment with no <code>invoice_id</code>', 'Su venta es un pago sin <code>invoice_id</code>') },
      { term: 'membresía, cuota', meaning: tr('Membership, and its regular fee.', 'En inglés, <em>membership</em> y <em>fee</em>: la membresía y lo que se paga por ella cada periodo.'), api: tr('Its fee is a payment with no <code>invoice_id</code>', 'Su cuota es un pago sin <code>invoice_id</code>') },
      { term: 'cobro, cobrar', meaning: tr('Taking a payment.', 'En inglés, <em>taking a payment</em>: recibir el dinero de un paciente.') },
      { term: 'pago', meaning: tr('Payment: money received.', 'En inglés, <em>payment</em>: dinero recibido.'), api: '<code>/payments</code>' },
      { term: 'saldo, deuda, a cuenta', meaning: tr('Balance; what is owed; money paid ahead.', 'En inglés, <em>balance</em>, <em>debt</em> (lo que se debe) y <em>credit</em> (dinero pagado por adelantado).'), api: '<code>balance_cents</code>' },
      { term: 'reembolso, devolución', meaning: tr('Refund.', 'En inglés, <em>refund</em>.'), api: '<code>is_refund</code>' },
      { term: 'domiciliación', meaning: tr('Direct debit from a bank account (SEPA).', 'En inglés, <em>direct debit</em>: el cobro directo desde una cuenta bancaria (SEPA).') },
      { term: 'caja, cerrar caja', meaning: tr('The cash drawer, and counting it at the end of the day.', 'En inglés, <em>cash drawer</em> y <em>cashing up</em>: la caja y el recuento al final del día.') },
      { term: 'gestoría', meaning: tr('The outside firm that keeps a clinic’s accounts and files its taxes.', 'La empresa externa que lleva la contabilidad de la clínica y presenta sus impuestos. En inglés no hay una palabra exacta: <em>accountant</em> o <em>accounting firm</em>.') },
    ],
  },
  {
    title: tr('The clinic', 'La clínica'),
    terms: [
      { term: 'clínica, centro, sede', meaning: tr('Clinic: one location of the practice.', 'En inglés, <em>clinic</em>: cada una de las sedes del negocio.'), api: '<code>/clinics</code>' },
      { term: 'profesional', meaning: tr('Practitioner: whoever sees patients, whatever their profession.', 'En inglés, <em>practitioner</em>: quien atiende a los pacientes, sea cual sea su profesión.'), api: '<code>/practitioners</code>' },
      { term: 'quiropráctico, fisioterapeuta', meaning: tr('Chiropractor, physiotherapist.', 'En inglés, <em>chiropractor</em> y <em>physiotherapist</em>.') },
      { term: 'sala, camilla', meaning: tr('Treatment room; treatment table.', 'En inglés, <em>treatment room</em> y <em>treatment table</em>.'), api: '<code>room_id</code>' },
      { term: 'recepción', meaning: tr('The front desk. <em>Recepcionista IA</em> is QuiroFlow’s AI receptionist, which answers on WhatsApp.', 'En inglés, <em>front desk</em>. La <em>Recepcionista IA</em> (<em>AI receptionist</em>) es la de QuiroFlow, que contesta por WhatsApp.'), api: '<code>source: receptionist</code>' },
      { term: 'propietario', meaning: tr('The owner of the clinic account.', 'En inglés, <em>owner</em>: el propietario de la cuenta de la clínica.'), api: '<code>is_owner</code>' },
      { term: 'Ajustes', meaning: tr('Settings, in the app’s menu. <em>Ajustes → Desarrolladores</em> is where tokens and webhooks are.', 'En inglés, <em>Settings</em>, en el menú de la app. En <em>Ajustes → Desarrolladores</em> están los tokens y los webhooks.') },
    ],
  },
])
</script>

<template>
  <DevportalPage
    :title="tr('Spanish–English glossary', 'Glosario español–inglés')"
    :lead="tr(
      'The Spanish words clinics use, and QuiroFlow shows them, with what each means and where it turns up in the API.',
      'Las palabras que usan las clínicas, y que QuiroFlow muestra, con su nombre en inglés y dónde aparecen en la API.',
    )"
  >
    <p v-if="lang === 'es'">
      La API habla inglés, pero las clínicas con las que trabajas hablan español, igual que la app que usa su equipo. Esta página relaciona
      cada palabra de la clínica con su nombre en inglés y con el campo o el endpoint de la API donde aparece. Te sirve, por ejemplo, para
      saber qué buscar en la referencia cuando una clínica te pregunta por sus <em>bonos</em>, o para explicar por qué un <em>recibo</em> no
      es una <em>factura</em>. Cómo encajan los registros entre sí está en <NuxtLink :to="link('data-model')">Modelo de datos</NuxtLink>.
    </p>
    <p v-else>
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
              <th class="w-[24%] px-3 py-2 font-normal">{{ tr('Spanish', 'Español') }}</th>
              <th class="px-3 py-2 font-normal">{{ tr('Meaning', 'Significado') }}</th>
              <th class="w-[28%] px-3 py-2 font-normal">{{ tr('In the API', 'En la API') }}</th>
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
