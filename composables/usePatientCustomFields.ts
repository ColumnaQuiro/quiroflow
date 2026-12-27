import { PATIENT_ATTRIBUTE_COLUMNS, normalizePatientAttributeValue, type PatientAttribute, type PatientAttributeSection } from '../utils/patientAttributes'

// The clinic's own fields on one patient's record (Settings > Custom
// fields), one section at a time: read, and edited together. The web's
// CustomFieldsCard and the app's record share it.
//
// A clinical field is read like a visit note: without visit_notes_access the
// database returns none of their values, so `allowed` is false and nothing is
// shown, rather than the fields as blank.
export function usePatientCustomFields(patientId: () => string, section: () => PatientAttributeSection) {
  const supabase = useSupabaseClient()
  const store = useAccountStore()
  const t = useT()
  const { can } = usePermission()
  const { showToast } = useToast()

  const allowed = computed(() => section() === 'admin' || can('visit_notes_access'))
  const attributes = ref<PatientAttribute[]>([])
  const values = ref<Record<string, string>>({})
  const loading = ref(true)

  async function load() {
    if (!allowed.value) {
      loading.value = false
      return
    }
    const [{ data: attrs, error: attrsError }, { data: rows, error: rowsError }] = await Promise.all([
      supabase.from('patient_attributes').select(PATIENT_ATTRIBUTE_COLUMNS).eq('section', section()).is('archived_at', null).order('position').order('created_at'),
      supabase.from('patient_attribute_values').select('attribute_id, value').eq('patient_id', patientId()),
    ])
    if (attrsError) throw attrsError
    if (rowsError) throw rowsError
    attributes.value = (attrs as PatientAttribute[] | null) ?? []
    values.value = Object.fromEntries((rows ?? []).map((r) => [r.attribute_id, r.value]))
    loading.value = false
  }

  const editing = ref(false)
  const draft = ref<Record<string, string | null>>({})
  const saving = ref(false)
  function startEditing() {
    draft.value = Object.fromEntries(attributes.value.map((a) => [a.id, values.value[a.id] ?? null]))
    editing.value = true
  }

  async function save() {
    if (saving.value) return
    const upserts: { account_id: string; patient_id: string; attribute_id: string; value: string; updated_by: string | null }[] = []
    const cleared: string[] = []
    for (const a of attributes.value) {
      const next = normalizePatientAttributeValue(a.kind, draft.value[a.id])
      const current = values.value[a.id] ?? null
      if (next === current) continue
      if (next === null) cleared.push(a.id)
      else upserts.push({ account_id: store.accountId!, patient_id: patientId(), attribute_id: a.id, value: next, updated_by: store.teamMember?.id ?? null })
    }
    saving.value = true
    const [upserted, deleted] = await Promise.all([
      upserts.length ? supabase.from('patient_attribute_values').upsert(upserts, { onConflict: 'patient_id,attribute_id' }) : null,
      cleared.length ? supabase.from('patient_attribute_values').delete().eq('patient_id', patientId()).in('attribute_id', cleared) : null,
    ])
    saving.value = false
    const error = upserted?.error ?? deleted?.error
    if (error) {
      showToast(`${t('The fields were not saved.', 'No se han guardado los campos.')} (${error.message})`, 'error')
      return
    }
    editing.value = false
    await load()
    showToast(t('Saved', 'Guardado'))
  }

  return { allowed, attributes, values, loading, load, editing, draft, saving, startEditing, save }
}
