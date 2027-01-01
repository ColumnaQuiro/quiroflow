import type { SendChannel } from '~/utils/sendRoutes'
import { sendPhoneDisplay } from '~/utils/sendRoutes'

/**
 * Notes that a form went out, for Reports > Sent forms and the form's history
 * (patient_doc_sends). Called after the message has left: a note that cannot
 * be written is logged and never fails the send, which would be sent twice.
 *
 * `supabase` must be a client that may write for anyone (the service role):
 * an automation has nobody signed in.
 */
export async function recordDocSends(
  supabase: any,
  send: { accountId: string; tokens: string[]; channel: SendChannel; to: string; sentBy?: string | null; ruleId?: string | null },
): Promise<void> {
  const tokens = [...new Set(send.tokens)]
  if (!tokens.length) return
  const { data: docs, error: readError } = await supabase.from('patient_docs').select('id').eq('account_id', send.accountId).in('public_token', tokens)
  const rows = ((docs ?? []) as { id: string }[]).map((d) => ({
    account_id: send.accountId,
    doc_id: d.id,
    channel: send.channel,
    recipient: send.channel === 'email' ? send.to : sendPhoneDisplay(send.to),
    sent_by: send.sentBy ?? null,
    automatic: !send.sentBy,
    rule_id: send.ruleId ?? null,
  }))
  const error = readError ?? (rows.length ? (await supabase.from('patient_doc_sends').insert(rows)).error : null)
  if (error) console.error(`[forms] could not record a form sent by ${send.channel}: ${error.message}`)
}
