import type { Ref } from 'vue'
import { sendBlockerText, sendChannelName, type SendChannel } from '../utils/sendRoutes'
import { patientFileObjectPaths } from '../utils/patientFileStorage'
import { MIN_DOCUMENT_PASSWORD_LENGTH, captionRevealsPassword, defaultProtectedCaption, documentPassword, isSpanishId } from '../utils/protectedDocument'

// What the Files tab does to a patient's file beyond showing it, shared by
// the web (components/patients/FilesTab.vue) and the app
// (StaffPatientFiles.vue): deleting it, and sending it protected.

interface StoredFile {
  id: string
  file_name: string
  file_type?: string | null
  storage_path: string | null
  thumb_path?: string | null
}

export function usePatientFileRemoval() {
  const supabase = useSupabaseClient()
  const t = useT()

  // The row first, then the file. It was the other way round, with neither
  // result checked: storage lets any member remove an object, but the row needs
  // patient_files_delete (and, under own-docs scope, to be theirs) -- so a role
  // without it removed the file, had the row refused, and left a file on the
  // patient that opens to nothing. Four such rows were found in production on
  // 30 Sep 2026.
  /** Deletes a file. Null when it is gone, or why it is not. */
  return async function removeFile(file: StoredFile): Promise<string | null> {
    const { data: gone, error } = await supabase.from('patient_files').delete().eq('id', file.id).select('id')
    if (error) return `${t('The file was not deleted.', 'No se ha eliminado el archivo.')} (${error.message})`
    if (!gone?.length) return t('This file was not deleted: your role cannot delete it.', 'No se ha eliminado el archivo: tu rol no puede eliminarlo.')
    // Its thumbnail goes with it; a path with nothing behind it is ignored.
    const objects = patientFileObjectPaths(file)
    if (objects.length) await supabase.storage.from('patient-files').remove(objects)
    return null
  }
}

/** PDFs and photos only: those are what a phone opens. */
export function isProtectableFile(file: StoredFile): boolean {
  return !!file.storage_path && (file.file_type === 'application/pdf' || /\.pdf$/i.test(file.file_name) || ['image/jpeg', 'image/png', 'image/webp'].includes(file.file_type ?? ''))
}

// Sends the file to the patient, into their WhatsApp chat or by email
// (whichever they have), as a PDF that opens only
// with their DNI/NIE -- or a password the clinic tells them when there is no
// DNI on file (88 of 1,598 Columnaquiro patients had one on 3 Oct 2026).
// utils/protectedDocument.ts and /api/patients/files/[id]/send-protected
// have the rest.
export function useProtectedFileSend<F extends StoredFile>(patientId: () => string) {
  const supabase = useSupabaseClient()
  const t = useT()

  const file = ref<F | null>(null) as Ref<F | null>
  const patient = ref<{ national_id: string | null; preferred_language: string } | null>(null)
  const password = ref('')
  const saveId = ref(false)
  const caption = ref('')
  const captionEdited = ref(false)
  const busy = ref(false)
  const error = ref('')

  // Email or WhatsApp: a PDF is no text message. Read once the dialog opens.
  const { can } = usePermission()
  const { answer } = useSendRoutes(() => (file.value ? patientId() : null))
  const sendable = computed(() => (answer.value ? sendableRoutes(answer.value, ['email', 'whatsapp'], () => can('inbox_access')) : null))
  const channel = ref<SendChannel | null>(null)
  watch(sendable, (s) => (channel.value = s?.preferred ?? null))
  const channelOptions = computed(() =>
    (sendable.value?.routes ?? []).map((r) => ({ value: r.channel, label: sendChannelName(r.channel, t), end: r.to ?? undefined, disabled: !!r.blocker, note: r.blocker ? sendBlockerText(r.blocker, t) : undefined, cy: `send-channel-${r.channel}` })),
  )

  const normalised = computed(() => documentPassword(password.value))
  const storedNationalId = computed(() => (patient.value?.national_id ? documentPassword(patient.value.national_id) : null))
  const usesNationalId = computed(() => isSpanishId(normalised.value) && (normalised.value === storedNationalId.value || saveId.value))
  const canSaveId = computed(() => !patient.value?.national_id && isSpanishId(normalised.value))
  const leaksPassword = computed(() => captionRevealsPassword(caption.value, normalised.value))
  const ready = computed(() => !!channel.value && normalised.value.length >= MIN_DOCUMENT_PASSWORD_LENGTH && !!caption.value.trim() && !leaksPassword.value)
  /** Under the password: which one it is, or who has to tell the patient. */
  const passwordNote = computed(() =>
    storedNationalId.value && normalised.value === storedNationalId.value
      ? t('Their DNI/NIE on file.', 'Su DNI/NIE guardado.')
      : !patient.value?.national_id
        ? t('No DNI/NIE saved for this patient. Type it, or a password you will tell them in person or by phone.', 'Este paciente no tiene DNI/NIE guardado. Escríbelo, o una contraseña que le dirás en persona o por teléfono.')
        : t('Not the DNI/NIE on file: tell the patient this password yourself.', 'No es el DNI/NIE guardado: dile tú esta contraseña al paciente.'),
  )

  function suggestedCaption() {
    if (!file.value) return ''
    return defaultProtectedCaption({ fileName: file.value.file_name, passwordIsNationalId: usesNationalId.value, english: patient.value?.preferred_language === 'en' })
  }
  // The suggested message follows the password (DNI or not) until someone
  // writes their own.
  watch(usesNationalId, () => {
    if (!captionEdited.value) caption.value = suggestedCaption()
  })

  async function open(chosen: F) {
    file.value = chosen
    error.value = ''
    saveId.value = false
    captionEdited.value = false
    const { data } = await supabase.from('patients').select('national_id, preferred_language').eq('id', patientId()).maybeSingle()
    patient.value = data
    password.value = data?.national_id ? documentPassword(data.national_id) : ''
    caption.value = suggestedCaption()
  }
  function close() {
    file.value = null
  }

  /** True once it has gone; false with `error` saying why not. */
  async function send(): Promise<boolean> {
    if (!file.value || !ready.value || busy.value) return false
    const sentBy = channel.value
    busy.value = true
    error.value = ''
    try {
      await useStaffFetch(`/api/patients/files/${file.value.id}/send-protected`, {
        method: 'POST',
        body: { password: password.value, caption: caption.value, channel: sentBy, saveAsNationalId: canSaveId.value && saveId.value },
      })
      file.value = null
      return true
    } catch (err: any) {
      error.value = err?.data?.statusMessage ?? t('Could not send the document.', 'No se pudo enviar el documento.')
      return false
    } finally {
      busy.value = false
    }
  }

  return { file, channel, channelOptions, sendable, password, saveId, caption, captionEdited, busy, error, canSaveId, leaksPassword, ready, passwordNote, open, close, send }
}
