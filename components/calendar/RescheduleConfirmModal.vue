<script setup lang="ts">
import { formatTime } from '~/utils/billing'
import { formatMoney } from '~/utils/money'
import type { Tables } from '~/types/database.types'

const props = defineProps<{
  appointmentId: string
  patientId: string
  patientName: string
  appointmentTypeName: string | null
  origStartsAt: string
  newStartsAt: string
  /** Who sees them now, when the move changes that too. */
  newPractitioner?: string
}>()

const emit = defineEmits<{ close: []; confirm: [payload: { reasonId: string | null; note: string; applyFee: boolean; resendConfirmation: boolean }] }>()

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { preference: langPreference } = useLang()

const reasons = ref<Tables<'reschedule_reasons'>[]>([])
const reasonId = ref('')
const note = ref('')
const applyFee = ref(false)
const resendConfirmation = ref(true)
const confirming = ref(false)

interface NearbyAppointment { starts_at: string }
const nearbyAppointment = ref<NearbyAppointment | null>(null)

onMounted(async () => {
  const [{ data: reasonRows }, { data: future }, { data: past }] = await Promise.all([
    supabase.from('reschedule_reasons').select('*').order('name'),
    supabase
      .from('appointments')
      .select('starts_at')
      .eq('patient_id', props.patientId)
      .neq('id', props.appointmentId)
      .neq('status', 'cancelled')
      .is('deleted_at', null)
      .gt('starts_at', new Date().toISOString())
      .order('starts_at', { ascending: true })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('appointments')
      .select('starts_at')
      .eq('patient_id', props.patientId)
      .neq('id', props.appointmentId)
      .neq('status', 'cancelled')
      .is('deleted_at', null)
      .lte('starts_at', new Date().toISOString())
      .order('starts_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ])
  reasons.value = reasonRows ?? []

  const now = Date.now()
  const candidates = [future, past].filter((c): c is NearbyAppointment => !!c)
  candidates.sort((a, b) => Math.abs(new Date(a.starts_at).getTime() - now) - Math.abs(new Date(b.starts_at).getTime() - now))
  nearbyAppointment.value = candidates[0] ?? null
})

// "Thursday 1 October 2026, 10:00" / "jueves, 1 de octubre de 2026, 10:00",
// in the staff member's language, with the clinic's 24-hour times.
function formatFullDate(iso: string) {
  const day = new Date(iso).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  return `${day}, ${formatTime(iso)}`
}
function relativeLabel(iso: string) {
  const diffMs = new Date(iso).getTime() - Date.now()
  const future = diffMs > 0
  const abs = Math.abs(diffMs)
  const minutes = Math.round(abs / 60000)
  const hours = Math.round(abs / 3600000)
  const days = Math.round(abs / 86400000)
  let magEn: string
  let magEs: string
  if (minutes < 60) {
    magEn = `${minutes} minute${minutes === 1 ? '' : 's'}`
    magEs = `${minutes} ${minutes === 1 ? 'minuto' : 'minutos'}`
  } else if (hours < 24) {
    magEn = `${hours} hour${hours === 1 ? '' : 's'}`
    magEs = `${hours} ${hours === 1 ? 'hora' : 'horas'}`
  } else {
    magEn = `${days} day${days === 1 ? '' : 's'}`
    magEs = `${days} ${days === 1 ? 'día' : 'días'}`
  }
  // Portuguese and German have no inline copy here: Intl words it for them.
  const lang = langPreference.value
  if (lang === 'pt' || lang === 'de') {
    const [n, unit] = minutes < 60 ? [minutes, 'minute' as const] : hours < 24 ? [hours, 'hour' as const] : [days, 'day' as const]
    return { future, text: new Intl.RelativeTimeFormat(uiLocaleTag(lang), { numeric: 'always' }).format(future ? n : -n, unit) }
  }
  const text = future ? t(`in ${magEn}`, `en ${magEs}`) : t(`${magEn} ago`, `hace ${magEs}`)
  return { future, text }
}

const nearbyLabel = computed(() => {
  if (!nearbyAppointment.value) return null
  const { future, text } = relativeLabel(nearbyAppointment.value.starts_at)
  const dateStr = formatFullDate(nearbyAppointment.value.starts_at)
  return future
    ? t(`Their next appointment: ${dateStr} (${text})`, `Su próxima cita: ${dateStr} (${text})`)
    : t(`Their last appointment: ${dateStr} (${text})`, `Su última cita: ${dateStr} (${text})`)
})

function confirmMove() {
  confirming.value = true
  emit('confirm', { reasonId: reasonId.value || null, note: note.value.trim(), applyFee: applyFee.value, resendConfirmation: resendConfirmation.value })
}
</script>

<template>
  <!-- busy while it moves: closing it then put the visit back on screen in its
       old place, with the new time already saved. -->
  <UiModal :title="t('Reschedule appointment', 'Reprogramar la cita')" :busy="confirming" cy="reschedule-confirm" @close="emit('close')">
    <div class="flex flex-col gap-4">
      <div class="space-y-1 text-[13.5px]">
        <p><span class="text-ink-muted">{{ t('Patient:', 'Paciente:') }}</span> <span class="pii">{{ patientName }}</span></p>
        <p><span class="text-ink-muted">{{ t('Booked for:', 'Reservada para:') }}</span> {{ formatFullDate(origStartsAt) }}</p>
        <p v-if="appointmentTypeName"><span class="text-ink-muted">{{ t('Type:', 'Tipo:') }}</span> {{ appointmentTypeName }}</p>
      </div>

      <p v-if="nearbyLabel" class="rounded-ctl bg-success-bg px-3 py-2 text-[13px] text-success-text">{{ nearbyLabel }}</p>

      <p class="text-[13.5px] text-ink-muted">
        {{ t('Move it to', 'Moverla a') }}<br />
        <span class="text-ink-900">{{ formatFullDate(newStartsAt) }}<template v-if="newPractitioner">{{ t(`, with ${newPractitioner}`, `, con ${newPractitioner}`) }}</template></span>
      </p>

      <UiField :label="t('Reason (optional)', 'Motivo (opcional)')">
        <UiSelect v-model="reasonId">
          <option value="">{{ t('No reason given', 'Sin motivo') }}</option>
          <option v-for="r in reasons" :key="r.id" :value="r.id">{{ r.name }}</option>
        </UiSelect>
      </UiField>

      <UiField v-slot="{ id }" :label="t('Note (optional)', 'Nota (opcional)')">
        <UiTextarea :id="id" v-model="note" rows="2" :placeholder="t('Anything worth remembering about the change…', 'Algo que convenga recordar del cambio…')" />
      </UiField>

      <div class="flex flex-col gap-2">
        <label v-if="store.schedulingPolicyFeeCents" class="flex items-center gap-2 text-[13.5px] text-ink-700">
          <input v-model="applyFee" type="checkbox" class="h-4 w-4 shrink-0 accent-brand" />
          {{ t('Add the reschedule fee to their balance', 'Añadir el cargo por reprogramación a su saldo') }} ({{ formatMoney(store.schedulingPolicyFeeCents) }})
        </label>
        <label class="flex items-center gap-2 text-[13.5px] text-ink-700">
          <input v-model="resendConfirmation" type="checkbox" class="h-4 w-4 shrink-0 accent-brand" />
          {{ t('Tell the patient the new time (your “Appointment rescheduled” automations)', 'Avisar al paciente de la nueva hora (tus automatizaciones de «Cita reprogramada»)') }}
        </label>
      </div>
    </div>
    <template #footer>
      <UiBtn variant="secondary" :disabled="confirming" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" :loading="confirming" data-cy="reschedule-move" @click="confirmMove">{{ confirming ? t('Moving…', 'Moviendo…') : t('Move appointment', 'Mover la cita') }}</UiBtn>
    </template>
  </UiModal>
</template>
