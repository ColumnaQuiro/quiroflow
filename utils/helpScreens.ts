// The screens the help assistant can send somebody to, and the ones where it
// can point at the control itself ("Llévame allí").
//
// The model only picks a `path` or a guide's `key` from these lists; the
// server checks the person's role against the path (isRouteAllowed, the same
// rules as the menu) and the client opens it. So an answer can never lead to
// an address that does not exist, or to one the menu would not show.
//
// A guide's selectors are the controls' own data-cy, and
// tests/unit/help-screens.test.ts fails when one of them leaves the page.
//
// Relative imports only: the staff app auto-imports this directory.

type T = (en: string, es: string) => string
type Text = [en: string, es: string]

export interface HelpScreen {
  path: string
  /** What comes before the name: "Ajustes › Clínica". */
  under?: Text[]
  name: Text
  /** The same screen in the staff app, when it has one. */
  app?: string
}

const SETTINGS: Text = ['Settings', 'Ajustes']
const CLINIC: Text[] = [SETTINGS, ['Clinic', 'Clínica']]
const SCHEDULING: Text[] = [SETTINGS, ['Scheduling', 'Agenda']]
const FOR_PATIENTS: Text[] = [SETTINGS, ['For your patients', 'Para tus pacientes']]
const RECORD: Text[] = [SETTINGS, ['Patient record', 'Ficha del paciente']]
const CLINICAL: Text[] = [SETTINGS, ['Clinical content', 'Contenido clínico']]
const SELL: Text[] = [SETTINGS, ['What you sell', 'Lo que vendes']]
const CHARGE: Text[] = [SETTINGS, ['Payments & invoices', 'Cobros y facturas']]
const COMMUNICATION: Text[] = [SETTINGS, ['Communication', 'Comunicación']]
const ACQUISITION: Text[] = [SETTINGS, ['Acquisition', 'Captación']]
const DATA: Text[] = [SETTINGS, ['Data & security', 'Datos y seguridad']]
const DEVELOPERS: Text[] = [SETTINGS, ['Developers', 'Desarrolladores']]

