<script setup lang="ts">
// The Pizarra from start to finish: choose what to draw on, draw
// (WhiteboardBoard), then save it. Approved canvas "Pizarra en consulta"
// (8g11QjVD…), screens 1-3. Renders nothing until open() is called, so each
// place that offers a Pizarra draws its own button.
//
// Saving always files the drawing in Archivos as a PNG, under the same path
// and row every other upload uses (FilesTab), so it is a file like any other:
// thumbnailed, renamed, deleted, exported. "En la nota de la visita de hoy"
// links it to the appointment (patient_files.appointment_id) and the visit
// shows it beside its note (WhiteboardVisitBoards) -- a reference, not an
// image inside the note, which the staff app's note editor would wipe
// (20261212130000_patient_files_visit_and_patient_note.sql). "Enviar al
// paciente" goes through /api/patients/files/share, which shares it, keeps the
// note that goes with it and sends the push.
//
// Props rather than the account store, because the staff app has no store:
// the same component runs there, auto-imported from root components/.

const props = defineProps<{
  accountId: string
  patientId: string
  teamMemberId: string | null
  /** The visit it is drawn in, when there is one. */
  appointmentId?: string | null
  /** "Lucía Marín", for the board's title. */
  patientName?: string
  /** "Lucía", for "Nota para Lucía". */
  patientFirstName?: string
}>()
const emit = defineEmits<{ saved: [fileId: string] }>()

const supabase = useSupabaseClient()
const t = useT()
const clinicType = useClinicType()
const { showToast } = useToast()

type Stage = 'closed' | 'pick' | 'draw' | 'save'
const stage = ref<Stage>('closed')

// --- 1. what to draw on ------------------------------------------------------

interface Choice {
  key: string
  label: string
  thumb: string
  background: () => Promise<{ src: string; width: number; height: number }>
}
const picked = ref('spine')
const posture = ref<{ path: string; takenAt: string } | null>(null)
let objectUrl: string | null = null

const choices = computed<Choice[]>(() => {
  const list: Choice[] = WHITEBOARD_TEMPLATES.map((tpl) => ({
    key: tpl.key,
    label: t(tpl.label[0], tpl.label[1]),
    thumb: whiteboardTemplateDataUrl(tpl.key),
    background: async () => ({ src: whiteboardTemplateDataUrl(tpl.key), width: tpl.width, height: tpl.height }),
  }))
  const p = posture.value
  // Not offered when the clinic switched posture off (Settings › Clinic type).
  if (p && clinicType.on('posture')) {
    list.push({
      key: 'posture',
      label: `${t('Last posture photo', 'Última foto de postura')} · ${new Date(p.takenAt).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short' })}`,
      thumb: postureThumb.value,
      background: () => postureBackground(p.path),
    })
  }
  return list
})
const pickedChoice = computed(() => choices.value.find((c) => c.key === picked.value) ?? choices.value[0])

