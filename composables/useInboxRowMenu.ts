import type { Ref } from 'vue'
import type { InboxRowMenuTarget } from '~/utils/inboxListFormat'
import { INBOX_MARKED_UNREAD_AT } from '~/utils/inboxReads'

interface LeadRow {
  key: string
  name: string
  unread: boolean
}
interface PatientRow extends LeadRow {
  assignedTo?: string | null
  snoozedUntil?: string | null
  archived?: boolean
}

// The right-click menu of the web Inbox's list (components/inbox/RowMenu):
// which conversation it is on, and where. What it does stays the page's.
export function useInboxRowMenu<L extends LeadRow>(page: {
  leadOwners: Ref<Record<string, string>>
  /** When a lead put off comes back; null when it is not put off. */
  hiddenUntil: (lead: L) => string | null
  setReadAt: (keys: string[], at: string) => unknown
  snooze: (key: string, at: string | null) => unknown
  /** Closes the conversation if it is the open one. */
  close: (key: string) => void
}) {
  const rowMenu = ref<{ target: InboxRowMenuTarget; x: number; y: number } | null>(null)

  function openRowMenu(row: { kind: 'lead'; c: L } | { kind: 'patient'; c: PatientRow }, e: MouseEvent) {
    const { key, name, unread } = row.c
    const target: InboxRowMenuTarget =
      row.kind === 'lead'
        ? { key, name, unread, assignedTo: page.leadOwners.value[key] ?? null, snoozedUntil: page.hiddenUntil(row.c), archived: false, archivable: false, labels: false }
        : { key, name, unread, assignedTo: row.c.assignedTo ?? null, snoozedUntil: row.c.snoozedUntil ?? null, archived: !!row.c.archived, archivable: true, labels: true }
    rowMenu.value = { target, x: e.clientX, y: e.clientY }
  }
  function setRowUnread(key: string, unread: boolean) {
    if (unread) page.close(key)
    void page.setReadAt([key], unread ? INBOX_MARKED_UNREAD_AT : new Date().toISOString())
  }
  function snoozeRow(key: string, at: string | null) {
    if (at) page.close(key)
    void page.snooze(key, at)
  }
  return { rowMenu, openRowMenu, setRowUnread, snoozeRow }
}
