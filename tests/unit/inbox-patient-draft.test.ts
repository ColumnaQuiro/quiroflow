import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, effectScope, nextTick, ref, watch, type EffectScope } from 'vue'

// A draft asked for from the + menu while the saved one is still being read:
// the read left before the draft existed, so what it brings is out of date.
const waiting: ((body: string | null) => void)[] = []
const answer = vi.fn()
let scope: EffectScope

async function open(patientId = ref<string | null>('p1')) {
  const { useInboxPatientDraft } = await import('../../composables/useInboxPatientDraft')
  const lastMessage = ref<string>()
  // The thread read again with nothing new in it: the same last message.
  const refreshes = ref(0)
  const changed = () => (refreshes.value, lastMessage.value)
  const draft = scope.run(() => useInboxPatientDraft({ patientId: () => patientId.value, changed }))!
  return { draft, lastMessage, patientId, refreshes }
}
/** The oldest read still on its way comes back. */
async function readReturns(body: string | null) {
  waiting.shift()!(body)
  await new Promise((r) => setTimeout(r))
}

beforeEach(() => {
  scope = effectScope()
  waiting.length = 0
  answer.mockResolvedValue({ available: true, draft: 'El martes a las 10:00.' })
  const chain: any = {
    select: () => chain, update: () => chain, eq: () => chain, is: () => chain, from: () => chain,
    maybeSingle: () => new Promise((resolve) => waiting.push((body) => resolve({ data: body === null ? null : { body } }))),
    then: (resolve: (v: unknown) => void) => resolve({ error: null }),
  }
  for (const [name, value] of Object.entries({ ref, watch, computed, useT: () => (en: string) => en, useSupabaseClient: () => chain, useStaffFetch: answer })) vi.stubGlobal(name, value)
})
afterEach(() => {
  scope.stop()
  vi.unstubAllGlobals()
})

describe('The draft waiting for the open patient', () => {
  it('keeps one just asked for when an older read comes back empty', async () => {
    const { draft, lastMessage } = await open()
    await readReturns(null)
    lastMessage.value = 'm1' // The thread has loaded: read again.
    await nextTick()
    expect(waiting).toHaveLength(1)
    expect(await draft.ask()).toBe(null)
    await readReturns(null)
    expect(draft.body.value).toBe('El martes a las 10:00.')
  })

  // One asked for is stored nowhere, so a later read never finds it.
  it('keeps one just asked for when the conversation refreshes with nothing new', async () => {
    const { draft, refreshes } = await open()
    await readReturns(null)
    await draft.ask()
    refreshes.value++
    await nextTick()
    expect(waiting).toHaveLength(1)
    await readReturns(null)
    expect(draft.body.value).toBe('El martes a las 10:00.')
  })

  it('lets it go once they write again', async () => {
    const { draft, lastMessage } = await open()
    await readReturns(null)
    await draft.ask()
    lastMessage.value = 'm2'
    await nextTick()
    await readReturns(null)
    expect(draft.body.value).toBe(null)
  })

  it('takes away a saved one a colleague dealt with', async () => {
    const { draft, refreshes } = await open()
    await readReturns('Hola')
    refreshes.value++
    await nextTick()
    await readReturns(null)
    expect(draft.body.value).toBe(null)
  })

  it('does not bring back one thrown away while it was being read', async () => {
    const { draft, lastMessage } = await open()
    await readReturns('Hola')
    lastMessage.value = 'm1'
    await nextTick()
    await draft.dismiss('p1')
    await readReturns('Hola')
    expect(draft.body.value).toBe(null)
  })

  it('still takes what a read begun afterwards finds', async () => {
    const { draft, lastMessage } = await open()
    await readReturns(null)
    await draft.ask()
    lastMessage.value = 'm2'
    await nextTick()
    await readReturns('Otro borrador')
    expect(draft.body.value).toBe('Otro borrador')
  })

  it('still reads the next patient when the one before had asked', async () => {
    const { draft, patientId } = await open()
    await readReturns(null)
    await draft.ask()
    patientId.value = 'p2'
    await nextTick()
    expect(draft.body.value).toBe(undefined)
    await readReturns('Para p2')
    expect(draft.body.value).toBe('Para p2')
  })
})
