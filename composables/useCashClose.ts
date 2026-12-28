import type { Ref } from 'vue'
import type { Tables } from '~/types/database.types'
import { cashDifferenceCents, expectedCashCents, parseCountedCents } from '~/utils/cashClose'
import { readCashShiftWindow, visitsForClose, type CashCloseVisit, type CashMovementRow } from '~/utils/cashShiftWindow'
import { completeVisit } from '~/utils/completeVisit'

// Today's cash shift: the open shift, what came in during it, which of its
// visits are still to process, and closing it. Shared by the cash-shift
// dialog (components/CashShiftModal.vue) and the calendar list's inline
// "Cierre de caja" panel (components/calendar/ListCashPanel.vue), so the two
// read the same rows and refuse the same close for the same reason
// (utils/cashClose; the clinic's rules from useCalendarClinicSettings).
//
// One instance per screen, loaded by its caller (load()) -- the dialog on
// open, the panel on mount and whenever the calendar changes something.
//
// With a `day` that is not today, it is that past day's close instead: the
// day nobody closed, closed afterwards from its own list (canvas C2, "Abrir
// cierre del miércoles"). Everything is read for that day only, nothing is
// opened or rolled over, and closing writes late_closed_at/late_closed_by
// with the count and the note (20261130181418_cash_shift_late_close.sql). A
// day with no shift at all (nobody opened the cash that day) gets one
// inserted, already closed.