export const HELP_SCREENS: HelpScreen[] = [
  { path: '/dashboard', name: ['Dashboard', 'Panel'] },
  { path: '/practitioner', name: ['My Day', 'Mi día'], app: '/my-day' },
  { path: '/calendar', name: ['Calendar', 'Calendario'], app: '/calendar' },
  { path: '/inbox', name: ['Inbox', 'Bandeja de entrada'], app: '/inbox' },
  { path: '/team-chat', name: ['Team chat', 'Chat de equipo'], app: '/team-chat' },
  { path: '/patients', name: ['Patients', 'Pacientes'], app: '/patients' },
  { path: '/recalls', name: ['Recalls', 'Recuperaciones'], app: '/recalls' },
  { path: '/waitlist', name: ['Waitlist', 'Lista de espera'], app: '/waitlist' },
  { path: '/automations', name: ['Automations', 'Automatizaciones'] },
  { path: '/growth/leads', name: ['Leads', 'Leads'] },
  { path: '/growth/receptionist', name: ['AI receptionist', 'Recepcionista IA'] },
  { path: '/growth/reputation', name: ['Reputation', 'Reputación'] },
  { path: '/billing', name: ['Billing', 'Facturación'] },
  { path: '/reports', name: ['Reports', 'Informes'], app: '/reports' },
  { path: '/exercises', name: ['Exercises', 'Ejercicios'] },
  { path: '/jornada', name: ['Working time', 'Registro de jornada'], app: '/jornada' },
  { path: '/personal', name: ['Staff', 'Personal'], app: '/personal' },
  { path: '/account', name: ['Account', 'Cuenta'], app: '/profile' },
  { path: '/subscription', name: ['Subscription', 'Suscripción'] },
  { path: '/settings/integrations', under: [SETTINGS, ['Connections', 'Conexiones']], name: ['Integrations', 'Integraciones'] },
  { path: '/settings/clinics', under: CLINIC, name: ['Clinics', 'Clínicas'] },
  { path: '/settings/clinic-type', under: CLINIC, name: ['Clinic type', 'Tipo de clínica'] },
  { path: '/settings/team', under: CLINIC, name: ['Team', 'Equipo'] },
  { path: '/settings/roles', under: CLINIC, name: ['Roles & Permissions', 'Roles y permisos'] },
  { path: '/settings/appointment-types', under: SCHEDULING, name: ['Appointment Types', 'Tipos de cita'] },
  { path: '/settings/reschedule-reasons', under: SCHEDULING, name: ['Changes & cancellations', 'Cambios y cancelaciones'] },
  { path: '/settings/rooms', under: SCHEDULING, name: ['Rooms', 'Salas'] },
  { path: '/settings/online-booking', under: FOR_PATIENTS, name: ['Online Booking', 'Reserva online'] },
  { path: '/settings/app', under: FOR_PATIENTS, name: ['Patient app', 'App de pacientes'] },
  { path: '/settings/patient-types', under: RECORD, name: ['Patient types', 'Tipos de paciente'] },
  { path: '/settings/referral-sources', under: RECORD, name: ['Origin', 'Origen'] },
  { path: '/settings/tags', under: RECORD, name: ['Tags', 'Etiquetas'] },
  { path: '/settings/fields', under: RECORD, name: ['Fields', 'Campos'] },
  { path: '/settings/care-plans', under: CLINICAL, name: ['Care plans', 'Planes de cuidados'] },
  { path: '/settings/note-templates', under: CLINICAL, name: ['Note templates', 'Plantillas de nota'] },
  { path: '/settings/note-phrases', under: CLINICAL, name: ['Quick text', 'Frases rápidas'] },
  { path: '/settings/docs', under: CLINICAL, name: ['Docs', 'Documentos'] },
  { path: '/settings/letters', under: CLINICAL, name: ['Clinical reports', 'Informes clínicos'] },
  { path: '/settings/education', under: CLINICAL, name: ['Readings', 'Lecturas'] },
  { path: '/settings/services', under: SELL, name: ['Services', 'Servicios'] },
  { path: '/settings/products', under: SELL, name: ['Products & stock', 'Productos y stock'] },
  { path: '/settings/packages', under: SELL, name: ['Bonos', 'Bonos'] },
  { path: '/settings/gift-vouchers', under: SELL, name: ['Gift vouchers', 'Bonos regalo'] },
  { path: '/settings/memberships', under: SELL, name: ['Memberships', 'Membresías'] },
  { path: '/settings/payments', under: CHARGE, name: ['Payments', 'Pagos'] },
  { path: '/settings/invoicing', under: CHARGE, name: ['Invoicing', 'Facturación'] },
  { path: '/settings/receipts', under: CHARGE, name: ['Receipts', 'Recibos'] },
  { path: '/settings/verifactu', under: CHARGE, name: ['VeriFactu', 'VeriFactu'] },
  { path: '/settings/third-parties', under: CHARGE, name: ['Third parties', 'Terceros'] },
  { path: '/settings/messages', under: COMMUNICATION, name: ['Messages', 'Mensajes'] },
  { path: '/settings/webchat', under: COMMUNICATION, name: ['Website chat', 'Chat en tu web'] },
  { path: '/settings/saved-replies', under: COMMUNICATION, name: ['Saved Replies', 'Respuestas guardadas'] },
  { path: '/settings/leads', under: ACQUISITION, name: ['Leads', 'Leads'] },
  { path: '/settings/recalls', under: ACQUISITION, name: ['Recalls', 'Recuperaciones'] },
  { path: '/settings/reviews', under: ACQUISITION, name: ['Reviews', 'Reseñas'] },
  { path: '/settings/import', under: DATA, name: ['Import', 'Importar'] },
  { path: '/settings/activity', under: DATA, name: ['Activity log', 'Registro de actividad'] },
  { path: '/settings/privacy', under: DATA, name: ['Privacy', 'Privacidad'] },
  { path: '/settings/developers', under: DEVELOPERS, name: ['API & Tokens', 'API y tokens'] },
  { path: '/settings/webhooks', under: DEVELOPERS, name: ['Webhooks', 'Webhooks'] },
  { path: '/settings', name: SETTINGS },
]

/** The screen a path is in: the longest one it starts with, so a clinic's own page is "Clínicas". */
export function helpScreenOf(path: string): HelpScreen | null {
  let best: HelpScreen | null = null
  for (const s of HELP_SCREENS) {
    const inApp = s.app && (path === s.app || path.startsWith(`${s.app}/`))
    if ((path === s.path || path.startsWith(`${s.path}/`) || inApp) && (!best || s.path.length > best.path.length)) best = s
  }
  return best
}

