<script setup lang="ts">
import type { NoShowRisk } from '../../utils/noShowRisk'
import type { Listings } from '../../utils/spinalListings'
import { myDayBoard, myDayHourGroups, myDayIsDense, myDayNoteLine, myDayOpenHour, myDayPlanLine } from '../../utils/myDayBoard'
// My Day (Mi día redesign, canvas A1, 7 Dec 2026): the signed-in person's own
// day, read the way the web's Mi Día reads it (utils/myDayBoard) -- who is
// next ("Ahora"), what was already dealt with folded into one line
// ("Antes"), a thin line at the time it is now, then what is left.
//
// No money on it at all, owners included: takings, balances, online payments
// and the cash shift are the desk's, and each keeps its own place -- the
// agenda's "Caja", Informes' "Números", the patient's Pagos, and the visit's
// window when it is charged. Monochrome: line icons, the primary button the
// only strong colour, red only on a red flag in the visit itself.
//
// Below the day, the non-money things that already lived here: who has not
// confirmed, the tasks, and a quiet list -- seen today with no next visit,
// birthdays, recalls, plans behind, the waitlist -- whose screens are reached
// from here and nowhere else in the app.
//
// Everything here is the viewer's own, whatever their role: their visits,
// their patients. A visit's stages are pending -> arrived -> processed (+ did
// not come); arriving is the one optional step, shown only where the clinic
// marks it (accounts.calendar_flow_steps, as the agenda reads it).
definePageMeta({ layout: 'practitioner' })

const user = useSupabaseUser()
watch(user, (u) => { if (!u) navigateTo('/login') }, { immediate: true })

interface Appointment {
  id: string
  patient_id: string
  clinic_id: string | null
  starts_at: string
  ends_at: string
  status: string
  confirmation_status: string | null
  source: string | null
  checked_in_at: string | null
  flow_with_practitioner_at: string | null
  flow_checkout_at: string | null
  practitioner_id: string | null
  room_id: string | null
  appointment_type_id: string | null
  /** The appointment's own note. */
  note: string | null
  patients: { first_name: string; last_name: string | null; red_flags: string | null; sticky_note: string | null; pending_forms?: number; date_of_birth: string | null } | null
  appointment_types: { name: string; stage: string | null; color: string | null; default_price_cents: number | null } | null
  /** This visit's listing as a line ("C5 D · L5 I/D"), else the patient's last one. */
  listing: string
}

// What an automation's "notify" step asked this person, or their role, to
// do -- the same list as the web's Mi día (components/practitioner/MyDayTasks.vue).
interface Task {
  id: string
  title: string
  done_at: string | null
  patient_id: string | null
  patients: { first_name: string; last_name: string | null } | null
  automation_rules: { name: string } | null
  /** «Paciente propio de Nora»: answered with its two buttons, not ticked off. */
  own_patient_claim: boolean
}
interface BirthdayPatient { id: string; first_name: string; last_name: string | null; date_of_birth: string | null }

const t = useT()
const { preference: lang } = useLang()
const supabase = useSupabaseClient()
const { context, loading: contextLoading, can, restricted, ownDiaryOnly } = usePractitionerContext()
const { showToast } = useToast()
// The avatar in the header, which is where Profile lives on a phone now.
const profileInitials = computed(() => nameInitials(context.value?.fullName ?? '?') || '?')
const profilePhotoUrl = computed(() => (context.value?.photoStoragePath ? supabase.storage.from('team-member-photos').getPublicUrl(context.value.photoStoragePath).data.publicUrl : null))

const appointments = ref<Appointment[]>([])
const charted = ref<Set<string>>(new Set())
const roomNames = ref<Map<string, string>>(new Map())
const tasks = ref<Task[]>([])
const birthdays = ref<BirthdayPatient[]>([])
const recallsDue = ref<number | null>(null)
// Waiting or offered a slot: the web's waitlist page, active entries; and how
// many joined it themselves today, from the app or the portal.
const waitlistActive = ref<number | null>(null)
const waitlistSelfToday = ref(0)
// This person's patients on a care plan and behind its cadence (care_plan_continuity_alerts).
const plansBehind = ref<number | null>(null)
// patient -> ids of their future, live appointments (any practitioner's the
// role can see). Until it has answered, nobody is flagged "no next visit".
const futureByPatient = ref<Map<string, Set<string>> | null>(null)
const loading = ref(true)
const errors = ref<string[]>([])

const seesRecalls = computed(() => can('recalls_access'))
const canReadFlags = computed(() => can('visit_notes_access'))
const canAct = computed(() => !restricted('calendar_read_only'))
const timeZone = computed(() => context.value?.timeZone || DEFAULT_CLINIC_TIMEZONE)
const locale = computed(() => uiLocaleTag(lang.value))

// Arriving is the clinic's one optional step («Marcar la llegada»).
const clinicSteps = useCalendarClinicSettings(computed(() => context.value?.accountId ?? null))
watch(() => context.value?.accountId, (id) => { if (id) void clinicSteps.ensure() }, { immediate: true })
const marksArrival = computed(() => (clinicSteps.settings.value.flowSteps as readonly string[]).includes('arrived'))

// The ones on duty nobody has yet («Sala abierta») are on everybody's day
// until somebody presses «Empezar visita», or signs the note.
const onDuty = useOnDuty(supabase, () => context.value?.accountId)

