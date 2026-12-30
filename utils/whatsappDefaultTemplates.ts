// The WhatsApp templates QuiroFlow itself sends, already written, so a clinic
// that connects WhatsApp does not start from a blank page (Settings ›
// WhatsApp › Plantillas). Each one is sent to Meta under a fixed name, in
// Spanish and English, category Utility, and is used as soon as Meta approves
// it: the six with an account column are put in it when they are submitted,
// the deposit ones and the payment link are found by name.
//
// What each {{n}} carries is NOT chosen here. It is the order the sender
// already fills, which is positional and fixed per use:
//   confirmation, reminder  DEFAULT_APPOINTMENT_BODY (appointmentNotifications.ts)
//   recall                  the first name, then what the send dialog knows
//   invoice                 invoiceTemplateVariables (invoiceWhatsApp.ts)
//   staff booking           resolveStaffNotifyVariables
//   new lead                resolveLeadNotifyVariables (leadNotifications.ts)
//   deposits                DEPOSIT_TEMPLATE_BODIES.sources
//   payment link            paymentLinkVariables (paymentLinkMessage.ts)
// So a default can use its slots in any order, but each slot means one thing.
// A clinic can take slots out: the ones left are renumbered for Meta and what
// each one is goes with the template (utils/whatsappTemplateSlots.ts).
// In the editor a slot is shown as its name in brackets, "[Nombre]", and
// turned back into its {{n}} on the way to Meta.

import { DEPOSIT_TEMPLATES, DEPOSIT_TEMPLATE_BODIES } from '~/utils/depositRelease'
import { PAYMENT_LINK_TEMPLATE, PAYMENT_LINK_WORDING } from '~/utils/paymentLinkMessage'
import { appointmentBodyField, type AppointmentBodyField } from '~/utils/whatsappTemplateBody'
import { slotOrder } from '~/utils/whatsappTemplateSlots'
import { exampleCount, slotsFromBody, templateDraftProblems, type Bilingual, type TemplateDraft, type TemplateHeaderKind, type TemplateSendValues } from '~/utils/whatsappTemplateDraft'

export type DefaultTemplateKey = 'confirmation' | 'reminder' | 'recall' | 'invoice' | 'payment_link' | 'deposit_pending' | 'deposit_released' | 'deposit_paid' | 'staff_booking' | 'staff_lead'

export type DefaultTemplateGroup = 'appointments' | 'payments' | 'staff'

/** What POST /api/whatsapp/default-templates answers for each template sent. */
export interface DefaultTemplateResult {
  key: string
  name: string
  /** Sent to Meta now, in review. */
  created: string[]
  /** Already at Meta under this name, in any status: not sent again. */
  existing: string[]
  failed: { language: string; problem: Bilingual }[]
  /** Whether the template was put in the account column of its message. */
  assigned: boolean
}

/** The accounts columns a use's template is chosen in. */
export interface TemplateUseColumns {
  name:
    | 'whatsapp_confirmation_template_name'
    | 'whatsapp_reminder_template_name'
    | 'whatsapp_recall_template_name'
    | 'whatsapp_invoice_template_name'
    | 'online_booking_notify_whatsapp_template_name'
    | 'new_lead_notify_whatsapp_template_name'
  language:
    | 'whatsapp_confirmation_template_language'
    | 'whatsapp_reminder_template_language'
    | 'whatsapp_recall_template_language'
    | 'whatsapp_invoice_template_language'
    | 'online_booking_notify_whatsapp_template_language'
    | 'new_lead_notify_whatsapp_template_language'
}

/** One blank: what it is called in the editor, and the sample Meta reviews it with. */
export interface TemplateSlot {
  label: Bilingual
  example: { es: string; en: string }
  /** The message is nothing without it: a payment link with no link. The rest can be taken out. */
  required?: boolean
  /** What it carries, in a confirmation or a reminder: kept with the template, so the sender fills it with that. */
  field?: AppointmentBodyField
}

export interface DefaultTemplate {
  key: DefaultTemplateKey
  group: DefaultTemplateGroup
  /** Meta's name for it. Fixed: it is how a deposit notice finds its template. */
  name: string
  title: Bilingual
  when: Bilingual
  /** null for the deposit ones and the payment link, which are found by name rather than chosen. */
  columns: TemplateUseColumns | null
  header: Extract<TemplateHeaderKind, 'none' | 'document'>
  /** Slot i is {{i+1}}. */
  slots: TemplateSlot[]
  /** Sent to patients and staff in their language: not interface text. */
  body: { es: string; en: string }
}

