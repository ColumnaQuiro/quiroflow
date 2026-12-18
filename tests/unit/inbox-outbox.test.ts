import { describe, it, expect, vi } from 'vitest'
import { ref } from 'vue'
import { useInboxOutbox } from '../../composables/useInboxOutbox'
import type { ThreadMessage } from '../../utils/inboxPendingMessages'

// The Inbox's messages in flight, shared by the web Inbox and the staff app's.
// The composable leans on Nuxt's auto-imported `ref`.
vi.stubGlobal('ref', ref)

type Msg = ThreadMessage & { pending?: boolean }

function bubble(id: string, text: string, notBefore: string | null = null): Msg & { notBefore: string | null } {
  return {
    id,
    patient_id: 'p1',
    phone_number: null,
    external_contact_id: null,
    direction: 'outbound',
    channel: 'whatsapp',
    body_preview: text,
    media_type: null,
    media_filename: null,
    created_at: '2026-12-18T10:00:00Z',
    status: 'pending',
    pending: true,
    notBefore,
  }
}

describe('useInboxOutbox', () => {
  it('draws the bubble at once and keeps what a retry needs', () => {
    const o = useInboxOutbox<Msg>()
    o.queuePending(bubble('pending-1', 'Hasta mañana'), { kind: 'text', text: 'Hasta mañana', channel: 'whatsapp' })
    expect(o.pendingMessages.value.map((m) => m.id)).toEqual(['pending-1'])
    expect(o.retryPayloads.value['pending-1']).toEqual({ kind: 'text', text: 'Hasta mañana', channel: 'whatsapp' })
  })

  it('flips to sent, failed and back to pending in place', () => {
    const o = useInboxOutbox<Msg>()
    o.queuePending(bubble('pending-1', 'Hola'), { kind: 'text', text: 'Hola', channel: 'whatsapp' })
    o.markPendingSent('pending-1')
    expect(o.pendingMessages.value[0]).toMatchObject({ id: 'pending-1', status: 'sent', pending: true })
    o.markPendingFailed('pending-1')
    expect(o.pendingMessages.value[0]).toMatchObject({ status: 'failed', pending: false })
    o.markPendingRetrying('pending-1')
    expect(o.pendingMessages.value[0]).toMatchObject({ status: 'pending', pending: true })
  })

  it('hands the bubble its row once the thread has it, and forgets the retry', () => {
    const o = useInboxOutbox<Msg>()
    o.queuePending(bubble('pending-1', 'Te esperamos el lunes', '2026-12-18T09:00:00Z'), { kind: 'text', text: 'Te esperamos el lunes', channel: 'whatsapp' })
    const row = { ...bubble('row-9', 'Te esperamos el lunes'), created_at: '2026-12-18T10:00:01Z', status: 'sent', pending: undefined }
    o.settlePending('pending-1', [row])
    expect(o.pendingMessages.value).toEqual([])
    expect(o.keptKeys.value).toEqual({ 'row-9': 'pending-1' })
    expect(o.retryPayloads.value['pending-1']).toBeUndefined()
  })

  it('drops the bubble without a key when no row matches it yet', () => {
    const o = useInboxOutbox<Msg>()
    o.queuePending(bubble('pending-1', 'Hola'), { kind: 'text', text: 'Hola', channel: 'whatsapp' })
    o.settlePending('pending-1', [])
    expect(o.pendingMessages.value).toEqual([])
    expect(o.keptKeys.value).toEqual({})
  })
})
