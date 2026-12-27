import { sanitizeLetterHtml } from '../utils/letters'

// The letters written about one patient (patient_letters,
// 20261023064438_letters.sql) and the one being written: the web's
// LettersTab and the app's record both work through here. "New" fills a
// template with the patient's details on the server
// (/api/patients/[id]/letters/draft); what is saved is what was written.
export interface PatientLetter {
  id: string
  title: string
  body: string
  show_logo: boolean
  clinic_id: string | null
  template_id: string | null
  created_at: string
  updated_at: string
  author: { full_name: string } | null
}

export function usePatientLetters(patientId: () => string) {
  const supabase = useSupabaseClient()
  const store = useAccountStore()
  const t = useT()
  const { showToast } = useToast()
  const logAccess = useAccessLog()

  const letters = ref<PatientLetter[]>([])
  const templates = ref<{ id: string; name: string }[]>([])
  const loading = ref(true)
  const failed = ref(false)

  async function load() {
    loading.value = true
    const [{ data: letterData, error }, { data: templateData }] = await Promise.all([
      supabase
        .from('patient_letters')
        .select('id, title, body, show_logo, clinic_id, template_id, created_at, updated_at, author:team_members!patient_letters_created_by_fkey(full_name)')
        .eq('patient_id', patientId())
        .order('created_at', { ascending: false }),
      supabase.from('letter_templates').select('id, name').order('name'),
    ])
    failed.value = !!error
    letters.value = (letterData as unknown as PatientLetter[]) ?? []
    templates.value = templateData ?? []
    loading.value = false
  }

  // ---- the editor: a new draft, or a saved letter opened again
  const editing = ref<{ id: string | null; templateId: string | null; clinicId: string | null } | null>(null)
  const title = ref('')
  const body = ref('')
  const showLogo = ref(true)
  const clinicalOmitted = ref(false)
  const drafting = ref(false)
  const saving = ref(false)

  async function newLetter(templateId: string | null) {
    drafting.value = true
    try {
      const draft = await useStaffFetch<{ title: string; body: string; showLogo: boolean; clinicId: string | null; clinicalOmitted: boolean }>(`/api/patients/${patientId()}/letters/draft`, {
        method: 'POST',
        body: { templateId, clinicId: store.currentClinicId },
      })
      editing.value = { id: null, templateId, clinicId: draft.clinicId }
      title.value = draft.title || t('Clinical report', 'Informe clínico')
      body.value = draft.body
      showLogo.value = draft.showLogo
      clinicalOmitted.value = draft.clinicalOmitted
    } catch (e: any) {
      showToast(e?.data?.statusMessage ?? t('Could not start the report.', 'No se pudo empezar el informe.'), 'error')
    } finally {
      drafting.value = false
    }
  }

  function openLetter(letter: PatientLetter) {
    editing.value = { id: letter.id, templateId: letter.template_id, clinicId: letter.clinic_id }
    title.value = letter.title
    body.value = letter.body
    showLogo.value = letter.show_logo
    clinicalOmitted.value = false
    logAccess('file_viewed', patientId(), { letter: letter.title })
  }

  function closeEditor() {
    editing.value = null
  }

  async function save() {
    const current = editing.value
    if (!current || saving.value) return
    saving.value = true
    const values = {
      title: title.value.trim() || t('Clinical report', 'Informe clínico'),
      body: sanitizeLetterHtml(body.value),
      show_logo: showLogo.value,
      updated_by: store.teamMember?.id ?? null,
    }
    const { error } = current.id
      ? await supabase.from('patient_letters').update(values).eq('id', current.id)
      : await supabase.from('patient_letters').insert({
          ...values,
          account_id: store.accountId!,
          patient_id: patientId(),
          template_id: current.templateId,
          clinic_id: current.clinicId,
          created_by: store.teamMember?.id ?? null,
        })
    saving.value = false
    if (error) {
      showToast(`${t('The report was not saved.', 'No se ha guardado el informe.')} (${error.message})`, 'error')
      return
    }
    showToast(t('Report saved', 'Informe guardado'))
    editing.value = null
    load()
  }

  // ---- the PDF: the clinic's letterhead around the body. The server logs it
  // in the patient's access log as an export.
  const busyId = ref<string | null>(null)
  async function fetchPdf(letter: PatientLetter, inline: boolean): Promise<Blob | null> {
    busyId.value = letter.id
    try {
      return await useStaffFetch<Blob>(`/api/patient-letters/${letter.id}/pdf${inline ? '?inline=1' : ''}`, { responseType: 'blob' })
    } catch (e: any) {
      showToast(e?.data?.statusMessage ?? t('Could not prepare the PDF.', 'No se pudo preparar el PDF.'), 'error')
      return null
    } finally {
      busyId.value = null
    }
  }

  /** False (and said) when it was not deleted. */
  async function remove(letter: PatientLetter): Promise<boolean> {
    const { error } = await supabase.from('patient_letters').delete().eq('id', letter.id)
    if (error) {
      showToast(`${t('The report was not deleted.', 'No se ha eliminado el informe.')} (${error.message})`, 'error')
      return false
    }
    letters.value = letters.value.filter((x) => x.id !== letter.id)
    return true
  }

  return { letters, templates, loading, failed, load, editing, title, body, showLogo, clinicalOmitted, drafting, saving, newLetter, openLetter, closeEditor, save, busyId, fetchPdf, remove }
}
