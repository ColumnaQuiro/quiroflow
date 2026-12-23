<script setup lang="ts">
// `startEditing`: opened from somewhere that shows the flags itself (My Day's
// patient column), so this is only the form; Done hands back with `done`.
const props = defineProps<{ patientId: string; startEditing?: boolean }>()
const emit = defineEmits<{ done: [] }>()

const supabase = useSupabaseClient()
const t = useT()
const { fire } = useAutomations()
const { can } = usePermission()
// patients_tags_remove: taking any tag off a patient. Adding one only needs
// patients_edit. The database enforces the same (patient_tag_removal_needs_permission).
function canRemoveTag(_tag: string) {
  return can('patients_tags_remove')
}

const chiefComplaint = ref('')
const diagnosis = ref('')
const goals = ref('')
const redFlags = ref('')
const yellowFlags = ref('')
const tags = ref<string[]>([])
const newTag = ref('')
const loading = ref(true)
const editing = ref(!!props.startEditing)

async function load() {
  loading.value = true
  const { data } = await supabase
    .from('patients')
    .select('chief_complaint, diagnosis, goals, red_flags, yellow_flags, tags')
    .eq('id', props.patientId)
    .maybeSingle()
  chiefComplaint.value = data?.chief_complaint ?? ''
  diagnosis.value = data?.diagnosis ?? ''
  goals.value = data?.goals ?? ''
  redFlags.value = data?.red_flags ?? ''
  yellowFlags.value = data?.yellow_flags ?? ''
  tags.value = data?.tags ?? []
  loading.value = false
}
watch(() => props.patientId, load, { immediate: true })

async function saveChiefComplaint() {
  await supabase.from('patients').update({ chief_complaint: chiefComplaint.value || null }).eq('id', props.patientId)
}
async function saveDiagnosis() {
  await supabase.from('patients').update({ diagnosis: diagnosis.value || null }).eq('id', props.patientId)
}
async function saveGoals() {
  await supabase.from('patients').update({ goals: goals.value || null }).eq('id', props.patientId)
}
async function saveRedFlags() {
  await supabase.from('patients').update({ red_flags: redFlags.value || null }).eq('id', props.patientId)
}
async function saveYellowFlags() {
  await supabase.from('patients').update({ yellow_flags: yellowFlags.value || null }).eq('id', props.patientId)
}

async function addTag() {
  const tag = newTag.value.trim()
  if (!tag || tags.value.includes(tag)) {
    newTag.value = ''
    return
  }
  tags.value = [...tags.value, tag]
  newTag.value = ''
  const { error } = await supabase.from('patients').update({ tags: tags.value }).eq('id', props.patientId)
  if (!error) fire('patient.tag_added', { patientId: props.patientId, tag })
}
async function removeTag(tag: string) {
  if (!canRemoveTag(tag)) return
  tags.value = tags.value.filter((t) => t !== tag)
  const { error } = await supabase.from('patients').update({ tags: tags.value }).eq('id', props.patientId)
  if (!error) fire('patient.tag_removed', { patientId: props.patientId, tag })
}

const flagRows = computed(() => {
  const rows: { text: string; dot: string }[] = []
  if (redFlags.value) rows.push({ text: redFlags.value, dot: 'bg-danger-text' })
  if (yellowFlags.value) rows.push({ text: yellowFlags.value, dot: 'bg-warning-accent' })
  if (chiefComplaint.value) rows.push({ text: chiefComplaint.value, dot: 'bg-ink-faint3' })
  if (diagnosis.value) rows.push({ text: diagnosis.value, dot: 'bg-ink-faint3' })
  if (goals.value) rows.push({ text: goals.value, dot: 'bg-ink-faint3' })
  return rows
})

// Done waits for the field being left to save, so whoever shows the flags
// reads them back with the change in.
async function toggleEditing() {
  if (!editing.value) {
    editing.value = true
    return
  }
  await Promise.all([saveChiefComplaint(), saveDiagnosis(), saveGoals(), saveRedFlags(), saveYellowFlags()])
  if (props.startEditing) emit('done')
  else editing.value = false
}

