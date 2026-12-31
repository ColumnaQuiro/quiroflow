<script setup lang="ts">
// The rest of the web's booking panel (NewAppointmentPanel) in the app's
// sheet: the visit's note, its room, a plain repeat, whether the patient is
// told, and the deposit its type asks for. The note is always there; the
// others wait behind "Más opciones".
import { formatMoney } from '../../utils/money'

import type { SendChannel } from '../../utils/sendRoutes'

export type RepeatChoice = 'none' | 'daily' | 'weekly' | 'monthly'

const props = defineProps<{
  patientId: string
  rooms: { id: string; name: string }[]
  /** Several dates are chosen already, or the care plan sets them. */
  canRepeat: boolean
  /** The patient can be written to. */
  canMessage: boolean
  deposit: { amountCents: number; hoursToPay: number | null } | null
}>()
const note = defineModel<string>('note', { required: true })
const room = defineModel<string>('room', { required: true })
const repeat = defineModel<RepeatChoice>('repeat', { required: true })
const confirm = defineModel<boolean>('confirm', { required: true })
/** The channel both go on; null leaves it to the patient's own. */
const confirmBy = defineModel<SendChannel | null>('confirmBy', { required: true })
const askDeposit = defineModel<boolean>('askDeposit', { required: true })

const t = useT()
const open = ref(false)
const hasMore = computed(() => props.rooms.length > 0 || props.canRepeat || props.canMessage)
const row = 'flex min-h-12 w-full items-center justify-between gap-3 border-t border-line-row text-left text-[15px] text-ink-900'
const select = 'h-11 min-w-0 max-w-[60%] bg-transparent text-[15px] text-ink-muted [text-align-last:right]'
</script>

<template>
  <div class="border-b border-line-row" data-cy="book-options">
    <textarea v-model="note" rows="1" class="block min-h-12 w-full resize-none border-t border-line-row bg-transparent py-3 text-[15px] text-ink-900 [field-sizing:content] placeholder:text-ink-muted focus:outline-none" :aria-label="t('Note (optional)', 'Nota (opcional)')" :placeholder="t('Note (optional)', 'Nota (opcional)')" data-cy="book-note" />
    <button v-if="deposit" type="button" role="switch" :aria-checked="askDeposit" :class="row" data-cy="book-ask-deposit" @click="askDeposit = !askDeposit">
      <span class="min-w-0 py-2 text-[14px] leading-snug">
        {{ t(`Ask for the ${formatMoney(deposit.amountCents)} deposit`, `Pedir el depósito de ${formatMoney(deposit.amountCents)}`) }}
        <span v-if="deposit.hoursToPay" class="block text-[13px] text-ink-muted">{{ t(`released if unpaid in ${deposit.hoursToPay} h`, `se libera si no se paga en ${deposit.hoursToPay} h`) }}</span>
      </span>
      <AppToggleKnob :on="askDeposit" />
    </button>
    <button v-if="hasMore && !open" type="button" :class="row" :aria-expanded="false" data-cy="book-more-options" @click="open = true">
      {{ t('More options', 'Más opciones') }}
      <AppChevron dir="down" class="text-ink-muted" />
    </button>
    <template v-if="open">
      <label v-if="rooms.length" :class="row">
        {{ t('Room', 'Sala') }}
        <select v-model="room" :class="select" data-cy="book-room">
          <option value="">{{ t('No room', 'Sin sala') }}</option>
          <option v-for="r in rooms" :key="r.id" :value="r.id">{{ r.name }}</option>
        </select>
      </label>
      <label v-if="canRepeat" :class="row">
        {{ t('Repeat', 'Repetir') }}
        <select v-model="repeat" :class="select" data-cy="book-repeat">
          <option value="none">{{ t('Does not repeat', 'No se repite') }}</option>
          <option value="daily">{{ t('Daily (8 occurrences)', 'Diariamente (8 repeticiones)') }}</option>
          <option value="weekly">{{ t('Weekly (8 occurrences)', 'Semanalmente (8 repeticiones)') }}</option>
          <option value="monthly">{{ t('Monthly (8 occurrences)', 'Mensualmente (8 repeticiones)') }}</option>
        </select>
      </label>
      <div v-if="canMessage" :class="row">
        <span class="flex min-w-0 flex-wrap items-center">{{ t('Send confirmation', 'Enviar confirmación') }}<SendChannelPicker v-model="confirmBy" :patient-id="patientId" :disabled="!confirm" /></span>
        <button type="button" role="switch" :aria-checked="confirm" :aria-label="t('Send confirmation', 'Enviar confirmación')" class="flex h-11 shrink-0 items-center" data-cy="book-send-confirmation" @click="confirm = !confirm"><AppToggleKnob :on="confirm" /></button>
      </div>
    </template>
  </div>
</template>
