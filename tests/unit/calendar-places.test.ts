import { describe, it, expect } from 'vitest'
import { hasPlaceTypes, placeBandMinutes, placeOfferStarts, planPlaces, summarisePlaces, type PlaceTypeInfo, type PlaceVisit } from '../../utils/calendarPlaces'

// Rows mode, one row per place (utils/calendarPlaces): a start of a type that
// takes several people gets a row per place, booked or free, with its count.
// Minutes are from the grid's first hour; the grid here is 15-minute bands.

const TYPES = new Map<string, PlaceTypeInfo>([
  ['ajuste', { name: 'Ajuste', places: 4 }],
  ['primera', { name: 'Primera visita', places: 1 }],
  ['sesion', { name: 'Sesión informativa', places: 15 }],
])
const BANDS = 48 // 12 hours of 15 minutes
const BAND = 15
const PID = 'marta'

let n = 0
function visit(start: number, typeId: string | null, length = 15, extra: Partial<PlaceVisit<string>> = {}): PlaceVisit<string> {
  n++
  return { key: `v${n}`, start, end: start + length, typeId, practitionerId: PID, counts: true, label: `Paciente ${n}`, ...extra }
}
const ajusteOffers = (starts: number[]) => starts.map((start) => ({ start, places: 4, typeId: 'ajuste', practitionerId: PID }))

describe('planPlaces', () => {
  it('gives an Ajuste start four rows: the booked ones and a free row per place left', () => {
    const a = visit(0, 'ajuste')
    const b = visit(0, 'ajuste')
    const plan = planPlaces([a, b], [], TYPES, BANDS, BAND)
    expect(plan.rowsPerBand[0]).toBe(4)
    expect(plan.rails).toEqual([expect.objectContaining({ band: 0, offset: 0, rows: 4, places: 4, booked: 2, tone: 'part', typeId: 'ajuste', mixed: false })])
    expect(plan.visits.map((v) => [v.key, v.offset, v.railed, v.over])).toEqual([
      [a.key, 0, true, false],
      [b.key, 1, true, false],
    ])
    expect(plan.free.map((f) => [f.offset, f.typeId, f.practitionerId, f.start])).toEqual([
      [2, 'ajuste', PID, 0],
      [3, 'ajuste', PID, 0],
    ])
  })

  it('says full at four, and marks a fifth booked by hand rather than folding it away', () => {
    const four = [0, 0, 0, 0].map((s) => visit(s, 'ajuste'))
    expect(planPlaces(four, [], TYPES, BANDS, BAND).rails[0]).toMatchObject({ booked: 4, places: 4, tone: 'full', rows: 4 })
    const five = [...four, visit(0, 'ajuste')]
    const plan = planPlaces(five, [], TYPES, BANDS, BAND)
    expect(plan.rails[0]).toMatchObject({ booked: 5, places: 4, tone: 'over', rows: 5 })
    expect(plan.free).toEqual([])
    expect(plan.visits.map((v) => v.over)).toEqual([false, false, false, false, true])
    expect(plan.rowsPerBand[0]).toBe(5)
  })

  it('draws an empty offered start as all its places free, at its own band', () => {
    const plan = planPlaces([], ajusteOffers([30]), TYPES, BANDS, BAND)
    expect(plan.rowsPerBand[2]).toBe(4)
    expect(plan.rails).toEqual([expect.objectContaining({ band: 2, booked: 0, places: 4, tone: 'empty' })])
    expect(plan.free).toHaveLength(4)
    expect(plan.free.every((f) => f.typeId === 'ajuste' && f.start === 30)).toBe(true)
  })

  it('makes a start with a Primera visita 1/1, with no Ajuste places beside it', () => {
    const pv = visit(0, 'primera', 30)
    const plan = planPlaces([pv], ajusteOffers([0, 15, 30]), TYPES, BANDS, BAND)
    expect(plan.rails[0]).toMatchObject({ band: 0, places: 1, booked: 1, tone: 'full', typeId: 'primera' })
    expect(plan.free.filter((f) => f.start === 0)).toEqual([])
    expect(plan.rowsPerBand[0]).toBe(1)
  })

  it('says the visit goes on in the starts it covers, and offers nothing there', () => {
    const pv = visit(0, 'primera', 30)
    const plan = planPlaces([pv], ajusteOffers([0, 15, 30]), TYPES, BANDS, BAND)
    expect(plan.conts).toEqual([{ band: 1, offset: 0, start: 15, label: pv.label, until: 30 }])
    expect(plan.rowsPerBand[1]).toBe(1)
    expect(plan.free.filter((f) => f.start === 15)).toEqual([])
    expect(plan.free.filter((f) => f.start === 30)).toHaveLength(4)
  })

  it('names the type, not one person, when a group of the same type goes on', () => {
    const group = [visit(0, 'sesion', 60), visit(0, 'sesion', 60)]
    const plan = planPlaces(group, ajusteOffers([15]), TYPES, BANDS, BAND)
    expect(plan.conts[0]).toMatchObject({ start: 15, label: 'Sesión informativa', until: 60 })
    expect(plan.rails[0]).toMatchObject({ places: 15, booked: 2, rows: 15 })
  })

  it('counts two types at one start by the smaller, and marks the ones past it', () => {
    const pv = visit(0, 'primera', 30)
    const a = visit(0, 'ajuste')
    const b = visit(0, 'ajuste')
    const plan = planPlaces([pv, a, b], [], TYPES, BANDS, BAND)
    expect(plan.rails[0]).toMatchObject({ places: 1, booked: 3, tone: 'over', mixed: true, typeId: null })
    expect(plan.visits.map((v) => v.over)).toEqual([false, true, true])
    expect(plan.free).toEqual([])
  })

  it('leaves a diary without types of several places exactly as rows mode drew it', () => {
    const list = [visit(0, 'primera', 30), visit(0, 'primera', 30), visit(45, null)]
    const plan = planPlaces(list, [], TYPES, BANDS, BAND)
    expect(plan.rails).toEqual([])
    expect(plan.free).toEqual([])
    expect(plan.visits.map((v) => [v.band, v.offset, v.railed, v.over])).toEqual([
      [0, 0, false, false],
      [0, 1, false, false],
      [3, 0, false, false],
    ])
    expect(plan.rowsPerBand.slice(0, 4)).toEqual([2, 0, 0, 1])
  })

  it('takes no place for a cancelled visit, which keeps its own row', () => {
    const gone = visit(0, 'ajuste', 15, { counts: false })
    const kept = visit(0, 'ajuste')
    const plan = planPlaces([gone, kept], [], TYPES, BANDS, BAND)
    expect(plan.rails[0]).toMatchObject({ booked: 1, rows: 4 })
    expect(plan.rowsPerBand[0]).toBe(5)
    expect(plan.visits.find((v) => v.key === gone.key)).toMatchObject({ railed: false, over: false })
  })

  it('keeps each practitioner to their own places at the same start', () => {
    const mine = visit(0, 'ajuste')
    const theirs = visit(0, 'ajuste', 15, { practitionerId: 'pablo' })
    const plan = planPlaces([mine, theirs], [], TYPES, BANDS, BAND)
    expect(plan.rails.map((r) => [r.practitionerId, r.booked, r.offset])).toEqual([
      [PID, 1, 0],
      ['pablo', 1, 4],
    ])
    expect(plan.rowsPerBand[0]).toBe(8)
  })

  it('offers the larger of two types at one start', () => {
    const offers = [...ajusteOffers([0]), { start: 0, places: 15, typeId: 'sesion', practitionerId: PID }]
    const plan = planPlaces([], offers, TYPES, BANDS, BAND)
    expect(plan.rails[0]).toMatchObject({ places: 15, typeId: 'sesion' })
    expect(plan.free).toHaveLength(15)
  })
})