// A field saves as it is left. `settle` leaves the one being typed in and
// waits for what is still saving, for a dialog about to close (FlagsDialog).
const pendingSaves = new Set<Promise<unknown>>()
function track(save: Promise<unknown>) {
  pendingSaves.add(save)
  void save.finally(() => pendingSaves.delete(save))
}
async function settle() {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  await Promise.allSettled([...pendingSaves])
}
defineExpose({ settle })

// Ties each visible <label> to the field under it (for/id), so a screen
// reader announces the field by its name.
const fieldId = useId()
</script>

<template>
  <!-- While the record is read: the card's shape, not nothing. In the
       Clinical tab's dialog an empty body read as a dialog that had failed. -->
  <div v-if="loading" class="rounded-card border border-line bg-surface p-4 shadow-card" data-cy="flags-loading">
    <UiSkeleton class="h-4 w-24 rounded-ctlSm" />
    <div class="mt-3 space-y-2">
      <UiSkeleton class="h-3.5 w-full rounded-ctlSm" />
      <UiSkeleton class="h-3.5 w-2/3 rounded-ctlSm" />
    </div>
  </div>
  <div v-else class="rounded-card border border-danger-border bg-danger-bg3 p-4 shadow-card">
    <div class="flex items-center justify-between gap-2">
      <p class="text-[13.5px] font-semibold text-ink-700">{{ t('Flags', 'Alertas') }}</p>
      <button type="button" class="-mr-1.5 inline-flex h-8 items-center rounded-ctlSm px-1.5 text-[12.5px] font-normal text-brand-text outline-none hover:text-brand-hover focus-visible:shadow-focus touch:h-11" data-cy="flags-done" @click="toggleEditing">
        {{ editing ? t('Done', 'Listo') : t('Edit', 'Editar') }}
      </button>
    </div>

    <template v-if="!editing">
      <div v-if="flagRows.length > 0" class="mt-2.5 space-y-1.5">
        <div v-for="(row, i) in flagRows" :key="i" class="flex items-start gap-2">
          <span class="mt-[5px] h-[6px] w-[6px] shrink-0 rounded-full" :class="row.dot" />
          <p class="min-w-0 flex-1 whitespace-pre-wrap text-[12.5px] leading-snug text-ink-600">{{ row.text }}</p>
        </div>
      </div>
      <p v-else class="mt-2 text-[12.5px] text-ink-faint">{{ t('No flags recorded.', 'No hay alertas registradas.') }}</p>

      <div v-if="tags.length > 0" class="mt-3 flex flex-wrap gap-1.5 border-t border-danger-border pt-2.5">
        <span v-for="tag in tags" :key="tag" class="rounded-pill bg-chip-bg px-2 py-0.5 text-[11px] font-normal text-chip-text">{{ tag }}</span>
      </div>
    </template>

    <template v-else>
      <div class="mt-3 space-y-2.5">
        <div>
          <label :for="`${fieldId}-chiefComplaint`" class="block text-[11px] font-normal text-ink-muted2">{{ t('Chief complaint', 'Motivo de consulta') }}</label>
          <textarea :id="`${fieldId}-chiefComplaint`"
            v-model="chiefComplaint"
            rows="2"
            :placeholder="t('What brought them in', 'Qué le trae a consulta')"
            class="mt-1 w-full rounded-ctl border border-line-control bg-surface px-2.5 py-1.5 text-[12.5px] text-ink-700 focus:border-brand focus:outline-none"
            @blur="track(saveChiefComplaint())"
          ></textarea>
        </div>

        <div>
          <label :for="`${fieldId}-diagnosis`" class="block text-[11px] font-normal text-ink-muted2">{{ t('Diagnosis', 'Diagnóstico') }}</label>
          <textarea :id="`${fieldId}-diagnosis`"
            v-model="diagnosis"
            rows="2"
            :placeholder="t('Working diagnosis', 'Diagnóstico de trabajo')"
            class="mt-1 w-full rounded-ctl border border-line-control bg-surface px-2.5 py-1.5 text-[12.5px] text-ink-700 focus:border-brand focus:outline-none"
            @blur="track(saveDiagnosis())"
          ></textarea>
        </div>

        <div>
          <label :for="`${fieldId}-goals`" class="block text-[11px] font-normal text-ink-muted2">{{ t('Goals', 'Objetivos') }}</label>
          <textarea :id="`${fieldId}-goals`"
            v-model="goals"
            rows="2"
            :placeholder="t('Treatment goals', 'Objetivos del tratamiento')"
            class="mt-1 w-full rounded-ctl border border-line-control bg-surface px-2.5 py-1.5 text-[12.5px] text-ink-700 focus:border-brand focus:outline-none"
            @blur="track(saveGoals())"
          ></textarea>
        </div>

        <div>
          <label :for="`${fieldId}-redFlags`" class="block text-[11px] font-normal text-danger-text">{{ t('Red flags', 'Señales rojas') }}</label>
          <textarea :id="`${fieldId}-redFlags`"
            v-model="redFlags"
            rows="2"
            :placeholder="t('Urgent findings requiring immediate attention', 'Hallazgos urgentes que requieren atención inmediata')"
            class="mt-1 w-full rounded-ctl border border-danger-border bg-surface px-2.5 py-1.5 text-[12.5px] text-ink-700 focus:border-danger-text focus:outline-none"
            @blur="track(saveRedFlags())"
          ></textarea>
        </div>

        <div>
          <label :for="`${fieldId}-yellowFlags`" class="block text-[11px] font-normal text-warning-accent">{{ t('Yellow flags', 'Señales amarillas') }}</label>
          <textarea :id="`${fieldId}-yellowFlags`"
            v-model="yellowFlags"
            rows="2"
            :placeholder="t('Psychosocial or risk factors to keep in mind', 'Factores psicosociales o de riesgo a tener en cuenta')"
            class="mt-1 w-full rounded-ctl border border-warning-border bg-surface px-2.5 py-1.5 text-[12.5px] text-ink-700 focus:border-warning-accent focus:outline-none"
            @blur="track(saveYellowFlags())"
          ></textarea>
        </div>

        <div>
          <label class="block text-[11px] font-normal text-ink-muted2">{{ t('Tags', 'Etiquetas') }}</label>
          <div class="mt-1 flex flex-wrap items-center gap-1.5">
            <span v-for="tag in tags" :key="tag" data-cy="patient-tag" :data-tag="tag" class="inline-flex items-center gap-1 rounded-pill bg-chip-bg px-2 py-0.5 text-[11px] font-normal text-chip-text">
              {{ tag }}
              <button
                v-if="canRemoveTag(tag)"
                type="button"
                data-cy="patient-tag-remove"
                :aria-label="t(`Remove tag ${tag}`, `Quitar la etiqueta ${tag}`)"
                class="relative -mr-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full text-ink-faint outline-none hover:text-ink-600 focus-visible:shadow-focus touch:after:absolute touch:after:-inset-3 touch:after:content-['']"
                @click="removeTag(tag)"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true" class="h-3 w-3"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
              <span v-else data-cy="patient-tag-locked" class="sr-only">{{ t('(your role cannot remove tags)', '(tu rol no puede quitar etiquetas)') }}</span>
            </span>
            <input
              v-model="newTag"
              type="text"
              :placeholder="t('+ Add tag', '+ Añadir etiqueta')"
              class="h-7 w-32 rounded-ctlSm border border-line-control bg-surface px-2 text-[12px] text-ink-700 placeholder-ink-faint2 focus:border-brand focus:outline-none touch:h-10"
              @keydown.enter.prevent="addTag"
              @blur="track(addTag())"
            />
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