let run = 0
async function load({ silent = false } = {}) {
  const ctx = context.value
  if (!ctx) {
    loading.value = false
    return
  }
  const mine = ++run
  if (!silent) loading.value = true
  const nextErrors: string[] = []
  // One failing query names itself and leaves the rest of the day standing.
  async function settle<T>(label: string, query: PromiseLike<T>): Promise<T | null> {
    try {
      return await query
    } catch (e) {
      nextErrors.push(`${label}: ${(e as { message?: string })?.message ?? String(e)}`)
      return null
    }
  }
  const { start, end } = localDay(new Date(), timeZone.value)
  const startIso = start.toISOString()
  const endIso = end.toISOString()

  // Not limited to one clinic: a practitioner working at two locations has one day.
  // Whether each visit has a note, and its listing, come in the same request.
  type Row = Omit<Appointment, 'listing'> & { visit_notes: { appointment_id: string }[] | null; visit_listings: { listings: Listings } | { listings: Listings }[] | null }
  const appointmentsQ = supabase
    .from('appointments')
    .select(
      'id, patient_id, clinic_id, starts_at, ends_at, status, confirmation_status, source, checked_in_at, flow_with_practitioner_at, practitioner_by_flow, flow_checkout_at, practitioner_id, room_id, appointment_type_id, note, patients(first_name, last_name, red_flags, sticky_note, pending_forms, date_of_birth), appointment_types(name, stage, color, default_price_cents), visit_notes(appointment_id), visit_listings(listings)',
    )
    .or(`practitioner_id.eq.${ctx.teamMemberId},practitioner_id.is.null`)
    .neq('status', 'cancelled')
    // Deleted on the web calendar: status stays 'booked', only deleted_at is set.
    .is('deleted_at', null)
    .gte('starts_at', startIso)
    .lt('starts_at', endIso)
    .order('starts_at')
    .then(({ data, error }) => {
      if (error) throw error
      return (data as unknown as Row[]) ?? []
    })
    .then(async (rows) => {
      await onDuty.ensure()
      if (!rows.some((r) => onDuty.awaits(r, ctx.teamMemberId))) return rows.filter((r) => r.practitioner_id === ctx.teamMemberId)
      // Only at the locations this person works at, and only for practitioners.
      const { data: mine } = await supabase.rpc('my_on_duty_slots' as never)
      const here = new Set(((mine as unknown as { clinic_id: string }[] | null) ?? []).map((m) => m.clinic_id))
      return rows.filter((r) => r.practitioner_id === ctx.teamMemberId || (here.has(r.clinic_id ?? '') && onDuty.awaits(r, ctx.teamMemberId)))
    })

  // Open ones, and today's finished ones so a tick does not make a task vanish.
  const tasksQ = supabase
    .from('staff_tasks')
    .select('id, title, done_at, patient_id, own_patient_claim, patients(first_name, last_name), automation_rules(name)')
    .or(`done_at.is.null,done_at.gte.${startIso}`)
    .order('created_at')
    .limit(100)
    .then(({ data, error }) => {
      if (error) throw error
      const rows = (data as unknown as Task[]) ?? []
      return [...rows.filter((x) => !x.done_at), ...rows.filter((x) => x.done_at)]
    })

  // This person's own patients, as the birthday automation reads the date:
  // month and day, in the clinic's calendar (utils/birthday). An archived
  // ("inactive") patient is left out.
  const todayDate = clinicDateOf(new Date(), timeZone.value)
  const birthdaysQ = fetchAllRows<BirthdayPatient>((from, to) =>
    supabase
      .from('patients')
      .select('id, first_name, last_name, date_of_birth')
      .eq('default_practitioner_id', ctx.teamMemberId)
      .not('date_of_birth', 'is', null)
      .neq('status', 'inactive')
      .order('id')
      .range(from, to) as unknown as PromiseLike<{ data: BirthdayPatient[] | null; error: unknown }>,
  ).then((rows) => rows.filter((p) => isBirthdayOn(p.date_of_birth, todayDate)))

  const count = (q: PromiseLike<{ count: number | null; error: unknown }>) =>
    q.then(({ count, error }) => {
      if (error) throw error
      return count ?? 0
    })
  const recallsQ = seesRecalls.value ? count(supabase.from('recall_candidates').select('patient_id', { count: 'exact', head: true }).eq('default_practitioner_id', ctx.teamMemberId)) : Promise.resolve(null)
  const waitlistQ = seesRecalls.value ? count(supabase.from('waitlist_entries').select('id', { count: 'exact', head: true }).in('status', ['waiting', 'offered'])) : Promise.resolve(null)
  const waitlistSelfQ = seesRecalls.value ? count(supabase.from('waitlist_entries').select('id', { count: 'exact', head: true }).eq('source', 'patient').gte('created_at', startIso)) : Promise.resolve(null)
  const plansQ = seesRecalls.value ? count(supabase.from('care_plan_continuity_alerts').select('patient_id', { count: 'exact', head: true }).eq('default_practitioner_id', ctx.teamMemberId)) : Promise.resolve(null)

  const [appts, taskRows, birthdayRows, recalls, waitlist, plans, waitlistSelf] = await Promise.all([
    settle(t('Visits', 'Visitas'), appointmentsQ),
    settle(t('Tasks', 'Tareas'), tasksQ),
    settle(t('Birthdays', 'Cumpleaños'), birthdaysQ),
    settle(t('Recalls', 'Recordatorios'), recallsQ),
    settle(t('Waitlist', 'Lista de espera'), waitlistQ),
    settle(t('Plans behind schedule', 'Planes con retraso'), plansQ),
    settle(t('Waitlist', 'Lista de espera'), waitlistSelfQ),
  ])
  if (mine !== run) return

  // Whatever failed keeps what it showed before rather than turning into an
  // empty list, which would read as "nothing today".
  if (appts) {
    // One-to-one on appointment_id, so PostgREST may embed an object or a list.
    const listingOf = (r: Row) => (Array.isArray(r.visit_listings) ? r.visit_listings[0]?.listings : r.visit_listings?.listings) ?? null
    appointments.value = appts.map((r) => {
      const { visit_notes: _notes, visit_listings: _listings, ...a } = r
      return { ...a, listing: listingSummary(listingOf(r), (x) => x, sideLettersFor(t)) }
    })
    charted.value = new Set(appts.filter((a) => (a.visit_notes ?? []).length > 0).map((a) => a.id))
  }
  if (taskRows) tasks.value = taskRows
  if (birthdayRows) birthdays.value = birthdayRows
  recallsDue.value = recalls
  waitlistActive.value = waitlist
  waitlistSelfToday.value = waitlistSelf ?? 0
  plansBehind.value = plans
  errors.value = nextErrors
  loading.value = false

  // What each visit needs about its patient and room: anything booked after
  // now, the last listing for a visit with none yet, the rooms' names. Read
  // after the day, so they never hold it up.
  const patientIds = [...new Set(appointments.value.map((a) => a.patient_id))]
  const roomIds = [...new Set(appointments.value.map((a) => a.room_id).filter((x): x is string => !!x))].filter((id) => !roomNames.value.has(id))
  const nowIso = new Date().toISOString()
  const [future, rooms] = await Promise.all([
    settle(
      t('Next visits', 'Próximas visitas'),
      fetchByIds(patientIds, (chunk) =>
        supabase
          .from('appointments')
          .select('id, patient_id')
          .in('patient_id', chunk)
          .neq('status', 'cancelled')
          .is('deleted_at', null)
          .gt('starts_at', nowIso) as unknown as PromiseLike<{ data: { id: string; patient_id: string }[] | null; error: unknown }>,
      ),
    ),
    roomIds.length ? supabase.from('calendar_resources').select('id, name').in('id', roomIds).then(({ data }) => (data as { id: string; name: string }[] | null) ?? []) : Promise.resolve([]),
    loadLastListings(patientIds, start),
  ])
  if (mine !== run) return
  if (future) {
    const map = new Map<string, Set<string>>()
    for (const a of future) {
      let ids = map.get(a.patient_id)
      if (!ids) map.set(a.patient_id, (ids = new Set()))
      ids.add(a.id)
    }
    futureByPatient.value = map
  }
  if (rooms.length) roomNames.value = new Map([...roomNames.value, ...rooms.map((r) => [r.id, r.name] as [string, string])])
  errors.value = nextErrors
}

