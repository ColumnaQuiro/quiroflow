<script setup lang="ts">
// The clinical reports written about this patient (patient_letters), as the
// web's LettersTab and through the same usePatientLetters: start one from a
// template or blank, write it, and hand over its PDF -- the share sheet
// prints it, saves it or mails it. Writing needs patients_edit, deleting
// patient_docs_delete; anyone who sees the record can read them.
import { letterFileName } from '../../utils/letters'

const props = defineProps<{ patientId: string }>()
const t = useT()
const { can } = usePermission()
const { showToast } = useToast()
const { formatShortDateYear } = useDates()
const confirm = useAppConfirm()
const { letters, templates, loading, failed, load, editing, title, body, showLogo, clinicalOmitted, drafting, saving, newLetter, openLetter, closeEditor, save, busyId, fetchPdf, remove } = usePatientLetters(() => props.patientId)
onMounted(load)

const choosing = ref(false)
const readOnly = computed(() => !can('patients_edit'))
const current = computed(() => letters.value.find((l) => l.id === editing.value?.id) ?? null)

async function start(templateId: string | null) {
  await newLetter(templateId)
  if (editing.value) choosing.value = false
}

// What was open is compared before closing, so a report is not lost to a
// swipe down.
let opened = ''
const snapshot = () => JSON.stringify([title.value, body.value, showLogo.value])
watch(editing, (e) => {
  if (e) opened = snapshot()
})
async function close() {
  const unsaved = !readOnly.value && (!editing.value?.id || snapshot() !== opened)
  if (unsaved && !(await confirm.ask({ title: t('Discard changes?', '¿Descartar los cambios?'), confirmLabel: t('Discard', 'Descartar'), cancelLabel: t('Keep editing', 'Seguir editando'), danger: true }))) return
  closeEditor()
}

async function share() {
  const letter = current.value
  if (!letter) return
  const blob = await fetchPdf(letter, false)
  if (!blob) return
  const result = await shareReportFile(blob, letterFileName(letter.title, letter.created_at), 'application/pdf')
  const note = shareReportMessage(result, t)
  if (note) showToast(note, result.ok ? 'success' : 'error')
}
async function askRemove() {
  const letter = current.value
  if (!letter) return
  const sure = await confirm.ask({
    title: t(`Delete “${letter.title}”?`, `¿Eliminar «${letter.title}»?`),
    body: t('It is removed from the record. Copies already printed or sent are not affected.', 'Se quita de la ficha. Las copias ya impresas o enviadas no cambian.'),
    confirmLabel: t('Delete report', 'Eliminar informe'),
    cancelLabel: t('Cancel', 'Cancelar'),
    danger: true,
  })
  if (!sure || !(await remove(letter))) return
  closeEditor()
}
</script>

<template>
  <RecordSection :title="t('Clinical reports', 'Informes clínicos')" :action="can('patients_edit') ? t('New report', 'Nuevo informe') : undefined" action-cy="letter-new" data-cy="patient-letters" @action="choosing = true">
    <UiSkeleton v-if="loading" class="mt-2 h-4 w-44 rounded-ctlSm" />
    <p v-else-if="failed" class="mt-1.5 text-[13px] text-danger-text">
      {{ t('Could not load the reports.', 'No se han podido cargar los informes.') }}
      <button type="button" class="min-h-11 underline underline-offset-[3px]" @click="load">{{ t('Try again', 'Reintentar') }}</button>
    </p>
    <p v-else-if="!letters.length" class="mt-1.5 text-[13px] text-ink-faint">{{ t('No clinical reports yet.', 'Aún no hay informes clínicos.') }}</p>
    <ul v-else class="mt-1">
      <li v-for="l in letters" :key="l.id" class="border-t border-line-divider first:border-t-0">
        <button type="button" class="flex min-h-[52px] w-full items-center gap-2 py-1.5 text-left active:opacity-60" data-cy="letter-open" @click="openLetter(l)">
          <span class="min-w-0 flex-1">
            <span class="block truncate text-[14px] text-ink-900">{{ l.title }}</span>
            <span class="block truncate text-[13px] text-ink-muted">{{ [formatShortDateYear(l.created_at), l.author?.full_name].filter(Boolean).join(' · ') }}</span>
          </span>
          <AppChevron :size="12" />
        </button>
      </li>
    </ul>

    <RecordSheet v-if="choosing" :title="t('New report', 'Nuevo informe')" cy="letter-new-menu" @close="choosing = false">
      <div>
        <button v-for="tpl in templates" :key="tpl.id" type="button" :disabled="drafting" class="flex min-h-12 w-full items-center border-b border-line-divider py-2 text-left text-[15px] text-ink-900 active:bg-surface-subtle disabled:opacity-50" data-cy="letter-new-template" @click="start(tpl.id)">{{ tpl.name }}</button>
        <button type="button" :disabled="drafting" class="flex min-h-12 w-full items-center py-2 text-left text-[15px] text-ink-900 active:bg-surface-subtle disabled:opacity-50" data-cy="letter-new-blank" @click="start(null)">{{ t('Blank report', 'Informe en blanco') }}</button>
      </div>
      <p v-if="drafting" role="status" class="text-[13px] text-ink-muted">{{ t('Preparing…', 'Preparando…') }}</p>
    </RecordSheet>

    <RecordSheet v-if="editing" tall :width="640" :title="editing.id ? t('Clinical report', 'Informe clínico') : t('New report', 'Nuevo informe')" cy="letter-editor" @close="close">
      <p v-if="clinicalOmitted" class="text-[13px] leading-snug text-warning-text" data-cy="letter-clinical-omitted">{{ t('This template asks for the chief complaint and diagnosis, which only someone allowed to see clinical notes can fill in. They have been left blank.', 'Esta plantilla pide el motivo de consulta y el diagnóstico, que solo puede rellenar quien ve las notas clínicas. Se han dejado en blanco.') }}</p>
      <label class="block text-[13px] text-ink-muted">
        {{ t('Title', 'Título') }}
        <UiInput v-model="title" maxlength="200" :readonly="readOnly" :placeholder="t('Clinical report', 'Informe clínico')" class="mt-1 w-full" data-cy="letter-title-input" />
      </label>
      <LettersEditor v-model="body" :readonly="readOnly" />
      <label v-if="!readOnly" class="flex min-h-11 items-center gap-3 text-[15px] text-ink-900">
        <input v-model="showLogo" type="checkbox" class="h-5 w-5 rounded border-line-control text-ink-900 focus:ring-ink-500" data-cy="letter-logo" />
        {{ t('Print the clinic’s logo', 'Imprimir el logotipo de la clínica') }}
      </label>
      <template #footer>
        <AppButton v-if="!readOnly" variant="primary" :disabled="saving" data-cy="letter-save" @click="save">{{ saving ? t('Saving…', 'Guardando…') : t('Save report', 'Guardar informe') }}</AppButton>
        <!-- The PDF is of what is saved. -->
        <div v-if="current" class="grid gap-2" :class="can('patient_docs_delete') ? 'grid-cols-2' : ''">
          <AppButton v-if="can('patient_docs_delete')" variant="danger" data-cy="letter-delete" @click="askRemove">{{ t('Delete', 'Eliminar') }}</AppButton>
          <AppButton :disabled="busyId === current.id" data-cy="letter-download" @click="share">{{ busyId === current.id ? t('Preparing…', 'Preparando…') : t('Share the PDF', 'Compartir el PDF') }}</AppButton>
        </div>
      </template>
    </RecordSheet>
  </RecordSection>
</template>