/** "Ajustes › Lo que vendes › Bonos". */
export function helpScreenCrumb(screen: HelpScreen, t: T): string {
  return [...(screen.under ?? []), screen.name].map(([en, es]) => t(en, es)).join(' › ')
}

// ------------------------------------------------------------------- guides
export interface HelpGuideStep {
  /** The control, by its data-cy. */
  target: string
  text: Text
  /** "Siguiente" presses it: the next control is in the menu it opens. */
  press?: boolean
}
export interface HelpGuide {
  key: string
  screen: string
  /** What it shows, for the model to choose by. */
  about: string
  /** Where to go, when it is not the screen's own address. */
  path?: (at: { clinicId: string | null }) => string
  steps: HelpGuideStep[]
}

export const HELP_GUIDES: HelpGuide[] = [
  {
    key: 'holidays',
    screen: '/settings/clinics',
    about: 'closing the clinic on public holidays, choosing the autonomous community',
    path: ({ clinicId }) => (clinicId ? `/settings/clinics/${clinicId}#cierres` : '/settings/clinics'),
    steps: [
      { target: 'holiday-region', text: ['Choose your region here.', 'Elige aquí tu comunidad autónoma.'] },
      { target: 'holidays-auto', text: ['And turn this on. It saves itself.', 'Y activa esto. Se guarda solo.'] },
    ],
  },
  {
    key: 'closure',
    screen: '/settings/clinics',
    about: 'closing the clinic on one particular day or some dates (local holiday, holidays of the clinic)',
    path: ({ clinicId }) => (clinicId ? `/settings/clinics/${clinicId}#cierres` : '/settings/clinics'),
    steps: [{ target: 'closure-add', text: ['Add the closed days here.', 'Añade aquí los días de cierre.'] }],
  },
  {
    key: 'block_time',
    screen: '/calendar',
    about: 'blocking an hour or some hours in the calendar',
    steps: [
      { target: 'calendar-more', press: true, text: ['Open this menu.', 'Abre este menú.'] },
      { target: 'block-time-open', text: ['Choose “Block time”.', 'Elige «Bloquear horario».'] },
    ],
  },
  {
    key: 'absence',
    screen: '/calendar',
    about: 'a practitioner is off unexpectedly and their visits have to be moved or cancelled',
    steps: [
      { target: 'calendar-more', press: true, text: ['Open this menu.', 'Abre este menú.'] },
      { target: 'absence-open', text: ['Choose “Unplanned absence”.', 'Elige «Ausencia imprevista».'] },
    ],
  },
  { key: 'invite', screen: '/settings/team', about: 'inviting a new person to the team', steps: [{ target: 'team-invite', text: ['Press here and write their email.', 'Pulsa aquí y escribe su correo.'] }] },
  { key: 'role', screen: '/settings/roles', about: 'creating a role', steps: [{ target: 'roles-new', text: ['Create the role here.', 'Crea aquí el rol.'] }] },
  { key: 'appointment_type', screen: '/settings/appointment-types', about: 'creating an appointment type', steps: [{ target: 'type-add', text: ['Create the appointment type here.', 'Crea aquí el tipo de cita.'] }] },
  { key: 'room', screen: '/settings/rooms', about: 'adding a room', steps: [{ target: 'room-add', text: ['Add the room here.', 'Añade aquí la sala.'] }] },
  { key: 'booking_link', screen: '/settings/online-booking', about: 'getting the online booking link to share it', steps: [{ target: 'booking-copy-link', text: ['Copy your booking link here.', 'Copia aquí tu enlace de reservas.'] }] },
  { key: 'bono', screen: '/settings/packages', about: 'creating a bono (package of sessions) to sell', steps: [{ target: 'package-add', text: ['Create the bono here.', 'Crea aquí el bono.'] }] },
  { key: 'service', screen: '/settings/services', about: 'creating a service or setting its price', steps: [{ target: 'service-add', text: ['Create the service here.', 'Crea aquí el servicio.'] }] },
  { key: 'product', screen: '/settings/products', about: 'adding a product to sell', steps: [{ target: 'product-new', text: ['Add the product here.', 'Añade aquí el producto.'] }] },
  { key: 'membership', screen: '/settings/memberships', about: 'creating a membership plan', steps: [{ target: 'membership-add', text: ['Create the plan here.', 'Crea aquí el plan.'] }] },
  { key: 'saved_reply', screen: '/settings/saved-replies', about: 'creating a saved reply', steps: [{ target: 'reply-new', text: ['Write the reply here.', 'Escribe aquí la respuesta.'] }] },
  { key: 'document', screen: '/settings/docs', about: 'creating a form or consent template', steps: [{ target: 'doc-new', text: ['Create the template here.', 'Crea aquí la plantilla.'] }] },
  { key: 'patient', screen: '/patients', about: 'adding a patient', steps: [{ target: 'patients-new', text: ['Add the patient here.', 'Añade aquí al paciente.'] }] },
]
export const helpGuide = (key: string | null | undefined) => HELP_GUIDES.find((g) => g.key === key) ?? null