// The listing under a visit that has none yet is the patient's last one --
// what was adjusted last time is what the practitioner checks first (the
// web's Mi Día reads it the same way).
const lastListings = ref<Map<string, string>>(new Map())
async function loadLastListings(patientIds: string[], before: Date) {
  if (!patientIds.length || !canReadFlags.value) return
  const { data } = await supabase
    .from('appointments')
    .select('patient_id, starts_at, visit_listings!inner(listings)')
    .in('patient_id', patientIds)
    .neq('status', 'cancelled')
    .is('deleted_at', null)
    .lt('starts_at', before.toISOString())
    .order('starts_at', { ascending: false })
    .limit(400)
  type Hit = { patient_id: string; visit_listings: { listings: Listings } | { listings: Listings }[] | null }
  const out = new Map<string, string>()
  for (const r of (data as unknown as Hit[] | null) ?? []) {
    if (out.has(r.patient_id)) continue
    const l = (Array.isArray(r.visit_listings) ? r.visit_listings[0]?.listings : r.visit_listings?.listings) ?? null
    const line = listingSummary(l, (x) => x, sideLettersFor(t))
    if (line) out.set(r.patient_id, line)
  }
  lastListings.value = out
}

async function toggleTask(task: Task) {
  const previous = task.done_at
  task.done_at = previous ? null : new Date().toISOString()
  const { error } = await supabase.from('staff_tasks').update({ done_at: task.done_at } as never).eq('id', task.id)
  if (error) {
    task.done_at = previous
    errors.value = [...errors.value, `${t('Tasks', 'Tareas')}: ${error.message}`]
  }
}

// "Ha llegado": the visit screen's old check-in -- only if nobody has checked
// them in yet, and then the 'appointment.checked_in' automations, which is
// also what tells their practitioner (server/utils/staffPush.ts).
const { fire } = useAutomations()
async function checkIn(a: Appointment) {
  const { data, error } = await supabase
    .from('appointments')
    .update({ checked_in_at: new Date().toISOString() } as never)
    .eq('id', a.id)
    .is('checked_in_at', null)
    .select('id')
  if (error) {
    errors.value = [...errors.value, `${t('Check in', 'Registrar llegada')}: ${error.message}`]
    return
  }
  if ((data ?? []).length > 0) fire('appointment.checked_in', { patientId: a.patient_id, appointmentId: a.id })
  await load({ silent: true })
}

watch(context, () => load(), { immediate: true })

// Back to the front after a while (the app is suspended, not closed): the day
// is read again, so a phone left open overnight does not show yesterday; and
// back on this screen from a visit, it shows what was just done.
function onVisible() {
  if (document.visibilityState === 'visible' && context.value) load({ silent: true })
}
onMounted(() => document.addEventListener('visibilitychange', onVisible))
onBeforeUnmount(() => document.removeEventListener('visibilitychange', onVisible))
useKeptAlive({ onReturn: () => { if (context.value) void load({ silent: true }) } })

const scroller = ref<HTMLElement | null>(null)
// A visit's no-show risk on its row (utils/noShowRisk). A first visit says so
// already, so only a history of missing one is shown.
const { riskFor } = useNoShowRisk()
const riskByPatient = ref<Map<string, NoShowRisk>>(new Map())
watch(appointments, async (list) => {
  riskByPatient.value = await riskFor(list.filter((a) => a.status === 'booked' && !a.checked_in_at).map((a) => a.patient_id))
})
function riskOf(a: Appointment) {
  const r = riskByPatient.value.get(a.patient_id)
  return r && (r.level === 'high' || r.level === 'some') && a.status === 'booked' ? r : null
}

// The "needs confirming" list loads itself; a pull refreshes it with the rest.
const needsConfirming = ref<{ reload: () => Promise<void> } | null>(null)
const { refreshing, pullDistance, onTouchStart, onTouchMove, onTouchEnd } = usePullToRefresh(scroller, async () => {
  await Promise.all([load({ silent: true }), needsConfirming.value?.reload()])
})

// The app's own Inbox thread with them, as the patient record's WhatsApp button opens it.
function messagePatient(patientId: string) {
  pendingConversationKey.value = patientId
  navigateTo('/inbox')
}

const { privacy, togglePrivacy, shown } = usePrivacyMode()

// The home-screen widget: asked afresh whenever this list changes.
const homeWidget = useStaffHomeWidget()
watch(appointments, () => {
  if (context.value) homeWidget.refresh({ force: true })
})

// --- The day, sorted into its places (utils/myDayBoard) ----------------------
const now = ref(new Date())
let tick: ReturnType<typeof setInterval> | null = null
onMounted(() => (tick = setInterval(() => (now.value = new Date()), 60_000)))
onBeforeUnmount(() => { if (tick) clearInterval(tick) })
const board = computed(() => myDayBoard(appointments.value, { marksArrival: marksArrival.value, charted: charted.value, now: now.value }))
const nowVisit = computed(() => board.value.now)
const dense = computed(() => myDayIsDense(appointments.value))
const restRows = computed(() => board.value.rest)

