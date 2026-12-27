<script setup lang="ts">
// Record, correct or end a patient's pregnancy (the web's PregnancyCard):
// only the due date is stored, the weeks are counted from it.
const props = defineProps<{ patient: { id: string; pregnancy_due_date: string | null; pregnancy_multiples: number | null; pregnancy_notes: string | null } }>()
const emit = defineEmits<{ saved: []; close: [] }>()
const supabase = useSupabaseClient()
const t = useT()
const { showToast } = useToast()
const confirm = useAppConfirm()

const dueDate = ref(props.patient.pregnancy_due_date ?? '')
const babies = ref(String(props.patient.pregnancy_multiples ?? 1))
const notes = ref(props.patient.pregnancy_notes ?? '')
const saving = ref(false)
const BABIES = computed(() => [
  { value: '1', label: t('One', 'Uno') },
  { value: '2', label: t('Twins', 'Gemelos') },
  { value: '3', label: t('Triplets', 'Trillizos') },
])

async function write(values: { pregnancy_due_date: string | null; pregnancy_multiples: number | null; pregnancy_notes: string | null }, done: string) {
  saving.value = true
  const { error } = await supabase.from('patients').update(values).eq('id', props.patient.id).select('id').single()
  saving.value = false
  if (error) {
    showToast(`${t('The pregnancy was not saved.', 'No se ha guardado el embarazo.')} (${error.message})`, 'error')
    return
  }
  showToast(done)
  emit('saved')
  emit('close')
}
function save() {
  if (!dueDate.value || saving.value) return
  void write({ pregnancy_due_date: dueDate.value, pregnancy_multiples: babies.value === '1' ? null : Number(babies.value), pregnancy_notes: notes.value.trim() || null }, t('Pregnancy saved', 'Embarazo guardado'))
}
async function end() {
  const sure = await confirm.ask({
    title: t('End the pregnancy?', '¿Finalizar el embarazo?'),
    body: t('The due date and its note are taken off the record.', 'La fecha prevista y su nota se quitan de la ficha.'),
    confirmLabel: t('End pregnancy', 'Finalizar embarazo'),
    cancelLabel: t('Cancel', 'Cancelar'),
    danger: true,
  })
  if (sure) void write({ pregnancy_due_date: null, pregnancy_multiples: null, pregnancy_notes: null }, t('Pregnancy ended', 'Embarazo finalizado'))
}
</script>

<template>
  <RecordSheet as="form" :title="t('Pregnancy', 'Embarazo')" cy="pregnancy-sheet" @submit.prevent="save" @close="emit('close')">
    <label class="block text-[13px] text-ink-muted">
      {{ t('Due date', 'Fecha prevista de parto') }}
      <UiInput v-model="dueDate" type="date" required class="mt-1 w-full" data-cy="pregnancy-due-input" />
    </label>
    <RecordChoice v-model="babies" :label="t('Babies', 'Bebés')" :options="BABIES" />
    <label class="block text-[13px] text-ink-muted">
      {{ t('Note', 'Nota') }}
      <UiTextarea v-model="notes" rows="3" maxlength="1000" class="mt-1 w-full" data-cy="pregnancy-notes" />
    </label>
    <template #footer>
      <AppButton type="submit" variant="primary" :disabled="saving || !dueDate" data-cy="pregnancy-save">{{ saving ? t('Saving…', 'Guardando…') : t('Save', 'Guardar') }}</AppButton>
      <AppButton v-if="patient.pregnancy_due_date" variant="quiet" class="!text-danger-text" :disabled="saving" data-cy="pregnancy-end" @click="end">{{ t('End pregnancy', 'Finalizar embarazo') }}</AppButton>
    </template>
  </RecordSheet>
</template>
