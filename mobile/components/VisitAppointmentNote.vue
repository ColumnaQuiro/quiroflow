<script setup lang="ts">
// The appointment's own note -- "llega tarde", "traer radiografías" -- which
// is not the clinical note: whoever books writes it, and it is on the
// calendar's tile. One grey line on the visit; a tap opens it to write.
const props = defineProps<{ appointmentId: string; note: string | null; readOnly: boolean }>()
const emit = defineEmits<{ saved: [note: string | null] }>()
const t = useT()
const supabase = useSupabaseClient()
const { showToast } = useToast()

const open = ref(false)
const draft = ref('')
const saving = ref(false)
const failed = ref(false)
function edit() {
  draft.value = props.note ?? ''
  failed.value = false
  open.value = true
}
async function save() {
  if (saving.value) return
  const note = draft.value.trim() || null
  if (note === (props.note?.trim() || null)) return void (open.value = false)
  saving.value = true
  failed.value = false
  // A row the policies refuse comes back empty, not as an error.
  const { data, error } = await supabase.from('appointments').update({ note }).eq('id', props.appointmentId).select('id')
  saving.value = false
  if (error || !data?.length) return void (failed.value = true)
  emit('saved', note)
  open.value = false
  showToast(note ? t('Note saved.', 'Nota guardada.') : t('Note removed.', 'Nota borrada.'))
}
</script>

<template>
  <component
    :is="readOnly ? 'div' : 'button'"
    v-if="note || !readOnly"
    :type="readOnly ? undefined : 'button'"
    class="flex min-h-11 w-full items-center gap-2 border-t border-line-row py-2 text-left text-[14px]"
    data-cy="visit-appointment-note"
    @click="!readOnly && edit()"
  >
    <span class="min-w-0 flex-1" :class="note ? 'line-clamp-2 whitespace-pre-wrap text-ink-900' : 'text-ink-muted'">{{ note || t('Add a note to the appointment', 'Añadir una nota a la cita') }}</span>
    <AppChevron v-if="!readOnly" dir="right" :size="14" class="shrink-0 text-ink-muted" />
  </component>

  <AppSheet v-if="open" framed :width="440" cy="visit-appointment-note-sheet" class="px-4 pb-[max(env(safe-area-inset-bottom),1rem)]" :label="t('Appointment note', 'Nota de la cita')" @close="open = false">
    <p class="pt-1 text-[17px] font-semibold text-ink-900">{{ t('Appointment note', 'Nota de la cita') }}</p>
    <p class="mt-0.5 text-[13px] text-ink-muted">{{ t('For the team: it shows on the calendar. It is not the clinical note.', 'Para el equipo: se ve en el calendario. No es la nota clínica.') }}</p>
    <textarea v-model="draft" rows="4" class="mt-3 block w-full resize-none rounded-ctl border border-line-control bg-surface px-3 py-2.5 text-[16px] leading-[1.45] text-ink-900 placeholder:text-ink-faint focus:border-brand focus:outline-none" :placeholder="t('Quick note for this visit…', 'Nota rápida para esta visita…')" :aria-label="t('Appointment note', 'Nota de la cita')" data-cy="visit-appointment-note-input" />
    <p v-if="failed" class="mt-2 text-[13px] text-danger-text" role="alert">{{ t('The note could not be saved. Try again.', 'No se ha podido guardar la nota. Vuelve a intentarlo.') }}</p>
    <AppButton variant="primary" class="mt-3 w-full" :disabled="saving" data-cy="visit-appointment-note-save" @click="save">{{ saving ? t('Saving…', 'Guardando…') : t('Save', 'Guardar') }}</AppButton>
  </AppSheet>
</template>