const SLOT = {
  firstName: {
    label: { en: 'First name', es: 'Nombre' },
    example: { es: 'Laura', en: 'Laura' },
    field: 'first_name',
  },
  date: {
    label: { en: 'Date', es: 'Fecha' },
    example: { es: '12 de enero de 2026', en: '12 January 2026' },
    field: 'date',
  },
  weekdayDate: {
    label: { en: 'Day and date', es: 'Día y fecha' },
    example: { es: 'lunes 12 de enero', en: 'Monday 12 January' },
    field: 'weekday_date',
  },
  time: {
    label: { en: 'Time', es: 'Hora' },
    example: { es: '10:30', en: '10:30' },
    field: 'time',
  },
  type: {
    label: { en: 'Visit type', es: 'Tipo de cita' },
    example: { es: 'Ajuste', en: 'Adjustment' },
    field: 'appointment_type',
  },
  practitioner: {
    label: { en: 'Practitioner', es: 'Profesional' },
    example: { es: 'Marta', en: 'Marta' },
    field: 'practitioner',
  },
  document: {
    label: { en: 'Document', es: 'Documento' },
    example: { es: 'Recibo R-0042', en: 'Receipt R-0042' },
  },
  total: {
    label: { en: 'Total', es: 'Total' },
    example: { es: '45,00 €', en: '€45.00' },
  },
  clinic: {
    label: { en: 'Clinic', es: 'Clínica' },
    example: { es: 'Clínica Centro', en: 'Clínica Centro' },
  },
  patientName: {
    label: { en: 'Patient', es: 'Paciente' },
    example: { es: 'Laura Gómez', en: 'Laura Gómez' },
  },
  phone: {
    label: { en: 'Phone', es: 'Teléfono' },
    example: { es: '+34 600 000 000', en: '+34 600 000 000' },
  },
  email: {
    label: { en: 'Email', es: 'Email' },
    example: { es: 'laura@ejemplo.com', en: 'laura@example.com' },
  },
  source: {
    label: { en: 'Source', es: 'Origen' },
    example: { es: 'Facebook', en: 'Facebook' },
  },
  visit: {
    label: { en: 'Day and time', es: 'Día y hora' },
    example: {
      es: 'lunes 12 de enero a las 10:30',
      en: 'Monday 12 January at 10:30',
    },
  },
  amount: {
    label: { en: 'Amount', es: 'Importe' },
    example: { es: '20,00 €', en: '€20.00' },
  },
  payLink: {
    label: { en: 'Payment link', es: 'Enlace de pago' },
    example: {
      es: 'https://pay.quiroflow.com/abc123',
      en: 'https://pay.quiroflow.com/abc123',
    },
    required: true,
  },
  payFor: {
    label: { en: 'What for', es: 'Para qué' },
    example: {
      es: 'pagar tu visita del 12 de enero, 45,00 €',
      en: 'pay for your visit on 12 January, €45.00',
    },
  },
  deadline: {
    label: { en: 'Deadline', es: 'Fecha límite' },
    example: {
      es: 'sábado 10 de enero a las 10:30',
      en: 'Saturday 10 January at 10:30',
    },
  },
} satisfies Record<string, TemplateSlot>

/** The slots a deposit source fills, in DEPOSIT_TEMPLATE_BODIES' order. */
const DEPOSIT_SLOT: Record<string, TemplateSlot> = {
  first_name: SLOT.firstName,
  deposit_visit_datetime: SLOT.visit,
  invoice_amount_owed: SLOT.amount,
  invoice_pay_link: SLOT.payLink,
  deposit_due_datetime: SLOT.deadline,
}
const depositSlots = (sources: string[]) => sources.map((s) => DEPOSIT_SLOT[s] ?? SLOT.firstName)

