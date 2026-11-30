<script setup lang="ts">
import { formatEur } from '~/utils/billing'
import type { Tables } from '~/types/database.types'
import { isReceipt } from '~/utils/paymentReceipts'
import { cashDifferenceCents, expectedCashCents, parseCountedCents, unpaidForClose, unprocessedForClose } from '~/utils/cashClose'

const emit = defineEmits<{ close: [] }>()
const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()

// A modal dialog: focus stays inside it, Escape closes it, and focus goes
// back to whatever opened it (useFocusTrap).
const dialogPanel = ref<HTMLElement | null>(null)
const dialogTitleId = useId()
useFocusTrap(dialogPanel, () => emit('close'))

const loading = ref(true)
const shift = ref<Tables<'cash_shifts'> | null>(null)
const opening = ref(false)

const invoicedCents = ref(0)
const paidByMethod = ref<{ method: string; cents: number }[]>([])
// Settlements that moved no money this shift: credit spent, debts written off.
const settledWithoutMoney = ref<{ method: string; cents: number }[]>([])
const unprocessed = ref<{ appointmentId: string; patientId: string; patientName: string; startsAt: string }[]>([])
// Charged and still owed: listed apart, not in the way of the close.
const unpaid = ref<{ appointmentId: string; patientId: string; patientName: string; startsAt: string }[]>([])

const cashPaymentsCents = ref(0)
const movements = ref<Tables<'cash_movements'>[]>([])

const type = ref<'cash_in' | 'cash_out'>('cash_in')
const amount = ref('')
const note = ref('')
const saving = ref(false)
const error = ref('')

const closeNote = ref('')
const closing = ref(false)

const METHOD_LABEL = computed<Record<string, string>>(() => ({
  card: t('Card', 'Tarjeta'),
  cash: t('Cash', 'Efectivo'),
  other: t('Other', 'Otro'),
  credit: t('Credit on account', 'Crédito en cuenta'),
  write_off: t('Write-off', 'Baja contable'),
}))

async function loadOpenShift() {
  const { data } = await supabase
    .from('cash_shifts')
    .select('*')
    .eq('account_id', store.accountId!)
    .is('closed_at', null)
    .order('opened_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  shift.value = data
}

function isToday(iso: string) {
  return new Date(iso).toDateString() === new Date().toDateString()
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
      .update({ closed_at: new Date().toISOString(), closed_by: store.teamMember.id, note: shift.value.note ?? 'Auto-closed at day rollover' })
      .eq('id', shift.value.id)
    shift.value = null
  }
  if (!shift.value) {
    // Stamped at the start of today, not the moment of this click -- staff
    // rarely opens this modal at 00:00, and a shift that only starts
    // counting from whenever someone first checks it would silently miss
    // every invoice/payment from earlier that same day.
    const startOfToday = new Date(new Date().setHours(0, 0, 0, 0)).toISOString()
    await supabase.from('cash_shifts').insert({ account_id: store.accountId!, opened_by: store.teamMember.id, opened_at: startOfToday })
    await loadOpenShift()
  }
}

