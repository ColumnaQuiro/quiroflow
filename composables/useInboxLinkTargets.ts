/**
 * What /inbox?open=<key> names when the key is not itself a conversation's.
 */
export function useInboxLinkTargets() {
  const supabase = useSupabaseClient()

  /**
   * A patient nobody has written to yet (the checkout window's Inbox icon), so
   * the Inbox can open a new conversation with them, as "+ New" does. Any key
   * that is not an id is a phone number or a channel's, and gives null.
   */
  async function patientToOpen(key: string) {
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(key)) return null
    const { data, error } = await supabase.from('patients').select('id, first_name, last_name').eq('id', key).maybeSingle()
    if (error) throw error
    return data
  }

  /** The key a lead's messages go by in an account without Growth. */
  async function conversationKeyForLead(leadId: string): Promise<string | null> {
    const { data, error } = await supabase
      .from('whatsapp_messages')
      .select('patient_id, phone_number, external_contact_id')
      .eq('lead_id', leadId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (error) throw error
    return data ? data.patient_id ?? data.phone_number ?? data.external_contact_id ?? 'unknown' : null
  }

  return { patientToOpen, conversationKeyForLead }
}