function patientName(a: { patients: { first_name: string; last_name: string | null } | null }) {
  return a.patients ? fullNameOf(a.patients) : t('Patient', 'Paciente')
}
function clinicTime(iso: string | Date) {
  return clockLabel(clinicTimeLabel(new Date(iso), timeZone.value))
}
const todayLabel = computed(() => new Intl.DateTimeFormat(locale.value, { timeZone: timeZone.value, weekday: 'long', day: 'numeric' }).format(now.value))
const roomOf = (a: Appointment) => (a.room_id ? (roomNames.value.get(a.room_id) ?? null) : null)
// This visit's own listing, else the patient's last one.
// Not at all when the clinic switched listings off (Settings › Clinic type).
const clinicType = useClinicType()
const listingOf = (a: Appointment) => (canReadFlags.value && clinicType.on('listings') ? a.listing || lastListings.value.get(a.patient_id) || '' : '')
function formsOf(a: Appointment) {
  return pendingFormsFlag(appointmentStage(a), a.starts_at, a.patients?.pending_forms)
}
const typeOf = (a: Appointment) => a.appointment_types?.name ?? t('No type', 'Sin tipo')
// "Primera visita · T7 D · L5 I/D" under the name.
const subOf = (a: Appointment) => [typeOf(a), listingOf(a)].filter(Boolean).join(' · ')
const noteOf = (a: Appointment) => (privacy.value ? '' : myDayNoteLine(a, t))
// In at the check-in, or -- marked under the retired steps -- at the first of them.
const arrivedAt = (a: Appointment) => a.checked_in_at ?? a.flow_with_practitioner_at ?? a.flow_checkout_at ?? null
const canCheckIn = (a: Appointment) => marksArrival.value && canAct.value && a.status === 'booked' && !arrivedAt(a)

// --- Ahora -------------------------------------------------------------------------
const nowKicker = computed(() => {
  const v = nowVisit.value
  if (v && marksArrival.value && v.checked_in_at) return t(`Now · waiting since ${clinicTime(v.checked_in_at)}`, `Ahora · esperando desde las ${clinicTime(v.checked_in_at)}`)
  return t('Next', 'Siguiente')
})
const nowMeta = computed(() => {
  const v = nowVisit.value
  if (!v) return ''
  const age = patientAge(v.patients?.date_of_birth)
  return [clinicTime(v.starts_at), typeOf(v), roomOf(v), age !== null ? t(`${age} years`, `${age} años`) : ''].filter(Boolean).join(' · ')
})
const nowFlag = computed(() => {
  const flags = nowVisit.value?.patients?.red_flags?.trim()
  if (!flags) return ''
  return canReadFlags.value ? flags : t('Red flags on the record', 'Señales rojas en la ficha')
})
// Where they are in their latest plan (myDayPlanLine, as the web's card).
const nowPlan = ref<{ total_visits: number | null; started_at: string } | null>(null)
const nowPlanVisits = ref<{ starts_at: string; status: string }[]>([])
let planToken = 0
watch(
  () => nowVisit.value?.patient_id,
  async (patientId) => {
    const my = ++planToken
    nowPlan.value = null
    nowPlanVisits.value = []
    if (!patientId) return
    const [{ data: plans }, { data: appts }] = await Promise.all([
      supabase.from('care_plans').select('total_visits, started_at').eq('patient_id', patientId).order('created_at', { ascending: false }).limit(1),
      supabase.from('appointments').select('starts_at, status').eq('patient_id', patientId).is('deleted_at', null).order('starts_at'),
    ])
    if (my !== planToken) return
    nowPlan.value = (plans as { total_visits: number | null; started_at: string }[] | null)?.[0] ?? null
    nowPlanVisits.value = (appts as { starts_at: string; status: string }[] | null) ?? []
  },
  { immediate: true },
)
const nowPlanLine = computed(() => (nowVisit.value ? myDayPlanLine(nowPlan.value, nowPlanVisits.value, nowVisit.value.starts_at, t) : ''))
// Who else is in the room, by arrival order, when more than one is waiting.
const roomQueue = computed(() => (marksArrival.value && board.value.waiting.length >= 2 ? board.value.waiting.filter((w) => w.id !== nowVisit.value?.id) : []))

// --- Antes, the now-line and the hours ------------------------------------------------
const showBefore = ref(false)
const beforeLine = computed(() => {
  const b = board.value
  const parts = [b.done === 1 ? t('1 done', '1 hecha') : t(`${b.done} done`, `${b.done} hechas`)]
  if (b.noShow) parts.push(b.noShow === 1 ? t('1 did not come', '1 no vino') : t(`${b.noShow} did not come`, `${b.noShow} no vinieron`))
  return `${t('Before', 'Antes')}: ${parts.join(' · ')}`
})
// Before the first row that starts after now; after the last if none does.
const nowLineBefore = computed(() => restRows.value.find((r) => Date.parse(r.starts_at) > now.value.getTime())?.id ?? 'end')
// A day with more than four visits an hour folds by hour: the current hour
// open, the later ones one line each ("11:00 – 12:00 · 9 citas · <nombres>…").
const hourGroups = computed(() => myDayHourGroups(restRows.value))
const openHours = ref<Set<number>>(new Set())
watch(
  () => myDayOpenHour(hourGroups.value, now.value),
  (h) => {
    if (h !== null && !openHours.value.has(h)) openHours.value = new Set([...openHours.value, h])
  },
  { immediate: true },
)
function toggleHour(h: number) {
  const next = new Set(openHours.value)
  if (next.has(h)) next.delete(h)
  else next.add(h)
  openHours.value = next
}
const hh = (h: number) => `${String(h).padStart(2, '0')}:00`
const groupSummary = (rows: Appointment[]) => {
  const names = rows.slice(0, 3).map((r) => shown(r.patients?.first_name ?? '')).filter(Boolean).join(', ')
  return `${t(`${rows.length} visits`, `${rows.length} citas`)}${names ? ` · ${names}${rows.length > 3 ? '…' : ''}` : ''}`
}

// --- The visit's window ----------------------------------------------------------------
// "Detalles de la cita" and "No ha venido" open the same window the agenda
// does (VisitCheckoutSheet): "No vino" is its footer's, asked there.
const windowFor = ref<Appointment | null>(null)
// «Empezar visita» on one nobody has yet is «Atender»: it becomes theirs.
const starting = ref(false)
async function startVisit(a: Appointment) {
  if (starting.value) return
  if (canAct.value && !a.practitioner_id) {
    starting.value = true
    const { row, error } = await attendVisit(supabase, a.id)
    starting.value = false
    if (!row && !error) {
      showToast(t('Somebody else is already seeing them.', 'Ya le está atendiendo otra persona.'), 'info')
      return void load({ silent: true })
    }
  }
  await navigateTo(`/calendar/${a.id}`)
}
function openWindow(a: Appointment) {
  windowFor.value = a
}
function onWindowDone(message: string) {
  windowFor.value = null
  if (message) showToast(message, 'success', 6000)
  void load({ silent: true })
}