async function load() {
  loading.value = true
  await loadOpenShift()
  await ensureTodayShift()
  if (!shift.value) {
    loading.value = false
    return
  }
  const openedAt = shift.value.opened_at

  const [{ data: invoices }, { data: payments }, { data: appointments }, { data: moves }] = await Promise.all([
    // A void receipt was cancelled: it charges nobody anything.
    supabase.from('invoices').select('total_cents').eq('account_id', store.accountId!).neq('status', 'void').gte('created_at', openedAt),
    supabase.from('payments').select('amount_cents, method, invoice_id').eq('account_id', store.accountId!).gte('paid_at', openedAt),
    // Every visit of the shift that has ended, whatever its status: one nobody
    // touched is the likeliest to be forgotten (utils/cashClose).
    supabase
      .from('appointments')
      .select('id, starts_at, ends_at, status, class_session_id, deleted_at, patient_id, patients(first_name, last_name)')
      .eq('account_id', store.accountId!)
      .in('status', ['booked', 'completed'])
      .is('deleted_at', null)
      .gte('starts_at', openedAt)
      .lte('ends_at', new Date().toISOString()),
    supabase.from('cash_movements').select('*').eq('account_id', store.accountId!).gte('created_at', openedAt).order('created_at', { ascending: false }),
    clinicSettings.ensure(),
  ])

  invoicedCents.value = (invoices ?? []).reduce((sum, i) => sum + i.total_cents, 0)

  // "Collected" is money that came in -- utils/paymentReceipts. A 'credit'
  // row spends a balance paid in (and counted) earlier, and a 'write_off'
  // forgives a debt; both settle receipts, neither is takings. They are listed
  // apart below so the shift's settlements still add up.
  const methodTotals = new Map<string, number>()
  for (const p of payments ?? []) methodTotals.set(p.method, (methodTotals.get(p.method) ?? 0) + p.amount_cents)
  const byMethod = [...methodTotals.entries()].map(([method, cents]) => ({ method, cents })).sort((a, b) => b.cents - a.cents)
  paidByMethod.value = byMethod.filter((m) => isReceipt(m.method))
  settledWithoutMoney.value = byMethod.filter((m) => !isReceipt(m.method))

  cashPaymentsCents.value = methodTotals.get('cash') ?? 0

  const rows = appointments ?? []
  let visitPayments: Awaited<ReturnType<typeof fetchVisitPayments>> = {}
  try {
    visitPayments = await fetchVisitPayments(rows.map((a) => a.id))
  } catch {
    // Read failed: every ended visit shows as still to process, which errs
    // on the side of looking again rather than closing over a forgotten one.
  }
  const pending = new Set(unprocessedForClose(rows, visitPayments))
  const owed = new Set(unpaidForClose(rows, visitPayments))
  unpaid.value = rows
    .filter((a) => owed.has(a.id))
    .map((a) => {
      const patient = a.patients as unknown as { first_name: string; last_name: string | null } | null
      return {
        appointmentId: a.id,
        patientId: a.patient_id,
        patientName: patient ? `${patient.first_name} ${patient.last_name ?? ''}`.trim() : t('Unknown patient', 'Paciente desconocido'),
        startsAt: a.starts_at,
      }
    })
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
  unprocessed.value = rows
    .filter((a) => pending.has(a.id))
    .map((a) => {
      const patient = a.patients as unknown as { first_name: string; last_name: string | null } | null
      return {
        appointmentId: a.id,
        patientId: a.patient_id,
        patientName: patient ? `${patient.first_name} ${patient.last_name ?? ''}`.trim() : t('Unknown patient', 'Paciente desconocido'),
        startsAt: a.starts_at,
      }
    })
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))

  movements.value = moves ?? []
  loading.value = false
}
onMounted(load)

const movementsInCents = computed(() => movements.value.filter((m) => m.type === 'cash_in').reduce((s, m) => s + m.amount_cents, 0))
const movementsOutCents = computed(() => movements.value.filter((m) => m.type === 'cash_out').reduce((s, m) => s + m.amount_cents, 0))
// Only today's cash: what came in by cash payments, put in and taken out.
// The change already in the drawer is not part of it and is not asked for --
// nobody knows reliably how much was there (utils/cashClose).
const expectedTodayCents = computed(() => expectedCashCents(cashPaymentsCents.value, movementsInCents.value, movementsOutCents.value))

// The clinic's close rules (calendar gear > De la clínica).
const clinicSettings = useCalendarClinicSettings(computed(() => store.accountId))
const countCash = computed(() => clinicSettings.settings.value.countCash)
const blockedByUnprocessed = computed(() => clinicSettings.settings.value.requiresProcessed && unprocessed.value.length > 0)
const countedInput = ref('')
const countedCents = computed(() => parseCountedCents(countedInput.value))
const differenceCents = computed(() => cashDifferenceCents(countedCents.value, expectedTodayCents.value))
const { fetchVisitPayments } = useVisitPayments()
const totalPaidCents = computed(() => paidByMethod.value.reduce((s, m) => s + m.cents, 0))

function fmt(cents: number) {
  return `${formatEur(cents)}`
}

async function openShift() {
  if (!store.teamMember) return
  opening.value = true
  await supabase.from('cash_shifts').insert({ account_id: store.accountId!, opened_by: store.teamMember.id })
  opening.value = false
  await load()
}

