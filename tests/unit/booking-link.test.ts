import { describe, expect, it } from 'vitest'
import {
  BOOKING_LINK_CHANNELS,
  BOOKING_LINK_OTHER_MEDIUM,
  bookingEmbedSnippet,
  bookingLinkIds,
  bookingLinkPick,
  bookingLinkQuery,
  bookingLinkUtm,
  bookingPageUrl,
  narrowUnlessEmpty,
} from '../../utils/bookingLink'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const C = '33333333-3333-4333-8333-333333333333'

// The booking page's ?clinic= / ?practitioner= / ?type= (utils/bookingLink.ts).
describe('booking link parameters', () => {
  it('reads one id, a comma list, a repeated parameter, or a mix of them', () => {
    expect(bookingLinkIds(A)).toEqual([A])
    expect(bookingLinkIds(`${A},${B}`)).toEqual([A, B])
    expect(bookingLinkIds([A, `${B}, ${C}`])).toEqual([A, B, C])
    // Upper case and duplicates are the same id.
    expect(bookingLinkIds(`${A.toUpperCase()},${A}`)).toEqual([A])
  })

  it('drops anything that is not an id, so a mangled link is no link at all', () => {
    expect(bookingLinkIds('primera-visita')).toEqual([])
    expect(bookingLinkIds(`nope,${B},`)).toEqual([B])
    expect(bookingLinkIds(undefined)).toEqual([])
    expect(bookingLinkIds(null)).toEqual([])
    expect(bookingLinkIds([null, ''])).toEqual([])
  })

  it('picks what the page knows, and is no filter when it knows none of them', () => {
    const items = [{ id: A }, { id: B }, { id: C }]
    // The page's order, not the link's.
    expect(bookingLinkPick(items, [C, A])).toEqual([{ id: A }, { id: C }])
    // A practitioner who left: ignored, not "nobody".
    expect(bookingLinkPick(items, ['44444444-4444-4444-8444-444444444444'])).toBeNull()
    expect(bookingLinkPick(items, [])).toBeNull()
  })

  it('narrows only when something is left', () => {
    expect(narrowUnlessEmpty([1, 2, 3], (n) => n > 1)).toEqual([2, 3])
    expect(narrowUnlessEmpty([1, 2, 3], (n) => n > 9)).toEqual([1, 2, 3])
  })

  it('writes the query and the embed the settings page hands out', () => {
    expect(bookingLinkQuery({})).toBe('')
    expect(bookingLinkQuery({ practitioners: [A, B], types: [C] })).toBe(`?practitioner=${A},${B}&type=${C}`)
    expect(bookingLinkQuery({ clinics: [A] })).toBe(`?clinic=${A}`)
    // Unchanged for the whole page: clinics have pasted this one already.
    expect(bookingEmbedSnippet('https://app.example', 'demo')).toBe('<div data-quiroflow-booking data-slug="demo"></div>\n<script src="https://app.example/embed.js" async></script>')
    expect(bookingEmbedSnippet('https://app.example', 'demo', { practitioners: [A], types: [B, C] })).toBe(
      `<div data-quiroflow-booking data-slug="demo" data-practitioner="${A}" data-type="${B},${C}"></div>\n<script src="https://app.example/embed.js" async></script>`,
    )
  })
})

// Where a link goes, its campaign and its language (the builder's second half).
describe('booking link channel, campaign and language', () => {
  it('turns a channel into a source and an organic medium', () => {
    expect(bookingLinkQuery({ types: [A], channel: 'google_maps' })).toBe(`?type=${A}&utm_source=Google%20Maps&utm_medium=organic`)
    expect(bookingLinkQuery({ channel: 'instagram', campaign: ' navidad ' })).toBe('?utm_source=instagram&utm_medium=social&utm_campaign=navidad')
    expect(bookingLinkQuery({ channel: 'whatsapp', lang: 'en' })).toBe('?lang=en&utm_source=WhatsApp&utm_medium=messaging')
  })

  // 20260928160512_leads_from_attributed_bookings: a Google or Meta spelling
  // with a paid medium, or with NONE, is filed as Google Ads / Meta Ads. A
  // link the clinic made for its own profile is not an ad.
  it('never gives a preset a paid or missing medium', () => {
    const paid = ['cpc', 'ppc', 'paid', 'ad', 'ads', 'paid_social', 'paidsocial', 'paid-social', 'cpm', 'display']
    for (const channel of Object.keys(BOOKING_LINK_CHANNELS) as (keyof typeof BOOKING_LINK_CHANNELS)[]) {
      const { medium } = bookingLinkUtm({ channel })
      expect(medium, channel).not.toBe('')
      expect(paid, channel).not.toContain(medium.toLowerCase())
    }
    expect(paid).not.toContain(BOOKING_LINK_OTHER_MEDIUM)
  })

  it('takes a typed source for "other", and nothing when it is empty', () => {
    expect(bookingLinkQuery({ channel: 'other', otherSource: 'Flyer gimnasio' })).toBe('?utm_source=Flyer%20gimnasio&utm_medium=referral')
    expect(bookingLinkQuery({ channel: 'other', otherSource: '   ' })).toBe('')
    // A middle dot would split the Growth channel.
    expect(bookingLinkUtm({ channel: 'other', otherSource: 'Radio · Ser' }).source).toBe('Radio - Ser')
  })

  it('keeps a campaign without a channel, and nothing for no choice at all', () => {
    expect(bookingLinkQuery({ campaign: 'navidad' })).toBe('?utm_campaign=navidad')
    expect(bookingLinkQuery({ channel: null, campaign: '', lang: null })).toBe('')
    expect(bookingLinkQuery({ campaign: 'a&b' })).toBe('?utm_campaign=a%26b')
  })

  it('builds the page address from the app domain, or /book/ without one', () => {
    expect(bookingPageUrl('demo', 'app.quiroflow.com', { protocol: 'https:', port: '', origin: 'https://app.quiroflow.com' })).toBe('https://demo.app.quiroflow.com/')
    expect(bookingPageUrl('demo', 'localhost', { protocol: 'http:', port: '3000', origin: 'http://localhost:3000' })).toBe('http://demo.localhost:3000/')
    expect(bookingPageUrl('demo', '', { protocol: 'http:', port: '3000', origin: 'http://localhost:3000' })).toBe('http://localhost:3000/book/demo')
  })
})