export const DEFAULT_TEMPLATES: DefaultTemplate[] = [
  {
    key: 'confirmation',
    group: 'appointments',
    name: 'confirmacion_cita',
    title: { en: 'Appointment confirmation', es: 'Confirmación de cita' },
    when: { en: 'When an appointment is booked.', es: 'Al reservar una cita.' },
    columns: {
      name: 'whatsapp_confirmation_template_name',
      language: 'whatsapp_confirmation_template_language',
    },
    header: 'none',
    // Where DEFAULT_APPOINTMENT_BODY has the date, the date with its weekday:
    // each slot's `field` goes with the template, and should that be lost the
    // sender's old order still puts a date there. The plain date is last, for
    // a clinic that would rather have it.
    slots: [SLOT.firstName, SLOT.weekdayDate, SLOT.time, SLOT.type, SLOT.practitioner, SLOT.date],
    body: {
      es: 'Hola {{1}}, tu cita de {{4}} con {{5}} queda reservada para el {{2}} a las {{3}}. Si no puedes venir, respóndenos a este mensaje.',
      en: 'Hi {{1}}, your {{4}} with {{5}} is booked for {{2}} at {{3}}. If you cannot make it, just reply to this message.',
    },
  },
  {
    key: 'reminder',
    group: 'appointments',
    name: 'recordatorio_cita',
    title: { en: 'Appointment reminder', es: 'Recordatorio de cita' },
    when: {
      en: 'Before the appointment, as set in Messages.',
      es: 'Antes de la cita, según Mensajes.',
    },
    columns: {
      name: 'whatsapp_reminder_template_name',
      language: 'whatsapp_reminder_template_language',
    },
    header: 'none',
    slots: [SLOT.firstName, SLOT.weekdayDate, SLOT.time, SLOT.type, SLOT.practitioner, SLOT.date],
    body: {
      es: 'Hola {{1}}, te recordamos tu cita de {{4}} con {{5}} el {{2}} a las {{3}}. Si no puedes venir, respóndenos a este mensaje.',
      en: 'Hi {{1}}, a reminder of your {{4}} with {{5}} on {{2}} at {{3}}. If you cannot make it, just reply to this message.',
    },
  },
  {
    key: 'recall',
    group: 'appointments',
    name: 'revision_paciente',
    title: { en: 'Recall', es: 'Revisión' },
    when: {
      en: 'When it is time to come back: sent by the team or an automation.',
      es: 'Cuando toca volver: la envía el equipo o una automatización.',
    },
    columns: {
      name: 'whatsapp_recall_template_name',
      language: 'whatsapp_recall_template_language',
    },
    header: 'none',
    slots: [SLOT.firstName],
    body: {
      es: 'Hola {{1}}, ya toca tu revisión. ¿Te reservamos una cita? Respóndenos a este mensaje y te buscamos hora.',
      en: 'Hi {{1}}, it is time for your check-up. Shall we book you in? Reply to this message and we will find you a time.',
    },
  },
  {
    key: 'invoice',
    group: 'payments',
    name: 'documento_cobro',
    title: { en: 'Receipts and invoices', es: 'Recibos y facturas' },
    when: {
      en: 'When the team presses “Send by WhatsApp” on a receipt. The PDF goes at the top.',
      es: 'Al pulsar «Enviar por WhatsApp» en un recibo. Lleva el PDF arriba.',
    },
    columns: {
      name: 'whatsapp_invoice_template_name',
      language: 'whatsapp_invoice_template_language',
    },
    header: 'document',
    // invoiceTemplateVariables: first name, document, total, clinic.
    slots: [SLOT.firstName, SLOT.document, SLOT.total, SLOT.clinic],
    body: {
      es: 'Hola {{1}}, te enviamos tu {{2}} de {{3}} de {{4}}. Lo tienes arriba, en PDF.',
      en: 'Hi {{1}}, here is your {{2}} for {{3}} from {{4}}. It is attached above as a PDF.',
    },
  },
  {
    key: 'payment_link',
    group: 'payments',
    name: PAYMENT_LINK_TEMPLATE,
    title: { en: 'Payment link', es: 'Enlace de pago' },
    when: {
      en: 'When the team presses “Send payment link” in a patient’s record.',
      es: 'Al pulsar «Enviar enlace de pago» en la ficha del paciente.',
    },
    columns: null,
    header: 'none',
    // paymentLinkVariables: first name, what for, the link, the clinic.
    slots: [SLOT.firstName, SLOT.payFor, SLOT.payLink, SLOT.clinic],
    body: PAYMENT_LINK_WORDING.body,
  },
  {
    key: 'deposit_pending',
    group: 'payments',
    name: DEPOSIT_TEMPLATES.pending,
    title: { en: 'Deposit due', es: 'Depósito pendiente' },
    when: {
      en: 'The link to pay the deposit, and its reminder.',
      es: 'Enlace para pagar el depósito, y su recordatorio.',
    },
    columns: null,
    header: 'none',
    slots: depositSlots(DEPOSIT_TEMPLATE_BODIES.pending.sources),
    body: DEPOSIT_TEMPLATE_BODIES.pending.body,
  },
  {
    key: 'deposit_released',
    group: 'payments',
    name: DEPOSIT_TEMPLATES.released,
    title: { en: 'Visit released', es: 'Cita liberada' },
    when: {
      en: 'When the deposit is not paid in time and the visit is cancelled.',
      es: 'Si el depósito no se paga a tiempo y la cita se cancela.',
    },
    columns: null,
    header: 'none',
    slots: depositSlots(DEPOSIT_TEMPLATE_BODIES.released.sources),
    body: DEPOSIT_TEMPLATE_BODIES.released.body,
  },
  {
    key: 'deposit_paid',
    group: 'payments',
    name: DEPOSIT_TEMPLATES.paid,
    title: { en: 'Deposit received', es: 'Depósito recibido' },
    when: {
      en: 'When they pay: their visit is confirmed.',
      es: 'Cuando paga: su cita queda confirmada.',
    },
    columns: null,
    header: 'none',
    slots: depositSlots(DEPOSIT_TEMPLATE_BODIES.paid.sources),
    body: DEPOSIT_TEMPLATE_BODIES.paid.body,
  },
  {
    key: 'staff_booking',
    group: 'staff',
    name: 'aviso_reserva',
    title: { en: 'New online booking', es: 'Nueva reserva online' },
    when: {
      en: 'To Online Booking’s notify number.',
      es: 'Al número de aviso de Reserva online.',
    },
    columns: {
      name: 'online_booking_notify_whatsapp_template_name',
      language: 'online_booking_notify_whatsapp_template_language',
    },
    header: 'none',
    // resolveStaffNotifyVariables: patient, phone, date, time, practitioner, type.
    slots: [SLOT.patientName, SLOT.phone, SLOT.date, SLOT.time, SLOT.practitioner, SLOT.type],
    body: {
      es: 'Nueva reserva online: {{1}} ({{2}}) ha reservado {{6}} con {{5}} el {{3}} a las {{4}}. Ya está en la agenda.',
      en: 'New online booking: {{1}} ({{2}}) has booked {{6}} with {{5}} on {{3}} at {{4}}. It is already in the diary.',
    },
  },
  {
    key: 'staff_lead',
    group: 'staff',
    name: 'aviso_lead',
    title: { en: 'New lead', es: 'Nuevo lead' },
    when: {
      en: 'To the notify number in Leads: name, phone and source.',
      es: 'Al número de aviso de Leads: nombre, teléfono y origen.',
    },
    columns: {
      name: 'new_lead_notify_whatsapp_template_name',
      language: 'new_lead_notify_whatsapp_template_language',
    },
    header: 'none',
    // resolveLeadNotifyVariables: name, phone, email, source.
    slots: [SLOT.patientName, SLOT.phone, SLOT.email, SLOT.source],
    body: {
      es: 'Nuevo lead: {{1}}, teléfono {{2}}, email {{3}}. Ha llegado desde {{4}}, escríbele cuanto antes.',
      en: 'New lead: {{1}}, phone {{2}}, email {{3}}. They came from {{4}}, so get in touch soon.',
    },
  },
]