describe('summarisePlaces (the week)', () => {
  it('folds each start with places into one row with its count, where its first visit was', () => {
    const before = visit(0, 'primera', 30)
    const a = visit(15, 'ajuste')
    const b = visit(15, 'ajuste')
    const c = visit(15, 'ajuste')
    const after = visit(30, null)
    const rows = summarisePlaces([before, a, b, c, after], TYPES)
    expect(rows).toEqual([
      { visit: before.key },
      { summary: { keys: [a.key, b.key, c.key], start: 15, practitionerId: PID, typeId: 'ajuste', places: 4, booked: 3, tone: 'part', mixed: false } },
      { visit: after.key },
    ])
  })

  it('says full and over the same way the day does', () => {
    const four = [0, 0, 0, 0].map((s) => visit(s, 'ajuste'))
    expect(summarisePlaces(four, TYPES)).toEqual([{ summary: expect.objectContaining({ booked: 4, tone: 'full' }) }])
    const mix = [visit(0, 'primera'), visit(0, 'ajuste')]
    expect(summarisePlaces(mix, TYPES)).toEqual([{ summary: expect.objectContaining({ booked: 2, places: 1, tone: 'over', mixed: true, typeId: null }) }])
  })

  it('keeps a lone visit of a 1-place type, and a cancelled one, as rows of their own', () => {
    const one = visit(0, 'primera', 30)
    const gone = visit(15, 'ajuste', 15, { counts: false })
    const kept = visit(15, 'ajuste')
    expect(summarisePlaces([one, gone, kept], TYPES)).toEqual([
      { visit: one.key },
      { visit: gone.key },
      { summary: expect.objectContaining({ keys: [kept.key], booked: 1, places: 4 }) },
    ])
  })
})

describe('placeOfferStarts', () => {
  it('steps by the type from each window opening, the whole visit inside', () => {
    expect(placeOfferStarts([[0, 60], [120, 150]], 15)).toEqual([0, 15, 30, 45, 120, 135])
    expect(placeOfferStarts([[30, 100]], 60)).toEqual([30])
    expect(placeOfferStarts([[0, 60]], 0)).toEqual([])
  })
})

describe('placeBandMinutes', () => {
  it('divides the hour, the slot and every type with places', () => {
    expect(placeBandMinutes(15, [15, 60])).toBe(15)
    expect(placeBandMinutes(30, [15])).toBe(15)
    expect(placeBandMinutes(30, [20])).toBe(10)
    expect(placeBandMinutes(30, [])).toBe(30)
  })
})

describe('hasPlaceTypes', () => {
  it('is true only when some type takes more than one', () => {
    expect(hasPlaceTypes(TYPES)).toBe(true)
    expect(hasPlaceTypes(new Map([['a', { name: 'A', places: 1 }]]))).toBe(false)
  })
})