// -------------------------------------------------------------- suggestions
/** What people do on each screen. The row is what is asked, word for word. */
const SUGGESTIONS: Record<string, Text[]> = {
  '/calendar': [['Close on public holidays', 'Cerrar los días festivos'], ['See tomorrow’s free times', 'Ver los huecos libres de mañana'], ['Block an hour', 'Bloquear una hora']],
  '/practitioner': [['Write a visit note', 'Escribir la nota de una visita'], ['See tomorrow’s free times', 'Ver los huecos libres de mañana'], ['Charge a visit', 'Cobrar una visita']],
  '/patients': [['Merge two records of the same person', 'Fusionar dos fichas de la misma persona'], ['Send a consent form to sign', 'Enviar un consentimiento para firmar'], ['Link the members of a family', 'Vincular a los miembros de una familia']],
  '/inbox': [['Create a saved reply', 'Crear una respuesta guardada'], ['Connect WhatsApp', 'Conectar WhatsApp'], ['Leave a note for a colleague', 'Dejar una nota a un compañero']],
  '/recalls': [['Who appears in this list', 'Quién sale en esta lista'], ['Assign a patient to a colleague', 'Asignar un paciente a un compañero'], ['Write to several at once', 'Escribir a varios a la vez']],
  '/automations': [['Remind patients of their visit', 'Recordar la cita a los pacientes'], ['Wish a happy birthday', 'Felicitar los cumpleaños'], ['Test an automation', 'Probar una automatización']],
  '/growth': [['Connect Facebook ads', 'Conectar los anuncios de Facebook'], ['Ask for Google reviews', 'Pedir reseñas en Google'], ['Turn on the AI receptionist', 'Activar la recepcionista IA']],
  '/billing': [['Refund a payment', 'Reembolsar un pago'], ['Issue an invoice', 'Emitir una factura'], ['Sell a bono', 'Vender un bono']],
  '/reports': [['Export the invoices for the accountant', 'Exportar las facturas para la gestoría'], ['See what is owed', 'Ver lo que se debe'], ['See each person’s income', 'Ver los ingresos de cada profesional']],
  '/settings/team': [['Invite somebody to the team', 'Invitar a alguien al equipo'], ['Change somebody’s working hours', 'Cambiar el horario de un profesional'], ['Limit what a role can see', 'Limitar lo que ve un rol']],
  '/settings/online-booking': [['Put booking on my website', 'Poner la reserva en mi web'], ['Choose which visits can be booked', 'Elegir qué citas se pueden reservar'], ['Ask for a card when booking', 'Pedir una tarjeta al reservar']],
  '/settings': [['Close on public holidays', 'Cerrar los días festivos'], ['Invite somebody to the team', 'Invitar a alguien al equipo'], ['Create an appointment type', 'Crear un tipo de cita']],
}
const ANYWHERE: Text[] = [['Book a visit', 'Reservar una cita'], ['Charge a visit', 'Cobrar una visita'], ['Invite somebody to the team', 'Invitar a alguien al equipo']]
/** The app's Agenda and My Day: what is done standing at the desk. */
const APP_AGENDA: Text[] = [['Move a visit', 'Mover una cita'], ['See tomorrow’s free times', 'Ver los huecos libres de mañana'], ['Check a patient in', 'Registrar una llegada']]

/** `here`: they are about this screen, and not the ones shown anywhere. */
export function helpSuggestions(path: string, app: boolean): { here: boolean; items: Text[] } {
  const screen = helpScreenOf(path)?.path ?? path
  if (app && (screen === '/calendar' || screen === '/practitioner')) return { here: true, items: APP_AGENDA }
  const hit = Object.keys(SUGGESTIONS).filter((k) => screen === k || screen.startsWith(`${k}/`)).sort((a, b) => b.length - a.length)[0]
  return hit ? { here: true, items: SUGGESTIONS[hit]! } : { here: false, items: ANYWHERE }
}
