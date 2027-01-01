<script setup lang="ts">
// "Recordatorio  18:00 ›" under the patient's Ejercicios: a push at the hour
// they pick in its sheet, in their clinic's time zone, only on days something is
// still undone (server/utils/exerciseReminders.ts). App only -- the portal
// cannot receive a push. Stored on every patient record of theirs through
// set_my_exercise_reminder; patients have no write on patients themselves.
const props = defineProps<{ patientId: string }>()

const t = useT()
const supabase = useSupabaseClient()
const HOURS = [9, 13, 18, 20, 21]
const hour = ref<number | null>(null)
const loaded = ref(false)
const saving = ref(false)
const error = ref('')
const open = ref(false)

onMounted(async () => {
  const { data } = await supabase.from('patients').select('exercise_reminder_hour').eq('id', props.patientId).maybeSingle()
  hour.value = (data as { exercise_reminder_hour: number | null } | null)?.exercise_reminder_hour ?? null
  loaded.value = true
})

async function choose(next: number | null) {
  if (saving.value || next === hour.value) return
  const before = hour.value
  hour.value = next
  saving.value = true
  error.value = ''
  const { data, error: e } = await supabase.rpc('set_my_exercise_reminder' as never, { p_hour: next, p_patient_id: props.patientId } as never)
  saving.value = false
  if (e || data !== true) {
    hour.value = before
    error.value = t("Couldn't save it. Try again.", 'No se ha podido guardar. Inténtalo de nuevo.')
    return
  }
  open.value = false
}
</script>

<template>
  <div v-if="loaded" data-cy="exercise-reminder">
    <button type="button" class="flex min-h-[52px] w-full items-center gap-2 text-left text-[15px] text-ink-900" aria-haspopup="dialog" data-cy="exercise-reminder-open" @click="open = true">
      <span class="flex-1">{{ t('Reminder', 'Recordatorio') }}</span>
      <span class="text-ink-muted">{{ hour === null ? t('Off', 'No') : `${hour}:00` }}</span>
      <AppChevron class="text-ink-faint" />
    </button>
    <AppSheet v-if="open" :label="t('Daily reminder', 'Recordatorio diario')" gap="1" cy="exercise-reminder-sheet" @close="open = false">
      <h2 class="text-[20px] font-semibold text-ink-900">{{ t('Daily reminder', 'Recordatorio diario') }}</h2>
      <p class="text-[14px] text-ink-muted">{{ t("A notification if you haven't ticked them off yet.", 'Un aviso si aún no los has marcado.') }}</p>
      <div class="mt-2" role="radiogroup" :aria-label="t('Daily reminder', 'Recordatorio diario')">
        <button
          v-for="h in [null, ...HOURS]"
          :key="String(h)"
          type="button"
          role="radio"
          :aria-checked="hour === h"
          class="flex min-h-[48px] w-full items-center border-b border-line-row text-left text-[15px] text-ink-900 last:border-b-0"
          :disabled="saving"
          :data-cy="`exercise-reminder-${h ?? 'off'}`"
          @click="choose(h)"
        >
          <span class="flex-1">{{ h === null ? t('Off', 'No') : `${h}:00` }}</span>
          <svg v-if="hour === h" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg>
        </button>
      </div>
      <p v-if="error" role="alert" class="mt-2 text-[13px] text-danger-text">{{ error }}</p>
    </AppSheet>
  </div>
</template>