// --- Below the day ---------------------------------------------------------------------
function hasFutureAppointment(a: Appointment) {
  if (!futureByPatient.value) return true // not known yet, so not flagged
  const ids = futureByPatient.value.get(a.patient_id)
  if (!ids) return false
  return ids.size > 1 || !ids.has(a.id)
}
// The web calendar's "Sin próxima" rule: in the building or done today, and
// nothing booked after now. One row per patient, their latest visit today.
const seenNoNext = computed(() => {
  const byPatient = new Map<string, Appointment>()
  for (const a of appointments.value) if (needsNextBookingFlag(appointmentStage(a), a.starts_at, hasFutureAppointment(a))) byPatient.set(a.patient_id, a)
  return [...byPatient.values()]
})
const showNoNext = ref(false)
const showTasks = ref(true)
const openTasks = computed(() => tasks.value.filter((x) => !x.done_at).length)
const birthdayNames = computed(() => birthdays.value.map((p) => shown(fullNameOf(p))).join(', '))

const iconBtn = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-ink-700 active:bg-surface-subtle'
const quietRow = 'flex min-h-12 w-full items-center gap-3 border-b border-line-row text-left text-[15px] text-ink-900'
</script>

<template>
  <div class="flex h-full min-h-0 flex-col bg-surface">
    <header class="flex shrink-0 items-center gap-1 border-b border-line pb-1 pl-5 pr-2 pt-1" data-cy="myday-header">
      <!-- No big title on a tab's own screen (8 Dec 2026): the bar already
           says where you are. Kept for screen readers. -->
      <h1 class="sr-only">{{ t('My Day', 'Mi día') }}</h1>
      <span class="min-h-[52px] flex-1" />
      <button
        type="button"
        :class="[iconBtn, privacy ? 'bg-surface-subtle text-ink-900' : '']"
        role="switch"
        :aria-checked="privacy"
        :title="t('Privacy mode: names as initials', 'Modo privacidad: nombres como iniciales')"
        :aria-label="t('Privacy mode: names as initials', 'Modo privacidad: nombres como iniciales')"
        data-cy="myday-privacy"
        @click="togglePrivacy"
      >
        <svg class="h-5 w-5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <template v-if="!privacy"><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" /><circle cx="8" cy="8" r="2" /></template>
          <template v-else><path d="M2 2l12 12M6.6 3.7A6.6 6.6 0 0 1 8 3.5c4 0 6.5 4.5 6.5 4.5a11 11 0 0 1-1.9 2.4M4.2 4.9C2.5 6.1 1.5 8 1.5 8S4 12.5 8 12.5a6 6 0 0 0 3.2-.9M6.6 6.6a2 2 0 0 0 2.8 2.8" /></template>
        </svg>
      </button>
      <!-- Profile, which is no longer a tab of its own on a phone -->
      <NuxtLink v-if="context" to="/profile" :class="[iconBtn, 'md:hidden']" :title="t('Profile', 'Perfil')" :aria-label="t('Profile', 'Perfil')" data-cy="myday-profile">
        <span class="flex h-8 w-8 items-center justify-center overflow-hidden rounded-full bg-surface-subtle text-[12px] font-medium text-ink-700">
          <img v-if="profilePhotoUrl" :src="profilePhotoUrl" alt="" class="h-full w-full object-cover" />
          <template v-else>{{ profileInitials }}</template>
        </span>
      </NuxtLink>
    </header>

    <div ref="scroller" class="min-h-0 flex-1 overflow-y-auto" @touchstart="onTouchStart" @touchmove="onTouchMove" @touchend="onTouchEnd">
      <!-- The refresh spinner: while the finger is down its height follows it exactly. -->
      <div
        class="flex items-center justify-center overflow-hidden"
        :class="pullDistance > 0 && !refreshing ? '' : 'transition-[height] duration-300 ease-out'"
        :style="{ height: refreshing ? '56px' : `${pullDistance}px` }"
        :aria-hidden="!refreshing"
      >
        <IosActivityIndicator :progress="pullDistance / 64" :spinning="refreshing" />
      </div>

      <div class="mx-auto flex w-full max-w-[640px] flex-col gap-4 px-5 pb-8 pt-4">
        <!-- Hoy · lunes 7 · 3 de 9 hechas -->
        <div class="flex items-baseline gap-2">
          <p class="text-[15px] font-medium text-ink-900 first-letter:uppercase">{{ t('Today', 'Hoy') }} · {{ todayLabel }}</p>
          <p v-if="!loading && board.total" class="ml-auto text-[13px] text-ink-muted" data-test="myday-visits">
            <span class="font-semibold tabular-nums text-ink-900">{{ board.done }}</span> {{ t(`of ${board.total} done`, `de ${board.total} hechas`) }}
          </p>
        </div>
        <!-- Registro de jornada, quiet (components/timeclock/ClockCard.vue, as in the web's header) -->
        <TimeclockClockCard v-if="context" inline class="-mx-2 -mt-3" :account-id="context.accountId" :team-member-id="context.teamMemberId" :time-zone="timeZone" month-to="/jornada" />

        <div v-if="errors.length > 0" class="rounded-[12px] bg-surface-subtle px-3.5 py-3" role="alert" data-test="myday-error">
          <p class="text-[13.5px] font-medium text-ink-900">{{ t('Some of today could not load', 'No se ha podido cargar parte del día') }}</p>
          <p v-for="e in errors" :key="e" class="mt-0.5 text-[12.5px] text-ink-700">{{ e }}</p>
          <button type="button" class="mt-1 min-h-11 text-[13.5px] text-ink-900 underline decoration-line-control underline-offset-[3px]" @click="load()">{{ t('Try again', 'Reintentar') }}</button>
        </div>

        <template v-if="contextLoading || loading">
          <UiSkeleton class="h-[220px] w-full rounded-[16px]" />
          <div v-for="n in 4" :key="n" class="flex items-center gap-3.5 py-2">
            <UiSkeleton class="h-4 w-10 rounded-ctlSm" />
            <div class="flex-1 space-y-1.5"><UiSkeleton class="h-4 w-40 rounded-ctlSm" /><UiSkeleton class="h-3 w-24 rounded-ctlSm" /></div>
          </div>
        </template>
        <p v-else-if="appointments.length === 0" class="py-6 text-center text-[14px] text-ink-muted" data-test="myday-empty">{{ t('No visits today.', 'Hoy no tienes visitas.') }}</p>

        <template v-else>
          <!-- Ahora -->
          <section v-if="nowVisit" class="flex flex-col gap-3 rounded-[16px] bg-surface-subtle p-[18px]" :aria-label="t('Now', 'Ahora')" data-test="myday-now">
            <p class="text-[11px] font-medium uppercase tracking-[.08em] text-ink-muted" data-test="myday-now-kicker">{{ nowKicker }}</p>
            <h2 class="break-words text-[24px] font-medium leading-tight tracking-[-0.02em] text-ink-900" data-test="myday-now-name">{{ shown(patientName(nowVisit)) }}</h2>
            <p class="-mt-1.5 text-[14px] tabular-nums text-ink-700">{{ nowMeta }}</p>
            <div v-if="nowFlag || nowPlanLine || formsOf(nowVisit) > 0" class="flex flex-col gap-2" :class="privacy ? 'blur-sm select-none' : ''">
              <p v-if="nowFlag" class="flex items-start gap-2.5 text-[14px] leading-[1.45] text-ink-900" data-test="myday-now-flag">
                <svg class="mt-0.5 h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14V2.5M4 3h7.5l-1.5 2.75L11.5 8.5H4" /></svg>
                <span class="min-w-0 break-words">{{ nowFlag }}</span>
              </p>
              <p v-if="nowPlanLine" class="flex items-start gap-2.5 text-[14px] leading-[1.45] text-ink-900" data-test="myday-now-plan">
                <svg class="mt-0.5 h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.5-3.55M13 2.5V5h-2.5" /></svg>
                <span class="min-w-0 tabular-nums">{{ nowPlanLine }}</span>
              </p>
              <p v-if="formsOf(nowVisit) > 0" class="flex items-start gap-2.5 text-[14px] leading-[1.45] text-ink-900" data-test="myday-now-forms">
                <svg class="mt-0.5 h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="3" width="9" height="11" rx="1.5" /><path d="M6 3V2h4v1M6 7h4M6 10h2.5" /></svg>
                <span class="min-w-0">{{ pendingFormsLabel(formsOf(nowVisit), t) }}</span>
              </p>
            </div>
            <p v-if="roomQueue.length" class="text-[13px] text-ink-700" data-test="myday-room-queue">
              {{ t(`Also in the room · ${roomQueue.length}`, `También en sala · ${roomQueue.length}`) }}: {{ roomQueue.map((w) => shown(patientName(w))).join(', ') }}
            </p>
            <button type="button" :disabled="starting" class="mt-1 flex h-[50px] items-center justify-center rounded-[12px] bg-brand text-[16px] font-medium text-brand-on" data-test="myday-start" @click="startVisit(nowVisit)">{{ t('Start visit', 'Empezar visita') }}</button>
            <div class="-mb-1 flex items-center">
              <button type="button" class="-ml-2 flex h-11 items-center rounded-[12px] px-2 text-[15px] text-ink-700 active:bg-surface" data-test="myday-details" @click="openWindow(nowVisit)">{{ t('Appointment details', 'Detalles de la cita') }}</button>
              <button v-if="canAct && !arrivedAt(nowVisit)" type="button" class="-mr-2 ml-auto flex h-11 items-center rounded-[12px] px-2 text-[15px] text-ink-700 active:bg-surface" data-test="myday-no-show" @click="openWindow(nowVisit)">{{ t('Did not come', 'No ha venido') }}</button>
            </div>
          </section>

          <!-- Antes: what was already dealt with, folded -->
          <div v-if="board.before.length" data-test="myday-before">
            <button type="button" class="flex min-h-12 w-full items-center gap-2.5 border-b border-line text-left text-[14px] text-ink-700" :aria-expanded="showBefore" data-test="myday-before-toggle" @click="showBefore = !showBefore">
              <span class="flex h-5 w-5 items-center justify-center rounded-full bg-surface-subtle text-ink-900" aria-hidden="true"><svg class="h-3 w-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2.5 6.2l2.4 2.4 4.6-5.2" stroke-linecap="round" stroke-linejoin="round" /></svg></span>
              <span class="min-w-0 flex-1">{{ beforeLine }}</span>
              <svg class="h-3 w-3 shrink-0 text-ink-muted transition-transform" :class="showBefore ? 'rotate-180' : ''" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M2 4l3 3 3-3" /></svg>
            </button>
            <ul v-if="showBefore">
              <li v-for="a in board.before" :key="a.id" class="relative flex items-center gap-3.5 border-b border-line-row py-3" data-test="myday-visit" data-state="before">
                <NuxtLink :to="`/calendar/${a.id}`" class="absolute inset-0" :aria-label="`${clinicTime(a.starts_at)} ${shown(patientName(a))}`" />
                <span class="w-11 shrink-0 text-[15px] tabular-nums text-ink-faint">{{ clinicTime(a.starts_at) }}</span>
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-[16px] text-ink-muted" :class="a.status === 'no_show' ? 'line-through' : ''">{{ shown(patientName(a)) }}</span>
                  <span class="mt-0.5 block truncate text-[13px] text-ink-faint">{{ a.status === 'no_show' ? t('Did not come', 'No vino') : subOf(a) }}</span>
                </span>
              </li>
            </ul>
          </div>

          <!-- What is left: plain, or by the hour on a busy day -->
          <template v-if="!dense">
            <ul v-if="restRows.length" data-test="myday-visits-list">
              <template v-for="a in restRows" :key="a.id">
                <li v-if="nowLineBefore === a.id" class="flex items-center gap-2 py-1" aria-hidden="true" data-test="myday-now-line">
                  <span class="text-[12px] font-semibold tabular-nums text-brand">{{ clinicTime(now) }}</span><span class="h-px flex-1 bg-brand" />
                </li>
                <li class="relative flex items-center gap-3.5 border-b border-line-row py-3.5" data-test="myday-visit" :data-state="arrivedAt(a) && marksArrival ? 'arrived' : 'pending'">
                  <NuxtLink :to="`/calendar/${a.id}`" class="absolute inset-0" :aria-label="`${clinicTime(a.starts_at)} ${shown(patientName(a))}`" />
                  <span class="w-11 shrink-0 self-start pt-px text-[15px] tabular-nums text-ink-700">{{ clinicTime(a.starts_at) }}</span>
                  <span class="min-w-0 flex-1">
                    <span class="block truncate text-[16px] text-ink-900">{{ shown(patientName(a)) }}</span>
                    <span class="mt-0.5 block truncate text-[13px] text-ink-muted">{{ subOf(a) }}</span>
                    <span v-if="noteOf(a)" class="mt-0.5 block truncate text-[13px] text-ink-muted2">{{ noteOf(a) }}</span>
                  </span>
                  <span v-if="formsOf(a) > 0" class="shrink-0 text-ink-700" :title="pendingFormsLabel(formsOf(a), t)" role="img" :aria-label="pendingFormsLabel(formsOf(a), t)" data-test="myday-flag-forms">
                    <svg class="h-5 w-5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="3" width="9" height="11" rx="1.5" /><path d="M6 3V2h4v1M6 7h4M6 10h2.5" /></svg>
                  </span>
                  <span v-if="riskOf(a)" class="shrink-0 text-ink-700" :title="noShowRiskReason(riskOf(a)!, t)" role="img" :aria-label="noShowRiskReason(riskOf(a)!, t)" data-test="myday-flag-risk">
                    <svg class="h-5 w-5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M8 5v3.5M8 11h.01" stroke-linecap="round" /></svg>
                  </span>
                  <span v-if="marksArrival && arrivedAt(a)" class="flex shrink-0 items-center gap-1.5 text-[13px] tabular-nums text-ink-700" :title="t('Arrived', 'Ha llegado')">
                    <span class="flex h-5 w-5 items-center justify-center rounded-full bg-surface-subtle text-ink-900" aria-hidden="true"><svg class="h-3 w-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2.5 6.2l2.4 2.4 4.6-5.2" stroke-linecap="round" stroke-linejoin="round" /></svg></span>
                    {{ clinicTime(arrivedAt(a)!) }}
                  </span>
                  <button v-else-if="canCheckIn(a)" type="button" class="relative z-10 flex h-11 shrink-0 items-center rounded-[12px] px-2.5 text-[14px] text-ink-700 active:bg-surface-subtle" data-test="myday-checkin" @click="checkIn(a)">{{ t('Arrived', 'Ha llegado') }}</button>
                </li>
              </template>
              <li v-if="nowLineBefore === 'end'" class="flex items-center gap-2 py-1" aria-hidden="true" data-test="myday-now-line">
                <span class="text-[12px] font-semibold tabular-nums text-brand">{{ clinicTime(now) }}</span><span class="h-px flex-1 bg-brand" />
              </li>
            </ul>
            <p v-else-if="!nowVisit" class="py-4 text-center text-[14px] text-ink-muted" data-test="myday-all-done">{{ t('All of today’s visits are done.', 'Todas las visitas de hoy están hechas.') }}</p>
          </template>
          <div v-else data-test="myday-visits-list" data-dense="true">
            <section v-for="g in hourGroups" :key="g.hour">
              <button type="button" class="flex min-h-12 w-full items-center gap-2.5 border-b border-line text-left" :aria-expanded="openHours.has(g.hour)" @click="toggleHour(g.hour)">
                <span class="text-[14px] font-medium tabular-nums text-ink-900">{{ clockLabel(hh(g.hour)) }} – {{ clockLabel(hh(g.hour + 1)) }}</span>
                <span class="min-w-0 flex-1 truncate text-[13px] text-ink-muted">{{ groupSummary(g.rows) }}</span>
                <svg class="h-3 w-3 shrink-0 text-ink-muted transition-transform" :class="openHours.has(g.hour) ? 'rotate-180' : ''" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M2 4l3 3 3-3" /></svg>
              </button>
              <ul v-if="openHours.has(g.hour)">
                <li v-for="a in g.rows" :key="a.id" class="relative flex h-12 items-center gap-3 border-b border-line-row" data-test="myday-visit">
                  <NuxtLink :to="`/calendar/${a.id}`" class="absolute inset-0" :aria-label="`${clinicTime(a.starts_at)} ${shown(patientName(a))}`" />
                  <span class="w-11 shrink-0 text-[14px] tabular-nums text-ink-700">{{ clinicTime(a.starts_at) }}</span>
                  <span class="min-w-0 flex-1 truncate text-[15px] text-ink-900">{{ shown(patientName(a)) }}<span class="text-[13px] text-ink-muted"> · {{ typeOf(a) }}</span></span>
                  <span v-if="formsOf(a) > 0" class="shrink-0 text-ink-700" :title="pendingFormsLabel(formsOf(a), t)" role="img" :aria-label="pendingFormsLabel(formsOf(a), t)">
                    <svg class="h-[18px] w-[18px]" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="3" width="9" height="11" rx="1.5" /><path d="M6 3V2h4v1M6 7h4M6 10h2.5" /></svg>
                  </span>
                  <span v-if="marksArrival && arrivedAt(a)" class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-surface-subtle text-ink-900" :title="t('Arrived', 'Ha llegado')" role="img" :aria-label="t('Arrived', 'Ha llegado')"><svg class="h-3 w-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2.5 6.2l2.4 2.4 4.6-5.2" stroke-linecap="round" stroke-linejoin="round" /></svg></span>
                  <button v-else-if="canCheckIn(a)" type="button" class="relative z-10 flex h-11 shrink-0 items-center rounded-[12px] px-2 text-[13.5px] text-ink-700 active:bg-surface-subtle" data-test="myday-checkin" @click="checkIn(a)">{{ t('Arrived', 'Ha llegado') }}</button>
                </li>
              </ul>
            </section>
          </div>
        </template>

        <!-- What the day still needs: who has not confirmed, the tasks -->
        <PractitionerNeedsConfirming
          v-if="context"
          ref="needsConfirming"
          plain
          class="pt-4"
          :clinic-id="null"
          :practitioner-id="context.teamMemberId"
          :time-zone="timeZone"
          :privacy-mode="privacy"
          @message="messagePatient"
        />

        <section v-if="!loading && tasks.length" class="pt-4" data-test="myday-tasks">
          <button type="button" class="flex min-h-11 w-full items-baseline gap-2 border-b border-line pb-2.5 text-left" :aria-expanded="showTasks" data-test="myday-tasks-toggle" @click="showTasks = !showTasks">
            <h3 class="text-[14px] font-semibold text-ink-900">{{ t('Tasks', 'Tareas') }}</h3>
            <span class="text-[13px] tabular-nums text-ink-muted2">{{ openTasks }}</span>
            <svg class="ml-auto h-3 w-3 shrink-0 self-center text-ink-muted transition-transform" :class="showTasks ? 'rotate-180' : ''" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M2 4l3 3 3-3" /></svg>
          </button>
          <ul v-if="showTasks">
            <li v-for="task in tasks" :key="task.id" class="flex items-start gap-1 border-b border-line-row py-1" data-test="myday-task">
              <button
                v-if="!task.own_patient_claim || task.done_at"
                type="button"
                :disabled="task.own_patient_claim"
                class="-ml-3 flex h-11 w-11 shrink-0 items-center justify-center"
                :title="task.done_at ? t('Mark as not done', 'Marcar como pendiente') : t('Mark as done', 'Marcar como hecha')"
                :aria-label="task.done_at ? t('Mark as not done', 'Marcar como pendiente') : t('Mark as done', 'Marcar como hecha')"
                @click="toggleTask(task)"
              >
                <span class="flex h-[18px] w-[18px] items-center justify-center rounded-full" :class="task.done_at ? 'bg-surface-subtle2 text-ink-900' : 'border-[1.5px] border-line-control'">
                  <svg v-if="task.done_at" class="h-2.5 w-2.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2.5 6.2l2.4 2.4 4.6-5.2" stroke-linecap="round" stroke-linejoin="round" /></svg>
                </span>
              </button>
              <div class="min-w-0 flex-1 py-2.5">
                <p class="text-[15px]" :class="task.done_at ? 'text-ink-faint line-through' : 'text-ink-900'">{{ task.title }}</p>
                <p class="mt-0.5 text-[13px] text-ink-muted2">
                  <NuxtLink v-if="task.patient_id && task.patients" :to="`/patients/${task.patient_id}`" class="text-ink-700 underline decoration-line-control underline-offset-[3px]">{{ shown(fullNameOf(task.patients)) }}</NuxtLink>
                  <span v-if="task.automation_rules"> · {{ t('Automation', 'Automatización') }} «{{ task.automation_rules.name }}»</span>
                </p>
                <PatientsOwnClaimActions v-if="task.own_patient_claim && task.patient_id && !task.done_at" class="mt-2" size="md" :patient-id="task.patient_id" @decided="task.done_at = new Date().toISOString()" />
              </div>
            </li>
          </ul>
        </section>

        <!-- The rest, quietly: each opens its own screen -->
        <section v-if="!loading" class="pt-4" :aria-label="t('Also today', 'También hoy')" data-test="myday-also">
          <h3 class="border-b border-line pb-2.5 text-[14px] font-semibold text-ink-900">{{ t('Also today', 'También hoy') }}</h3>
          <template v-if="seenNoNext.length">
            <button type="button" :class="quietRow" :aria-expanded="showNoNext" data-test="myday-no-next" @click="showNoNext = !showNoNext">
              <span class="min-w-0 flex-1">{{ t('Seen today, no next visit', 'Vistos hoy, sin próxima cita') }}</span>
              <span class="tabular-nums text-ink-muted">{{ seenNoNext.length }}</span>
              <svg class="h-3 w-3 shrink-0 text-ink-muted transition-transform" :class="showNoNext ? 'rotate-180' : ''" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M2 4l3 3 3-3" /></svg>
            </button>
            <template v-if="showNoNext">
              <p v-if="ownDiaryOnly" class="pt-2 text-[12.5px] text-ink-muted">{{ t('Your role sees only bookings with you.', 'Tu rol solo ve las citas contigo.') }}</p>
              <div v-for="a in seenNoNext" :key="a.patient_id" class="flex min-h-12 items-center gap-3 border-b border-line-row pl-2">
                <span class="min-w-0 flex-1 truncate text-[14px] text-ink-900">{{ shown(patientName(a)) }} <span class="text-ink-muted">· {{ clinicTime(a.starts_at) }}</span></span>
                <NuxtLink :to="`/patients/${a.patient_id}?book=1`" class="flex h-11 shrink-0 items-center rounded-[12px] px-2.5 text-[14px] text-ink-700 underline decoration-line-control underline-offset-[3px]" data-test="myday-book">{{ t('Book', 'Reservar') }}</NuxtLink>
              </div>
            </template>
          </template>
          <div :class="quietRow" data-test="myday-birthdays">
            <span class="shrink-0">{{ t('Birthdays', 'Cumpleaños') }}</span>
            <span class="min-w-0 flex-1 truncate text-right text-[14px] text-ink-muted">{{ birthdayNames || t('None today', 'Ninguno hoy') }}</span>
          </div>
          <NuxtLink v-if="seesRecalls" to="/recalls" :class="quietRow" data-cy="myday-recalls-open">
            <span class="min-w-0 flex-1">{{ t('Recalls due', 'Recuperaciones pendientes') }}</span>
            <span class="tabular-nums text-ink-muted" data-test="myday-recalls">{{ recallsDue ?? '—' }}</span>
            <AppChevron dir="right" :size="14" class="shrink-0 text-ink-muted" />
          </NuxtLink>
          <NuxtLink v-if="seesRecalls" to="/plan-alerts" :class="quietRow" data-cy="myday-plans-open">
            <span class="min-w-0 flex-1">{{ t('Plans behind schedule', 'Planes con retraso') }}</span>
            <span class="tabular-nums text-ink-muted" data-test="myday-plans">{{ plansBehind ?? '—' }}</span>
            <AppChevron dir="right" :size="14" class="shrink-0 text-ink-muted" />
          </NuxtLink>
          <NuxtLink v-if="seesRecalls" to="/waitlist" :class="quietRow" data-cy="myday-waitlist-open">
            <span class="min-w-0 flex-1">{{ t('Waitlist', 'Lista de espera') }}<span v-if="waitlistSelfToday > 0" class="text-[13px] text-ink-muted" data-test="myday-waitlist-self"> · {{ t(`+${waitlistSelfToday} today`, `+${waitlistSelfToday} hoy`) }}</span></span>
            <span class="tabular-nums text-ink-muted" data-test="myday-waitlist">{{ waitlistActive ?? '—' }}</span>
            <AppChevron dir="right" :size="14" class="shrink-0 text-ink-muted" />
          </NuxtLink>
          <PractitionerLowStock v-if="context?.isOwner" class="pt-4" />
        </section>
      </div>
    </div>

    <VisitCheckoutSheet
      v-if="windowFor"
      :key="windowFor.id"
      :appointment="windowFor"
      :practitioner-name="windowFor.practitioner_id ? (context?.fullName ?? null) : null"
      :pending-forms="formsOf(windowFor)"
      @changed="load({ silent: true })"
      @done="onWindowDone"
      @close="windowFor = null; load({ silent: true })"
    />
  </div>
</template>
