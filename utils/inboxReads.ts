// Read status is each person's own (inbox_reads): opening a conversation
// marks it read for me, not for the rest of the team. The web Inbox and the
// app write it the same way, through here.
//
// No `~` imports: the staff app auto-imports this directory too.

/** The read time that means "marked unread": older than any message. */
export const INBOX_MARKED_UNREAD_AT = new Date(0).toISOString()

/**
 * Records that `teamMemberId` read `keys` at `at` -- or, with
 * INBOX_MARKED_UNREAD_AT, marked them unread. One upsert for all of them.
 * Returns the error message, or null.
 */
export async function writeInboxReads(supabase: any, accountId: string, teamMemberId: string, keys: string[], at: string): Promise<string | null> {
  if (keys.length === 0) return null
  const { error } = await supabase
    .from('inbox_reads')
    .upsert(keys.map((key) => ({ account_id: accountId, team_member_id: teamMemberId, conversation_key: key, last_read_at: at })))
  return error?.message ?? null
}
