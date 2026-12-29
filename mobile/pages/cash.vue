<script setup lang="ts">
// Caja: today's cash shift at the front desk -- the web's CashShiftModal
// (components/CashShiftModal.vue), with its reads and writes, gated as the web
// gates it (payments_allocate). What was charged and collected this shift by
// method, money that settled something without coming in, finished visits
// still unprocessed, today's cash (cash payments + cash in - cash out, no
// opening float), cash in/out movements, and closing the shift with a note.
//
// The close follows the clinic's rules (calendar gear > De la clínica):
// refused while a visit of the day is unprocessed, and asking for the cash
// counted when the clinic counts it -- the same rules and the same helpers as
// the web (utils/cashClose).
//
// The shift is a daily boundary, as on the web: one left open from an
// earlier day closes itself at the rollover, and if none is open, one opens
// stamped at the start of today. "Today" is the clinic's day here, in its
// time zone (the web uses the browser's).
//
// With ?day=YYYY-MM-DD (a day before today) it is that day's close, made late
// -- the web's useCashClose with a `day`: that day's rows only, nothing opened
// or rolled over, no cash in/out (a movement is stamped now and would land in
// today), and closing writes late_closed_at/late_closed_by with the count and
// the note (20261130181418_cash_shift_late_close.sql). A day nobody opened
// the cash on gets its shift inserted, already closed. Once closed, the same
// day or late, it only reads. Today's screen points at a recent day left
// unclosed (utils/calendarList listDayCloseState's rule).
import { formatMoney } from '../../utils/money'
import { cashDifferenceCents, expectedCashCents, parseCountedCents } from '../../utils/cashClose'
import { readCashShiftWindow, visitsForClose, type CashCloseVisit, type CashMovementRow } from '../../utils/cashShiftWindow'
import { completeVisit } from '../../utils/completeVisit'

definePageMeta({ layout: 'practitioner' })

const user = useSupabaseUser()
watch(user, (u) => { if (!u) navigateTo('/login') }, { immediate: true })

interface Shift { id: string; opened_at: string; opened_by: string | null; note: string | null; closed_at: string | null; late_closed_at: string | null; counted_cash_cents: number | null; expected_cash_cents: number | null }
const SHIFT_COLUMNS = 'id, opened_at, opened_by, note, closed_at, late_closed_at, counted_cash_cents, expected_cash_cents'

const supabase = useSupabaseClient()
const t = useT()
const router = useRouter()
const { context, loading: contextLoading, can } = usePractitionerContext()
const allowed = computed(() => can('payments_allocate'))
const tz = computed(() => context.value?.timeZone ?? DEFAULT_CLINIC_TIMEZONE)
// The clinic's close rules (calendar gear > De la clínica), and how each visit
// was paid -- read before load() below runs, on mount.
const { fetchVisitPayments } = useVisitPayments()
const clinicSettings = useCalendarClinicSettings(computed(() => context.value?.accountId ?? null))

const loading = ref(true)
const loadError = ref('')
const shift = ref<Shift | null>(null)
const invoicedCents = ref(0)
const paidByMethod = ref<{ method: string; cents: number }[]>([])
const settledWithoutMoney = ref<{ method: string; cents: number }[]>([])
const cashPaymentsCents = ref(0)
const movements = ref<CashMovementRow[]>([])
const unprocessed = ref<CashCloseVisit[]>([])
const unpaid = ref<CashCloseVisit[]>([])
// Paid on arrival and never finished: the close finishes them, as the web's does.
const closesWithShift = ref<CashCloseVisit[]>([])
// The patient asked to change them: waiting for a date, not in the way.
const awaitingNewDate = ref<CashCloseVisit[]>([])
// Who opened the shift, for the header (design E4), and the bono sessions
// drawn today: visits paid with no money coming in.
const openedByName = ref<string | null>(null)
const bonoSessions = ref<number | null>(0)

const { labelFor: methodLabel, ensureLoaded: ensureMethods } = usePaymentMethods()
onMounted(ensureMethods)
const todayKey = () => clinicDateOf(new Date(), tz.value)
const isToday = (iso: string) => clinicDateOf(new Date(iso), tz.value) === todayKey()
/** The calendar date before `key`, as YYYY-MM-DD. */
function dayBefore(key: string) {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10)
}
const dayStartIso = (key: string) => startOfLocalDate(key, tz.value).toISOString()
const dayEndIso = (key: string) => startOfLocalDate(nextDate(key), tz.value).toISOString()

/** The past day this close is for (?day=), or null for today's shift. */
const route = useRoute()
const pastKey = computed(() => {
  const q = route.query.day
  return typeof q === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(q) && q < todayKey() ? q : null
})
/** A past day already closed, the same day or afterwards: nothing left but to read it. */
const pastClosed = computed(() => {
  const s = shift.value
  if (!pastKey.value || !s) return null
  if (s.late_closed_at) return { at: s.late_closed_at, late: true }
  if (s.closed_at && new Date(s.closed_at) < new Date(dayEndIso(pastKey.value))) return { at: s.closed_at, late: false }
  return null
})

