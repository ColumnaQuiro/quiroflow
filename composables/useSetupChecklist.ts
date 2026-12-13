import { sharedFetch } from './useSharedFetch'
import { hasBusinessHoursConfigured, type BusinessHours } from '../utils/businessHours'

// Everything a new clinic has to set up before QuiroFlow runs on its own,
// read from the clinic's own data -- the same rule as the dashboard's first
// steps (components/dashboard/FirstSteps.vue): doing a step from anywhere
// ticks it here, and a clinic that has already done it never sees it open.
//
// Some steps do not apply to every clinic (a practitioner working alone has
// no team to invite; a clinic starting from nothing has nothing to import;
// not every clinic sells bonos). Those can be skipped ("Not now"), and the
// skip is remembered per account in this browser. A skipped step counts as
// settled, never as done: the page still shows it as skipped and it can be
// undone.
//
// The opening hours are the one step with a third state. Onboarding fills a
// default week and, when the owner presses "Configure later" on its hours
// step, leaves a flag in this browser (setup-hours-review:<account>): the
// hours exist, but nobody has looked at them. Until the owner reviews them or
// says they are fine, the step stays open as "Review your hours".
//
// VeriFactu is no longer listed: nothing needs it before 2028. The function
// still answers `verifactu`, for older releases.

export type SetupStepKey =
  | 'hours'
  | 'team'
  | 'services'
  | 'clinic'
  | 'import'
  | 'bonos'
  | 'whatsapp'
  | 'reminders'
  | 'online_booking'
  | 'fiscal'
  | 'automatic_charges'
  | 'account'
  | 'two_factor'
  | 'plan'
  | 'first_visit'

export type SetupGroup = 'clinic' | 'patients' | 'messages' | 'billing' | 'account' | 'last'

export interface SetupLink {
  label: string
  to: string
}

export interface SetupStep {
  key: SetupStepKey
  group: SetupGroup
  done: boolean
  /** Can be put aside with "Not now". */
  skippable: boolean
  /** Shown with the word "Optional" after the title. */
  optional?: boolean
  title: string
  body: string
  /** What the row says once done, when there is something worth saying. */
  doneBody?: string
  /** None for a step that is never open (the account itself). */
  action?: SetupLink
  /** A second, quieter way to do it. */
  alternative?: SetupLink
  /** A link still worth offering once the step is done. */
  doneAction?: SetupLink
}

// What the clinic has set up, as setup_checklist() answers it: one request
// where this composable used to send eight (an exact count of every
// appointment among them) and the dashboard's first steps another five, on
// every visit by an owner whose list was not yet complete. The rules are in
// the function, beside the columns they read.
export interface SetupFacts {
  clinic_details: boolean
  fiscal: boolean
  online_booking: boolean
  services: boolean
  team: boolean
  imported: boolean
  whatsapp: boolean
  reminders: boolean
  verifactu: boolean
  first_visit: boolean
  /** From 20261213190000; absent on a database from before it. */
  hours?: boolean
  bonos?: boolean
  automatic_charges?: boolean
  /** The newest patient, for the "book your first visit" link. */
  latest_patient_id: string | null
  /** Visits still under a name from the old software (Settings -> Team). */
  unlinked_visits: number
}

// Shared (see useSharedFetch): the dashboard and /setup both ask this.
export function loadSetupFacts(supabase: { rpc: (fn: never, args: never) => PromiseLike<{ data: unknown; error: unknown }> }, accountId: string): Promise<{ data: SetupFacts | null; error: unknown }> {
  return sharedFetch(`setup-checklist:${accountId}`, async () => {
    const { data, error } = await supabase.rpc('setup_checklist' as never, { p_account_id: accountId } as never)
    return { data: (data ?? null) as unknown as SetupFacts | null, error }
  })
}

const WEEK = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const

