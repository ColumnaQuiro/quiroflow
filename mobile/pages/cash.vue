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
import { formatEur } from '../../utils/billing'
import { isReceipt } from '../../utils/paymentReceipts'
import { cashDifferenceCents, expectedCashCents, parseCountedCents, unpaidForClose, unprocessedForClose } from '../../utils/cashClose'

definePageMeta({ layout: 'practitioner' })

const user = useSupabaseUser()
watch(user, (u) => { if (!u) navigateTo('/login') }, { immediate: true })

interface Shift { id: string; opened_at: string; opened_by: string | null; note: string | null }
interface Movement { id: string; type: 'cash_in' | 'cash_out'; amount_cents: number; note: string | null; created_at: string }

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
const movements = ref<Movement[]>([])
const unprocessed = ref<{ appointmentId: string; patientId: string; name: string; startsAt: string }[]>([])
const unpaid = ref<{ appointmentId: string; patientId: string; name: string; startsAt: string }[]>([])
// Who opened the shift, for the header (design E4), and the bono sessions
// drawn today: visits paid with no money coming in.
const openedByName = ref<string | null>(null)
const bonoSessions = ref(0)

const METHOD_LABEL = computed<Record<string, string>>(() => ({
  card: t('Card', 'Tarjeta'),
  cash: t('Cash', 'Efectivo'),
  transfer: t('Transfer', 'Transferencia'),
  bizum: 'Bizum',
  other: t('Other', 'Otro'),
  credit: t('Credit on account', 'Crédito en cuenta'),
  write_off: t('Write-off', 'Baja contable'),
}))

const todayKey = () => clinicDateOf(new Date(), tz.value)
const isToday = (iso: string) => clinicDateOf(new Date(iso), tz.value) === todayKey()