async function loadOpenShift() {
  const { data, error } = await supabase
    .from('cash_shifts')
    .select(SHIFT_COLUMNS)
    .eq('account_id', context.value!.accountId)
    .is('closed_at', null)
    .order('opened_at', { ascending: false })
    .order('id') // two screens opening the day at once leave two: always the same one
    .limit(1)
    .maybeSingle()
  if (error) throw error
  shift.value = data as Shift | null
}

// A past day: its last shift, open or not. None when nobody opened the cash
// that day.
async function loadDayShift(key: string) {
  const { data, error } = await supabase
    .from('cash_shifts')
    .select(SHIFT_COLUMNS)
    .eq('account_id', context.value!.accountId)
    .gte('opened_at', dayStartIso(key))
    .lt('opened_at', dayEndIso(key))
    .order('opened_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw error
  shift.value = data as Shift | null
}

async function ensureTodayShift() {
  const me = context.value!.teamMemberId
  if (shift.value && !isToday(shift.value.opened_at)) {
    await supabase
      .from('cash_shifts')
      // Ended, not closed: nobody counted it, so nobody is named as having
      // closed it. The day can still be closed late (?day=).
      .update({ closed_at: new Date().toISOString(), closed_by: null, note: shift.value.note ?? 'Auto-closed at day rollover' } as never)
      .eq('id', shift.value.id)
    shift.value = null
  }
  if (!shift.value) {
    // From the start of the clinic's today, so nothing taken before the
    // first look at this screen is missed.
    await supabase.from('cash_shifts').insert({ account_id: context.value!.accountId, opened_by: me, opened_at: startOfLocalDate(todayKey(), tz.value).toISOString() } as never)
    await loadOpenShift()
  }
}

let run = 0
async function load() {
  if (!context.value || !allowed.value) return
  const mine = ++run
  const past = pastKey.value
  loading.value = true
  loadError.value = ''
  try {
    if (past) {
      await loadDayShift(past)
    } else {
      await loadOpenShift()
      await ensureTodayShift()
    }
  } catch {
    loadError.value = past ? t('Could not load that day.', 'No se ha podido cargar ese día.') : t('Could not open today’s shift.', 'No se ha podido abrir el turno de hoy.')
    loading.value = false
    return
  }
  if (mine !== run || (!past && !shift.value)) {
    loading.value = false
    return
  }
  if (!past) void loadUnclosedDays(mine)
  const accountId = context.value.accountId
  // The window read: today's shift from its opening on; a past day, that
  // whole day and nothing after it.
  const openedAt = past ? dayStartIso(past) : shift.value!.opened_at
  const until = past ? dayEndIso(past) : '9999-12-31T00:00:00Z'
  const nowIso = new Date().toISOString()
  const endedBy = past && new Date(until) < new Date() ? until : nowIso
  const openedBy = shift.value?.opened_by ?? null
  const [read, opener] = await Promise.all([
    readCashShiftWindow(supabase, accountId, { openedAt, until, endedBy }),
    openedBy ? supabase.from('team_members').select('full_name').eq('id', openedBy).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ])
  if (mine !== run) return
  if (read.failed) {
    loadError.value = t('Could not load the shift.', 'No se ha podido cargar el turno.')
    loading.value = false
    return
  }
  invoicedCents.value = read.invoicedCents
  paidByMethod.value = read.paidByMethod
  settledWithoutMoney.value = read.settledWithoutMoney
  cashPaymentsCents.value = read.cashPaymentsCents
  movements.value = read.movements
  bonoSessions.value = read.bonoSessions
  openedByName.value = (opener.data as { full_name: string } | null)?.full_name ?? null

  let visitPayments: Awaited<ReturnType<typeof fetchVisitPayments>> = {}
  try {
    visitPayments = await fetchVisitPayments(read.visits.map((a) => a.id))
  } catch {
    // Unreadable: every ended visit shows as still to process -- better to
    // look again than to close over a forgotten one.
  }
  await clinicSettings.ensure()
  if (mine !== run) return
  const lists = visitsForClose(read.visits, visitPayments, t('Unknown patient', 'Paciente desconocido'))
  unprocessed.value = lists.unprocessed
  unpaid.value = lists.unpaid
  closesWithShift.value = lists.closesWithShift
  awaitingNewDate.value = lists.awaitingNewDate
  loading.value = false
}
// Kept on the same page instance between /cash and /cash?day=: a new day is a
// fresh screen, with nothing typed carried over.
watch(pastKey, () => {
  closed.value = false
  countedInput.value = ''
  closeNote.value = ''
  error.value = ''
  movementsOpen.value = false
  unclosedDays.value = []
})
watch([() => context.value?.accountId, allowed, pastKey], load, { immediate: true })

// -- Days left unclosed ------------------------------------------------------------
// The last seven days before today, each unclosed by listDayCloseState's rule:
// its last shift neither closed that same day nor closed late afterwards, or
// no shift at all on a day that had visits. Kept cheap: one read of the
// week's shifts, and a head count of visits only for the days with no shift.
// Never fatal: unreadable, the card just does not show.
const unclosedDays = ref<string[]>([])
async function loadUnclosedDays(mine: number) {
  if (!context.value) return
  const accountId = context.value.accountId
  const today = todayKey()
  const keys: string[] = []
  for (let k = dayBefore(today); keys.length < 7; k = dayBefore(k)) keys.push(k)
  const { data, error: e } = await supabase
    .from('cash_shifts')
    .select('opened_at, closed_at, late_closed_at')
    .eq('account_id', accountId)
    .gte('opened_at', dayStartIso(keys[keys.length - 1]!))
    .lt('opened_at', dayStartIso(today))
  if (e || mine !== run) return
  const byDay = new Map<string, { opened_at: string; closed_at: string | null; late_closed_at: string | null }[]>()
  for (const s of (data as { opened_at: string; closed_at: string | null; late_closed_at: string | null }[]) ?? []) {
    const k = clinicDateOf(new Date(s.opened_at), tz.value)
    ;(byDay.get(k) ?? byDay.set(k, []).get(k)!).push(s)
  }
  const quiet = keys.filter((k) => !byDay.has(k))
  const counts = await Promise.all(
    quiet.map((k) =>
      supabase
        .from('appointments')
        .select('id', { count: 'exact', head: true })
        .eq('account_id', accountId)
        .neq('status', 'cancelled')
        .is('deleted_at', null)
        .gte('starts_at', dayStartIso(k))
        .lt('starts_at', dayEndIso(k)),
    ),
  )
  if (mine !== run) return
  const hadVisits = new Set(quiet.filter((_, i) => !counts[i]!.error && (counts[i]!.count ?? 0) > 0))
  unclosedDays.value = keys.filter((k) => {
    const ofDay = byDay.get(k)
    if (!ofDay) return hadVisits.has(k)
    const sorted = [...ofDay].sort((a, b) => new Date(a.opened_at).getTime() - new Date(b.opened_at).getTime())
    const last = sorted[sorted.length - 1]!
    const closedSameDay = !!last.closed_at && clinicDateOf(new Date(last.closed_at), tz.value) === k
    return !closedSameDay && !ofDay.some((s) => s.late_closed_at)
  })
}
/** "miércoles 26", on the clinic's calendar. */
function dayLabel(key: string) {
  return startOfLocalDate(key, tz.value).toLocaleDateString(locale.value, { weekday: 'long', day: 'numeric', timeZone: tz.value })
}
function weekdayOf(key: string) {
  return startOfLocalDate(key, tz.value).toLocaleDateString(locale.value, { weekday: 'long', timeZone: tz.value })
}
function openDay(key: string) {
  navigateTo({ path: '/cash', query: { day: key } })
}

const movementsIn = computed(() => movements.value.filter((m) => m.type === 'cash_in').reduce((s, m) => s + m.amount_cents, 0))
const movementsOut = computed(() => movements.value.filter((m) => m.type === 'cash_out').reduce((s, m) => s + m.amount_cents, 0))
// Only today's cash: what came in by cash payments, put in and taken out. The
// change already in the drawer is neither asked for nor counted -- nobody
// knows reliably how much was there.
const expectedToday = computed(() => expectedCashCents(cashPaymentsCents.value, movementsIn.value, movementsOut.value))
const countCash = computed(() => clinicSettings.settings.value.countCash)
const blockedByUnprocessed = computed(() => clinicSettings.settings.value.requiresProcessed && unprocessed.value.length > 0)
const countedInput = ref('')
const countedCents = computed(() => parseCountedCents(countedInput.value))
const differenceCents = computed(() => cashDifferenceCents(countedCents.value, expectedToday.value))
// What the summary to share says: a closed day's own count, or the one typed.
const summary = computed(() => {
  if (loading.value || loadError.value || !(shift.value || pastKey.value || closed.value)) return null
  const s = pastClosed.value ? shift.value : null
  const difference = s ? (s.counted_cash_cents !== null && s.expected_cash_cents !== null ? s.counted_cash_cents - s.expected_cash_cents : null) : countCash.value ? differenceCents.value : null
  return { paidByMethod: paidByMethod.value, settledWithoutMoney: settledWithoutMoney.value, bonoSessions: bonoSessions.value, expectedCents: s?.expected_cash_cents ?? expectedToday.value, differenceCents: difference, unprocessed: unprocessed.value.length }
})
const totalCollected = computed(() => paidByMethod.value.reduce((s, m) => s + m.cents, 0))
const hhmm = (iso: string) => clockLabel(clinicTimeLabel(new Date(iso), tz.value))
const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
const headerTitle = computed(() => (pastKey.value ? `${t('Closing the cash', 'Cierre de caja')} · ${dayLabel(pastKey.value)}` : t('Closing the cash', 'Cierre de caja')))
/** "jue 09:10", for "Cerrado tarde · jue 09:10". */
function whenLabel(iso: string) {
  return `${new Date(iso).toLocaleDateString(locale.value, { weekday: 'short', timeZone: tz.value }).replace('.', '')} ${hhmm(iso)}`
}
const headerSub = computed(() => {
  if (!shift.value || pastKey.value) return undefined
  const d = new Date(shift.value.opened_at).toLocaleDateString(locale.value, { weekday: 'long', day: 'numeric', month: 'short', timeZone: tz.value }).replace('.', '')
  return [d.charAt(0).toUpperCase() + d.slice(1), t(`open ${hhmm(shift.value.opened_at)}`, `abierta ${hhmm(shift.value.opened_at)}`), openedByName.value].filter(Boolean).join(' · ')
})
// "Procesarlas ahora": today's unprocessed visits on the agenda, where each is
// processed from the list (design E2).
function processNow() {
  navigateTo({ path: '/calendar', query: { filter: 'unprocessed', w: String(Date.now()) } })
}
const movementsOpen = ref(false)

// -- Cash in / out ------------------------------------------------------------
const type = ref<'cash_in' | 'cash_out'>('cash_in')
const amount = ref('')
const note = ref('')
const saving = ref(false)
const error = ref('')
async function addMovement() {
  if (saving.value || !context.value) return
  error.value = ''
  // Today's drawer only: a movement is stamped now, so it would land in today.
  if (pastKey.value) return
  const cents = Math.round((parseFloat(String(amount.value).replace(',', '.')) || 0) * 100)
  if (cents <= 0) {
    error.value = t('Enter an amount.', 'Introduce un importe.')
    return
  }
  saving.value = true
  const { error: e } = await supabase.from('cash_movements').insert({
    account_id: context.value.accountId,
    clinic_id: context.value.clinicId,
    team_member_id: context.value.teamMemberId,
    type: type.value,
    amount_cents: cents,
    note: note.value.trim() || null,
  } as never)
  saving.value = false
  if (e) {
    error.value = e.message
    return
  }
  amount.value = ''
  note.value = ''
  load()
}

// -- Close ---------------------------------------------------------------------
// The visits paid on arrival and never finished: completed before the shift
// closes, as «Terminar» would have, so the day ends with nothing open -- the
// web's close does the same (useCashClose). A failure stops the close and says so.
const { fire } = useAutomations()
async function completePaidOpen(): Promise<boolean> {
  for (const v of closesWithShift.value) {
    const { completedNow, error: e } = await completeVisit(supabase, v.appointmentId)
    if (e) {
      error.value = e
      return false
    }
    if (completedNow) fire('appointment.completed', { patientId: v.patientId, appointmentId: v.appointmentId })
  }
  return true
}
const closeNote = ref('')
const closing = ref(false)
const closed = ref(false)
const CLOSED_BY_ANOTHER = () => t('Someone else has just closed this cash. Their count was kept.', 'Otra persona acaba de cerrar esta caja. Se ha guardado su recuento.')
async function closeShift() {
  if (pastKey.value) return closeDayLate(pastKey.value)
  if (!shift.value || !context.value || closing.value) return
  if (blockedByUnprocessed.value) return
  if (countCash.value && countedCents.value === null) {
    error.value = t('Type the cash you counted first.', 'Escribe primero el efectivo que has contado.')
    return
  }
  closing.value = true
  error.value = ''
  // Read again first, as on the web (useCashClose.closeShift): a colleague may
  // have closed this cash, or taken a payment, since the screen opened.
  const closingId = shift.value.id
  const expectedShown = expectedToday.value
  await load()
  const changed = loadError.value ? loadError.value : (shift.value as Shift | null)?.id !== closingId ? CLOSED_BY_ANOTHER() : countCash.value && expectedToday.value !== expectedShown ? t('Cash came in or went out while you were counting. Check the expected amount and close again.', 'Ha entrado o salido efectivo mientras contabas. Revisa lo esperado y vuelve a cerrar.') : ''
  if (changed || blockedByUnprocessed.value || !(await completePaidOpen())) {
    if (changed) error.value = changed
    closing.value = false
    return
  }
  const { data: closedRows, error: e } = await supabase
    .from('cash_shifts')
    .update({
      closed_at: new Date().toISOString(),
      closed_by: context.value.teamMemberId,
      note: closeNote.value.trim() || null,
      ...(countCash.value ? { counted_cash_cents: countedCents.value, expected_cash_cents: expectedToday.value } : {}),
    } as never)
    .eq('id', closingId)
    .is('closed_at', null)
    .select('id')
  closing.value = false
  if (e || !closedRows?.length) {
    error.value = e?.message ?? CLOSED_BY_ANOTHER()
    return
  }
  closed.value = true
  shift.value = null
}

// A past day, closed now: the same refusals as a close on the day, then the
// count and note on that day's shift -- or on a shift inserted for it, when
// nobody opened the cash that day. Read again afterwards, so the screen turns
// to "Cerrado tarde".
async function closeDayLate(key: string) {
  if (!context.value || closing.value || pastClosed.value) return
  error.value = ''
  if (blockedByUnprocessed.value) return
  if (countCash.value && countedCents.value === null) {
    error.value = t('Type the cash you counted first.', 'Escribe primero el efectivo que has contado.')
    return
  }
  closing.value = true
  if (!(await completePaidOpen())) {
    closing.value = false
    return
  }
  const me = context.value.teamMemberId
  const now = new Date().toISOString()
  const values = {
    late_closed_at: now,
    late_closed_by: me,
    note: closeNote.value.trim() || null,
    ...(countCash.value ? { counted_cash_cents: countedCents.value, expected_cash_cents: expectedToday.value } : {}),
  }
  const s = shift.value
  // A shift still open from that day (nobody has opened the cash since) is
  // ended now too, so today's can open.
  const { data: lateRows, error: e } = s
    ? await supabase.from('cash_shifts').update({ ...values, ...(s.closed_at ? {} : { closed_at: now, closed_by: me }) } as never).eq('id', s.id).is('late_closed_at', null).select('id')
    : await supabase.from('cash_shifts').insert({ account_id: context.value.accountId, opened_by: me, opened_at: dayStartIso(key), closed_at: now, closed_by: me, ...values } as never).select('id')
  closing.value = false
  if (e || !lateRows?.length) {
    error.value = e?.message ?? CLOSED_BY_ANOTHER()
    return
  }
  closeNote.value = ''
  countedInput.value = ''
  await load()
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col bg-surface-page" data-cy="cash">
    <AppPageHeader :title="headerTitle" :sub="closed ? undefined : headerSub" back @back="router.back()">
      <CashTools v-if="allowed && !contextLoading" :day="pastKey ?? todayKey()" :summary="summary" :sub="context?.accountName" :note="(pastClosed ? shift?.note : closeNote) ?? undefined" @open-day="openDay" />
    </AppPageHeader>

    <p v-if="!contextLoading && !allowed" class="m-4 rounded-card border border-line bg-surface px-3.5 py-3 text-[13.5px] text-ink-muted">{{ t('Your role does not take payments.', 'Tu rol no registra cobros.') }}</p>
    <template v-else>
      <div class="min-h-0 flex-1 overflow-y-auto px-3 py-3 md:px-5">
        <div class="mx-auto flex max-w-[640px] flex-col gap-3">
          <AppSkeletonList v-if="contextLoading || loading" :rows="4" />
          <p v-else-if="loadError" class="rounded-card border border-danger-border bg-danger-bg px-3.5 py-3 text-[13.5px] text-danger-text">
            {{ loadError }} <button type="button" class="ml-1 min-h-11 font-normal underline" @click="load">{{ t('Try again', 'Reintentar') }}</button>
          </p>
          <div v-else-if="closed" class="mt-8 flex flex-col items-center px-6 text-center" data-cy="cash-closed">
            <p class="text-[16px] font-semibold text-ink-900">{{ t('Cash closed.', 'Caja cerrada.') }}</p>
            <p class="mt-1 text-[13px] text-ink-muted">{{ t('A new shift opens itself the next time anyone looks.', 'Se abre un turno nuevo la próxima vez que alguien entre.') }}</p>
          </div>
          <template v-else-if="shift || pastKey">
            <!-- A past day: whether it was closed, and how -->
            <div v-if="pastKey" class="flex flex-col gap-1.5 px-1" data-cy="cash-past-state">
              <span
                class="self-start rounded-pill border px-2.5 py-0.5 text-[12px] font-normal"
                :class="pastClosed ? 'border-success-border bg-success-bg text-success-text' : 'border-warning-border bg-warning-bg text-warning-text'"
                :data-cy="pastClosed ? 'cash-past-closed' : 'cash-past-unclosed'"
              >
                {{ pastClosed ? (pastClosed.late ? `${t('Closed late', 'Cerrado tarde')} · ${whenLabel(pastClosed.at)}` : `${t('Closed', 'Cerrado')} ${hhmm(pastClosed.at)}`) : t('Not closed', 'Sin cerrar') }}
              </span>
              <p v-if="!pastClosed" class="text-[13px] text-ink-muted">
                {{ shift ? t('Nobody closed it that day. Close it now with its count.', 'Nadie lo cerró ese día. Ciérralo ahora con su recuento.') : t('Nobody opened the cash that day. Close it now with its count.', 'Nadie abrió la caja ese día. Ciérralo ahora con su recuento.') }}
              </p>
              <p v-else-if="shift?.note" class="text-[13px] text-ink-muted">{{ shift.note }}</p>
            </div>

            <!-- Today's: a recent day nobody closed, to close now -->
            <section v-else-if="unclosedDays.length" class="flex items-center gap-3 rounded-card border border-warning-border bg-warning-bg px-3.5 py-2.5" data-cy="cash-unclosed-day">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" class="shrink-0 text-warning-text" aria-hidden="true"><path d="M8 2l6.2 11H1.8z" stroke-linejoin="round" /><path d="M8 6.5v3M8 11.5v.1" stroke-linecap="round" /></svg>
              <div class="min-w-0 flex-1">
                <p class="text-[14px] font-semibold text-warning-text">{{ t(`${dayLabel(unclosedDays[0]!)} was not closed`, `El ${dayLabel(unclosedDays[0]!)} quedó sin cerrar`) }}</p>
                <p v-if="unclosedDays.length > 1" class="text-[12.5px] text-warning-text">{{ unclosedDays.length === 2 ? t('and 1 more day', 'y 1 día más') : t(`and ${unclosedDays.length - 1} more days`, `y ${unclosedDays.length - 1} días más`) }}</p>
              </div>
              <button type="button" class="flex h-11 shrink-0 items-center" data-cy="cash-unclosed-open" @click="openDay(unclosedDays[0]!)">
                <span class="flex h-9 items-center rounded-ctl border border-line-control bg-surface px-3 text-[13px] font-normal text-ink-900">{{ t('Close it', 'Cerrarlo') }}</span>
              </button>
            </section>

            <!-- What still holds the close: first, with the way to clear it -->
            <section v-if="unprocessed.length" class="flex flex-col gap-2 rounded-card border border-warning-border bg-warning-bg px-3.5 py-3" data-cy="cash-unprocessed">
              <p class="flex items-center gap-2 text-[14px] font-normal text-warning-text">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" class="shrink-0" aria-hidden="true"><path d="M8 2l6.2 11H1.8z" stroke-linejoin="round" /><path d="M8 6.5v3M8 11.5v.1" stroke-linecap="round" /></svg>
                {{ unprocessed.length === 1 ? t('1 visit still to process', 'Falta 1 visita por procesar') : t(`${unprocessed.length} visits still to process`, `Faltan ${unprocessed.length} visitas por procesar`) }}
              </p>
              <div class="flex flex-wrap gap-1.5">
                <NuxtLink v-for="a in unprocessed.slice(0, 6)" :key="a.appointmentId" :to="`/calendar/${a.appointmentId}`" class="flex h-11 items-center">
                  <span class="flex h-[30px] items-center gap-1.5 rounded-ctl border border-line bg-surface px-3 text-[13px] font-normal text-ink-700">{{ a.patientName }} <span class="tabular-nums text-[12px] font-normal text-ink-muted">{{ hhmm(a.startsAt) }}</span></span>
                </NuxtLink>
                <span v-if="unprocessed.length > 6" class="flex h-11 items-center px-1 text-[13px] font-normal text-warning-text">{{ t(`and ${unprocessed.length - 6} more`, `y ${unprocessed.length - 6} más`) }}</span>
              </div>
              <p v-if="!blockedByUnprocessed && !pastClosed" class="text-[12.5px] text-warning-text">{{ t('The clinic lets the cash close with them left.', 'La clínica deja cerrar la caja con ellas pendientes.') }}</p>
              <!-- The agenda's filter is today's: a past day's visits open from their chips -->
              <button v-if="!pastKey" type="button" class="flex h-11 items-center self-start" data-cy="cash-process-now" @click="processNow">
                <span class="flex h-9 items-center rounded-ctl border border-line-control bg-surface px-3 text-[13px] font-normal text-ink-900">{{ t('Process them now', 'Procesarlas ahora') }}</span>
              </button>
            </section>

            <!-- Cobrado hoy -->
            <section data-cy="cash-totals">
              <p class="px-1 pb-2 text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ pastKey ? t('Taken that day', 'Cobrado ese día') : t('Taken today', 'Cobrado hoy') }}</p>
              <div class="rounded-card border border-line bg-surface">
                <div v-for="m in paidByMethod" :key="m.method" class="flex min-h-11 items-center gap-3 border-b border-line-row px-3.5 last:border-b-0">
                  <span class="flex-1 text-[14px] font-normal text-ink-900">{{ methodLabel(m.method) }}</span>
                  <span class="tabular-nums text-[14px] text-ink-900">{{ formatMoney(m.cents) }}</span>
                </div>
                <div v-if="!paidByMethod.length" class="flex min-h-11 items-center border-b border-line-row px-3.5 text-[13.5px] text-ink-muted last:border-b-0">{{ pastKey ? t('Nothing was taken that day.', 'Ese día no se cobró nada.') : t('Nothing taken yet.', 'Aún no se ha cobrado nada.') }}</div>
                <div v-if="bonoSessions" class="flex min-h-11 items-center gap-3 border-b border-line-row px-3.5 last:border-b-0" data-cy="cash-bono-sessions">
                  <span class="flex-1 text-[14px] text-ink-muted">{{ t('Bono sessions', 'Sesiones de bono') }}</span>
                  <span class="tabular-nums text-[14px] text-ink-900">{{ t(`${bonoSessions} · no money`, `${bonoSessions} · sin dinero`) }}</span>
                </div>
                <div v-for="m in settledWithoutMoney" :key="m.method" class="flex min-h-11 items-center gap-3 border-b border-line-row px-3.5 last:border-b-0">
                  <span class="flex-1 text-[13.5px] text-ink-muted">{{ methodLabel(m.method) }} · {{ t('no money in', 'sin entrada de dinero') }}</span>
                  <span class="tabular-nums text-[13.5px] text-ink-muted">{{ formatMoney(m.cents) }}</span>
                </div>
              </div>
              <p class="px-1 pt-1.5 text-[12px] text-ink-faint" data-cy="cash-collected">{{ t(`Total taken ${formatMoney(totalCollected)} · charged ${formatMoney(invoicedCents)}`, `Total cobrado ${formatMoney(totalCollected)} · cargado ${formatMoney(invoicedCents)}`) }}</p>
            </section>

            <p v-if="closesWithShift.length && !pastClosed" class="px-1 text-[13px] text-ink-muted" data-cy="cash-closes-paid-open">
              {{ closesWithShift.length === 1 ? t('1 visit paid on arrival was not finished: closing the shift finishes it.', '1 visita cobrada al llegar no se ha terminado: al cerrar el turno se termina.') : t(`${closesWithShift.length} visits paid on arrival were not finished: closing the shift finishes them.`, `${closesWithShift.length} visitas cobradas al llegar no se han terminado: al cerrar el turno se terminan.`) }}
            </p>
            <CashAwaitingDate :count="awaitingNewDate.length" class="px-1 text-[13px] text-ink-muted" data-cy="cash-awaiting-date" />
            <section v-if="unpaid.length" class="rounded-card border border-line bg-surface px-3.5 py-3" data-cy="cash-unpaid">
              <p class="text-[13px] font-normal text-ink-700">{{ unpaid.length === 1 ? t('1 visit charged and not paid yet (does not stop the close):', '1 visita cobrada y sin pagar todavía (no impide cerrar):') : t(`${unpaid.length} visits charged and not paid yet (do not stop the close):`, `${unpaid.length} visitas cobradas y sin pagar todavía (no impiden cerrar):`) }}</p>
              <NuxtLink v-for="a in unpaid" :key="a.appointmentId" :to="`/calendar/${a.appointmentId}`" class="mt-1 flex min-h-11 items-center justify-between gap-2 text-[13.5px] text-ink-700">
                <span class="truncate">{{ hhmm(a.startsAt) }} · {{ a.patientName }}</span>
                <AppChevron :size="12" />
              </NuxtLink>
            </section>

            <!-- Efectivo de hoy: only what came in today, no float -->
            <section class="flex flex-col gap-2.5 rounded-card border border-line bg-surface px-3.5 py-3" data-cy="cash-drawer">
              <p class="text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ pastKey ? t("That day's cash", 'Efectivo de ese día') : t("Today's cash", 'Efectivo de hoy') }}</p>
              <div class="flex items-center gap-3 text-[14px] text-ink-900"><span class="flex-1">{{ t('Taken in cash', 'Cobrado en efectivo') }}</span><span class="tabular-nums">{{ formatMoney(cashPaymentsCents) }}</span></div>
              <div v-if="movementsIn" class="flex items-center gap-3 text-[14px] text-ink-muted"><span class="flex-1">{{ t('Put in', 'Entradas') }}</span><span class="tabular-nums">{{ formatMoney(movementsIn) }}</span></div>
              <div v-if="movementsOut" class="flex items-center gap-3 text-[14px] text-ink-muted"><span class="flex-1">{{ t('Taken out', 'Salidas') }}</span><span class="tabular-nums">-{{ formatMoney(movementsOut) }}</span></div>
              <div v-if="movementsIn || movementsOut || !countCash || pastClosed" class="flex items-center gap-3 text-[14px] font-normal text-ink-900"><span class="flex-1">{{ t('Should be there', 'Debería haber') }}</span><span class="tabular-nums" data-cy="cash-expected">{{ formatMoney(expectedToday) }}</span></div>
              <template v-if="countCash && !pastClosed">
                <label class="flex items-center gap-3 text-[14px] font-normal text-ink-900">
                  <span class="flex-1">{{ t('What you counted', 'Lo que has contado') }}</span>
                  <input v-model="countedInput" type="text" inputmode="decimal" placeholder="0,00" class="h-11 w-28 rounded-ctl border border-line-control bg-surface px-2.5 text-right tabular-nums text-[14px] text-ink-900 focus:border-brand focus:outline-none" data-cy="cash-counted" />
                </label>
                <div class="h-px bg-line-row" />
                <div v-if="differenceCents !== null" class="flex items-center gap-3 text-[14px] font-normal" :class="differenceCents === 0 ? 'text-success-text' : 'text-danger-text'" data-cy="cash-difference">
                  <span class="flex-1">{{ differenceCents === 0 ? t('It adds up', 'Cuadra') : differenceCents < 0 ? t('Missing', 'Faltan') : t('Over', 'Sobran') }}</span>
                  <span class="tabular-nums">{{ formatMoney(Math.abs(differenceCents)) }}</span>
                </div>
                <p class="text-[12px] leading-snug text-ink-muted">{{ pastKey ? t('Only what came in that day, not the change that was already in the drawer. Shown because the clinic has “Count the cash when closing” on.', 'Solo lo que entró ese día, sin el cambio que ya estaba en el cajón. Sale si la clínica tiene encendido «Cuadrar el efectivo al cerrar».') : t('Only what came in today, not the change that was already in the drawer. Shown because the clinic has “Count the cash when closing” on.', 'Solo lo que ha entrado hoy, sin el cambio que ya estaba en el cajón. Sale si la clínica tiene encendido «Cuadrar el efectivo al cerrar».') }}</p>
              </template>

              <!-- Money put in or taken out of the drawer: today's only -->
              <button v-if="!pastKey" type="button" class="flex min-h-11 items-center gap-1.5 self-start text-[13px] font-normal text-brand-text" :aria-expanded="movementsOpen" data-cy="cash-movements-toggle" @click="movementsOpen = !movementsOpen">
                {{ t('Cash put in or taken out', 'Entrada o salida de efectivo') }} <AppChevron :dir="movementsOpen ? 'up' : 'down'" :size="13" />
              </button>
              <form v-if="movementsOpen && !pastKey" class="flex flex-col gap-2" @submit.prevent="addMovement">
                <div v-glide role="tablist" class="grid grid-cols-2 gap-1 rounded-ctl bg-chip-bg p-[3px]">
                  <button v-for="k in (['cash_in', 'cash_out'] as const)" :key="k" type="button" role="tab" :aria-selected="type === k" class="h-10 rounded-ctlSm text-[13px] font-normal" :class="type === k ? 'bg-surface text-ink-900 shadow-card' : 'text-ink-muted'" :data-cy="`cash-type-${k}`" @click="type = k">
                    {{ k === 'cash_in' ? t('Cash in', 'Entrada') : t('Cash out', 'Salida') }}
                  </button>
                </div>
                <div class="flex gap-2">
                  <input v-model="amount" type="text" inputmode="decimal" :placeholder="withCurrencySymbol(t('Amount €', 'Importe €'))" class="h-11 w-28 rounded-ctl border border-line-control bg-surface px-3 text-[15px] text-ink-900 focus:border-brand focus:outline-none" data-cy="cash-amount" />
                  <input v-model="note" type="text" :placeholder="t('Note, e.g. bank drop', 'Nota, p. ej. ingreso en banco')" class="h-11 min-w-0 flex-1 rounded-ctl border border-line-control bg-surface px-3 text-[15px] text-ink-900 focus:border-brand focus:outline-none" data-cy="cash-note" />
                </div>
                <AppButton variant="primary" type="submit" :disabled="saving" data-cy="cash-add">{{ saving ? t('Saving…', 'Guardando…') : t('Add', 'Añadir') }}</AppButton>
              </form>
              <ul v-if="movements.length" class="space-y-1 border-t border-line-row pt-2" data-cy="cash-movements">
                <li v-for="m in movements" :key="m.id" class="flex justify-between gap-3 text-[12.5px] text-ink-muted">
                  <span class="min-w-0 truncate">{{ hhmm(m.created_at) }} · {{ m.type === 'cash_in' ? t('In', 'Entrada') : t('Out', 'Salida') }}<template v-if="m.note"> · {{ m.note }}</template></span>
                  <span class="shrink-0 tabular-nums">{{ m.type === 'cash_out' ? '-' : '' }}{{ formatMoney(m.amount_cents) }}</span>
                </li>
              </ul>
            </section>

            <label v-if="!pastClosed" class="flex flex-col gap-1.5">
              <span class="px-1 text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ t('Note', 'Nota') }}</span>
              <textarea v-model="closeNote" rows="2" :placeholder="t('Optional', 'Opcional')" class="resize-none rounded-ctl border border-line-control bg-surface px-3 py-2.5 text-[14px] text-ink-900 focus:border-brand focus:outline-none" data-cy="cash-close-note" />
            </label>
            <p v-if="error" role="alert" class="px-1 text-[13px] text-danger-text">{{ error }}</p>
          </template>
        </div>
      </div>
      <!-- The one button, at the foot -->
      <div v-if="(shift || pastKey) && !pastClosed && !closed && !loading && !loadError" class="shrink-0 border-t border-line bg-surface px-3 pt-2.5" style="padding-bottom: max(env(safe-area-inset-bottom), 0.75rem)">
        <button
          type="button"
          class="flex h-[54px] w-full items-center justify-center gap-2 rounded-ctl text-[15px] font-normal disabled:cursor-not-allowed"
          :class="blockedByUnprocessed ? 'bg-surface-subtle text-ink-muted' : 'bg-brand text-brand-on'"
          :disabled="closing || blockedByUnprocessed"
          data-cy="cash-close"
          @click="closeShift"
        >
          <svg v-if="blockedByUnprocessed" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
          <template v-if="closing">{{ t('Closing…', 'Cerrando…') }}</template>
          <template v-else-if="pastKey">{{ blockedByUnprocessed ? t(`Close ${weekdayOf(pastKey)} · ${unprocessed.length} left`, `Cerrar el ${weekdayOf(pastKey)} · faltan ${unprocessed.length}`) : t(`Close ${weekdayOf(pastKey)}`, `Cerrar el ${weekdayOf(pastKey)}`) }}</template>
          <template v-else>{{ blockedByUnprocessed ? t(`Close the cash · ${unprocessed.length} left`, `Cerrar caja · faltan ${unprocessed.length}`) : t('Close the cash', 'Cerrar caja') }}</template>
        </button>
      </div>
    </template>
  </div>
</template>