export const DEFAULT_TEMPLATE_GROUPS: {
  key: DefaultTemplateGroup
  label: Bilingual
}[] = [
  { key: 'appointments', label: { en: 'Appointments', es: 'Citas' } },
  { key: 'payments', label: { en: 'Payments', es: 'Cobros' } },
  { key: 'staff', label: { en: 'Alerts to the team', es: 'Avisos al equipo' } },
]

/** The languages each default is written in, and sent in unless the clinic removes one. */
export const DEFAULT_LANGUAGES = ['es', 'en'] as const

export function findDefaultTemplate(key: string): DefaultTemplate | null {
  return DEFAULT_TEMPLATES.find((d) => d.key === key) ?? null
}

/** The text QuiroFlow suggests in a language: its own for es and en, the English one to translate from otherwise. */
export function defaultTemplateBody(d: DefaultTemplate, language: string): string {
  return language === 'es' ? d.body.es : d.body.en
}

/**
 * A body with its {{n}} as the slots' names in brackets, for a person to edit:
 * "Hola {{1}}" is "Hola [Nombre]". `label` gives a slot's name in the
 * interface's language.
 */
export function defaultTemplateEditable(body: string, d: DefaultTemplate, label: (slot: TemplateSlot) => string): string {
  return body.replace(/\{\{\s*(\d+)\s*\}\}/g, (whole, n: string) => {
    const slot = d.slots[Number(n) - 1]
    return slot ? `[${label(slot)}]` : whole
  })
}

