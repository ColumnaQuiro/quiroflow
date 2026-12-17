<script setup lang="ts">
import { formatMoney } from '~/utils/money'
import { optionTotalCents } from '~/utils/bonoInstallments'
import { parseEurosToCents } from '~/utils/appointmentTypes'

// One way of paying a bono in plazos, being edited in its row of Settings ›
// Bonos: the number of plazos and what each costs -- one amount for all of
// them, or, once "a different amount each" is chosen, one per plazo in order
// ("160 now, 140 later"). ✓ hands it to the page, which checks it against
// the bono's other options and saves; ✕ leaves it as it was.
export interface BonoOptionDraft {
  installments: string
  amount: string
  uneven: boolean
  amounts: string[]
}

const draft = defineModel<BonoOptionDraft>({ required: true })
const emit = defineEmits<{ save: []; cancel: [] }>()
const t = useT()

function plazoCount(o: BonoOptionDraft): number {
  const n = Number.parseInt(o.installments, 10)
  return Number.isInteger(n) && n >= 2 && n <= 24 ? n : 0
}
// The per-plazo fields follow the number of plazos: a plazo added starts at
// the last one's amount, a plazo taken away takes its amount with it.
function fitAmounts() {
  const o = draft.value
  const n = plazoCount(o)
  if (!o.uneven || !n) return
  const last = o.amounts[o.amounts.length - 1] ?? o.amount
  o.amounts = Array.from({ length: n }, (_, i) => o.amounts[i] ?? last)
}
function toggleUneven() {
  const o = draft.value
  if (!o.uneven) {
    o.uneven = true
    o.amounts = []
    fitAmounts()
  } else {
    o.amount = o.amounts[0] ?? o.amount
    o.uneven = false
  }
}
const total = computed(() => {
  const o = draft.value
  const n = Number(o.installments)
  const amountsCents = o.uneven ? o.amounts.map((a) => parseEurosToCents(a) ?? Number.NaN) : Array.from({ length: plazoCount(o) }, () => parseEurosToCents(o.amount) ?? Number.NaN)
  return Number.isInteger(n) && amountsCents.length === n && amountsCents.every(Number.isFinite) ? formatMoney(optionTotalCents({ amountsCents })) : ''
})

const input = 'h-9 touch:h-11 min-w-0 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 focus:border-ink-500 focus:outline-none'
const iconBtn = 'flex h-[34px] w-[34px] touch:h-11 touch:w-11 shrink-0 items-center justify-center rounded-ctl bg-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900'
</script>

<template>
  <form class="flex flex-wrap items-center gap-2 border-t border-line-row py-2 text-[14px] text-ink-700" data-cy="package-option-row" @submit.prevent="emit('save')" @keydown.esc="emit('cancel')">
    <input
      v-model="draft.installments"
      data-cy="package-option-installments"
      type="number"
      min="2"
      max="24"
      inputmode="numeric"
      :aria-label="t('Number of plazos', 'Número de plazos')"
      :class="[input, 'w-20 text-right']"
      @input="fitAmounts"
    />
    <template v-if="draft.uneven">
      <span>{{ t('plazos:', 'plazos:') }}</span>
      <template v-for="(_, j) in draft.amounts" :key="j">
        <span v-if="j > 0" class="text-ink-500">+</span>
        <input v-model="draft.amounts[j]" data-cy="package-option-plazo-amount" type="text" inputmode="decimal" placeholder="150,00" :aria-label="withCurrencySymbol(t(`Plazo ${j + 1} (€)`, `Plazo ${j + 1} (€)`))" :class="[input, 'w-24 text-right']" />
      </template>
      <span>{{ currencySymbol() }}</span>
    </template>
    <template v-else>
      <span>{{ t('plazos of', 'plazos de') }}</span>
      <input v-model="draft.amount" data-cy="package-option-amount" type="text" inputmode="decimal" placeholder="250,00" :aria-label="withCurrencySymbol(t('Each plazo (€)', 'Cada plazo (€)'))" :class="[input, 'w-28 text-right']" />
      <span>{{ currencySymbol() }}</span>
    </template>
    <span v-if="total" class="text-[13px] text-ink-500" data-cy="package-option-total">= {{ t(`${total} in all`, `${total} en total`) }}</span>
    <span class="ml-auto flex">
      <button type="submit" :class="iconBtn" data-cy="package-option-save" :aria-label="t('Save option', 'Guardar opción')" :title="t('Save', 'Guardar')">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
      </button>
      <button type="button" :class="iconBtn" data-cy="package-option-cancel" :aria-label="t('Cancel', 'Cancelar')" :title="t('Cancel', 'Cancelar')" @click="emit('cancel')">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
      </button>
    </span>
    <button type="button" class="w-full text-left text-[13px] text-ink-500 underline underline-offset-[3px] hover:text-ink-900" data-cy="package-option-uneven" @click="toggleUneven">
      {{ draft.uneven ? t('Same amount each', 'Mismo importe en todos') : t('A different amount each', 'Un importe distinto en cada uno') }}
    </button>
  </form>
</template>