async function closeShift() {
  if (!shift.value || !store.teamMember) return
  // Refused here, not only by the disabled button: the visits are re-read on
  // every open, and a click can come from an old render.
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
      closed_by: store.teamMember.id,
      note: closeNote.value.trim() || null,
      ...(countCash.value ? { counted_cash_cents: countedCents.value, expected_cash_cents: expectedTodayCents.value } : {}),
    })
    .eq('id', shift.value.id)
  closing.value = false
  if (e) {
    error.value = e.message
    return
  }
  closeNote.value = ''
  countedInput.value = ''
  await load()
}

async function addMovement() {
  error.value = ''
  const cents = Math.round((parseFloat(amount.value) || 0) * 100)
  if (cents <= 0) {
    error.value = t('Enter an amount.', 'Introduce un importe.')
    return
  }
  if (!store.teamMember) return
  saving.value = true
  const { error: insertError } = await supabase.from('cash_movements').insert({
    account_id: store.accountId!,
    clinic_id: store.currentClinicId,
    team_member_id: store.teamMember.id,
    type: type.value,
    amount_cents: cents,
    note: note.value.trim() || null,
  })
  saving.value = false
  if (insertError) {
    error.value = insertError.message
    return
  }
  amount.value = ''
  note.value = ''
  await load()
}

