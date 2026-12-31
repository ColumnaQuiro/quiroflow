<script setup lang="ts">
// What can be done with one of the patient's files: open it, hand a copy
// over, rename it, send it to them protected by a password, and
// delete it. The last two are the web's Files tab (usePatientFileActions):
// inbox_access to send, patient_files_delete to delete.
import type { SendChannel } from '../../utils/sendRoutes'
import { editableFileName, renamedFileName } from '../../utils/renameFile'

interface FileRow {
  id: string
  file_name: string
  file_type: string | null
  storage_path: string | null
  thumb_path?: string | null
}
const props = defineProps<{ patientId: string; file: FileRow }>()
const emit = defineEmits<{ open: []; renamed: [name: string]; deleted: []; close: [] }>()
const supabase = useSupabaseClient()
const t = useT()
const { can } = usePermission()
const { showToast } = useToast()
const confirm = useAppConfirm()
const logAccess = useAccessLog()

const mode = ref<'menu' | 'rename' | 'protect'>('menu')
const title = computed(() => (mode.value === 'rename' ? t('Rename file', 'Renombrar archivo') : mode.value === 'protect' ? t('Send with a password', 'Enviar con contraseña') : props.file.file_name))
const rowClass = 'flex min-h-12 w-full items-center border-b border-line-divider py-2 text-left text-[15px] last:border-b-0 active:bg-surface-subtle disabled:opacity-50'

// ---- a copy: the app's share sheet saves it, prints it or passes it on
const sharing = ref(false)
async function download() {
  if (!props.file.storage_path || sharing.value) return
  sharing.value = true
  try {
    const { data, error } = await supabase.storage.from('patient-files').download(props.file.storage_path)
    if (error || !data) {
      showToast(t('Could not open the file.', 'No se ha podido abrir el archivo.'), 'error')
      return
    }
    logAccess('file_downloaded', props.patientId, { file: props.file.file_name })
    const result = await shareReportFile(data, props.file.file_name, props.file.file_type ?? undefined)
    const note = shareReportMessage(result, t)
    if (note) showToast(note, result.ok ? 'success' : 'error')
  } finally {
    sharing.value = false
  }
}

// ---- the name only (utils/renameFile.ts)
const renameInput = ref(editableFileName(props.file.file_name))
const renameError = ref('')
const renameSaving = ref(false)
async function saveRename() {
  if (renameSaving.value) return
  const next = renamedFileName(renameInput.value, props.file.file_name)
  if (!next) return emit('close')
  renameSaving.value = true
  // Read back: a change RLS refuses changes no row and reports no error.
  const { data, error } = await supabase.from('patient_files').update({ file_name: next }).eq('id', props.file.id).select('id')
  renameSaving.value = false
  if (error || !data?.length) {
    renameError.value = t('The file could not be renamed.', 'No se ha podido renombrar el archivo.')
    return
  }
  emit('renamed', next)
  emit('close')
}

// ---- protected, into their WhatsApp chat
const canSendProtected = computed(() => can('inbox_access') && isProtectableFile(props.file))
const { channel, channelOptions, sendable, password, saveId, caption, captionEdited, busy, error: sendError, canSaveId, leaksPassword, ready, passwordNote, open: openProtect, send } = useProtectedFileSend<FileRow>(() => props.patientId)
async function protect() {
  await openProtect(props.file)
  mode.value = 'protect'
}
async function sendProtected() {
  if (!(await send())) return
  showToast(t('Sent to the patient, password-protected.', 'Enviado al paciente, protegido con contraseña.'))
  emit('close')
}

const removeFile = usePatientFileRemoval()
const deleting = ref(false)
async function askDelete() {
  if (deleting.value) return
  const sure = await confirm.ask({
    title: t(`Delete ${props.file.file_name}?`, `¿Eliminar ${props.file.file_name}?`),
    body: t("This can't be undone.", 'Esta acción no se puede deshacer.'),
    confirmLabel: t('Delete file', 'Eliminar archivo'),
    cancelLabel: t('Cancel', 'Cancelar'),
    danger: true,
  })
  if (!sure) return
  deleting.value = true
  const refused = await removeFile(props.file)
  deleting.value = false
  if (refused) {
    showToast(refused, 'error')
    return
  }
  emit('deleted')
  emit('close')
}

function submit() {
  if (mode.value === 'rename') void saveRename()
  else if (mode.value === 'protect') void sendProtected()
}
</script>

