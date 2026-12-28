<script setup lang="ts">
import { formatMoney } from '~/utils/money'

const emit = defineEmits<{ close: [] }>()
const t = useT()
const { formatShortDate } = useDates()


// The shift, its takings, the visits it waits on and closing it: the same
// composable the calendar list's inline close uses (useCashClose).
const {
  loading,
  shift,
  opening,
  invoicedCents,
  paidByMethod,
  settledWithoutMoney,
  unprocessed,
  unpaid,
  closesWithShift,
  awaitingNewDate,
  cashPaymentsCents,
  movements,
  movementsInCents,
  movementsOutCents,
  expectedTodayCents,
  countCash,
  blockedByUnprocessed,
  countedInput,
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
  addMovement: addCashMovement,
} = useCashClose()
onMounted(load)

const type = ref<'cash_in' | 'cash_out'>('cash_in')
const amount = ref('')
const note = ref('')
const saving = ref(false)
const movementError = ref('')
// Typed and not saved yet: a click outside no longer throws it away.
const dirty = computed(() => !!(countedInput.value || closeNote.value || amount.value || note.value))

async function addMovement() {
  if (saving.value) return
  movementError.value = ''
  saving.value = true
  const failed = await addCashMovement(type.value, Math.round((parseFloat(amount.value) || 0) * 100), note.value)
  saving.value = false
  if (failed) {
    movementError.value = failed
    return
  }
  amount.value = ''
  note.value = ''
}

// Ties each visible <label> to the field under it (for/id), so a screen
// reader announces the field by its name.
const fieldId = useId()

// How the clinic closes its cash (accounts.cash_close_*), changed here where
// it matters rather than in the calendar's settings: whether unprocessed
// visits block the close, and whether the cash is counted. Shown to whoever
// could change it before (Settings › Payments: settings_access +
// billing_config); the database's guard (accounts_guard_settings) refuses the
// write otherwise. useCashClose reads the same cache, so the dialog follows a
// switch at once.
const store = useAccountStore()
const { can } = usePermission()
const canCashOptions = computed(() => can('settings_access') && can('billing_config'))
const clinicSettings = useCalendarClinicSettings(computed(() => store.accountId))
const optionsOpen = ref(false)
const optionsSaving = ref(false)
const optionsError = ref('')
const cashOptions = computed<{ key: 'requiresProcessed' | 'countCash'; label: string; cy: string }[]>(() => [
  { key: 'requiresProcessed', label: t('Do not close with visits left unprocessed', 'No dejar cerrar con visitas sin procesar'), cy: 'shift-option-requires-processed' },
  { key: 'countCash', label: t('Count the cash when closing', 'Cuadrar el efectivo al cerrar'), cy: 'shift-option-count-cash' },
])
async function toggleCashOption(key: 'requiresProcessed' | 'countCash') {
  if (optionsSaving.value) return
  optionsSaving.value = true
  optionsError.value = ''
  const current = clinicSettings.settings.value
  const err = await clinicSettings.save(key === 'countCash' ? { countCash: !current.countCash } : { requiresProcessed: !current.requiresProcessed })
  optionsSaving.value = false
  if (err) optionsError.value = t(`Not saved: ${err}`, `No se ha guardado: ${err}`)
}
</script>

