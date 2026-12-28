// Who is behind a 'support' conversation in the QuiroFlow account's Inbox:
// the clinic and the person asking (support_inbox_contacts). The Inbox's list
// only carries the thread's id. Asked for once each, all of a list at a time.
let queue: string[] = []
const asked = new Set<string>()

export function useSupportContacts() {
  const supabase = useSupabaseClient()
  const t = useT()
  const names = useState<Record<string, string>>('support-contacts', () => ({}))

  async function load() {
    const ids = queue
    queue = []
    const { data, error } = await supabase.rpc('support_inbox_contacts', { p_conversation_ids: ids })
    if (error) {
      // The next time the list is drawn asks again.
      for (const id of ids) asked.delete(id)
      return
    }
    names.value = { ...names.value, ...Object.fromEntries((data ?? []).map((r) => [r.conversation_id, [r.person_name, r.clinic_name].filter(Boolean).join(' · ')])) }
  }

  /** Its name, or null when the contact is not a clinic writing for help. */
  function supportName(externalContactId: string | null | undefined): string | null {
    const id = externalContactId?.startsWith('support:') ? externalContactId.slice(8) : null
    if (!id) return null
    if (!asked.has(id)) {
      asked.add(id)
      if (!queue.length) setTimeout(() => void load(), 0)
      queue.push(id)
    }
    return names.value[id] || t('A clinic', 'Una clínica')
  }
  return { supportName }
}
