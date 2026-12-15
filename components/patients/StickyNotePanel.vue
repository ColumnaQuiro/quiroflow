<script setup lang="ts">
// `startEditing`: see FlagsPanel -- the form only, handing back with `done`.
const props = defineProps<{ patientId: string; startEditing?: boolean }>()
const emit = defineEmits<{ done: [] }>()

const supabase = useSupabaseClient()
const t = useT()
const { can } = usePermission()

// The same patients.sticky_note the calendar's appointment hover card edits
// (components/calendar/AppointmentHoverCard.vue) -- surfaced here too so a
// note that only ever showed on hover is visible on the record itself, which
// is where PracticeHub shows it and where the imported ones land.
const stickyNote = ref('')
const loading = ref(true)
const editing = ref(!!props.startEditing)
const saving = ref(false)
const saveError = ref('')
// A read that failed is not "no note". Showing it as empty and letting the
// pen open would save '' over the note the patient really has, on the first
// blur. So a failed read says so and the note stays read-only until it loads.
const loadError = ref(false)

async function load() {
  loading.value = true
  loadError.value = false
  const { data, error } = await supabase.from('patients').select('sticky_note').eq('id', props.patientId).maybeSingle()
  if (error) {
    loadError.value = true
    editing.value = false
  }
  stickyNote.value = data?.sticky_note ?? ''
  loading.value = false
}
watch(() => props.patientId, load, { immediate: true })

// patients_edit is what the update needs (RLS "staff update patients"), and
// without it RLS updates nothing rather than failing -- so the rows updated
// are read back. The note used to read as saved and be gone on reload.
async function save() {
  if (loadError.value) return
  saving.value = true
  saveError.value = ''
  const { data, error } = await supabase.from('patients').update({ sticky_note: stickyNote.value.trim() || null }).eq('id', props.patientId).select('id')
  if (error || !data?.length) saveError.value = error ? `${t('The note was not saved.', 'No se ha guardado la nota.')} (${error.message})` : t('The note was not saved: your role cannot edit this patient.', 'No se ha guardado la nota: tu rol no puede editar este paciente.')
  saving.value = false
}

async function toggleEditing() {
  if (!editing.value) {
    editing.value = true
    return
  }
  await save()
  if (saveError.value) return
  if (props.startEditing) emit('done')
  else editing.value = false
}
</script>

<template>
  <!-- No yellow card since 11 Dec 2026 (canvas «Pacientes — lujo y
       simplicidad»): a heading, the note, a pen. It sits in the record's left
       column, where PracticeHub keeps it. -->
  <section v-if="!loading" data-cy="sticky-note" :aria-label="t('Pinned note', 'Nota fija')">
    <div class="flex items-center">
      <h2 class="flex-1 text-[14px] font-medium text-ink-900">{{ t('Pinned note', 'Nota fija') }}</h2>
      <button
        v-if="can('patients_edit') && !editing && !loadError"
        type="button"
        class="-my-1 flex h-7 w-7 items-center justify-center rounded-ctlSm text-ink-muted2 outline-none hover:bg-surface-subtle hover:text-ink-900 focus-visible:shadow-focus touch:h-10 touch:w-10"
        :title="t('Edit the pinned note', 'Editar la nota fija')"
        :aria-label="t('Edit the pinned note', 'Editar la nota fija')"
        data-cy="sticky-note-edit"
        @click="toggleEditing"
      >
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true" class="h-4 w-4"><path d="M10.5 2.5l3 3-8 8H2.5v-3z" /></svg>
      </button>
      <button
        v-else-if="editing"
        type="button"
        class="text-[13px] text-ink-700 underline decoration-line-control underline-offset-[3px] outline-none hover:decoration-ink-700 focus-visible:shadow-focus disabled:opacity-50"
        :disabled="saving"
        data-cy="sticky-note-done"
        @click="toggleEditing"
      >
        {{ t('Done', 'Listo') }}
      </button>
    </div>

    <p v-if="loadError" role="alert" class="mt-3 text-[13.5px] text-danger-text" data-cy="sticky-note-load-error">{{ t('The note could not be loaded. Reload the page before editing it.', 'No se ha podido cargar la nota. Recarga la página antes de editarla.') }}</p>
    <template v-else-if="!editing">
      <p v-if="stickyNote" class="mt-3 whitespace-pre-wrap break-words text-[13.5px] leading-[1.55] text-ink-900">{{ stickyNote }}</p>
      <p v-else class="mt-3 text-[13.5px] text-ink-muted2">{{ t('No note.', 'Sin nota.') }}</p>
    </template>

    <textarea
      v-else
      v-model="stickyNote"
      rows="4"
      :placeholder="t('A note that stays on this patient. It also shows on the calendar when you hover over one of their appointments.', 'Una nota que se queda en este paciente. También aparece en el calendario al pasar el ratón por una de sus citas.')"
      class="mt-3 w-full rounded-ctl border border-line-control bg-surface px-2.5 py-2 text-[13.5px] leading-[1.5] text-ink-900 focus:border-ink-900 focus:outline-none"
      @blur="save"
    ></textarea>
    <p v-if="saveError" role="alert" class="mt-1.5 text-[12.5px] text-danger-text" data-cy="sticky-note-error">{{ saveError }}</p>
  </section>
</template>