const postureThumb = ref('')
async function loadPosture() {
  posture.value = null
  postureThumb.value = ''
  // Needs visit_notes_access; without it the choice simply is not offered.
  const { data } = await supabase
    .from('posture_assessments')
    .select('views, taken_at')
    .eq('patient_id', props.patientId)
    .eq('kind', 'posture')
    .order('taken_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const views = (data?.views ?? null) as Record<string, { photo?: string } | undefined> | null
  const path = views?.front?.photo ?? views?.back?.photo ?? null
  if (!data || !path) return
  posture.value = { path, takenAt: data.taken_at }
  const { data: signed } = await supabase.storage.from('patient-files').createSignedUrl(path, 600)
  postureThumb.value = signed?.signedUrl ?? ''
}

// Downloaded and drawn from a blob: URL, not the signed URL, so the canvas
// stays exportable -- a cross-origin image would taint it and toBlob would
// throw.
async function postureBackground(path: string) {
  const { data, error } = await supabase.storage.from('patient-files').download(path)
  if (error || !data) throw new Error('posture photo unavailable')
  if (objectUrl) URL.revokeObjectURL(objectUrl)
  objectUrl = URL.createObjectURL(data)
  const img = new Image()
  img.src = objectUrl
  await img.decode()
  const scale = Math.min(1, 1200 / Math.max(img.naturalWidth, img.naturalHeight))
  return { src: objectUrl, width: Math.round(img.naturalWidth * scale), height: Math.round(img.naturalHeight * scale) }
}

function open() {
  picked.value = 'spine'
  stage.value = 'pick'
  loadPosture()
}
defineExpose({ open })

// --- 2. drawing --------------------------------------------------------------

const board = ref<{ exportPng: () => Promise<Blob>; previewUrl: () => string } | null>(null)
const background = ref<{ src: string; width: number; height: number } | null>(null)
const opening = ref(false)
const boardTitle = computed(() => [props.patientName, t('Whiteboard', 'Pizarra'), pickedChoice.value?.label].filter(Boolean).join(' · '))

async function startDrawing() {
  const choice = pickedChoice.value
  if (!choice) return
  opening.value = true
  try {
    background.value = await choice.background()
    stage.value = 'draw'
  } catch {
    showToast(t("Couldn't open that photo. Choose another background.", 'No se ha podido abrir esa foto. Elige otro fondo.'), 'error')
  } finally {
    opening.value = false
  }
}

function closeAll() {
  stage.value = 'closed'
  background.value = null
  if (objectUrl) URL.revokeObjectURL(objectUrl)
  objectUrl = null
}

// --- 3. saving ---------------------------------------------------------------

const preview = ref('')
const name = ref('')
const inVisit = ref(true)
const sendToPatient = ref(true)
const patientNote = ref('')
const saving = ref(false)
const saveError = ref('')

function toSave() {
  preview.value = board.value?.previewUrl() ?? ''
  if (!name.value) {
    const day = new Date().toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short' })
    name.value = `${t('Whiteboard', 'Pizarra')} · ${day}`
  }
  saveError.value = ''
  stage.value = 'save'
}

async function save() {
  if (!board.value || saving.value) return
  saving.value = true
  saveError.value = ''
  // Snapshotted before any await: My Day keeps one pane mounted across
  // patients (see FilesTab.uploadFiles), so props can change under a save.
  const accountId = props.accountId
  const patientId = props.patientId
  const appointmentId = props.appointmentId ?? null
  try {
    const blob = await board.value.exportPng()
    const fileName = `${name.value.trim() || t('Whiteboard', 'Pizarra')}.png`
    const path = `${accountId}/${patientId}/${Date.now()}-${sanitizeStorageFilename(fileName)}`
    const { error: uploadError } = await supabase.storage.from('patient-files').upload(path, blob, { contentType: 'image/png' })
    if (uploadError) throw uploadError
    const row = {
      account_id: accountId,
      patient_id: patientId,
      storage_path: path,
      file_name: fileName,
      file_type: 'image/png',
      size_bytes: blob.size,
      uploaded_by: props.teamMemberId,
      appointment_id: appointmentId && inVisit.value ? appointmentId : null,
    }
    const { data: inserted, error: insertError } = await supabase
      .from('patient_files')
      .insert(row)
      .select('id')
      .single()
    if (insertError || !inserted) throw insertError ?? new Error('insert failed')
    const fileId = inserted.id
    useStaffFetch('/api/patients/files/compress', { method: 'POST', body: { fileId } }).catch(() => {})

    if (sendToPatient.value) {
      try {
        await useStaffFetch('/api/patients/files/share', { method: 'POST', body: { fileId, note: patientNote.value } })
        showToast(t('Saved and sent to the patient.', 'Guardada y enviada al paciente.'), 'success')
      } catch {
        // The drawing is safe in Archivos; only the send failed.
        showToast(t('Saved in Files, but it could not be sent. Share it from Files.', 'Guardada en Archivos, pero no se ha podido enviar. Compártela desde Archivos.'), 'error')
      }
    } else {
      showToast(t('Saved in Files.', 'Guardada en Archivos.'), 'success')
    }
    emit('saved', fileId)
    name.value = ''
    patientNote.value = ''
    closeAll()
  } catch {
    saveError.value = t("It couldn't be saved. Check the connection and try again.", 'No se ha podido guardar. Revisa la conexión e inténtalo de nuevo.')
  } finally {
    saving.value = false
  }
}

onBeforeUnmount(() => {
  if (objectUrl) URL.revokeObjectURL(objectUrl)
})
</script>

<template>
  <Teleport v-if="stage !== 'closed'" to="body">
    <!-- 1. Nueva pizarra -->
    <div v-if="stage === 'pick'" class="fixed inset-0 z-[70] flex items-end justify-center bg-scrim/40 sm:items-center sm:p-4" v-backdrop-close="closeAll">
      <div role="dialog" aria-modal="true" :aria-label="t('New whiteboard', 'Nueva pizarra')" class="flex max-h-[92vh] w-full max-w-[760px] flex-col gap-5 overflow-y-auto rounded-t-card bg-surface p-5 pb-[calc(20px+env(safe-area-inset-bottom))] shadow-popover sm:rounded-card sm:p-7" data-cy="whiteboard-picker">
        <div class="flex items-start gap-3">
          <div class="flex flex-1 flex-col gap-1">
            <h2 class="text-[19px] font-semibold text-ink-900">{{ t('New whiteboard', 'Nueva pizarra') }}</h2>
            <p class="text-[13.5px] text-ink-muted">{{ appointmentId ? t("Choose what you'll draw on. It will be saved with today's visit.", 'Elige sobre qué vas a dibujar. Se guardará en la visita de hoy.') : t("Choose what you'll draw on. It will be saved in Files.", 'Elige sobre qué vas a dibujar. Se guardará en Archivos.') }}</p>
          </div>
          <button type="button" class="inline-flex h-11 w-11 items-center justify-center rounded-ctl text-ink-muted hover:bg-surface-subtle" :aria-label="t('Close', 'Cerrar')" @click="closeAll">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-3.5">
          <button
            v-for="c in choices"
            :key="c.key"
            type="button"
            class="flex flex-col overflow-hidden rounded-[12px] border bg-surface text-left"
            :class="picked === c.key ? 'border-ink-900 ring-1 ring-ink-900' : 'border-line hover:border-line-controlHover'"
            :aria-pressed="picked === c.key"
            :data-cy="`whiteboard-template-${c.key}`"
            @click="picked = c.key"
            @dblclick="picked = c.key; startDrawing()"
          >
            <span class="flex h-[104px] items-center justify-center border-b border-line-divider bg-surface-subtle sm:h-[124px]">
              <img v-if="c.thumb" :src="c.thumb" alt="" class="h-[88%] w-auto object-contain" :class="c.key === 'posture' ? 'h-full w-full object-cover' : ''">
            </span>
            <span class="px-3.5 py-3 text-[14px] text-ink-900">{{ c.label }}</span>
          </button>
        </div>
        <div class="flex items-center justify-end gap-2">
          <UiBtn size="lg" variant="ghost" @click="closeAll">{{ t('Cancel', 'Cancelar') }}</UiBtn>
          <UiBtn size="lg" variant="primary" :disabled="opening" data-cy="whiteboard-open" @click="startDrawing">{{ opening ? t('Opening…', 'Abriendo…') : t('Open full screen', 'Abrir en pantalla completa') }}</UiBtn>
        </div>
      </div>
    </div>

    <!-- 2. The board. Kept mounted while saving, so "Seguir dibujando" goes back to the same drawing. -->
    <WhiteboardBoard
      v-if="(stage === 'draw' || stage === 'save') && background"
      ref="board"
      :title="boardTitle"
      :background="background"
      @done="toSave"
      @close="closeAll"
    />

    <!-- 3. Guardar pizarra -->
    <div v-if="stage === 'save'" class="fixed inset-0 z-[75] flex items-end justify-center bg-scrim/40 sm:items-center sm:p-4" v-backdrop-close="() => { stage = 'draw' }">
      <div role="dialog" aria-modal="true" :aria-label="t('Save whiteboard', 'Guardar pizarra')" class="flex max-h-[92vh] w-full max-w-[760px] flex-col gap-5 overflow-y-auto rounded-t-card bg-surface p-5 pb-[calc(20px+env(safe-area-inset-bottom))] shadow-popover sm:flex-row sm:gap-7 sm:rounded-card sm:p-7" data-cy="whiteboard-save">
        <div class="hidden w-[200px] shrink-0 flex-col gap-2.5 sm:flex">
          <div class="flex h-[280px] items-center justify-center overflow-hidden rounded-[12px] border border-line-divider bg-surface-subtle">
            <img v-if="preview" :src="preview" :alt="t('Thumbnail of the drawing', 'Miniatura del dibujo')" class="max-h-full max-w-full object-contain">
          </div>
          <p class="text-[13px] text-ink-muted">{{ pickedChoice?.label }}</p>
        </div>
        <div class="flex min-w-0 flex-1 flex-col gap-4">
          <h2 class="text-[19px] font-semibold text-ink-900">{{ t('Save whiteboard', 'Guardar pizarra') }}</h2>
          <label class="flex flex-col gap-1.5">
            <span class="text-[13px] text-ink-muted">{{ t('Name', 'Nombre') }}</span>
            <input v-model="name" class="h-11 rounded-ctl border border-line-control bg-surface px-3 text-[15px] text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand" data-cy="whiteboard-name">
          </label>
          <div>
            <div class="flex min-h-[52px] items-center gap-3.5 border-t border-line-divider text-[15px] text-ink-900">
              <span class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] bg-ink-900 text-surface" aria-hidden="true">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7" /></svg>
              </span>
              <span class="flex-1">{{ t("In the patient's Files", 'En Archivos de la ficha') }}</span>
              <span class="text-[13px] text-ink-muted">{{ t('Always', 'Siempre') }}</span>
            </div>
            <label v-if="appointmentId" class="flex min-h-[52px] cursor-pointer items-center gap-3.5 border-t border-line-divider text-[15px] text-ink-900">
              <input v-model="inVisit" type="checkbox" class="h-5 w-5 shrink-0 rounded-[5px] accent-ink-900" data-cy="whiteboard-in-visit">
              <span class="flex-1">{{ t("With today's visit note", 'En la nota de la visita de hoy') }}</span>
            </label>
            <div class="flex min-h-[60px] items-center gap-3.5 border-t border-line-divider py-2 text-[15px] text-ink-900">
              <span class="flex flex-1 flex-col gap-0.5">
                <span>{{ t('Send to the patient', 'Enviar al paciente') }}</span>
                <span class="text-[13px] text-ink-muted">{{ t("They'll see it in their app, under Documents, with your note.", 'Lo verá en su app, en Documentos, con tu nota.') }}</span>
              </span>
              <button
                type="button"
                role="switch"
                :aria-checked="sendToPatient"
                :aria-label="t('Send to the patient', 'Enviar al paciente')"
                class="relative h-[26px] w-11 shrink-0 rounded-full transition-colors"
                :class="sendToPatient ? 'bg-ink-900' : 'bg-toggle-off'"
                data-cy="whiteboard-send"
                @click="sendToPatient = !sendToPatient"
              >
                <span class="absolute top-[3px] h-5 w-5 rounded-full bg-surface shadow-card transition-[left]" :class="sendToPatient ? 'left-[21px]' : 'left-[3px]'" />
              </button>
            </div>
          </div>
          <label v-if="sendToPatient" class="flex flex-col gap-1.5">
            <span class="text-[13px] text-ink-muted">{{ patientFirstName ? t(`Note for ${patientFirstName}`, `Nota para ${patientFirstName}`) : t('Note for the patient', 'Nota para el paciente') }}</span>
            <textarea
              v-model="patientNote"
              rows="3"
              maxlength="2000"
              class="resize-none rounded-ctl border border-line-control bg-surface px-3 py-2.5 text-[15px] leading-normal text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
              :placeholder="t('What we saw today…', 'Lo que vimos hoy…')"
              data-cy="whiteboard-patient-note"
            />
          </label>
          <p v-if="saveError" class="text-[13px] text-danger-text">{{ saveError }}</p>
          <div class="flex justify-end gap-2 pt-1">
            <UiBtn size="lg" variant="ghost" :disabled="saving" @click="stage = 'draw'">{{ t('Keep drawing', 'Seguir dibujando') }}</UiBtn>
            <UiBtn size="lg" variant="primary" :disabled="saving" data-cy="whiteboard-save-btn" @click="save">
              {{ saving ? t('Saving…', 'Guardando…') : sendToPatient ? t('Save and send', 'Guardar y enviar') : t('Save', 'Guardar') }}
            </UiBtn>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