export function useCashClose(day?: Ref<Date | null>) {
  const supabase = useSupabaseClient()
  const store = useAccountStore()
  const t = useT()
  const { fetchVisitPayments } = useVisitPayments()
  const { labelFor, ensureLoaded: ensureMethods } = usePaymentMethods()
  const clinicSettings = useCalendarClinicSettings(computed(() => store.accountId))

  const loading = ref(true)
  const shift = ref<Tables<'cash_shifts'> | null>(null)
  /** Who opened the shift, for "Abierto 08:52 por …"; null until read, or unreadable. */
  const openedByName = ref<string | null>(null)
  const opening = ref(false)

  const invoicedCents = ref(0)
  const paidByMethod = ref<{ method: string; cents: number }[]>([])
  // Settlements that moved no money this shift: credit spent, debts written off.
  const settledWithoutMoney = ref<{ method: string; cents: number }[]>([])
  const unprocessed = ref<CashCloseVisit[]>([])
  // Charged and still owed: listed apart, not in the way of the close.
  const unpaid = ref<CashCloseVisit[]>([])
  // Paid on arrival, still open: the close completes them (paidOpenForClose).
  const closesWithShift = ref<CashCloseVisit[]>([])
  // The patient asked to change them: waiting for a date, not in the way.
  const awaitingNewDate = ref<CashCloseVisit[]>([])
  /** Bono sessions drawn this shift: visits paid for, with no money today. null when unreadable. */
  const bonoSessions = ref<number | null>(null)

  const cashPaymentsCents = ref(0)
  const movements = ref<CashMovementRow[]>([])

  const closeNote = ref('')
  const closing = ref(false)
  const error = ref('')
  /** When this screen last closed a shift, for "Cerrado a las 19:32". */
  const lastClosedAt = ref<string | null>(null)

  function methodLabel(method: string) {
    return labelFor(method)
  }

  async function loadOpenShift() {
    const { data } = await supabase
      .from('cash_shifts')
      .select('*')
      .eq('account_id', store.accountId!)
      .is('closed_at', null)
      .order('opened_at', { ascending: false })
      .order('id') // two screens opening the day at once leave two: always the same one
      .limit(1)
      .maybeSingle()
    shift.value = data
  }

  // Apart from the shift's own read, and never fatal: a shift that failed to
  // read looks like no shift at all, and ensureTodayShift would open another.
  async function loadOpenedBy(teamMemberId: string) {
    if (teamMemberId === store.teamMember?.id) {
      openedByName.value = store.teamMember.full_name
      return
    }
    const { data } = await supabase.from('team_members').select('full_name').eq('id', teamMemberId).maybeSingle()
    openedByName.value = data?.full_name ?? null
  }

  function isToday(iso: string) {
    return new Date(iso).toDateString() === new Date().toDateString()
  }

  /** The past day this close is for; null for today's. */
  const pastDay = computed(() => {
    const d = day?.value
    if (!d || d.toDateString() === new Date().toDateString()) return null
    return new Date(d.getFullYear(), d.getMonth(), d.getDate())
  })
  const pastDayEnd = computed(() => (pastDay.value ? new Date(pastDay.value.getFullYear(), pastDay.value.getMonth(), pastDay.value.getDate() + 1) : null))
  /** A past day already closed: the same day, or afterwards. Nothing left to do but read it. */
  const pastClosed = computed(() => {
    const s = shift.value
    if (!pastDay.value || !s) return null
    if (s.late_closed_at) return { at: s.late_closed_at, late: true }
    if (s.closed_at && new Date(s.closed_at) < pastDayEnd.value!) return { at: s.closed_at, late: false }
    return null
  })

  // A past day: its last shift, open or not. None when nobody opened the
  // cash that day.
  async function loadDayShift() {
    const { data } = await supabase
      .from('cash_shifts')
      .select('*')
      .eq('account_id', store.accountId!)
      .gte('opened_at', pastDay.value!.toISOString())
      .lt('opened_at', pastDayEnd.value!.toISOString())
      .order('opened_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    shift.value = data
  }

  // The shift is now a daily boundary rather than something staff has to
  // remember to open every morning: a shift left open from a previous day
  // rolls over into today's automatically, and if none is open at all, one
  // opens right here. Staff only ever has to press "Close Shift" -- and only
  // if they want to leave an end-of-day note -- since tomorrow's view opens
  // itself either way.
  async function ensureTodayShift() {
    if (!store.teamMember) return
    if (shift.value && !isToday(shift.value.opened_at)) {
      await supabase
        .from('cash_shifts')
        // Ended, not closed: nobody counted it, so nobody is named as having
        // closed it. The day can still be closed late from its list.
        .update({ closed_at: new Date().toISOString(), closed_by: null, note: shift.value.note ?? 'Auto-closed at day rollover' })
        .eq('id', shift.value.id)
      shift.value = null
    }
    if (!shift.value) {
      // Stamped at the start of today, not the moment of this click -- staff
      // rarely opens this at 00:00, and a shift that only starts counting
      // from whenever someone first checks it would silently miss every
      // invoice/payment from earlier that same day.
      const startOfToday = new Date(new Date().setHours(0, 0, 0, 0)).toISOString()
      await supabase.from('cash_shifts').insert({ account_id: store.accountId!, opened_by: store.teamMember.id, opened_at: startOfToday })
      await loadOpenShift()
    }
  }

  async function load() {
    if (!store.accountId) return
    loading.value = true
    if (pastDay.value) {
      await loadDayShift()
    } else {
      await loadOpenShift()
      await ensureTodayShift()
      if (!shift.value) {
        loading.value = false
        return
      }
    }
    // The window read: today's shift from its opening on; a past day, that
    // whole day and nothing after it.
    const openedAt = pastDay.value ? pastDay.value.toISOString() : shift.value!.opened_at
    const until = pastDayEnd.value ? pastDayEnd.value.toISOString() : '9999-12-31T00:00:00Z'
    const endedBy = pastDayEnd.value && pastDayEnd.value < new Date() ? pastDayEnd.value.toISOString() : new Date().toISOString()

    const [read] = await Promise.all([
      readCashShiftWindow(supabase, store.accountId!, { openedAt, until, endedBy }),
      clinicSettings.ensure(),
      ensureMethods().catch(() => {}),
      shift.value ? loadOpenedBy(shift.value.opened_by) : Promise.resolve(),
    ])
    invoicedCents.value = read.invoicedCents
    paidByMethod.value = read.paidByMethod
    settledWithoutMoney.value = read.settledWithoutMoney
    cashPaymentsCents.value = read.cashPaymentsCents
    bonoSessions.value = read.bonoSessions

    let visitPayments: Awaited<ReturnType<typeof fetchVisitPayments>> = {}
    try {
      visitPayments = await fetchVisitPayments(read.visits.map((a) => a.id))
    } catch {
      // Read failed: every ended visit shows as still to process, which errs
      // on the side of looking again rather than closing over a forgotten one.
    }
    const lists = visitsForClose(read.visits, visitPayments, t('Unknown patient', 'Paciente desconocido'))
    unpaid.value = lists.unpaid
    unprocessed.value = lists.unprocessed
    closesWithShift.value = lists.closesWithShift
    awaitingNewDate.value = lists.awaitingNewDate

    movements.value = read.movements
    loading.value = false
  }

  const movementsInCents = computed(() => movements.value.filter((m) => m.type === 'cash_in').reduce((s, m) => s + m.amount_cents, 0))
  const movementsOutCents = computed(() => movements.value.filter((m) => m.type === 'cash_out').reduce((s, m) => s + m.amount_cents, 0))
  // Only today's cash: what came in by cash payments, put in and taken out.
  // The change already in the drawer is not part of it and is not asked for --
  // nobody knows reliably how much was there (utils/cashClose).
  const expectedTodayCents = computed(() => expectedCashCents(cashPaymentsCents.value, movementsInCents.value, movementsOutCents.value))

  // The clinic's close rules (calendar gear > De la clínica).
  const countCash = computed(() => clinicSettings.settings.value.countCash)
  const requiresProcessed = computed(() => clinicSettings.settings.value.requiresProcessed)
  const blockedByUnprocessed = computed(() => requiresProcessed.value && unprocessed.value.length > 0)
  const countedInput = ref('')
  const countedCents = computed(() => parseCountedCents(countedInput.value))
  const differenceCents = computed(() => cashDifferenceCents(countedCents.value, expectedTodayCents.value))
  const totalPaidCents = computed(() => paidByMethod.value.reduce((s, m) => s + m.cents, 0))

  async function openShift() {
    if (!store.teamMember) return
    opening.value = true
    await supabase.from('cash_shifts').insert({ account_id: store.accountId!, opened_by: store.teamMember.id })
    opening.value = false
    await load()
  }

  // The visits paid on arrival and never finished: completed before the shift
  // closes, as «Terminar» would have, so the day ends with nothing open. A
  // failure stops the close and says so.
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

  const CLOSED_BY_ANOTHER = () => t('Someone else has just closed this cash. Their count was kept.', 'Otra persona acaba de cerrar esta caja. Se ha guardado su recuento.')

  /** Close the open shift -- or, for a past day, close that day late. Returns true when it closed. */
  async function closeShift(): Promise<boolean> {
    error.value = ''
    if (pastDay.value) return closeDayLate()
    if (!shift.value || !store.teamMember) return false
    // Refused here, not only by the disabled button: the visits are re-read on
    // every load, and a click can come from an old render.
    if (blockedByUnprocessed.value) return false
    if (countCash.value && countedCents.value === null) {
      error.value = t('Type the cash you counted first.', 'Escribe primero el efectivo que has contado.')
      return false
    }
    closing.value = true
    // This screen may have been open since before a colleague closed the cash,
    // or took a payment: read it again, so nobody's count is written over and
    // the difference is worked out against what is in the drawer now.
    const closingId = shift.value.id
    const expectedShown = expectedTodayCents.value
    await load()
    const changed = shift.value?.id !== closingId ? CLOSED_BY_ANOTHER() : countCash.value && expectedTodayCents.value !== expectedShown ? t('Cash came in or went out while you were counting. Check the expected amount and close again.', 'Ha entrado o salido efectivo mientras contabas. Revisa lo esperado y vuelve a cerrar.') : ''
    if (changed || blockedByUnprocessed.value || !(await completePaidOpen())) {
      if (changed) error.value = changed
      closing.value = false
      return false
    }
    const closedAt = new Date().toISOString()
    const { data: closedRows, error: e } = await supabase
      .from('cash_shifts')
      .update({
        closed_at: closedAt,
        closed_by: store.teamMember.id,
        note: closeNote.value.trim() || null,
        ...(countCash.value ? { counted_cash_cents: countedCents.value, expected_cash_cents: expectedTodayCents.value } : {}),
      })
      .eq('id', closingId)
      .is('closed_at', null)
      .select('id')
    closing.value = false
    if (e || !closedRows?.length) {
      error.value = e?.message ?? CLOSED_BY_ANOTHER()
      return false
    }
    lastClosedAt.value = closedAt
    closeNote.value = ''
    countedInput.value = ''
    await load()
    return true
  }

  // A past day, closed now: the same refusals as a close on the day, then
  // the count and note on that day's shift (or a shift inserted for it).
  async function closeDayLate(): Promise<boolean> {
    if (!store.teamMember || !pastDay.value || pastClosed.value) return false
    if (blockedByUnprocessed.value) return false
    if (countCash.value && countedCents.value === null) {
      error.value = t('Type the cash you counted first.', 'Escribe primero el efectivo que has contado.')
      return false
    }
    closing.value = true
    if (!(await completePaidOpen())) {
      closing.value = false
      return false
    }
    const now = new Date().toISOString()
    const values = {
      late_closed_at: now,
      late_closed_by: store.teamMember.id,
      note: closeNote.value.trim() || null,
      ...(countCash.value ? { counted_cash_cents: countedCents.value, expected_cash_cents: expectedTodayCents.value } : {}),
    }
    const s = shift.value
    // A shift still open from that day (nobody has opened the cash since) is
    // ended now too, so today's can open.
    const { data: lateRows, error: e } = s
      ? await supabase.from('cash_shifts').update({ ...values, ...(s.closed_at ? {} : { closed_at: now, closed_by: store.teamMember.id }) }).eq('id', s.id).is('late_closed_at', null).select('id')
      : await supabase.from('cash_shifts').insert({ account_id: store.accountId!, opened_by: store.teamMember.id, opened_at: pastDay.value.toISOString(), closed_at: now, closed_by: store.teamMember.id, ...values }).select('id')
    closing.value = false
    if (e || !lateRows?.length) {
      error.value = e?.message ?? CLOSED_BY_ANOTHER()
      return false
    }
    lastClosedAt.value = now
    closeNote.value = ''
    countedInput.value = ''
    await load()
    return true
  }

  /** Put cash in or take it out of the drawer. Returns the error to show, or null. */
  async function addMovement(type: 'cash_in' | 'cash_out', cents: number, note: string): Promise<string | null> {
    // Today's drawer only: a movement is stamped now, so it would land in today.
    if (pastDay.value) return t('Cash in or out is for today’s drawer.', 'Las entradas y salidas son de la caja de hoy.')
    if (cents <= 0) return t('Enter an amount.', 'Introduce un importe.')
    if (!store.teamMember) return null
    const { error: insertError } = await supabase.from('cash_movements').insert({
      account_id: store.accountId!,
      clinic_id: store.currentClinicId,
      team_member_id: store.teamMember.id,
      type,
      amount_cents: cents,
      note: note.trim() || null,
    })
    if (insertError) return insertError.message
    await load()
    return null
  }

  return {
    loading,
    shift,
    pastDay,
    pastClosed,
    openedByName,
    opening,
    invoicedCents,
    paidByMethod,
    settledWithoutMoney,
    unprocessed,
    unpaid,
    closesWithShift,
    awaitingNewDate,
    bonoSessions,
    cashPaymentsCents,
    movements,
    movementsInCents,
    movementsOutCents,
    expectedTodayCents,
    countCash,
    requiresProcessed,
    blockedByUnprocessed,
    countedInput,
    countedCents,
    differenceCents,
    totalPaidCents,
    closeNote,
    closing,
    error,
    lastClosedAt,
    methodLabel,
    load,
    openShift,
    closeShift,
    addMovement,
  }
}
