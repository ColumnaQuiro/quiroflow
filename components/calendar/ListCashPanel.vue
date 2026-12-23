<script setup lang="ts">
import { formatTime } from '~/utils/billing'
import { formatMoney } from '~/utils/money'

// "Cierre de caja" beside the day list (design B3): today's shift, what is
// still to process before it can close, what came in by method, the cash
// count when the clinic asks for one, and the close itself. The inline
// version of components/CashShiftModal.vue -- the same composable
// (useCashClose), so the two read the same rows and refuse the same close.
// Putting cash in or taking it out stays in the dialog ("Entradas y
// salidas", the `more` event).
//
// Shown under payments_allocate, as the dialog is: cash_shifts is readable
// with nothing less (0097_cash_shifts.sql).
//
// With a past `day` it is that day's close, made late (canvas C2, "Abrir
// cierre del miércoles"): the same panel over that day's rows, closing with
// "Cerrar el miércoles", and read-only once the day reads "Cerrado tarde".

const props = withDefaults(
  defineProps<{
    /** Bumped by the page after a write that may have taken money or processed a visit. */
    refreshKey?: number
    /** Under the title: "Clínica Demo". */
    clinicName?: string | null
    privacy?: boolean
    /** A past day to close late; null (or today) for today's shift. */
    day?: Date | null
    /** Beside the calendar grid (CashSide): an X that closes the panel. */
    closable?: boolean
    /** "Ver en la lista": only where there is a list to filter. */
    listLink?: boolean
  }>(),
  { refreshKey: 0, clinicName: null, privacy: false, day: null, closable: false, listLink: true },
)
const emit = defineEmits<{
  /** A visit chip: open that visit. */
  open: [appointmentId: string]
  /** "Ver en la lista": put the day list on "Sin procesar". */
  showUnprocessed: []
  /** "Entradas y salidas": the full dialog (CashShiftModal), for cash in and out. */
  more: []
  /** The X, when closable. */
  close: []
}>()
const t = useT()
const store = useAccountStore()
const { can } = usePermission()
const allowed = computed(() => can('payments_allocate'))

const cash = useCashClose(toRef(props, 'day'))
const {
  loading,
  shift,
  pastDay,
  pastClosed,
  openedByName,
  opening,
  paidByMethod,
  settledWithoutMoney,
  unprocessed,
  unpaid,
  closesWithShift,
  bonoSessions,
  cashPaymentsCents,
  movementsInCents,
  movementsOutCents,
  expectedTodayCents,
  countCash,
  requiresProcessed,
  blockedByUnprocessed,
  countedInput,
  differenceCents,
  totalPaidCents,
  closeNote,
  closing,
  error,
  lastClosedAt,
  methodLabel,
} = cash

onMounted(() => {
  if (allowed.value) void cash.load()
})
watch(
  () => [props.refreshKey, store.accountId, props.day?.toDateString()],
  () => {
    if (allowed.value) void cash.load()
  },
)

const fieldId = useId()
const movedCash = computed(() => movementsInCents.value > 0 || movementsOutCents.value > 0)
const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
/** "miércoles 2". */
const pastDayLabel = computed(() => (pastDay.value ? pastDay.value.toLocaleDateString(locale.value, { weekday: 'long', day: 'numeric' }) : ''))
const pastWeekday = computed(() => (pastDay.value ? pastDay.value.toLocaleDateString(locale.value, { weekday: 'long' }) : ''))
/** "jue 09:10". */
function when(iso: string) {
  return `${new Date(iso).toLocaleDateString(locale.value, { weekday: 'short' }).replace('.', '')} ${formatTime(iso)}`
}

async function close() {
  await cash.closeShift()
}