<template>
  <UiModal :title="t('Cash shift', 'Turno de caja')" size="md" :busy="closing || saving" :keep-on-backdrop="dirty" cy="cash-shift" @close="emit('close')">
    <div v-if="loading" class="space-y-3">
      <UiSkeleton class="h-3 w-64 rounded-ctlSm" />
      <div class="space-y-2 rounded-ctl bg-surface-subtle p-3">
        <UiSkeleton class="h-3.5 w-full rounded-ctlSm" />
        <UiSkeleton class="h-3.5 w-full rounded-ctlSm" />
      </div>
    </div>

    <div v-else-if="!shift">
      <p class="text-sm text-ink-muted">{{ t("Couldn't open today's shift automatically.", 'No se ha podido abrir el turno de hoy automáticamente.') }}</p>
      <UiBtn variant="primary" class="mt-3" :loading="opening" @click="openShift">{{ opening ? t('Opening…', 'Abriendo…') : t('Open Shift', 'Abrir turno') }}</UiBtn>
    </div>

    <template v-else>
      <p v-if="lastClosedAt" role="status" class="mb-1 text-[13px] text-success-text" data-cy="shift-closed-at">{{ t(`Shift closed at ${formatTime(lastClosedAt)}.`, `Turno cerrado a las ${formatTime(lastClosedAt)}.`) }}</p>
      <p class="text-xs text-ink-faint">
        {{ t("Today's shift, open since", 'Turno de hoy, abierto desde') }} {{ formatTime(shift.opened_at) }}. {{ t('Closes itself over into tomorrow -- only close it now if you want to leave an end-of-day note.', 'Se cierra automáticamente hacia el día siguiente -- ciérralo ahora solo si quieres dejar una nota de fin de día.') }}
      </p>

      <div class="mt-4 rounded-ctl bg-surface-subtle p-3 text-sm">
        <div class="flex justify-between text-ink-muted"><span>{{ t('Charged this shift', 'Cargado en este turno') }}</span><span>{{ formatMoney(invoicedCents) }}</span></div>
        <div class="mt-1.5 flex justify-between border-t border-line pt-1.5 font-normal text-ink-900"><span>{{ t('Total collected', 'Total cobrado') }}</span><span>{{ formatMoney(totalPaidCents) }}</span></div>
      </div>

      <div v-if="paidByMethod.length > 0" class="mt-3 space-y-1 text-sm">
        <div v-for="m in paidByMethod" :key="m.method" class="flex justify-between text-ink-muted">
          <span>{{ methodLabel(m.method) }}</span>
          <span>{{ formatMoney(m.cents) }}</span>
        </div>
      </div>
      <div v-if="settledWithoutMoney.length > 0" data-cy="shift-settled-without-money" class="mt-2 space-y-1 border-t border-line-divider pt-2 text-xs text-ink-faint">
        <p>{{ t('Settled without money coming in (not in the total):', 'Saldado sin entrada de dinero (no incluido en el total):') }}</p>
        <div v-for="m in settledWithoutMoney" :key="m.method" class="flex justify-between">
          <span>{{ methodLabel(m.method) }}</span>
          <span>{{ formatMoney(m.cents) }}</span>
        </div>
      </div>

      <div v-if="unprocessed.length > 0" class="mt-3 rounded-ctl border border-warning-border bg-warning-bg p-3 text-xs text-warning-text" data-cy="shift-unprocessed">
        <p class="font-normal">{{ unprocessed.length === 1 ? t('1 visit of today is still unprocessed:', '1 visita de hoy sigue sin procesar:') : t(`${unprocessed.length} visits of today are still unprocessed:`, `${unprocessed.length} visitas de hoy siguen sin procesar:`) }}</p>
        <p v-if="blockedByUnprocessed" class="mt-0.5">{{ t('The shift closes once they are charged or marked.', 'El turno se podrá cerrar cuando estén cobradas o marcadas.') }}</p>
        <ul class="mt-1.5 space-y-1">
          <li v-for="a in unprocessed" :key="a.appointmentId">
            <NuxtLink :to="`/patients/${a.patientId}?tab=billing`" class="underline hover:text-warning-accent" @click="emit('close')">
              {{ formatShortDate(a.startsAt) }} — <span class="pii">{{ a.patientName }}</span>
            </NuxtLink>
          </li>
        </ul>
      </div>

      <p v-if="closesWithShift.length > 0" class="mt-3 rounded-ctl border border-line bg-surface-subtle p-3 text-xs text-ink-700" data-cy="shift-closes-paid-open">
        {{ closesWithShift.length === 1 ? t('1 visit paid on arrival was not finished: closing the shift finishes it.', '1 visita cobrada al llegar no se ha terminado: al cerrar el turno se termina.') : t(`${closesWithShift.length} visits paid on arrival were not finished: closing the shift finishes them.`, `${closesWithShift.length} visitas cobradas al llegar no se han terminado: al cerrar el turno se terminan.`) }}
      </p>

      <p v-if="awaitingNewDate.length > 0" class="mt-3 rounded-ctl border border-line bg-surface-subtle p-3 text-xs text-ink-700" data-cy="shift-awaiting-date">
        {{ awaitingNewDate.length === 1 ? t('1 visit wants to move and has no new date yet (does not stop the close).', '1 cita quiere cambiar y aún no tiene nueva fecha (no impide cerrar).') : t(`${awaitingNewDate.length} visits want to move and have no new date yet (do not stop the close).`, `${awaitingNewDate.length} citas quieren cambiar y aún no tienen nueva fecha (no impiden cerrar).`) }}
      </p>

      <div v-if="unpaid.length > 0" class="mt-3 rounded-ctl border border-line bg-surface-subtle p-3 text-xs text-ink-700" data-cy="shift-unpaid">
        <p class="font-normal">{{ unpaid.length === 1 ? t('1 visit charged and not paid yet (does not stop the close):', '1 visita cobrada y sin pagar todavía (no impide cerrar):') : t(`${unpaid.length} visits charged and not paid yet (do not stop the close):`, `${unpaid.length} visitas cobradas y sin pagar todavía (no impiden cerrar):`) }}</p>
        <ul class="mt-1.5 space-y-1">
          <li v-for="a in unpaid" :key="a.appointmentId">
            <NuxtLink :to="`/patients/${a.patientId}?tab=billing`" class="underline hover:text-ink-900" @click="emit('close')">
              {{ formatShortDate(a.startsAt) }} — <span class="pii">{{ a.patientName }}</span>
            </NuxtLink>
          </li>
        </ul>
      </div>

      <div class="mt-4 rounded-ctl bg-surface-subtle p-3 text-sm" data-cy="shift-cash-today">
        <p class="text-[13px] font-normal text-ink-muted">{{ t("Today's cash", 'Efectivo de hoy') }}</p>
        <div class="mt-1.5 flex justify-between text-ink-muted"><span>{{ t('Cash payments', 'Pagos en efectivo') }}</span><span>{{ formatMoney(cashPaymentsCents) }}</span></div>
        <div class="flex justify-between text-ink-muted"><span>{{ t('Cash in', 'Entrada de efectivo') }}</span><span>{{ formatMoney(movementsInCents) }}</span></div>
        <div class="flex justify-between text-ink-muted"><span>{{ t('Cash out', 'Salida de efectivo') }}</span><span>-{{ formatMoney(movementsOutCents) }}</span></div>
        <div class="mt-1.5 flex justify-between border-t border-line pt-1.5 font-normal text-ink-900"><span>{{ t('Should have come in', 'Debería haber entrado') }}</span><span data-cy="shift-expected">{{ formatMoney(expectedTodayCents) }}</span></div>
        <template v-if="countCash">
          <div class="mt-2 flex items-center justify-between gap-2">
            <label :for="`${fieldId}-counted`" class="font-normal text-ink-900">{{ t('What you counted', 'Lo que has contado') }}</label>
            <UiInput :id="`${fieldId}-counted`" v-model="countedInput" type="text" inputmode="decimal" placeholder="0,00" class="w-28 text-right tabular-nums" data-cy="shift-counted" />
          </div>
          <div v-if="differenceCents !== null" class="mt-1.5 flex justify-between font-normal" :class="differenceCents === 0 ? 'text-success-text' : 'text-danger-text'" data-cy="shift-difference">
            <span>{{ differenceCents === 0 ? t('It adds up', 'Cuadra') : differenceCents < 0 ? t('Missing', 'Faltan') : t('Over', 'Sobran') }}</span>
            <span>{{ formatMoney(Math.abs(differenceCents)) }}</span>
          </div>
          <p class="mt-1.5 text-xs text-ink-faint">{{ t('Count only what came in today, not the change that was already in the drawer.', 'Cuenta solo lo que ha entrado hoy, sin el cambio que ya estaba en el cajón.') }}</p>
        </template>
      </div>

      <form class="mt-4 flex flex-wrap items-end gap-2" @submit.prevent="addMovement">
        <div>
          <label :for="`${fieldId}-type`" class="block text-xs font-normal text-ink-muted">{{ t('Type', 'Tipo') }}</label>
          <UiSelect :id="`${fieldId}-type`" v-model="type" class="mt-1">
            <option value="cash_in">{{ t('Cash in', 'Entrada de efectivo') }}</option>
            <option value="cash_out">{{ t('Cash out', 'Salida de efectivo') }}</option>
          </UiSelect>
        </div>
        <div>
          <label :for="`${fieldId}-amount`" class="block text-xs font-normal text-ink-muted">{{ t('Amount', 'Importe') }}</label>
          <UiInput :id="`${fieldId}-amount`" v-model="amount" type="number" step="0.01" min="0" class="mt-1 w-24" />
        </div>
        <div class="min-w-40 flex-1">
          <label :for="`${fieldId}-note`" class="block text-xs font-normal text-ink-muted">{{ t('Note', 'Nota') }}</label>
          <UiInput :id="`${fieldId}-note`" v-model="note" type="text" :placeholder="t('e.g. bank drop', 'p. ej. ingreso en banco')" class="mt-1 w-full" />
        </div>
        <UiBtn type="submit" :loading="saving">{{ saving ? t('Saving…', 'Guardando…') : t('Add', 'Añadir') }}</UiBtn>
      </form>
      <p v-if="movementError" role="alert" class="mt-1.5 text-xs text-danger-text">{{ movementError }}</p>

      <div v-if="movements.length > 0" class="mt-4 max-h-32 space-y-1.5 overflow-y-auto border-t border-line-divider pt-3 text-xs text-ink-muted">
        <div v-for="m in movements" :key="m.id" class="flex justify-between">
          <span>
            {{ new Date(m.created_at).toLocaleString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short', ...clockHourOptions(), minute: '2-digit' }) }} —
            {{ m.type === 'cash_in' ? t('Cash in', 'Entrada de efectivo') : t('Cash out', 'Salida de efectivo') }}<span v-if="m.note"> ({{ m.note }})</span>
          </span>
          <span>{{ m.type === 'cash_out' ? '-' : '' }}{{ formatMoney(m.amount_cents) }}</span>
        </div>
      </div>

      <div class="mt-4 border-t border-line-divider pt-3">
        <label :for="`${fieldId}-closeNote`" class="block text-xs font-normal text-ink-muted">{{ t('End of shift note', 'Nota de fin de turno') }}</label>
        <UiInput :id="`${fieldId}-closeNote`" v-model="closeNote" type="text" :placeholder="t('Optional', 'Opcional')" class="mt-1 w-full" />
        <div v-if="canCashOptions" class="mt-2">
          <UiBtn
            variant="link" tone="ink" size="sm"
            :aria-expanded="optionsOpen"
            :aria-controls="`${fieldId}-options`"
            data-cy="shift-options"
            @click="optionsOpen = !optionsOpen"
          >
            {{ t('Options', 'Opciones') }}
          </UiBtn>
          <div v-if="optionsOpen" :id="`${fieldId}-options`" class="mt-1.5 rounded-ctl bg-surface-subtle px-3 py-1.5 text-xs">
            <label v-for="o in cashOptions" :key="o.key" class="flex min-h-8 w-full items-center justify-between gap-3 text-ink-700 touch:min-h-11">
              {{ o.label }}
              <UiSwitch :model-value="clinicSettings.settings.value[o.key]" :disabled="optionsSaving" :data-cy="o.cy" @update:model-value="toggleCashOption(o.key)" />
            </label>
            <p class="pb-1 pt-0.5 text-ink-faint">{{ t('For the whole clinic. Counting covers only the cash taken today, not the change already in the drawer.', 'Para toda la clínica. Cuadrar cuenta solo el efectivo de hoy, no el cambio que ya estaba en el cajón.') }}</p>
            <p v-if="optionsError" role="alert" class="pb-1 text-danger-text">{{ optionsError }}</p>
          </div>
        </div>
        <p v-if="error" role="alert" class="mt-2 text-xs text-danger-text" data-cy="shift-error">{{ error }}</p>
      </div>
    </template>

    <template v-if="shift && !loading" #footer>
      <UiBtn variant="strong" :loading="closing" :disabled="blockedByUnprocessed" data-cy="shift-close" @click="closeShift">
        {{ closing ? t('Closing…', 'Cerrando…') : blockedByUnprocessed ? t(`Close Shift · ${unprocessed.length} left`, `Cerrar turno · faltan ${unprocessed.length}`) : t('Close Shift', 'Cerrar turno') }}
      </UiBtn>
    </template>
  </UiModal>
</template>
