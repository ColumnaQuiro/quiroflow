import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

// A reply to a lead is drawn at once, with a clock. A read of the thread that
// landed while it was still being sent (another message arriving, the AI being
// paused) did not have it yet and took it off the screen until the send ended.

const { readLeadThread } = vi.hoisted(() => ({ readLeadThread: vi.fn() }))
vi.mock('~/utils/leadThread', () => ({ readLeadThread }))

const inbound = { id: 'm1', from: 'lead', text: 'Hola', channel: 'whatsapp', status: 'received', at: '2026-01-01T10:00:00Z', mediaType: null, mediaFilename: null }
const sent = { ...inbound, id: 'm2', from: 'clinic', text: 'Te esperamos el jueves', status: 'sent' }
const thread = (...messages: unknown[]) => ({ id: 'lead', name: 'Ana', channel: 'whatsapp', draft: null, draftAt: null, messages })

let finish: { ok: () => void; fail: () => void }

async function open() {
  const { useGrowthLeadThread } = await import('~/composables/useGrowthLeadThread')
  const lead = useGrowthLeadThread()
  readLeadThread.mockResolvedValue(thread(inbound))
  await lead.load('lead')
  return lead
}
const shown = (lead: Awaited<ReturnType<typeof open>>) => lead.thread.value!.messages.map((m) => [m.text, m.status])

beforeEach(() => {
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('useToast', () => ({ showToast: vi.fn() }))
  vi.stubGlobal('useT', () => (en: string) => en)
  vi.stubGlobal('withServerDetail', (text: string) => text)
  vi.stubGlobal('useSupabaseClient', () => ({}))
  vi.stubGlobal('useAccountStore', () => ({ accountId: 'account' }))
  vi.stubGlobal('useStaffFetch', () => new Promise((resolve, reject) => {
    finish = { ok: () => resolve({}), fail: () => reject(new Error('refused')) }
  }))
})
afterEach(() => vi.unstubAllGlobals())

describe('a reply to a lead, while it is being sent', () => {
  it('stays on screen when the thread is read again', async () => {
    const lead = await open()
    const sending = lead.reply('lead', 'Te esperamos el jueves')
    await lead.load('lead', { silent: true })
    expect(shown(lead)).toEqual([['Hola', 'received'], ['Te esperamos el jueves', 'pending']])

    readLeadThread.mockResolvedValue(thread(inbound, sent))
    finish.ok()
    await sending
    expect(shown(lead)).toEqual([['Hola', 'received'], ['Te esperamos el jueves', 'sent']])
  })

  it('is not shown twice when the read already has its row', async () => {
    const lead = await open()
    const sending = lead.reply('lead', 'Te esperamos el jueves')
    readLeadThread.mockResolvedValue(thread(inbound, sent))
    await lead.load('lead', { silent: true })
    expect(shown(lead)).toEqual([['Hola', 'received'], ['Te esperamos el jueves', 'sent']])
    finish.ok()
    await sending
  })

  it('is not taken for the same words sent before', async () => {
    const lead = await open()
    readLeadThread.mockResolvedValue(thread(inbound, sent))
    await lead.load('lead', { silent: true })
    const sending = lead.reply('lead', 'Te esperamos el jueves')
    await lead.load('lead', { silent: true })
    expect(shown(lead).map(([, status]) => status)).toEqual(['received', 'sent', 'pending'])
    finish.ok()
    await sending
  })

  it('says it failed, also after the thread was read again', async () => {
    const lead = await open()
    const sending = lead.reply('lead', 'Te esperamos el jueves')
    await lead.load('lead', { silent: true })
    finish.fail()
    await sending
    expect(shown(lead)).toEqual([['Hola', 'received'], ['Te esperamos el jueves', 'failed']])
  })

  it('stays in the thread when it could not be sent, to send again or to drop', async () => {
    const lead = await open()
    let sending = lead.reply('lead', 'Te esperamos el jueves')
    await new Promise((r) => setTimeout(r))
    finish.fail()
    expect(await sending).toBe(false)
    // A read of the thread does not have it, and does not take it away.
    await lead.load('lead', { silent: true })
    expect(shown(lead)).toEqual([['Hola', 'received'], ['Te esperamos el jueves', 'failed']])

    const failedId = () => lead.thread.value!.messages.at(-1)!.id
    sending = lead.retry('lead', failedId())
    expect(shown(lead)).toEqual([['Hola', 'received'], ['Te esperamos el jueves', 'pending']])
    await new Promise((r) => setTimeout(r))
    finish.fail()
    await sending
    lead.discard('lead', failedId())
    expect(shown(lead)).toEqual([['Hola', 'received']])
  })
})
