<script setup lang="ts">
// "Cambiar la fecha" of a posture or squat assessment: photos taken one day
// and saved another. Only the day moves; the time it was saved at stays, so
// two on the same day keep their order. Under visit_notes_edit, like every
// other update of posture_assessments. Shared with mobile/.
const props = defineProps<{
  assessment: { id: string; taken_at: string }
  /** Why it cannot move to that moment, or null. */
  refuse?: (takenAt: string) => string | null
}>()
const emit = defineEmits<{ done: []; cancel: [] }>()

const t = useT()
const supabase = useSupabaseClient()
const { showToast } = useToast()

const pad = (n: number) => String(n).padStart(2, '0')
const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const today = localDay(new Date())
const value = ref(localDay(new Date(props.assessment.taken_at)))
const moved = computed(() => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value.value) || value.value > today) return null
  const [y, m, d] = value.value.split('-').map(Number)
  const at = new Date(props.assessment.taken_at)
  at.setFullYear(y!, m! - 1, d!)
  return at.toISOString()
})
const refusal = computed(() => (moved.value ? (props.refuse?.(moved.value) ?? null) : null))

const busy = ref(false)
async function save() {
  if (!moved.value || refusal.value) return
  busy.value = true
  const { error } = await supabase.from('posture_assessments').update({ taken_at: moved.value }).eq('id', props.assessment.id)
  busy.value = false
  if (error) return showToast(error.message, 'error')
  emit('done')
}
</script>

<template>
  <UiConfirmDialog
    :title="t('Change the date of the assessment', 'Cambiar la fecha de la valoración')"
    :confirm-label="t('Save', 'Guardar')"
    :cancel-label="t('Cancel', 'Cancelar')"
    :busy="busy"
    :disabled="!moved || !!refusal"
    @confirm="save"
    @cancel="emit('cancel')"
  >
    <div class="flex flex-col gap-2">
      <UiDateInput v-model="value" :max="today" class="w-[180px]" :aria-label="t('Date', 'Fecha')" data-cy="posture-date-input" />
      <p v-if="refusal" class="text-[13px] text-warning-text" data-cy="posture-date-refusal">{{ refusal }}</p>
    </div>
  </UiConfirmDialog>
</template>
