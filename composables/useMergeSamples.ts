import { EMAIL_MERGE_FIELDS, say } from '~/utils/automationCatalog'
import { mergeFieldSample } from '~/utils/mergeFieldSamples'

// The example patient every email preview is filled with, and the merge
// fields an email step offers, in one place for the step's drawer and the
// full-screen email editor. The real values arrive per patient at send time;
// the examples themselves live in utils/mergeFieldSamples.ts, shared with
// "Send test to me".
//
// "Ver como" (components/automations/email/ViewAs.vue) swaps the example for
// one real patient: their values, as the send would resolve them
// (/api/automations/merge-preview), for every preview at once. A field with
// nothing behind it for that patient still shows the example.

const escapeHtml = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export interface MergePreviewPatient {
  id: string
  name: string
  values: Record<string, string>
  sender: { clinicName: string | null; clinicEmail: string | null; usualPractitionerName: string | null }
  viaTutor: boolean
}

/** The patient every email preview is shown as, or null for the example one. */
export function useMergePreviewPatient() {
  return useState<MergePreviewPatient | null>('automation-merge-preview-patient', () => null)
}

export function useMergeSamples() {
  const t = useT()
  const b = useBuilder()
  const store = useAccountStore()
  const supabase = useSupabaseClient()
  const viewAs = useMergePreviewPatient()

  // The phone is not among the clinic columns the store loads, so it is read
  // once per clinic here. An invented number next to the clinic's real name
  // and address reads as a wrong number on file.
  const clinicPhones = useState<Record<string, string>>('automation-merge-clinic-phones', () => ({}))
  watch(
    () => store.currentClinicId,
    async (id) => {
      if (!id || id in clinicPhones.value) return
      const { data, error } = await supabase.from('clinics').select('phone').eq('id', id).maybeSingle()
      if (!error) clinicPhones.value = { ...clinicPhones.value, [id]: data?.phone ?? '' }
    },
    { immediate: true },
  )

  const clinicName = computed(() => store.currentClinic?.name ?? '')
  const logoUrl = computed(() => {
    const path = store.currentClinic?.logo_storage_path ?? store.clinics.find((c) => c.logo_storage_path)?.logo_storage_path
    return path ? supabase.storage.from('clinic-logos').getPublicUrl(path).data.publicUrl : null
  })
  const bookingUrl = computed(() => (store.accountSlug && import.meta.client ? `${window.location.origin}/book/${store.accountSlug}` : 'https://app.quiroflow.com/book/clinica-demo'))

  function sample(key: string): string {
    const real = viewAs.value?.values[key]
    if (real) return real
    if (key === 'clinic_name') return clinicName.value
    if (key === 'clinic_address') return store.currentClinic?.address ?? ''
    if (key === 'clinic_phone') return clinicPhones.value[store.currentClinicId ?? ''] ?? ''
    if (key === 'booking_link') return bookingUrl.value
    // The example amount in the clinic's currency; everything else as written.
    return mergeFieldSample(key, 'es', moneyCurrency())
  }
  /** Merge fields filled with the example, the values escaped as the send escapes them. */
  const fillHtml = (html: string) => html.replace(/\{\{(\w+)\}\}/g, (_, k: string) => escapeHtml(sample(k)))
  const fillText = (text: string) => text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => sample(k))

  // A lead automation can also merge in what the lead answered on their
  // form, one per question ({{answer_…}}), shortened so a long question does
  // not crowd the picker.
  const short = (s: string) => (s.length > 40 ? s.slice(0, 39).trimEnd() + '…' : s)
  const fields = computed(() => [
    ...EMAIL_MERGE_FIELDS.map((f) => ({ key: f.value, label: say(t, f.label), group: f.group, sample: sample(f.value) })),
    ...(b.isLead.value ? b.leadQuestions.value.map((q) => ({ key: q.key, label: short(q.question), group: 'lead' as const })) : []),
  ])

  return { sample, fillHtml, fillText, fields, clinicName, logoUrl, bookingUrl, viewAs }
}