// The summary on paper: totals only, no patient -- it is the drawer's sheet,
// not a list of who came. Printed from a hidden frame so the dialog opens
// over the calendar (as LettersTab prints).
function printSummary() {
  if (!shift.value && !pastDay.value) return
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const line = (label: string, value: string, strong = false) => `<tr${strong ? ' class="b"' : ''}><td>${esc(label)}</td><td class="r">${esc(value)}</td></tr>`
  const rows: string[] = []
  for (const m of paidByMethod.value) rows.push(line(methodLabel(m.method), formatMoney(m.cents)))
  rows.push(line(t('Total collected', 'Total cobrado'), formatMoney(totalPaidCents.value), true))
  for (const m of settledWithoutMoney.value) rows.push(line(`${methodLabel(m.method)} (${t('no money', 'sin dinero')})`, formatMoney(m.cents)))
  if (bonoSessions.value) rows.push(line(t('Bono sessions', 'Sesiones de bono'), String(bonoSessions.value)))
  rows.push(line(t('Cash that should have come in', 'Efectivo que debería haber entrado'), formatMoney(expectedTodayCents.value), true))
  if (countCash.value && differenceCents.value !== null) {
    rows.push(line(t('Cash counted', 'Efectivo contado'), formatMoney(expectedTodayCents.value + differenceCents.value)))
    rows.push(line(differenceCents.value === 0 ? t('It adds up', 'Cuadra') : differenceCents.value < 0 ? t('Missing', 'Faltan') : t('Over', 'Sobran'), formatMoney(Math.abs(differenceCents.value)), true))
  }
  if (unprocessed.value.length) rows.push(line(t('Visits still to process', 'Visitas sin procesar'), String(unprocessed.value.length)))
  const title = `${t('Cash close', 'Cierre de caja')} · ${(pastDay.value ?? new Date()).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}`
  const sub = [props.clinicName, shift.value ? `${t('Open since', 'Abierto desde')} ${formatTime(shift.value.opened_at)}${openedByName.value ? ` · ${openedByName.value}` : ''}` : null].filter(Boolean).join(' · ')
  const note = closeNote.value.trim()
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
    body{font:13px system-ui,sans-serif;color:black;margin:32px}h1{font-size:18px;margin:0 0 4px}p{margin:0 0 16px;color:dimgray}
    table{border-collapse:collapse;width:100%;max-width:420px}td{padding:6px 0;border-bottom:1px solid lightgray}.r{text-align:right;font-variant-numeric:tabular-nums}.b td{font-weight:600}
  </style></head><body><h1>${esc(title)}</h1><p>${esc(sub)}</p><table>${rows.join('')}</table>${note ? `<p style="margin-top:16px">${esc(note)}</p>` : ''}</body></html>`
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
  frame.onload = () => {
    frame.contentWindow?.focus()
    frame.contentWindow?.print()
    setTimeout(() => frame.remove(), 60_000)
  }
  frame.srcdoc = html
  document.body.appendChild(frame)
}
</script>

<template>
  <aside
    v-if="allowed"
    :aria-label="t('Cash close', 'Cierre de caja')"
    class="flex w-full shrink-0 flex-col overflow-y-auto border-l border-line bg-surface shadow-drawer lg:w-[432px]"
    data-cy="list-cash-panel"
  >
    <div class="border-b border-line-divider px-[22px] pb-3 pt-4">
      <div class="flex items-center gap-2">
        <h2 class="grow text-base font-semibold text-ink-900">
          {{ t('Cash close', 'Cierre de caja') }}<template v-if="pastDay"> · <span class="first-letter:uppercase">{{ pastDayLabel }}</span></template>
        </h2>
        <UiSkeleton v-if="loading" class="h-[18px] w-24 rounded-pill" />
        <template v-else-if="pastDay">
          <UiPill v-if="pastClosed" tone="success" data-cy="list-cash-past-closed">{{ pastClosed.late ? `${t('Closed late', 'Cerrado tarde')} · ${when(pastClosed.at)}` : `${t('Closed', 'Cerrado')} ${formatTime(pastClosed.at)}` }}</UiPill>
          <UiPill v-else tone="warning" data-cy="list-cash-past-unclosed">{{ t('Not closed', 'Sin cerrar') }}</UiPill>
        </template>
        <UiPill v-else-if="shift" tone="success">{{ t('Open', 'Abierto') }}</UiPill>
        <button v-if="closable" type="button" :aria-label="t('Close', 'Cerrar')" class="-mr-2 flex h-8 w-8 shrink-0 items-center justify-center rounded-ctlSm text-ink-muted2 hover:bg-surface-subtle touch:h-11 touch:w-11" data-cy="list-cash-panel-close" @click="emit('close')">
          <svg width="13" height="13" viewBox="0 0 14 14" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M2 2l10 10M12 2L2 12" /></svg>
        </button>
      </div>
      <p v-if="pastDay && !loading && !pastClosed" class="mt-0.5 text-[12px] text-ink-muted">
        {{ shift ? t('Nobody closed it that day. Close it now with its count.', 'Nadie lo cerró ese día. Ciérralo ahora con su recuento.') : t('Nobody opened the cash that day. Close it now with its count.', 'Nadie abrió la caja ese día. Ciérralo ahora con su recuento.') }}
      </p>
      <!-- Today's shift opens itself at the start of the day, under whoever
           looked first (useCashClose.ensureTodayShift), so its time and who
           say nothing on screen; the printed summary still carries them. -->
      <p v-else-if="shift && !loading && !pastDay" class="mt-0.5 text-[12px] text-ink-muted">{{ t("Today's shift", 'Turno de hoy') }}</p>
      <p v-if="lastClosedAt && !pastDay" class="mt-1 text-[12px] font-normal text-success-text" data-cy="list-cash-closed">
        {{ t(`Shift closed at ${formatTime(lastClosedAt)}.`, `Turno cerrado a las ${formatTime(lastClosedAt)}.`) }}
      </p>
    </div>

    <div v-if="loading" class="space-y-3 px-[22px] pt-4">
      <UiSkeleton class="h-16 w-full rounded-card" />
      <UiSkeleton class="h-3.5 w-full rounded-ctlSm" />
      <UiSkeleton class="h-3.5 w-full rounded-ctlSm" />
      <UiSkeleton class="h-3.5 w-2/3 rounded-ctlSm" />
    </div>

    <div v-else-if="!shift && !pastDay" class="px-[22px] pt-4">
      <p class="text-[13px] text-ink-muted">{{ t("Couldn't open today's shift automatically.", 'No se ha podido abrir el turno de hoy automáticamente.') }}</p>
      <UiBtn variant="primary" size="sm" class="mt-3" :disabled="opening" @click="cash.openShift()">
        {{ opening ? t('Opening…', 'Abriendo…') : t('Open Shift', 'Abrir turno') }}
      </UiBtn>
    </div>

    <template v-else>
      <div
        v-if="unprocessed.length > 0"
        class="mx-[22px] mt-3.5 flex flex-col gap-2 rounded-card border p-3"
        :class="requiresProcessed ? 'border-warning-border bg-warning-bg' : 'border-line bg-surface-subtle'"
        data-cy="list-cash-unprocessed"
      >
        <div class="flex items-center gap-2">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-warning-text" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
          <span class="grow text-[13px] font-normal text-warning-text">
            {{ unprocessed.length === 1 ? t('1 visit still to process', 'Falta 1 visita por procesar') : t(`${unprocessed.length} visits still to process`, `Faltan ${unprocessed.length} visitas por procesar`) }}
          </span>
          <button v-if="listLink" type="button" class="text-[12px] font-normal text-warning-text hover:underline touch:min-h-11" data-cy="list-cash-show-unprocessed" @click="emit('showUnprocessed')">
            {{ t('See in the list', 'Ver en la lista') }}
          </button>
        </div>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="a in unprocessed"
            :key="a.appointmentId"
            type="button"
            class="inline-flex h-6 items-center gap-1.5 rounded-ctl border border-line bg-surface px-2.5 text-[12px] font-normal text-ink-700 hover:border-line-controlHover touch:h-10"
            @click="emit('open', a.appointmentId)"
          >
            <span :class="{ 'select-none blur-sm': privacy }">{{ a.patientName }}</span>
            <span class="tabular-nums text-ink-muted">{{ formatTime(a.startsAt) }}</span>
          </button>
        </div>
        <p v-if="requiresProcessed" class="text-[12px] text-warning-text">
          {{ t('“Close shift” turns on when none is left.', '«Cerrar turno» se activa cuando no quede ninguna.') }}
        </p>
      </div>

      <p v-if="closesWithShift.length > 0" class="mx-[22px] mt-3.5 text-[12px] text-ink-muted" data-cy="list-cash-closes-paid-open">
        {{ closesWithShift.length === 1 ? t('1 visit paid on arrival was not finished: closing the shift finishes it.', '1 visita cobrada al llegar no se ha terminado: al cerrar el turno se termina.') : t(`${closesWithShift.length} visits paid on arrival were not finished: closing the shift finishes them.`, `${closesWithShift.length} visitas cobradas al llegar no se han terminado: al cerrar el turno se terminan.`) }}
      </p>

      <div class="px-[22px] pt-3.5">
        <table class="w-full border-collapse text-[12.5px]" data-cy="list-cash-by-method">
          <thead>
            <tr>
              <th class="border-b border-line-divider py-[7px] text-left text-[10.5px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ pastDay ? t('Collected that day', 'Cobrado ese día') : t('Collected today', 'Cobrado hoy') }}</th>
              <th class="border-b border-line-divider py-[7px] text-right tabular-nums text-[12.5px] font-normal text-ink-900">{{ formatMoney(totalPaidCents) }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="m in paidByMethod" :key="m.method">
              <td class="border-b border-line-divider py-[7px] font-normal text-ink-900">{{ methodLabel(m.method) }}</td>
              <td class="border-b border-line-divider py-[7px] text-right tabular-nums text-ink-900">{{ formatMoney(m.cents) }}</td>
            </tr>
            <tr v-if="paidByMethod.length === 0">
              <td colspan="2" class="border-b border-line-divider py-[7px] text-ink-muted">{{ t('Nothing collected yet.', 'Aún no se ha cobrado nada.') }}</td>
            </tr>
            <tr v-for="m in settledWithoutMoney" :key="m.method" data-cy="list-cash-settled-without-money">
              <td class="border-b border-line-divider py-[7px] text-ink-muted">{{ methodLabel(m.method) }}</td>
              <td class="border-b border-line-divider py-[7px] text-right tabular-nums text-ink-muted">{{ formatMoney(m.cents) }} · {{ t('no money', 'sin dinero') }}</td>
            </tr>
            <tr v-if="bonoSessions">
              <td class="border-b border-line-divider py-[7px] text-ink-muted">{{ t('Bono sessions', 'Sesiones de bono') }}</td>
              <td class="border-b border-line-divider py-[7px] text-right tabular-nums text-ink-muted">{{ bonoSessions }} · {{ t('no money', 'sin dinero') }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="unpaid.length > 0" class="mt-2 text-[12px] text-ink-muted" data-cy="list-cash-unpaid">
          {{ unpaid.length === 1 ? t('1 visit charged and not paid yet (does not stop the close).', '1 visita cobrada y sin pagar todavía (no impide cerrar).') : t(`${unpaid.length} visits charged and not paid yet (do not stop the close).`, `${unpaid.length} visitas cobradas y sin pagar todavía (no impiden cerrar).`) }}
        </p>
      </div>

      <div v-if="countCash && !pastClosed" class="mx-[22px] mt-3.5 flex flex-col gap-[7px] rounded-card border border-line p-3 text-[13px]" data-cy="list-cash-count">
        <p class="text-[10.5px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ pastDay ? t("That day's cash", 'Efectivo de ese día') : t("Today's cash", 'Efectivo de hoy') }}</p>
        <div class="flex items-center"><span class="grow text-ink-700">{{ t('Collected in cash', 'Cobrado en efectivo') }}</span><span class="tabular-nums">{{ formatMoney(cashPaymentsCents) }}</span></div>
        <template v-if="movedCash">
          <div class="flex items-center text-ink-muted"><span class="grow">{{ t('Cash in', 'Entrada de efectivo') }}</span><span class="tabular-nums">{{ formatMoney(movementsInCents) }}</span></div>
          <div class="flex items-center text-ink-muted"><span class="grow">{{ t('Cash out', 'Salida de efectivo') }}</span><span class="tabular-nums">-{{ formatMoney(movementsOutCents) }}</span></div>
          <div class="flex items-center font-normal"><span class="grow">{{ t('Should have come in', 'Debería haber entrado') }}</span><span class="tabular-nums" data-cy="list-cash-expected">{{ formatMoney(expectedTodayCents) }}</span></div>
        </template>
        <div class="flex items-center gap-2">
          <label :for="`${fieldId}-counted`" class="grow font-normal text-ink-900">{{ t('What you counted', 'Lo que has contado') }}</label>
          <input
            :id="`${fieldId}-counted`"
            v-model="countedInput"
            type="text"
            inputmode="decimal"
            placeholder="0,00"
            class="h-[30px] w-24 rounded-ctlSm border border-line-control bg-surface px-2 text-right tabular-nums text-[12.5px] text-ink-900 touch:h-11"
            data-cy="list-cash-counted"
          />
        </div>
        <template v-if="differenceCents !== null">
          <div class="h-px bg-line-divider" />
          <div class="flex items-center font-normal" :class="differenceCents === 0 ? 'text-success-text' : 'text-danger-text'" data-cy="list-cash-difference">
            <span class="grow">{{ differenceCents === 0 ? t('It adds up', 'Cuadra') : differenceCents < 0 ? t('Missing', 'Faltan') : t('Over', 'Sobran') }}</span>
            <span class="tabular-nums">{{ formatMoney(Math.abs(differenceCents)) }}</span>
          </div>
        </template>
        <p class="text-[12px] text-ink-muted">{{ pastDay ? t('Count only what came in that day, not the change that was already in the drawer.', 'Cuenta solo lo que entró ese día, sin el cambio que ya estaba en el cajón.') : t('Count only what came in today, not the change that was already in the drawer.', 'Cuenta solo lo que ha entrado hoy, sin el cambio que ya estaba en el cajón.') }}</p>
      </div>

      <div v-if="!pastClosed" class="flex flex-col gap-1.5 px-[22px] pt-3.5">
        <label :for="`${fieldId}-note`" class="text-[10.5px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ t('End of shift note', 'Nota de fin de turno') }}</label>
        <textarea
          :id="`${fieldId}-note`"
          v-model="closeNote"
          rows="2"
          :placeholder="t('Optional', 'Opcional')"
          class="resize-none rounded-ctl border border-line-control bg-surface px-2.5 py-2 text-[12.5px] text-ink-900"
          data-cy="list-cash-note"
        />
        <button v-if="!pastDay" type="button" class="self-start text-[12px] font-normal text-brand-text hover:underline touch:min-h-11" data-cy="list-cash-more" @click="emit('more')">
          {{ t('Cash in and out…', 'Entradas y salidas…') }}
        </button>
      </div>

      <p v-if="error" class="px-[22px] pt-2 text-[12px] text-danger-text">{{ error }}</p>
      <div class="flex-1" />
      <div class="sticky bottom-0 flex gap-2 border-t border-line-divider bg-surface px-[22px] py-3.5">
        <UiBtn data-cy="list-cash-print" @click="printSummary">{{ t('Print summary', 'Imprimir resumen') }}</UiBtn>
        <button
          v-if="!pastClosed"
          type="button"
          :disabled="closing || blockedByUnprocessed"
          class="inline-flex h-9 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-ctl border text-[13px] font-normal touch:h-11"
          :class="blockedByUnprocessed ? 'cursor-not-allowed border-line bg-surface-subtle text-ink-muted' : 'border-ink-900 bg-ink-900 text-surface hover:bg-ink-700 disabled:opacity-50'"
          data-cy="list-cash-close"
          @click="close"
        >
          <svg v-if="blockedByUnprocessed" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
          <template v-if="closing">{{ t('Closing…', 'Cerrando…') }}</template>
          <template v-else-if="pastDay">{{ blockedByUnprocessed ? t(`Close ${pastWeekday} · ${unprocessed.length} left`, `Cerrar el ${pastWeekday} · faltan ${unprocessed.length}`) : t(`Close ${pastWeekday}`, `Cerrar el ${pastWeekday}`) }}</template>
          <template v-else>{{ blockedByUnprocessed ? t(`Close Shift · ${unprocessed.length} left`, `Cerrar turno · faltan ${unprocessed.length}`) : t('Close Shift', 'Cerrar turno') }}</template>
        </button>
      </div>
    </template>
  </aside>
</template>
