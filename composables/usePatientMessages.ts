import { patientThread, type ThreadEmailRow, type PatientThreadMessage } from '../utils/patientThread'

// The messages of one patient's record (utils/patientThread.ts), and writing
// them an email. The web's Communications tab and the app's record both read
// and send through here.
export function usePatientMessages(patientId: () => string) {
  const supabase = useSupabaseClient()
  const t = useT()
  const messages = ref<PatientThreadMessage[]>([])
  const loading = ref(true)
  const failed = ref(false)

  async function load() {
    const id = patientId()
    loading.value = true
    const [{ data, error }, { data: emails, error: emailError }] = await Promise.all([
      supabase
        .from('whatsapp_messages')
        .select('id, direction, purpose, template_name, status, error_code, error_message, body_preview, channel, created_at')
        .eq('patient_id', id)
        // Oldest first. A thread reads forwards; the old list read backwards.
        .order('created_at'),
      // Email belongs in the same thread. An email recorded nowhere visible is
      // indistinguishable from one never sent.
      supabase
        .from('email_messages')
        .select('id, recipient_email, subject, sent_at, delivered_at, bounced_at, failed_at, failure_reason, first_opened_at, dry_run')
        .eq('patient_id', id)
        .order('sent_at'),
    ])
    if (id !== patientId()) return
    failed.value = !!(error || emailError)
    messages.value = patientThread(data ?? [], (emails ?? []) as ThreadEmailRow[], t)
    loading.value = false
  }

  /**
   * Emails the patient. The server greets them by name above the body, needs
   * recalls_access, and refuses a minor or somebody with no address. Throws
   * with its words; resolves with the address it went to.
   */
  async function sendEmail(subject: string, body: string): Promise<string> {
    const res = await useStaffFetch<{ to: string }>(`/api/patients/${patientId()}/send-email`, { method: 'POST', body: { subject, body } })
    return res.to
  }

  return { messages, loading, failed, load, sendEmail }
}
