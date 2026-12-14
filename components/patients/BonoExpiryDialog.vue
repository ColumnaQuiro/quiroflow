<script setup lang="ts">
import { formatShortDateYear } from '~/utils/billing'
import { addBonoExpiry, bonoIsExpired, bonoLocalToday } from '~/utils/bonoExpiry'

// Changing the date a sold bono expires on, from its card in the Billing tab
// (canvas "Bonos que caducan", 14 Dec 2026). The usual case is reopening one
// that has expired: a patient was off sick and comes back with sessions left.
// Moving the date past today reopens it in the database
// (package_purchases_keep_expiry), and the change is in the activity log like
// any other edit to a bono. Never to a day already gone: a bono is closed by
// its date, not by this dialog.

const props = defineProps<{
  bono: { id: string; package_name: string; sessions_total: number; sessions_used: number; expires_at?: string | null }
}>()
const emit = defineEmits<{ done: []; cancel: [] }>()

const supabase = useSupabaseClient()
const t = useT()
const { preference: lang } = useLang()

const today = bonoLocalToday()
const tomorrow = addBonoExpiry(today, 1, 'day')
const left = Math.max(props.bono.sessions_total - props.bono.sessions_used, 0)
const expired = bonoIsExpired(props.bono, today)

type Choice = 1 | 3 | 6 | 'none' | 'date'
const choice = ref<Choice>(expired || !props.bono.expires_at ? 3 : 'date')
const customDate = ref(props.bono.expires_at && !expired ? props.bono.expires_at : addBonoExpiry(today, 3, 'month'))
const busy = ref(false)
const error = ref<string | null>(null)

const choices: { value: Choice; label: string }[] = [
  { value: 1, label: t('1 month from today', '1 mes desde hoy') },
  { value: 3, label: t('3 months from today', '3 meses desde hoy') },
  { value: 6, label: t('6 months from today', '6 meses desde hoy') },
  { value: 'none', label: t('Does not expire', 'Que no caduque') },
]

const newDate = computed<string | null>(() => {
  if (choice.value === 'none') return null
  if (choice.value === 'date') return customDate.value || null
  return addBonoExpiry(today, choice.value, 'month')
})
const dateText = (iso: string) => formatShortDateYear(`${iso}T12:00:00`, lang.value)
const valid = computed(() => choice.value === 'none' || (!!newDate.value && newDate.value >= tomorrow))

const subtitle = computed(() => {
  if (expired && props.bono.expires_at) {
    return t(`${props.bono.package_name} · expired on ${dateText(props.bono.expires_at)} · ${left} unused`, `${props.bono.package_name} · caducó el ${dateText(props.bono.expires_at)} · ${left} sin usar`)
  }
  if (props.bono.expires_at) return t(`${props.bono.package_name} · expires on ${dateText(props.bono.expires_at)}`, `${props.bono.package_name} · caduca el ${dateText(props.bono.expires_at)}`)
  return t(`${props.bono.package_name} · does not expire`, `${props.bono.package_name} · no caduca`)
})

const result = computed(() => {
  const sessions = left === 1 ? t('1 session', '1 sesión') : t(`${left} sessions`, `${left} sesiones`)
  if (!valid.value) return t('Pick a day after today.', 'Elige un día posterior a hoy.')
  if (choice.value === 'none') {
    return expired ? t(`It is open again with ${sessions}, with no expiry date.`, `Vuelve a estar activo con ${sessions}, sin fecha de caducidad.`) : t('It will have no expiry date.', 'Se quedará sin fecha de caducidad.')
  }
  const date = dateText(newDate.value!)
  return expired ? t(`It is open again with ${sessions} until ${date}.`, `Vuelve a estar activo con ${sessions} hasta el ${date}.`) : t(`It will expire on ${date}.`, `Caducará el ${date}.`)
})

async function confirm() {
  if (!valid.value || busy.value) return
  busy.value = true
  error.value = null
  const { error: updateError } = await supabase.from('package_purchases').update({ expires_at: newDate.value }).eq('id', props.bono.id)
  busy.value = false
  if (updateError) {
    error.value = t('The date was not changed.', 'No se ha cambiado la fecha.') + ` (${updateError.message})`
    return
  }
  emit('done')
}
</script>

<template>
  <UiConfirmDialog
    :title="expired ? t('Extend expiry', 'Ampliar caducidad') : t('Change expiry', 'Cambiar caducidad')"
    :confirm-label="t('Save', 'Guardar')"
    :cancel-label="t('Cancel', 'Cancelar')"
    :busy="busy"
    :disabled="!valid"
    @confirm="confirm"
    @cancel="busy || emit('cancel')"
  >
    <div data-cy="bono-expiry-dialog" class="flex flex-col gap-4 text-[13.5px] text-ink-700">
      <p class="text-[13px] text-ink-500">{{ subtitle }}</p>
      <div role="radiogroup" :aria-label="t('New expiry', 'Nueva caducidad')" class="grid grid-cols-2 gap-2">
        <button
          v-for="c in choices"
          :key="String(c.value)"
          type="button"
          role="radio"
          :aria-checked="choice === c.value"
          :data-cy="`bono-expiry-choice-${c.value}`"
          class="min-h-11 rounded-ctl border px-3 text-left text-ink-900"
          :class="choice === c.value ? 'border-brand bg-brand-tint' : 'border-line-control hover:bg-surface-subtle'"
          @click="choice = c.value"
        >
          {{ c.label }}
        </button>
      </div>
      <label class="flex items-center gap-3">
        <span class="w-[96px] shrink-0 text-ink-500">{{ t('Or a date', 'U otra fecha') }}</span>
        <input
          v-model="customDate"
          type="date"
          :min="tomorrow"
          data-cy="bono-expiry-date"
          class="h-10 flex-1 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 focus:border-ink-500 focus:outline-none"
          @focus="choice = 'date'"
          @input="choice = 'date'"
        />
      </label>
      <p class="border-t border-line-row pt-3 text-[13px] leading-snug" :class="valid ? 'text-ink-700' : 'text-danger-text'" data-cy="bono-expiry-result">{{ result }}</p>
      <p v-if="error" role="alert" class="text-[13px] text-danger-text">{{ error }}</p>
    </div>
  </UiConfirmDialog>
</template>