<template>
  <RecordSheet as="form" :title="title" :cy="mode === 'rename' ? 'patient-file-rename-sheet' : 'patient-file-sheet'" @submit.prevent="submit" @close="emit('close')">
    <div v-if="mode === 'menu'">
      <button type="button" :class="[rowClass, 'text-ink-900']" data-cy="patient-file-open" @click="emit('open')">{{ t('Open', 'Abrir') }}</button>
      <button v-if="file.storage_path" type="button" :disabled="sharing" :class="[rowClass, 'text-ink-900']" data-cy="patient-file-download" @click="download">{{ sharing ? t('Preparing…', 'Preparando…') : t('Save or share a copy', 'Guardar o compartir una copia') }}</button>
      <button type="button" :class="[rowClass, 'text-ink-900']" data-cy="patient-file-rename" @click="mode = 'rename'">{{ t('Rename', 'Renombrar') }}</button>
      <button v-if="canSendProtected" type="button" :class="[rowClass, 'text-ink-900']" data-cy="file-send-protected" @click="protect">{{ t('Send with a password', 'Enviar con contraseña') }}</button>
      <button v-if="can('patient_files_delete')" type="button" :disabled="deleting" :class="[rowClass, 'text-danger-text']" data-cy="file-delete" @click="askDelete">{{ deleting ? t('Deleting…', 'Eliminando…') : t('Delete', 'Eliminar') }}</button>
    </div>

    <template v-else-if="mode === 'rename'">
      <UiInput v-model="renameInput" maxlength="200" enterkeyhint="done" class="w-full" :aria-label="t('File name', 'Nombre del archivo')" data-cy="patient-file-rename-input" />
      <p v-if="renameError" role="alert" class="text-[13px] text-danger-text">{{ renameError }}</p>
    </template>

    <template v-else>
      <p class="text-[14px] leading-snug text-ink-900">{{ t(`${file.file_name} goes to the patient as a PDF that only opens with this password.`, `${file.file_name} se envía al paciente como un PDF que solo se abre con esta contraseña.`) }}</p>
      <UiSkeleton v-if="!sendable" class="h-[84px] w-full rounded-ctl" />
      <UiRadioRows v-else :model-value="channel ?? undefined" :options="channelOptions" :label="t('How to send it', 'Cómo enviarlo')" :disabled="busy" @update:model-value="channel = ($event as SendChannel) ?? null" />
      <label class="block text-[13px] text-ink-muted">
        {{ t('Password', 'Contraseña') }}
        <UiInput v-model="password" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" class="mt-1 w-full tabular-nums" data-cy="send-protected-password" />
        <span class="mt-1 block leading-snug">{{ passwordNote }}</span>
      </label>
      <label v-if="canSaveId" class="flex min-h-11 items-center gap-3 text-[14px] text-ink-900">
        <input v-model="saveId" type="checkbox" class="h-5 w-5 rounded border-line-control text-ink-900 focus:ring-ink-500" />
        {{ t("Save it as this patient's DNI/NIE", 'Guardarlo como DNI/NIE del paciente') }}
      </label>
      <label class="block text-[13px] text-ink-muted">
        {{ t('Message', 'Mensaje') }}
        <UiTextarea v-model="caption" rows="4" class="mt-1 w-full" data-cy="send-protected-caption" @input="captionEdited = true" />
        <span v-if="leaksPassword" class="mt-1 block text-danger-text">{{ t('The message must not contain the password.', 'El mensaje no puede incluir la contraseña.') }}</span>
      </label>
      <p v-if="channel === 'whatsapp'" class="text-[13px] leading-snug text-ink-muted">{{ t('WhatsApp only allows this within 24 hours of the patient\'s last message to you.', 'WhatsApp solo lo permite en las 24 horas siguientes al último mensaje del paciente.') }}</p>
      <p v-if="sendError" role="alert" class="text-[13px] text-danger-text" data-cy="send-protected-error">{{ sendError }}</p>
    </template>

    <template v-if="mode !== 'menu'" #footer>
      <AppButton v-if="mode === 'rename'" type="submit" variant="primary" :disabled="renameSaving" data-cy="patient-file-rename-save">{{ renameSaving ? t('Saving…', 'Guardando…') : t('Save', 'Guardar') }}</AppButton>
      <AppButton v-else type="submit" variant="primary" :disabled="!ready || busy" data-cy="send-protected-submit">{{ busy ? t('Sending…', 'Enviando…') : t('Send', 'Enviar') }}</AppButton>
    </template>
  </RecordSheet>
</template>