/** The other way: "[Nombre]" back to "{{1}}". Brackets that name no slot are left as they are. */
export function defaultTemplateFromEditable(text: string, d: DefaultTemplate, label: (slot: TemplateSlot) => string): string {
  let out = text
  d.slots.forEach((slot, i) => {
    out = out.split(`[${label(slot)}]`).join(`{{${i + 1}}}`)
  })
  return out
}

/** Which slots the message cannot go without an edited text lost. */
export function defaultTemplateMissingSlots(body: string, d: DefaultTemplate): TemplateSlot[] {
  const present = new Set([...body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1])))
  return d.slots.filter((slot, i) => slot.required && !present.has(i + 1))
}

/** A {{n}} this default has no slot for: typed by hand, Meta would refuse it or it would be filled with the wrong thing. */
export function defaultTemplateStrayVariables(body: string, d: DefaultTemplate): number[] {
  return [...body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1])).filter((n) => n < 1 || n > d.slots.length)
}

/** The samples Meta reviews a language's variant with: the Spanish ones in Spanish, the English ones otherwise. */
export function defaultTemplateExamples(d: DefaultTemplate, language: string): string[] {
  return d.slots.map((s) => (language === 'es' ? s.example.es : s.example.en))
}

/** What each slot carries, for a confirmation or a reminder; null for the rest, which are filled in one fixed order. */
function slotFields(d: DefaultTemplate): string[] | null {
  const fields = d.slots.flatMap((s) => (s.field ? [s.field] : []))
  return fields.length === d.slots.length ? fields : null
}

/** The draft one language of a default is submitted as. */
export function defaultTemplateDraft(d: DefaultTemplate, language: string, body: string): TemplateDraft {
  return {
    name: d.name,
    language,
    category: 'UTILITY',
    header: d.header,
    body: body.trim(),
    examples: defaultTemplateExamples(d, language),
    footer: '',
    buttons: [],
    slots: slotsFromBody(body) ?? null,
    bodyFields: slotFields(d),
  }
}

/**
 * The body with its samples in place, for the phone preview. For one Meta
 * already has, `sent` is what is kept with it: which blanks were taken out,
 * and what each one carries. Nothing said about a blank is the old order, so
 * a reminder approved before [Day and date] still shows the plain date it sends.
 */
export function defaultTemplatePreview(body: string, d: DefaultTemplate, language: string, sent?: Pick<TemplateSendValues, 'slots' | 'body'> | null): string {
  const slots = sent?.slots
  const samples = defaultTemplateExamples(d, language)
  const examples =
    sent && slotFields(d)
      ? samples.map((sample, i) => {
          const at = d.slots.findIndex((s) => s.field === appointmentBodyField(i, sent.body))
          return samples[at] ?? sample
        })
      : samples
  const order = slotOrder(exampleCount(body), slots)
  return body.replace(/\{\{\s*(\d+)\s*\}\}/g, (whole, n: string) => examples[(order[Number(n) - 1] ?? 0) - 1] ?? whole)
}

/** What is wrong with one language of a default before Meta sees it. Empty when it can go. */
export function defaultTemplateProblems(d: DefaultTemplate, language: string, body: string): Bilingual[] {
  const missing = defaultTemplateMissingSlots(body, d)
  if (missing.length) {
    const en = missing.map((s) => `[${s.label.en}]`).join(', ')
    const es = missing.map((s) => `[${s.label.es}]`).join(', ')
    return [
      {
        en: `Put back ${en}: QuiroFlow fills it on every send.`,
        es: `Vuelve a poner ${es}: QuiroFlow lo rellena en cada envío.`,
      },
    ]
  }
  if (defaultTemplateStrayVariables(body, d).length) {
    return [
      {
        en: 'Remove the {{ }}: what QuiroFlow fills goes in square brackets.',
        es: 'Quita las {{ }}: lo que rellena QuiroFlow va entre corchetes.',
      },
    ]
  }
  return templateDraftProblems(defaultTemplateDraft(d, language, body))
}