// Ties each visible <label> to the field under it (for/id), so a screen
// reader announces the field by its name.
const fieldId = useId()
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-scrim/40 p-4" @click.self="emit('close')">
    <div ref="dialogPanel" role="dialog" aria-modal="true" :aria-labelledby="dialogTitleId" class="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-card bg-surface p-5 shadow-popover">
      <div class="flex items-center justify-between">
        <h3 :id="dialogTitleId" class="text-sm font-semibold text-ink-900">{{ t('Cash shift', 'Turno de caja') }}</h3>
        <button type="button" :aria-label="t('Close', 'Cerrar')" class="text-ink-faint hover:text-ink-600 -m-2 p-2 touch:-m-3 touch:p-3" @click="emit('close')">✕</button>
      </div>

      <div v-if="loading" class="mt-4 space-y-3">
        <UiSkeleton class="h-3 w-64 rounded-ctlSm" />
        <div class="space-y-2 rounded-ctl bg-surface-subtle p-3">
          <UiSkeleton class="h-3.5 w-full rounded-ctlSm" />
          <UiSkeleton class="h-3.5 w-full rounded-ctlSm" />
        </div>
      </div>

      <div v-else-if="!shift" class="mt-4">
        <p class="text-sm text-ink-muted">{{ t("Couldn't open today's shift automatically.", 'No se ha podido abrir el turno de hoy automáticamente.') }}</p>
        <button
          type="button"
          :disabled="opening"
          class="mt-3 rounded-ctl bg-brand px-3 py-1.5 text-sm font-medium text-brand-on hover:bg-brand-hover disabled:opacity-50"
          @click="openShift"
        >
          {{ opening ? t('Opening…', 'Abriendo…') : t('Open Shift', 'Abrir turno') }}
        </button>
      </div>

      <template v-else>
        <p class="mt-1 text-xs text-ink-faint">
          {{ t("Today's shift, open since", 'Turno de hoy, abierto desde') }} {{ new Date(shift.opened_at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) }}. {{ t('Closes itself over into tomorrow -- only close it now if you want to leave an end-of-day note.', 'Se cierra automáticamente hacia el día siguiente -- ciérralo ahora solo si quieres dejar una nota de fin de día.') }}
        </p>

        <div class="mt-4 rounded-ctl bg-surface-subtle p-3 text-sm">
          <div class="flex justify-between text-ink-muted"><span>{{ t('Charged this shift', 'Cargado en este turno') }}</span><span>{{ fmt(invoicedCents) }}</span></div>
          <div class="mt-1.5 flex justify-between border-t border-line pt-1.5 font-semibold text-ink-900"><span>{{ t('Total collected', 'Total cobrado') }}</span><span>{{ fmt(totalPaidCents) }}</span></div>
        </div>

        <div v-if="paidByMethod.length > 0" class="mt-3 space-y-1 text-sm">
          <div v-for="m in paidByMethod" :key="m.method" class="flex justify-between text-ink-muted">
            <span>{{ METHOD_LABEL[m.method] ?? m.method }}</span>
            <span>{{ fmt(m.cents) }}</span>
          </div>
        </div>
        <div v-if="settledWithoutMoney.length > 0" data-cy="shift-settled-without-money" class="mt-2 space-y-1 border-t border-line-divider pt-2 text-xs text-ink-faint">
          <p>{{ t('Settled without money coming in (not in the total):', 'Saldado sin entrada de dinero (no incluido en el total):') }}</p>
          <div v-for="m in settledWithoutMoney" :key="m.method" class="flex justify-between">
            <span>{{ METHOD_LABEL[m.method] ?? m.method }}</span>
            <span>{{ fmt(m.cents) }}</span>
          </div>
        </div>

        <div v-if="unprocessed.length > 0" class="mt-3 rounded-ctl border border-warning-border bg-warning-bg p-3 text-xs text-warning-text" data-cy="shift-unprocessed">
          <p class="font-medium">{{ unprocessed.length === 1 ? t('1 visit of today is still unprocessed:', '1 visita de hoy sigue sin procesar:') : t(`${unprocessed.length} visits of today are still unprocessed:`, `${unprocessed.length} visitas de hoy siguen sin procesar:`) }}</p>
          <p v-if="blockedByUnprocessed" class="mt-0.5">{{ t('The shift closes once they are charged or marked.', 'El turno se podrá cerrar cuando estén cobradas o marcadas.') }}</p>
          <ul class="mt-1.5 space-y-1">
            <li v-for="a in unprocessed" :key="a.appointmentId">
              <NuxtLink :to="`/patients/${a.patientId}?tab=billing`" class="underline hover:text-warning-accent" @click="emit('close')">
                {{ new Date(a.startsAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) }} — {{ a.patientName }}
              </NuxtLink>
            </li>
          </ul>
        </div>

        <div v-if="unpaid.length > 0" class="mt-3 rounded-ctl border border-line bg-surface-subtle p-3 text-xs text-ink-700" data-cy="shift-unpaid">
          <p class="font-medium">{{ unpaid.length === 1 ? t('1 visit charged and not paid yet (does not stop the close):', '1 visita cobrada y sin pagar todavía (no impide cerrar):') : t(`${unpaid.length} visits charged and not paid yet (do not stop the close):`, `${unpaid.length} visitas cobradas y sin pagar todavía (no impiden cerrar):`) }}</p>
          <ul class="mt-1.5 space-y-1">
            <li v-for="a in unpaid" :key="a.appointmentId">
              <NuxtLink :to="`/patients/${a.patientId}?tab=billing`" class="underline hover:text-ink-900" @click="emit('close')">
                {{ new Date(a.startsAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) }} — {{ a.patientName }}
              </NuxtLink>
            </li>
          </ul>
        </div>

        <div class="mt-4 rounded-ctl bg-surface-subtle p-3 text-sm" data-cy="shift-cash-today">
          <p class="text-xs font-medium uppercase tracking-wide text-ink-faint">{{ t("Today's cash", 'Efectivo de hoy') }}</p>
          <div class="mt-1.5 flex justify-between text-ink-muted"><span>{{ t('Cash payments', 'Pagos en efectivo') }}</span><span>{{ fmt(cashPaymentsCents) }}</span></div>
          <div class="flex justify-between text-ink-muted"><span>{{ t('Cash in', 'Entrada de efectivo') }}</span><span>{{ fmt(movementsInCents) }}</span></div>
          <div class="flex justify-between text-ink-muted"><span>{{ t('Cash out', 'Salida de efectivo') }}</span><span>-{{ fmt(movementsOutCents) }}</span></div>
          <div class="mt-1.5 flex justify-between border-t border-line pt-1.5 font-semibold text-ink-900"><span>{{ t('Should have come in', 'Debería haber entrado') }}</span><span data-cy="shift-expected">{{ fmt(expectedTodayCents) }}</span></div>
          <template v-if="countCash">
            <div class="mt-2 flex items-center justify-between gap-2">
              <label :for="`${fieldId}-counted`" class="font-semibold text-ink-900">{{ t('What you counted', 'Lo que has contado') }}</label>
              <input :id="`${fieldId}-counted`" v-model="countedInput" type="text" inputmode="decimal" placeholder="0,00" class="w-28 rounded-ctl border border-line-control bg-surface px-2 py-1 text-right font-mono text-sm text-ink-900" data-cy="shift-counted" />
            </div>
            <div v-if="differenceCents !== null" class="mt-1.5 flex justify-between font-semibold" :class="differenceCents === 0 ? 'text-success-text' : 'text-danger-text'" data-cy="shift-difference">
              <span>{{ differenceCents === 0 ? t('It adds up', 'Cuadra') : differenceCents < 0 ? t('Missing', 'Faltan') : t('Over', 'Sobran') }}</span>
              <span>{{ fmt(Math.abs(differenceCents)) }}</span>
            </div>
            <p class="mt-1.5 text-xs text-ink-faint">{{ t('Count only what came in today, not the change that was already in the drawer.', 'Cuenta solo lo que ha entrado hoy, sin el cambio que ya estaba en el cajón.') }}</p>
          </template>
        </div>

        <form class="mt-4 flex flex-wrap items-end gap-2" @submit.prevent="addMovement">
          <div>
            <label :for="`${fieldId}-type`" class="block text-xs font-medium text-ink-muted">{{ t('Type', 'Tipo') }}</label>
            <select :id="`${fieldId}-type`" v-model="type" class="mt-1 rounded-ctl border border-line-control px-2 py-1.5 text-sm bg-surface text-ink-900">
              <option value="cash_in">{{ t('Cash in', 'Entrada de efectivo') }}</option>
              <option value="cash_out">{{ t('Cash out', 'Salida de efectivo') }}</option>
            </select>
          </div>
          <div>
            <label :for="`${fieldId}-amount`" class="block text-xs font-medium text-ink-muted">{{ t('Amount', 'Importe') }}</label>
            <input :id="`${fieldId}-amount`" v-model="amount" type="number" step="0.01" min="0" class="mt-1 w-24 rounded-ctl border border-line-control px-2 py-1.5 text-sm bg-surface text-ink-900" />
          </div>
          <div class="flex-1">
            <label :for="`${fieldId}-note`" class="block text-xs font-medium text-ink-muted">{{ t('Note', 'Nota') }}</label>
            <input :id="`${fieldId}-note`" v-model="note" type="text" :placeholder="t('e.g. bank drop', 'p. ej. ingreso en banco')" class="mt-1 w-full rounded-ctl border border-line-control px-2 py-1.5 text-sm bg-surface text-ink-900" />
          </div>
          <button type="submit" :disabled="saving" class="rounded-ctl bg-brand px-3 py-1.5 text-sm font-medium text-brand-on hover:bg-brand-hover disabled:opacity-50">
            {{ saving ? t('Saving…', 'Guardando…') : t('Add', 'Añadir') }}
          </button>
        </form>
        <p v-if="error" class="mt-1.5 text-xs text-danger-text">{{ error }}</p>

        <div v-if="movements.length > 0" class="mt-4 max-h-32 space-y-1.5 overflow-y-auto border-t border-line-divider pt-3 text-xs text-ink-muted">
          <div v-for="m in movements" :key="m.id" class="flex justify-between">
            <span>
              {{ new Date(m.created_at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) }} —
              {{ m.type === 'cash_in' ? t('Cash in', 'Entrada de efectivo') : t('Cash out', 'Salida de efectivo') }}<span v-if="m.note"> ({{ m.note }})</span>
            </span>
            <span>{{ m.type === 'cash_out' ? '-' : '' }}{{ fmt(m.amount_cents) }}</span>
          </div>
        </div>

        <div class="mt-4 border-t border-line-divider pt-3">
          <label :for="`${fieldId}-closeNote`" class="block text-xs font-medium text-ink-muted">{{ t('End of shift note', 'Nota de fin de turno') }}</label>
          <input :id="`${fieldId}-closeNote`" v-model="closeNote" type="text" :placeholder="t('Optional', 'Opcional')" class="mt-1 w-full rounded-ctl border border-line-control px-2 py-1.5 text-sm bg-surface text-ink-900" />
          <button
            type="button"
            :disabled="closing || blockedByUnprocessed"
            class="mt-2 w-full rounded-ctl bg-ink-900 px-3 py-1.5 text-sm font-medium text-surface hover:bg-ink-700 disabled:opacity-50"
            data-cy="shift-close"
            @click="closeShift"
          >
            {{ closing ? t('Closing…', 'Cerrando…') : blockedByUnprocessed ? t(`Close Shift · ${unprocessed.length} left`, `Cerrar turno · faltan ${unprocessed.length}`) : t('Close Shift', 'Cerrar turno') }}
          </button>
        </div>
      </template>
    </div>
  </div>
</template>
