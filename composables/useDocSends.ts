// Notes that a form was sent, or its link copied, for Reports > Sent forms
// (patient_doc_sends). The message has already gone when this is called, so a
// note that cannot be written is logged and nothing else: telling the desk
// "not sent" would have them send it twice.
//
// Shared by web and the staff app, so no `~/` imports and no store in here.
import type { SendChannel } from '../utils/sendRoutes'

export function useDocSends() {
  const supabase = useSupabaseClient()
  const user = useSupabaseUser()

  return async function recordSend(docId: string, channel: SendChannel | 'link', recipient: string | null = null): Promise<void> {
    const { data: doc } = await supabase.from('patient_docs').select('account_id').eq('id', docId).maybeSingle()
    const { data: me } = doc && user.value ? await supabase.from('team_members').select('id').eq('account_id', doc.account_id).eq('user_id', user.value.sub).maybeSingle() : { data: null }
    if (!doc || !me) return
    const { error } = await supabase.from('patient_doc_sends').insert({ account_id: doc.account_id, doc_id: docId, channel, recipient, sent_by: me.id })
    if (error) console.error(`[forms] could not record a form sent: ${error.message}`)
  }
}