async function loadOpenShift() {
  const { data, error } = await supabase
    .from('cash_shifts')
    .select('id, opened_at, opened_by, note')
    .eq('account_id', context.value!.accountId)
    .is('closed_at', null)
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
      .update({ closed_at: new Date().toISOString(), closed_by: me, note: shift.value.note ?? 'Auto-closed at day rollover' } as never)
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
  loading.value = true
  loadError.value = ''
  try {
    await loadOpenShift()
    await ensureTodayShift()
  } catch {
    loadError.value = t('Could not open today’s shift.', 'No se ha podido abrir el turno de hoy.')
    loading.value = false
    return
  }
  if (mine !== run || !shift.value) {
    loading.value = false
    return
  }
  const accountId = context.value.accountId
  const openedAt = shift.value.opened_at
  const [inv, pays, appts, moves, sessions, opener] = await Promise.all([
    // A void receipt charges nobody anything.
    supabase.from('invoices').select('total_cents').eq('account_id', accountId).neq('status', 'void').gte('created_at', openedAt),
    supabase.from('payments').select('amount_cents, method').eq('account_id', accountId).gte('paid_at', openedAt),
    // Every visit of the shift that has ended: one nobody touched is the
    // likeliest to be forgotten (utils/cashClose).
    supabase
      .from('appointments')
      .select('id, starts_at, ends_at, status, class_session_id, deleted_at, patient_id, patients(first_name, last_name)')
      .eq('account_id', accountId)
      .in('status', ['booked', 'completed'])
      .is('deleted_at', null)
      .gte('starts_at', openedAt)
      .lte('ends_at', new Date().toISOString()),
    supabase.from('cash_movements').select('id, type, amount_cents, note, created_at').eq('account_id', accountId).gte('created_at', openedAt).order('created_at', { ascending: false }),
    supabase.from('package_sessions').select('id', { count: 'exact', head: true }).eq('account_id', accountId).gte('used_at', openedAt),
    shift.value.opened_by ? supabase.from('team_members').select('full_name').eq('id', shift.value.opened_by).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ])
  if (mine !== run) return
  if (inv.error || pays.error || appts.error || moves.error) {
    loadError.value = t('Could not load the shift.', 'No se ha podido cargar el turno.')
    loading.value = false
    return
  }
  invoicedCents.value = ((inv.data as { total_cents: number }[]) ?? []).reduce((s, i) => s + i.total_cents, 0)
  // Collected is money that came in (utils/paymentReceipts): credit spent
  // and debts written off settle receipts but are not takings.
  const totals = new Map<string, number>()
  for (const p of (pays.data as { amount_cents: number; method: string }[]) ?? []) totals.set(p.method, (totals.get(p.method) ?? 0) + p.amount_cents)
  const byMethod = [...totals.entries()].map(([method, cents]) => ({ method, cents })).sort((a, b) => b.cents - a.cents)
  paidByMethod.value = byMethod.filter((m) => isReceipt(m.method))
  settledWithoutMoney.value = byMethod.filter((m) => !isReceipt(m.method))
  cashPaymentsCents.value = totals.get('cash') ?? 0
  movements.value = (moves.data as Movement[]) ?? []
  bonoSessions.value = sessions.error ? 0 : (sessions.count ?? 0)
  openedByName.value = (opener.data as { full_name: string } | null)?.full_name ?? null

  // Still to process: ended, not a no-show, and not completed with its charge
  // recorded (a bono session or a receipt that stands) -- the calendar's rule.
  const ended = (appts.data as unknown as { id: string; starts_at: string; ends_at: string; status: string; class_session_id: string | null; deleted_at: string | null; patient_id: string; patients: { first_name: string; last_name: string | null } | null }[]) ?? []
  let visitPayments: Awaited<ReturnType<typeof fetchVisitPayments>> = {}
  try {
    visitPayments = await fetchVisitPayments(ended.map((a) => a.id))
  } catch {
    // Unreadable: every ended visit shows as still to process -- better to
    // look again than to close over a forgotten one.
  }
  await clinicSettings.ensure()
  if (mine !== run) return
  const pending = new Set(unprocessedForClose(ended, visitPayments))
  // Charged and still owed: listed, as the close always listed them, but
  // they do not hold it -- the money is the patient's balance now.
  const owed = new Set(unpaidForClose(ended, visitPayments))
  unpaid.value = ended
    .filter((a) => owed.has(a.id))
    .map((a) => ({ appointmentId: a.id, patientId: a.patient_id, name: a.patients ? `${a.patients.first_name} ${a.patients.last_name ?? ''}`.trim() : t('Unknown patient', 'Paciente desconocido'), startsAt: a.starts_at }))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
  unprocessed.value = ended
    .filter((a) => pending.has(a.id))
    .map((a) => ({ appointmentId: a.id, patientId: a.patient_id, name: a.patients ? `${a.patients.first_name} ${a.patients.last_name ?? ''}`.trim() : t('Unknown patient', 'Paciente desconocido'), startsAt: a.starts_at }))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
  loading.value = false
}
watch([() => context.value?.accountId, allowed], load, { immediate: true })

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
const totalCollected = computed(() => paidByMethod.value.reduce((s, m) => s + m.cents, 0))
const hhmm = (iso: string) => clinicTimeLabel(new Date(iso), tz.value)
const locale = computed(() => t('en-GB', 'es-ES'))
const headerSub = computed(() => {
  if (!shift.value) return undefined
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
const closeNote = ref('')
const closing = ref(false)
const closed = ref(false)
async function closeShift() {
  if (!shift.value || !context.value || closing.value) return
  if (blockedByUnprocessed.value) return
  if (countCash.value && countedCents.value === null) {
    error.value = t('Type the cash you counted first.', 'Escribe primero el efectivo que has contado.')
    return
  }
  closing.value = true
  const { error: e } = await supabase
    .from('cash_shifts')
    .update({
      closed_at: new Date().toISOString(),
      closed_by: context.value.teamMemberId,
      note: closeNote.value.trim() || null,
      ...(countCash.value ? { counted_cash_cents: countedCents.value, expected_cash_cents: expectedToday.value } : {}),
    } as never)
    .eq('id', shift.value.id)
  closing.value = false
  if (e) {
    error.value = e.message
    return
  }
  closeNote.value = ''
  closed.value = true
  shift.value = null
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col bg-surface-page" data-cy="cash">
    <AppPageHeader :title="t('Closing the cash', 'Cierre de caja')" :sub="closed ? undefined : headerSub" back @back="router.back()" />

    <p v-if="!contextLoading && !allowed" class="m-4 rounded-card border border-line bg-surface px-3.5 py-3 text-[13.5px] text-ink-muted">{{ t('Your role does not take payments.', 'Tu rol no registra cobros.') }}</p>
    <template v-else>
      <div class="min-h-0 flex-1 overflow-y-auto px-3 py-3 md:px-5">
        <div class="mx-auto flex max-w-[640px] flex-col gap-3">
          <AppSkeletonList v-if="contextLoading || loading" :rows="4" />
          <p v-else-if="loadError" class="rounded-card border border-danger-border bg-danger-bg px-3.5 py-3 text-[13.5px] text-danger-text">
            {{ loadError }} <button type="button" class="ml-1 min-h-11 font-semibold underline" @click="load">{{ t('Try again', 'Reintentar') }}</button>
          </p>
          <div v-else-if="closed" class="mt-8 flex flex-col items-center px-6 text-center" data-cy="cash-closed">
            <p class="text-[16px] font-semibold text-ink-900">{{ t('Cash closed.', 'Caja cerrada.') }}</p>
            <p class="mt-1 text-[13px] text-ink-muted">{{ t('A new shift opens itself the next time anyone looks.', 'Se abre un turno nuevo la próxima vez que alguien entre.') }}</p>
          </div>
          <template v-else-if="shift">
            <!-- What still holds the close: first, with the way to clear it -->
            <section v-if="unprocessed.length" class="flex flex-col gap-2 rounded-card border border-warning-border bg-warning-bg px-3.5 py-3" data-cy="cash-unprocessed">
              <p class="flex items-center gap-2 text-[14px] font-semibold text-warning-text">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" class="shrink-0" aria-hidden="true"><path d="M8 2l6.2 11H1.8z" stroke-linejoin="round" /><path d="M8 6.5v3M8 11.5v.1" stroke-linecap="round" /></svg>
                {{ unprocessed.length === 1 ? t('1 visit still to process', 'Falta 1 visita por procesar') : t(`${unprocessed.length} visits still to process`, `Faltan ${unprocessed.length} visitas por procesar`) }}
              </p>
              <div class="flex flex-wrap gap-1.5">
                <NuxtLink v-for="a in unprocessed.slice(0, 6)" :key="a.appointmentId" :to="`/calendar/${a.appointmentId}`" class="flex h-11 items-center">
                  <span class="flex h-[30px] items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-[13px] font-semibold text-ink-700">{{ a.name }} <span class="font-mono text-[12px] font-normal text-ink-muted">{{ hhmm(a.startsAt) }}</span></span>
                </NuxtLink>
                <span v-if="unprocessed.length > 6" class="flex h-11 items-center px-1 text-[13px] font-semibold text-warning-text">{{ t(`and ${unprocessed.length - 6} more`, `y ${unprocessed.length - 6} más`) }}</span>
              </div>
              <p v-if="!blockedByUnprocessed" class="text-[12.5px] text-warning-text">{{ t('The clinic lets the cash close with them left.', 'La clínica deja cerrar la caja con ellas pendientes.') }}</p>
              <button type="button" class="flex h-11 items-center self-start" data-cy="cash-process-now" @click="processNow">
                <span class="flex h-9 items-center rounded-[10px] border border-line-control bg-surface px-3 text-[13px] font-semibold text-ink-900">{{ t('Process them now', 'Procesarlas ahora') }}</span>
              </button>
            </section>

            <!-- Cobrado hoy -->
            <section data-cy="cash-totals">
              <p class="px-1 pb-2 text-[11px] font-semibold uppercase tracking-[.07em] text-ink-muted">{{ t('Taken today', 'Cobrado hoy') }}</p>
              <div class="rounded-card border border-line bg-surface">
                <div v-for="m in paidByMethod" :key="m.method" class="flex min-h-11 items-center gap-3 border-b border-line-row px-3.5 last:border-b-0">
                  <span class="flex-1 text-[14px] font-semibold text-ink-900">{{ METHOD_LABEL[m.method] ?? m.method }}</span>
                  <span class="font-mono text-[14px] text-ink-900">{{ formatEur(m.cents) }}</span>
                </div>
                <div v-if="!paidByMethod.length" class="flex min-h-11 items-center border-b border-line-row px-3.5 text-[13.5px] text-ink-muted last:border-b-0">{{ t('Nothing taken yet.', 'Aún no se ha cobrado nada.') }}</div>
                <div v-if="bonoSessions" class="flex min-h-11 items-center gap-3 border-b border-line-row px-3.5 last:border-b-0" data-cy="cash-bono-sessions">
                  <span class="flex-1 text-[14px] text-ink-muted">{{ t('Bono sessions', 'Sesiones de bono') }}</span>
                  <span class="font-mono text-[14px] text-ink-900">{{ t(`${bonoSessions} · no money`, `${bonoSessions} · sin dinero`) }}</span>
                </div>
                <div v-for="m in settledWithoutMoney" :key="m.method" class="flex min-h-11 items-center gap-3 border-b border-line-row px-3.5 last:border-b-0">
                  <span class="flex-1 text-[13.5px] text-ink-muted">{{ METHOD_LABEL[m.method] ?? m.method }} · {{ t('no money in', 'sin entrada de dinero') }}</span>
                  <span class="font-mono text-[13.5px] text-ink-muted">{{ formatEur(m.cents) }}</span>
                </div>
              </div>
              <p class="px-1 pt-1.5 text-[12px] text-ink-faint" data-cy="cash-collected">{{ t(`Total taken ${formatEur(totalCollected)} · charged ${formatEur(invoicedCents)}`, `Total cobrado ${formatEur(totalCollected)} · cargado ${formatEur(invoicedCents)}`) }}</p>
            </section>

            <section v-if="unpaid.length" class="rounded-card border border-line bg-surface px-3.5 py-3" data-cy="cash-unpaid">
              <p class="text-[13px] font-semibold text-ink-700">{{ unpaid.length === 1 ? t('1 visit charged and not paid yet (does not stop the close):', '1 visita cobrada y sin pagar todavía (no impide cerrar):') : t(`${unpaid.length} visits charged and not paid yet (do not stop the close):`, `${unpaid.length} visitas cobradas y sin pagar todavía (no impiden cerrar):`) }}</p>
              <NuxtLink v-for="a in unpaid" :key="a.appointmentId" :to="`/calendar/${a.appointmentId}`" class="mt-1 flex min-h-11 items-center justify-between gap-2 text-[13.5px] text-ink-700">
                <span class="truncate">{{ hhmm(a.startsAt) }} · {{ a.name }}</span>
                <AppChevron :size="12" />
              </NuxtLink>
            </section>

            <!-- Efectivo de hoy: only what came in today, no float -->
            <section class="flex flex-col gap-2.5 rounded-card border border-line bg-surface px-3.5 py-3" data-cy="cash-drawer">
              <p class="text-[11px] font-semibold uppercase tracking-[.07em] text-ink-muted">{{ t("Today's cash", 'Efectivo de hoy') }}</p>
              <div class="flex items-center gap-3 text-[14px] text-ink-900"><span class="flex-1">{{ t('Taken in cash', 'Cobrado en efectivo') }}</span><span class="font-mono">{{ formatEur(cashPaymentsCents) }}</span></div>
              <div v-if="movementsIn" class="flex items-center gap-3 text-[14px] text-ink-muted"><span class="flex-1">{{ t('Put in', 'Entradas') }}</span><span class="font-mono">{{ formatEur(movementsIn) }}</span></div>
              <div v-if="movementsOut" class="flex items-center gap-3 text-[14px] text-ink-muted"><span class="flex-1">{{ t('Taken out', 'Salidas') }}</span><span class="font-mono">-{{ formatEur(movementsOut) }}</span></div>
              <div v-if="movementsIn || movementsOut || !countCash" class="flex items-center gap-3 text-[14px] font-semibold text-ink-900"><span class="flex-1">{{ t('Should be there', 'Debería haber') }}</span><span class="font-mono" data-cy="cash-expected">{{ formatEur(expectedToday) }}</span></div>
              <template v-if="countCash">
                <label class="flex items-center gap-3 text-[14px] font-semibold text-ink-900">
                  <span class="flex-1">{{ t('What you counted', 'Lo que has contado') }}</span>
                  <input v-model="countedInput" type="text" inputmode="decimal" placeholder="0,00" class="h-11 w-28 rounded-ctl border border-line-control bg-surface px-2.5 text-right font-mono text-[14px] text-ink-900 focus:border-brand focus:outline-none" data-cy="cash-counted" />
                </label>
                <div class="h-px bg-line-row" />
                <div v-if="differenceCents !== null" class="flex items-center gap-3 text-[14px] font-semibold" :class="differenceCents === 0 ? 'text-success-text' : 'text-danger-text'" data-cy="cash-difference">
                  <span class="flex-1">{{ differenceCents === 0 ? t('It adds up', 'Cuadra') : differenceCents < 0 ? t('Missing', 'Faltan') : t('Over', 'Sobran') }}</span>
                  <span class="font-mono">{{ formatEur(Math.abs(differenceCents)) }}</span>
                </div>
                <p class="text-[12px] leading-snug text-ink-muted">{{ t('Only what came in today, not the change that was already in the drawer. Shown because the clinic has “Count the cash when closing” on.', 'Solo lo que ha entrado hoy, sin el cambio que ya estaba en el cajón. Sale si la clínica tiene encendido «Cuadrar el efectivo al cerrar».') }}</p>
              </template>

              <!-- Money put in or taken out of the drawer -->
              <button type="button" class="flex min-h-11 items-center gap-1.5 self-start text-[13px] font-semibold text-brand-text" :aria-expanded="movementsOpen" data-cy="cash-movements-toggle" @click="movementsOpen = !movementsOpen">
                {{ t('Cash put in or taken out', 'Entrada o salida de efectivo') }} <AppChevron :dir="movementsOpen ? 'up' : 'down'" :size="13" />
              </button>
              <form v-if="movementsOpen" class="flex flex-col gap-2" @submit.prevent="addMovement">
                <div role="tablist" class="grid grid-cols-2 gap-1 rounded-full bg-chip-bg p-[3px]">
                  <button v-for="k in (['cash_in', 'cash_out'] as const)" :key="k" type="button" role="tab" :aria-selected="type === k" class="h-10 rounded-full text-[13px] font-semibold" :class="type === k ? 'bg-surface text-ink-900 shadow-card' : 'text-ink-muted'" :data-cy="`cash-type-${k}`" @click="type = k">
                    {{ k === 'cash_in' ? t('Cash in', 'Entrada') : t('Cash out', 'Salida') }}
                  </button>
                </div>
                <div class="flex gap-2">
                  <input v-model="amount" type="text" inputmode="decimal" :placeholder="t('Amount €', 'Importe €')" class="h-11 w-28 rounded-ctl border border-line-control bg-surface px-3 text-[15px] text-ink-900 focus:border-brand focus:outline-none" data-cy="cash-amount" />
                  <input v-model="note" type="text" :placeholder="t('Note, e.g. bank drop', 'Nota, p. ej. ingreso en banco')" class="h-11 min-w-0 flex-1 rounded-ctl border border-line-control bg-surface px-3 text-[15px] text-ink-900 focus:border-brand focus:outline-none" data-cy="cash-note" />
                </div>
                <AppButton variant="primary" type="submit" :disabled="saving" data-cy="cash-add">{{ saving ? t('Saving…', 'Guardando…') : t('Add', 'Añadir') }}</AppButton>
              </form>
              <ul v-if="movements.length" class="space-y-1 border-t border-line-row pt-2" data-cy="cash-movements">
                <li v-for="m in movements" :key="m.id" class="flex justify-between gap-3 text-[12.5px] text-ink-muted">
                  <span class="min-w-0 truncate">{{ hhmm(m.created_at) }} · {{ m.type === 'cash_in' ? t('In', 'Entrada') : t('Out', 'Salida') }}<template v-if="m.note"> · {{ m.note }}</template></span>
                  <span class="shrink-0 font-mono">{{ m.type === 'cash_out' ? '-' : '' }}{{ formatEur(m.amount_cents) }}</span>
                </li>
              </ul>
            </section>

            <label class="flex flex-col gap-1.5">
              <span class="px-1 text-[11px] font-semibold uppercase tracking-[.07em] text-ink-muted">{{ t('Note', 'Nota') }}</span>
              <textarea v-model="closeNote" rows="2" :placeholder="t('Optional', 'Opcional')" class="resize-none rounded-[12px] border border-line-control bg-surface px-3 py-2.5 text-[14px] text-ink-900 focus:border-brand focus:outline-none" data-cy="cash-close-note" />
            </label>
            <p v-if="error" role="alert" class="px-1 text-[13px] text-danger-text">{{ error }}</p>
          </template>
        </div>
      </div>
      <!-- The one button, at the foot -->
      <div v-if="shift && !closed && !loading && !loadError" class="shrink-0 border-t border-line bg-surface px-3 pt-2.5" style="padding-bottom: max(env(safe-area-inset-bottom), 0.75rem)">
        <button
          type="button"
          class="flex h-[54px] w-full items-center justify-center gap-2 rounded-[12px] text-[15px] font-semibold disabled:cursor-not-allowed"
          :class="blockedByUnprocessed ? 'bg-surface-subtle text-ink-muted' : 'bg-brand text-brand-on'"
          :disabled="closing || blockedByUnprocessed"
          data-cy="cash-close"
          @click="closeShift"
        >
          <svg v-if="blockedByUnprocessed" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
          {{ closing ? t('Closing…', 'Cerrando…') : blockedByUnprocessed ? t(`Close the cash · ${unprocessed.length} left`, `Cerrar caja · faltan ${unprocessed.length}`) : t('Close the cash', 'Cerrar caja') }}
        </button>
      </div>
    </template>
  </div>
</template>
