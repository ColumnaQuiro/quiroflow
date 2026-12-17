<script setup lang="ts">
import { formatMoney } from '~/utils/money'
import { SPECIAL_PRICE_REASONS } from '../../utils/visitCharging'
import { parseEurosToCents } from '../../utils/appointmentTypes'

// A special price on the visit -- seniors, students, disability, or 0 € --
// with the reason it is kept under (useVisitCharging changeLinePrice). The
// Cobro panel opens it under the visit's line on its receipt, and on a visit
// not charged yet, where saving raises the receipt first: either way the
// price it saves is the same one, on the same line.
const props = defineProps<{
  /** What the visit costs without a special price. */
  normalCents: number
  /** The special price already on the line, to edit; null when there is none. */
  currentCents?: number | null
  /** The reason already on the line. */
  currentReason?: string | null
  saving?: boolean
}>()
const emit = defineEmits<{ save: [cents: number, reason: string | null]; cancel: []; restore: [] }>()
const t = useT()

const fieldId = useId()
const known = SPECIAL_PRICE_REASONS.some((r) => r.value === props.currentReason)
const priceInput = ref(props.currentCents != null ? (props.currentCents / 100).toFixed(2).replace('.', ',') : '')
const priceReason = ref<string>(props.currentReason ? (known ? props.currentReason : 'other') : '')
const priceReasonOther = ref(props.currentReason && !known ? props.currentReason : '')
onMounted(() => nextTick(() => (document.getElementById(`${fieldId}-special-price`) as HTMLInputElement | null)?.focus()))

const hasSpecial = computed(() => props.currentCents != null)
// 0 is a price like any other: the visit is then free, settled and done, as
// a visit whose type costs nothing is (useVisitCharging afterThirdPartyChange).
const newPriceCents = computed(() => {
  const cents = parseEurosToCents(priceInput.value)
  return cents != null && Number.isFinite(cents) && cents >= 0 ? cents : null
})
const reasonText = computed(() => (priceReason.value === 'other' ? priceReasonOther.value.trim() : priceReason.value))
// Back to the normal price undoes a special one and needs no reason; the
// normal price with no special one to undo changes nothing.
const reverting = computed(() => hasSpecial.value && newPriceCents.value === props.normalCents)
const changesSomething = computed(() => newPriceCents.value != null && (hasSpecial.value || newPriceCents.value !== props.normalCents))
const ready = computed(() => changesSomething.value && (reverting.value || reasonText.value.length > 0))
// Said, rather than a button that silently does nothing: the reason prints
// on the receipt, so it is asked for.
const needsReason = computed(() => changesSomething.value && !reverting.value && reasonText.value.length === 0)

function save() {
  if (!ready.value || newPriceCents.value == null) return
  emit('save', newPriceCents.value, reverting.value ? null : reasonText.value)
}
</script>

<template>
  <form class="space-y-2 rounded-ctl border border-line bg-surface-subtle p-2.5" data-cy="appt-line-price-editor" @submit.prevent="save" @keydown.esc="emit('cancel')">
    <div class="flex flex-wrap items-end gap-x-3 gap-y-1">
      <div>
        <label :for="`${fieldId}-special-price`" class="block text-[12px] font-normal text-ink-600">{{ withCurrencySymbol(t('Special price (€)', 'Precio especial (€)')) }}</label>
        <input
          :id="`${fieldId}-special-price`"
          v-model="priceInput"
          type="text"
          inputmode="decimal"
          autocomplete="off"
          :placeholder="(normalCents / 100).toFixed(2).replace('.', ',')"
          class="mt-1 h-9 w-24 rounded-ctl border border-line-control bg-surface px-2 tabular-nums text-[13px] text-ink-700 focus:border-brand focus:outline-none touch:h-11"
          data-cy="appt-special-price-input"
        />
      </div>
      <p class="pb-2 text-[12px] text-ink-muted2">{{ t('Normal price:', 'Precio normal:') }} <span class="tabular-nums">{{ formatMoney(normalCents) }}</span></p>
    </div>
    <fieldset>
      <legend class="text-[12px] font-normal text-ink-600">{{ t('Reason', 'Motivo') }}</legend>
      <div class="mt-1 flex flex-wrap gap-1.5">
        <button
          v-for="r in SPECIAL_PRICE_REASONS"
          :key="r.value"
          type="button"
          :aria-pressed="priceReason === r.value"
          class="h-7 rounded-ctl border px-2.5 text-[12px] font-normal outline-none focus-visible:shadow-focus touch:h-11"
          :class="priceReason === r.value ? 'border-brand-tintBorder bg-brand-tint text-brand-text' : 'border-line-control bg-surface text-ink-500 hover:border-line-controlHover'"
          :data-cy="`appt-special-price-reason-${r.value}`"
          @click="priceReason = r.value"
        >
          {{ t(r.en, r.es) }}
        </button>
        <button
          type="button"
          :aria-pressed="priceReason === 'other'"
          class="h-7 rounded-ctl border px-2.5 text-[12px] font-normal outline-none focus-visible:shadow-focus touch:h-11"
          :class="priceReason === 'other' ? 'border-brand-tintBorder bg-brand-tint text-brand-text' : 'border-line-control bg-surface text-ink-500 hover:border-line-controlHover'"
          @click="priceReason = 'other'"
        >
          {{ t('Other', 'Otro') }}
        </button>
      </div>
      <input
        v-if="priceReason === 'other'"
        v-model="priceReasonOther"
        type="text"
        maxlength="80"
        :aria-label="t('Reason for the special price', 'Motivo del precio especial')"
        :placeholder="t('Why this price? It shows on the receipt', '¿Por qué este precio? Sale en el recibo')"
        class="mt-1.5 h-9 w-full rounded-ctl border border-line-control bg-surface px-2 text-[13px] text-ink-700 focus:border-brand focus:outline-none touch:h-11"
      />
      <p v-if="needsReason" class="mt-1.5 text-[12px] text-ink-muted" data-cy="appt-special-price-needs-reason">{{ t('Pick a reason to save it: it shows on the receipt.', 'Elige un motivo para guardarlo: sale en el recibo.') }}</p>
    </fieldset>
    <div class="flex flex-wrap items-center gap-2">
      <UiBtn type="submit" variant="primary" size="sm" :disabled="saving || !ready" data-cy="appt-special-price-save">
        {{ saving ? t('Saving…', 'Guardando…') : t('Save price', 'Guardar precio') }}
      </UiBtn>
      <UiBtn variant="ghost" size="sm" @click="emit('cancel')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <button
        v-if="hasSpecial"
        type="button"
        class="ml-auto flex h-8 items-center rounded-ctlSm px-2 text-[12px] font-normal text-ink-muted hover:bg-brand-tint hover:text-brand-text disabled:opacity-50 touch:h-11"
        :disabled="saving"
        @click="emit('restore')"
      >
        {{ t('Back to the normal price', 'Volver al precio normal') }}
      </button>
    </div>
  </form>
</template>
