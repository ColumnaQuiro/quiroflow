import { describe, expect, it } from 'vitest'
import { bookingEmbedSnippet, bookingLinkIds, bookingLinkPick, bookingLinkQuery, narrowUnlessEmpty } from '../../utils/bookingLink'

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