export function useSetupChecklist() {
  const supabase = useSupabaseClient()
  const user = useSupabaseUser()
  const store = useAccountStore()
  const t = useT()
  const { preference } = useLang()
  const twoFactor = useTwoFactor()

  const loaded = ref(false)
  const failed = ref(false)
  const facts = reactive({
    clinicDetails: false,
    hours: false,
    services: false,
    team: false,
    imported: false,
    bonos: false,
    whatsapp: false,
    reminders: false,
    onlineBooking: false,
    fiscal: false,
    automaticCharges: false,
    twoFactor: false,
    firstVisit: false,
    latestPatientId: null as string | null,
    unlinkedVisits: 0,
  })
  const skipped = ref<Set<SetupStepKey>>(new Set())
  const hoursReview = ref(false)

  // localStorage can throw (private windows, blocked site data). Losing it
  // only means a skipped step shows as open again.
  const skipKey = () => `setup-skipped:${store.accountId}`
  const hoursReviewKey = () => `setup-hours-review:${store.accountId}`
  function readSkipped() {
    try {
      const raw = localStorage.getItem(skipKey())
      skipped.value = new Set(raw ? (JSON.parse(raw) as SetupStepKey[]) : [])
    } catch {
      skipped.value = new Set()
    }
    try {
      hoursReview.value = localStorage.getItem(hoursReviewKey()) === '1'
    } catch {
      hoursReview.value = false
    }
  }
  function writeSkipped() {
    try {
      localStorage.setItem(skipKey(), JSON.stringify([...skipped.value]))
    } catch {
      // ignore
    }
  }
  function skip(key: SetupStepKey) {
    skipped.value = new Set([...skipped.value, key])
    writeSkipped()
  }
  function unskip(key: SetupStepKey) {
    const next = new Set(skipped.value)
    next.delete(key)
    skipped.value = next
    writeSkipped()
  }
  /** "Looks right": the default hours onboarding filled in stay as they are. */
  function confirmHours() {
    hoursReview.value = false
    try {
      localStorage.removeItem(hoursReviewKey())
    } catch {
      // ignore
    }
  }

  // The clinic whose hours the done row describes: the one being looked at,
  // else the first with hours.
  const hoursClinic = computed(() => {
    const current = store.currentClinic
    if (current && hasBusinessHoursConfigured(current.business_hours)) return current
    return store.clinics.find((c) => hasBusinessHoursConfigured(c.business_hours)) ?? null
  })

  async function load() {
    readSkipped()
    const [answer, mfa] = await Promise.all([loadSetupFacts(supabase, store.accountId!), twoFactor.isEnabled().catch(() => false)])
    // A failed read must not tell an established clinic to redo its setup,
    // so any error shows a notice instead of a list of open steps.
    if (answer.error || !answer.data) {
      failed.value = true
      loaded.value = true
      return
    }
    const f = answer.data
    facts.clinicDetails = f.clinic_details
    // A database from before 20261213190000 does not answer `hours`: the
    // clinics in the store carry the same thing.
    facts.hours = f.hours ?? store.clinics.some((c) => hasBusinessHoursConfigured(c.business_hours))
    facts.services = f.services
    facts.team = f.team
    facts.imported = f.imported
    facts.bonos = f.bonos ?? false
    facts.whatsapp = f.whatsapp
    facts.reminders = f.reminders
    facts.onlineBooking = f.online_booking
    facts.fiscal = f.fiscal
    facts.automaticCharges = f.automatic_charges ?? false
    facts.twoFactor = mfa
    facts.firstVisit = f.first_visit
    facts.latestPatientId = f.latest_patient_id
    facts.unlinkedVisits = f.unlinked_visits
    loaded.value = true
  }

  // "Monday to Friday, 9:00–14:00 and 16:00–20:00": only for the plain case
  // of the same hours on a run of consecutive days. Anything else is left to
  // Settings > Clinics to show; the row then just says it is done.
  function hoursSummary(hours: BusinessHours | null | undefined): string | null {
    if (!hours) return null
    const open = WEEK.map((d, i) => ({ d, i, w: hours[d] ?? [] })).filter((x) => x.w.length > 0)
    if (open.length === 0) return null
    if (open[open.length - 1].i - open[0].i !== open.length - 1) return null
    const shape = JSON.stringify(open[0].w)
    if (open.some((x) => JSON.stringify(x.w) !== shape) || open[0].w.length > 2) return null
    const dayName = (d: (typeof WEEK)[number]) =>
      ({
        mon: t('Monday', 'lunes'),
        tue: t('Tuesday', 'martes'),
        wed: t('Wednesday', 'miércoles'),
        thu: t('Thursday', 'jueves'),
        fri: t('Friday', 'viernes'),
        sat: t('Saturday', 'sábado'),
        sun: t('Sunday', 'domingo'),
      })[d]
    const hhmm = (s: string) => s.replace(/^0(\d)/, '$1')
    const ranges = open[0].w.map(([from, to]) => `${hhmm(from)}–${hhmm(to)}`)
    const times = ranges.length === 2 ? t(`${ranges[0]} and ${ranges[1]}`, `${ranges[0]} y ${ranges[1]}`) : ranges[0]
    const first = dayName(open[0].d)
    const last = dayName(open[open.length - 1].d)
    return open.length === 1 ? `${first}, ${times}` : t(`${first} to ${last}, ${times}`, `${first} a ${last}, ${times}`)
  }

  const hoursDone = computed(() => facts.hours && !hoursReview.value)

  const hoursStep = computed<SetupStep>(() => {
    const clinic = hoursClinic.value
    const summary = clinic ? hoursSummary(clinic.business_hours) : null
    const base = { key: 'hours' as const, group: 'clinic' as const, done: hoursDone.value, skippable: false }
    if (facts.hours && hoursReview.value) {
      return {
        ...base,
        title: t('Review your hours', 'Revisa tu horario'),
        body: t(
          'We set Monday to Friday, 9:00–14:00 and 16:00–20:00. Change them if they are not yours.',
          'Te pusimos lunes a viernes, 9:00–14:00 y 16:00–20:00. Cámbialo si no es el tuyo.',
        ),
        action: { label: t('Review', 'Revisar'), to: '/settings/clinics' },
      }
    }
    return {
      ...base,
      title: t('Your clinic and its hours', 'Tu clínica y su horario'),
      body: t(
        'The days and hours the clinic is open. The calendar and online booking work from them.',
        'Los días y las horas en que abre la clínica. La agenda y la reserva online parten de ellos.',
      ),
      doneBody: clinic && summary ? `${clinic.name} · ${summary}.` : t('Done when you signed up.', 'Hecho al darte de alta.'),
      action: { label: t('Set the hours', 'Poner el horario'), to: '/settings/clinics' },
      doneAction: { label: t('Change', 'Cambiar'), to: '/settings/clinics' },
    }
  })

  const planBody = computed(() => {
    if (store.isReadOnly) {
      return t('The account is read-only. Add a card to create and change things again.', 'La cuenta está en modo solo lectura. Añade una tarjeta para volver a crear y modificar.')
    }
    if (store.trialEnded && store.graceEndsAt) {
      return t(
        `Your trial has ended. Add a card before ${formatLongDate(store.graceEndsAt)} or the account becomes read-only.`,
        `Tu prueba ha terminado. Añade una tarjeta antes del ${formatLongDate(store.graceEndsAt)} o la cuenta pasará a solo lectura.`,
      )
    }
    if (store.trialDaysLeft !== null && store.trialEndsAt) {
      const until = new Date(store.trialEndsAt).toLocaleDateString(uiLocaleTag(preference.value), { day: 'numeric', month: 'long' })
      return t(`Free trial until ${until}. Nothing is charged without a card.`, `Prueba gratis hasta el ${until}. Sin tarjeta no se cobra nada.`)
    }
    return t('Add a card so the clinic keeps running.', 'Añade una tarjeta para que la clínica siga funcionando.')
  })

  // "Laura Gómez · laura@…": who the account belongs to. The session's claims
  // carry the email.
  const accountBody = computed(() => {
    const name = store.teamMember?.full_name ?? ''
    const email = (user.value as { email?: string } | null)?.email ?? ''
    return [name, email].filter(Boolean).join(' · ')
  })

  const steps = computed<SetupStep[]>(() => [
    hoursStep.value,
    {
      key: 'team',
      group: 'clinic',
      done: facts.team,
      skippable: true,
      title: t('Your team', 'Tu equipo'),
      body: t(
        'Invite your practitioners and front desk, each with their own login, hours and calendar.',
        'Invita a tus profesionales y a recepción, cada uno con su acceso, su horario y su agenda.',
      ),
      action: { label: t('Invite someone', 'Invitar a alguien'), to: '/settings/team' },
      doneAction: { label: t('Invite someone else', 'Invitar a alguien más'), to: '/settings/team' },
    },
    {
      key: 'services',
      group: 'clinic',
      done: facts.services,
      skippable: false,
      title: t('What you offer', 'Lo que ofreces'),
      body: t(
        'Each type of visit with its length and price. The calendar and online booking need at least one.',
        'Cada tipo de visita con su duración y su precio. La agenda y la reserva online necesitan al menos uno.',
      ),
      action: { label: t('Add a type', 'Añadir tipo'), to: '/settings/appointment-types?new=1' },
      alternative: { label: t('Import from other software', 'Importar de otro programa'), to: '/settings/import' },
    },
    {
      key: 'clinic',
      group: 'clinic',
      done: facts.clinicDetails,
      skippable: false,
      title: t('Address and phone', 'Dirección y teléfono'),
      body: t('Your booking page and confirmations show them.', 'Salen en tu página de reservas y en las confirmaciones.'),
      action: { label: t('Complete', 'Completar'), to: '/settings/clinics' },
    },
    {
      key: 'import',
      group: 'patients',
      done: facts.imported,
      skippable: true,
      title: t('Bring your patients over', 'Trae tus pacientes'),
      // The sources pages/settings/import.vue reads; a CSV or Excel file
      // brings patients only.
      body: t('PracticeHub, Quirocitas, QuiroHiro or a CSV file.', 'PracticeHub, Quirocitas, QuiroHiro o un archivo CSV.'),
      action: { label: t('Import', 'Importar'), to: '/settings/import' },
      alternative: { label: t('Add one by hand', 'Añadir uno a mano'), to: '/patients?new=1' },
    },
    {
      key: 'bonos',
      group: 'patients',
      done: facts.bonos,
      skippable: true,
      optional: true,
      title: t('Bonos', 'Bonos'),
      body: t(
        'If you sell session packs: name, sessions and price. Each visit uses up its own.',
        'Si vendes paquetes de sesiones: nombre, sesiones y precio. Cada visita descuenta la suya.',
      ),
      action: { label: t('Create a bono', 'Crear bono'), to: '/settings/packages' },
    },
    {
      key: 'whatsapp',
      group: 'messages',
      done: facts.whatsapp,
      skippable: false,
      title: t('Connect WhatsApp', 'Conecta WhatsApp'),
      body: t('Without it, no confirmation or reminder goes out.', 'Sin él no sale ninguna confirmación ni ningún recordatorio.'),
      action: { label: t('Connect', 'Conectar'), to: '/settings/integrations' },
    },
    {
      key: 'reminders',
      group: 'messages',
      done: facts.reminders,
      skippable: false,
      title: t('Reminder message', 'Mensaje de recordatorio'),
      body: t('The template each patient receives the day before.', 'La plantilla que recibe cada paciente el día antes.'),
      action: { label: t('Choose', 'Elegir'), to: '/settings/messages?open=reminder' },
    },
    {
      key: 'online_booking',
      group: 'messages',
      // Done only once a patient could actually book: booking switched on, a
      // practitioner with hours (theirs or the clinic's) and a type offered
      // online -- setup_checklist() checks all three.
      done: facts.onlineBooking,
      skippable: true,
      optional: true,
      title: t('Online booking', 'Reserva online'),
      body: t(
        'A page where patients book themselves, in the slots and types you choose.',
        'Una página donde los pacientes reservan solos, en los huecos y tipos que tú elijas.',
      ),
      action: { label: t('Set it up', 'Configurar'), to: '/settings/online-booking' },
    },
    {
      key: 'fiscal',
      group: 'billing',
      done: facts.fiscal,
      skippable: false,
      title: t('Fiscal details', 'Datos fiscales'),
      body: t('Legal name and NIF. Every invoice carries them.', 'Razón social y NIF. Van en todas las facturas.'),
      action: { label: t('Complete', 'Completar'), to: '/settings/invoicing' },
    },
    {
      key: 'automatic_charges',
      group: 'billing',
      done: facts.automaticCharges,
      skippable: true,
      optional: true,
      title: t('Automatic charges', 'Cobros automáticos'),
      body: t(
        'Memberships, bonos in instalments and saved cards: charged on their own, by Stripe or SEPA direct debit.',
        'Membresías, bonos a plazos y tarjetas guardadas: se cobran solos, con Stripe o domiciliación SEPA.',
      ),
      action: { label: t('Connect', 'Conectar'), to: '/settings/payments' },
    },
    {
      key: 'account',
      group: 'account',
      done: true,
      skippable: false,
      title: t('Create your account', 'Crea tu cuenta'),
      body: '',
      doneBody: accountBody.value ? `${accountBody.value}.` : undefined,
    },
    {
      key: 'two_factor',
      group: 'account',
      done: facts.twoFactor,
      skippable: true,
      title: t('Two-factor login', 'Inicio de sesión en dos pasos'),
      body: t(
        'A code from your phone as well as the password. There are clinical records inside.',
        'Un código del móvil además de la contraseña. Dentro hay historiales clínicos.',
      ),
      action: { label: t('Turn it on', 'Activar'), to: '/account' },
    },
    {
      key: 'plan',
      group: 'account',
      done: store.comped || store.hasStripeSubscription,
      skippable: false,
      title: t('Choose your plan', 'Elige tu plan'),
      body: planBody.value,
      action: { label: t('See plans', 'Ver planes'), to: '/subscription' },
    },
    {
      key: 'first_visit',
      group: 'last',
      done: facts.firstVisit,
      skippable: false,
      title: t('Book your first visit', 'Reserva tu primera visita'),
      body: t('Pick a slot in the calendar; the reminder goes out on its own.', 'Elige un hueco en la agenda; el recordatorio sale solo.'),
      action: {
        label: t('Open the calendar', 'Abrir la agenda'),
        to: facts.latestPatientId ? `/calendar?patient=${facts.latestPatientId}` : '/calendar',
      },
    },
  ])

  const isSkipped = (s: SetupStep) => !s.done && s.skippable && skipped.value.has(s.key)
  const isSettled = (s: SetupStep) => s.done || isSkipped(s)
  const settledCount = computed(() => steps.value.filter(isSettled).length)
  const total = computed(() => steps.value.length)
  const complete = computed(() => settledCount.value === total.value)
  // The step to do now: the first one neither done nor skipped.
  const currentKey = computed(() => steps.value.find((s) => !isSettled(s))?.key ?? null)

  return {
    loaded,
    failed,
    facts,
    steps,
    skipped,
    skip,
    unskip,
    hoursReview,
    hoursDone,
    confirmHours,
    load,
    isSkipped,
    isSettled,
    settledCount,
    total,
    complete,
    currentKey,
  }
}
