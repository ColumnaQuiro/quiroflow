import type { Ref } from 'vue'
import { matchPendingToServer, type ThreadMessage } from '../utils/inboxPendingMessages'

// What it takes to redo a send: kept per pending/failed message id so a
// failed bubble can be retried in place (same id, same position in the
// thread) rather than the user having to retype or reattach anything.
export type InboxRetryPayload =
  | { kind: 'text'; text: string; channel: string; replyToMessageId?: string }
  | { kind: 'media'; mediaBase64: string; mediaMimeType: string; mediaFilename: string; mediaKind: 'image' | 'video' | 'audio' | 'document'; caption?: string; replyToMessageId?: string }

// The messages an Inbox has sent and not yet seen come back from the server:
// the bubble drawn at once, its "sent" tick, its "failed" state and the retry,
// and the key it keeps once the real row replaces it. The web Inbox and the
// staff app's each kept an identical copy of this; how a message is sent, and
// how the thread is re-read after, stays with each screen.
//
// Relative imports only: the staff app auto-imports this directory too.
export function useInboxOutbox<M extends ThreadMessage & { pending?: boolean }>() {
  type Pending = M & { notBefore: string | null }
  const pendingMessages = ref([]) as Ref<Pending[]>
  // The bubble's key passes to the row it became, for good -- dropping the
  // bubble must not change the key the row is drawn under, or it remounts
  // (utils/inboxPendingMessages.ts).
  const keptKeys = ref<Record<string, string>>({})
  // Cleared once a send actually succeeds.
  const retryPayloads = ref<Record<string, InboxRetryPayload>>({})

  function patch(id: string, change: Partial<ThreadMessage> & { pending?: boolean }) {
    pendingMessages.value = pendingMessages.value.map((m) => (m.id === id ? { ...m, ...change } : m))
  }

  /** Draws the bubble now and keeps what a retry needs. */
  function queuePending(message: Pending, payload: InboxRetryPayload) {
    retryPayloads.value[message.id] = payload
    pendingMessages.value = [...pendingMessages.value, message]
  }
  // Flips the bubble to "sent" in place, same array entry and same v-for key,
  // before the thread is re-read -- Vue can patch the icon alone with no
  // layout shift. Swapping straight to the real server row instead would
  // change the element's key mid-transition (tempId -> real id), forcing a
  // full remount at the exact moment the icon changes, which is what read as
  // a visible "jump" on the sent tick appearing.
  function markPendingSent(id: string) {
    patch(id, { status: 'sent' })
  }
  function markPendingFailed(id: string) {
    patch(id, { pending: false, status: 'failed' })
  }
  function markPendingRetrying(id: string) {
    patch(id, { pending: true, status: 'pending' })
  }
  /** Throws away a bubble that never went out, and what a retry of it needed. */
  function discardPending(id: string) {
    pendingMessages.value = pendingMessages.value.filter((m) => m.id !== id)
    delete retryPayloads.value[id]
  }
  /** Once the re-read thread holds the real row: hand it the bubble's key, drop the bubble and its retry. */
  function settlePending(tempId: string, server: readonly M[]) {
    const rowId = matchPendingToServer(server, pendingMessages.value).get(tempId)
    if (rowId) keptKeys.value = { ...keptKeys.value, [rowId]: tempId }
    pendingMessages.value = pendingMessages.value.filter((m) => m.id !== tempId)
    delete retryPayloads.value[tempId]
  }

  return { pendingMessages, keptKeys, retryPayloads, queuePending, markPendingSent, markPendingFailed, markPendingRetrying, discardPending, settlePending }
}
