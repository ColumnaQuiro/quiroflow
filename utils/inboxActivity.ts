// What nobody typed: an automation's step, WhatsApp's own away reply, or a
// confirmation, reminder or recall template sent by a cron. It shows as a
// conversation's last message, but does not lift the conversation to the top
// of the app's Inbox. The twin of inbox_is_automatic_send
// (20261231200000_inbox_activity_and_unread_counts.sql), for a message that
// has just arrived over realtime and the list has not been read again yet.
export interface ActivityMessage {
  direction: string
  origin?: string | null
  rule_id?: string | null
  automation_action_id?: string | null
  template_name?: string | null
  purpose?: string | null
}

export function isAutomaticSend(m: ActivityMessage): boolean {
  if (m.direction !== 'outbound') return false
  if (m.rule_id || m.automation_action_id || m.origin === 'auto_reply') return true
  return !!m.template_name && ['confirmation', 'reminder', 'recall'].includes(m.purpose ?? '') && m.origin !== 'team'
}

/**
 * Since when they wait for an answer once `m` has arrived on top of a
 * conversation: from their own message, still from before under an automatic
 * send, and no longer once somebody has answered. The twin of
 * inbox_waiting_since, which the list is read with.
 */
export function waitingAfter(m: ActivityMessage & { created_at: string }, before: string | null | undefined): string | null {
  if (m.direction === 'inbound') return m.created_at
  return isAutomaticSend(m) ? (before ?? null) : null
}
