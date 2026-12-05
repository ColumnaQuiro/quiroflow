// A patient's conversation a person took off the receptionist ("Tomar el
// control", inbox_ai_pauses): it writes nothing there -- no reply, no draft,
// no follow-up -- until somebody hands it back. A lead's equivalent is its
// own ai_state = 'paused'.
//
// Read by everything that writes to a patient unprompted: the tick that picks
// who is due a reply (receptionist-draft-cron), the reply itself
// (patientReplyDraft.ts, in case the pause landed after the tick picked
// them), held replies resumed later (receptionistHeld.ts) and follow-ups
// (receptionistFollowUps.ts). A draft a person asks for in the Inbox is
// theirs, paused or not.

/** Which of `keys` (patient ids) are paused. Empty on a read error: logged, never thrown. */
export async function aiPausedConversations(service: any, keys: string[]): Promise<Set<string>> {
  if (keys.length === 0) return new Set()
  const { data, error } = await service.from('inbox_ai_pauses').select('conversation_key').in('conversation_key', keys)
  if (error) {
    console.error('[receptionist] could not read paused conversations:', error.message)
    return new Set()
  }
  return new Set(((data ?? []) as { conversation_key: string }[]).map((r) => r.conversation_key))
}

/** Whether a person has taken this conversation off the receptionist. */
export async function isAiPaused(service: any, accountId: string, conversationKey: string): Promise<boolean> {
  const { data, error } = await service.from('inbox_ai_pauses').select('conversation_key').eq('account_id', accountId).eq('conversation_key', conversationKey).maybeSingle()
  if (error) {
    console.error('[receptionist] could not read whether the conversation is paused:', error.message)
    return false
  }
  return Boolean(data)
}
