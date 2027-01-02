import { describe, expect, it, vi } from 'vitest'

vi.mock('#supabase/server', () => ({ serverSupabaseServiceRole: () => null }))

import { NOT_SENT_NOTE, REPLY_CHECKS, reviewReply, sendBack, type ReplyCheck, type ReplyContext, type ReplyState } from '../../server/utils/receptionistReview'

// The review layer on its own, without a model: the order of the checks, what
// each verdict does, and that a check fires once. What each check looks for
// is tested with its own words in the other receptionist-*.test.ts files.

const state = (over: Partial<ReplyState> = {}): ReplyState => ({
  checks: [], sentBack: new Set(), booked: false, bookedVisit: false, bookedDetails: null, done: new Set(), handedOver: null, choices: null, offeredSlots: [], offer: null,
  offerWords: '', lookedUpTimes: [], lastLookup: {}, colleagueWritesOnTheDay: false, reasonWantsTimes: false, askedFirst: false, ...over,
})

const context = (over: Partial<ReplyContext> = {}, opts: Record<string, unknown> = {}): ReplyContext => ({
  opts: { model: 'm', maxTokens: 1, system: { clinic: '', role: '', conversation: '' }, messages: [], internalNotes: [], logLabel: 'test', ...opts } as unknown as ReplyContext['opts'],
  theirs: 'es', language: 'es', impossible: null, mustHandOver: null, theirLastWords: 'Hola', lastClinicMessage: null, gender: null, styleContext: {}, ...over,
})

describe('the order of the checks', () => {
  it('is the one written down here: moving one is a decision, not an accident', () => {
    expect(REPLY_CHECKS.map((c) => c.name)).toEqual([
      'restarted_paragraphs', 'offer_without_words', 'repeats', 'self_correction', 'empty_reply', 'words_of_the_buttons',
      'questions_first', 'too_many_times', 'booking_it_did_not_make', 'booking_in_a_draft', 'visit_time', 'booked_price', 'dates_called_full', 'the_only_time', 'week_named', 'slips', 'slips_cut_out', 'full_until_a_closed_day', 'week_skipped', 'full_and_nothing_offered',
      'impossible_time', 'same_times_again', 'none_suits', 'insists_after_a_no', 'reason_without_times',
      'their_language', 'house_style',
      'briefing_leaked', 'promise_kept', 'handover_decided_before', 'day_the_team_is_back',
    ])
  })
})

describe('reviewReply', () => {
  const mends: ReplyCheck = { name: 'mends', check: (d) => { d.text = `${d.text}!`; return null } }
  const never = vi.fn(() => null)

  it('hands each check the text the one before left', async () => {
    expect(await reviewReply('hola', context(), state(), [mends, mends])).toEqual({ send: 'hola!!' })
  })

  it('stops at the first verdict', async () => {
    for (const verdict of [{ again: 'otra vez' }, { withhold: true as const }, { send: 'esto' }]) {
      expect(await reviewReply('hola', context(), state(), [{ name: 'stops', check: () => verdict }, { name: 'never', check: never }])).toEqual(verdict)
    }
    expect(never).not.toHaveBeenCalled()
  })

  it('lets a good reply through untouched, with no check fired', async () => {
    const did = state()
    expect(await reviewReply('Estamos en el centro, junto a la plaza.', context(), did)).toEqual({ send: 'Estamos en el centro, junto a la plaza.' })
    expect(did.checks).toEqual([])
  })

  it('sends a booking nobody made back once, and withholds it the second time', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const did = state()
    const on = context({}, { book: async () => ({ content: '', isError: false }) })
    const claim = 'Te he reservado el jueves 19 a las 18:30.'
    const first = await reviewReply(claim, on, did)
    expect('again' in first && first.again.endsWith(NOT_SENT_NOTE)).toBe(true)
    expect(await reviewReply(claim, on, did)).toEqual({ withhold: true })
    expect(did.checks).toEqual(['claim_rewritten', 'claim_withheld'])
  })

  it('writes the offer from the times when the model left no words', async () => {
    const did = state({ choices: 'times', offeredSlots: [{ date: '2026-11-17', time: '10:00' }, { date: '2026-11-18', time: '18:30' }] })
    const verdict = await reviewReply('', context(), did)
    expect('send' in verdict && verdict.send).toMatch(/10:00[\s\S]*18:30/)
    expect(did.checks).toContain('empty_offer_in_code')
  })
})

describe('sendBack', () => {
  it('repeats the turn with the note after it', () => {
    const messages: any[] = [{ role: 'user', content: 'Hola' }]
    sendBack(messages, [{ type: 'text', text: 'Buenas' }] as any, 'nota')
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
  })

  it('does not repeat a turn with nothing but thinking in it: the API refuses one', () => {
    const messages: any[] = [{ role: 'user', content: 'Hola' }]
    sendBack(messages, [{ type: 'thinking', thinking: '…' }] as any, 'nota')
    expect(messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'Hola' }, { type: 'text', text: 'nota' }] }])
  })
})
