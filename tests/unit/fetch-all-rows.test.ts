import { describe, it, expect } from 'vitest'
import { fetchAllByIdRange, fetchAllRows, type IdRangeQuery } from '../../composables/useFetchAllRows'

// A table of `size` rows behind a fake range() query, recording which pages
// were asked for and in how many round-trips.
function table(size: number) {
  const rows = Array.from({ length: size }, (_, i) => i)
  const asked: number[][] = []
  let wave: number[] = []
  let flush: ReturnType<typeof setTimeout> | null = null
  const build = (from: number, to: number) => {
    wave.push(from)
    if (!flush) {
      flush = setTimeout(() => {
        asked.push(wave)
        wave = []
        flush = null
      }, 0)
    }
    return new Promise<{ data: number[]; error: null }>((resolve) => setTimeout(() => resolve({ data: rows.slice(from, to + 1), error: null }), 1))
  }
  return { rows, asked, build }
}

// A Supabase query builder the way postgrest-js behaves: .range() changes the
// builder in place and returns it, and nothing is sent until .then().
type Page = { data: number[]; error: null }
function lazyBuilder(size: number) {
  const rows = Array.from({ length: size }, (_, i) => i)
  let range: [number, number] = [0, 0]
  const builder = {
    range(from: number, to: number) {
      range = [from, to]
      return builder
    },
    then<A = Page, B = never>(onfulfilled?: ((v: Page) => A | PromiseLike<A>) | null, onrejected?: ((e: unknown) => B | PromiseLike<B>) | null): Promise<A | B> {
      const [from, to] = range
      return new Promise<Page>((resolve) => setTimeout(() => resolve({ data: rows.slice(from, to + 1), error: null }), 1)).then(onfulfilled, onrejected)
    },
  }
  return { rows, builder }
}

describe('fetchAllRows', () => {
  it('reads every row when the caller reuses one builder for every page', async () => {
    // (f, t) => query.range(f, t), as the dashboard widgets write it. Each page
    // has to be sent before the next .range() moves the shared builder on.
    for (const size of [1001, 2500, 5000, 9114]) {
      const { rows, builder } = lazyBuilder(size)
      expect(await fetchAllRows((f, t) => builder.range(f, t))).to.deep.equal(rows)
    }
  })

  it('reads every row, in order, with or without a count', async () => {
    for (const size of [0, 1, 999, 1000, 1001, 4000, 5000, 9114]) {
      const plain = table(size)
      expect(await fetchAllRows(plain.build)).to.deep.equal(plain.rows)
      const counted = table(size)
      expect(await fetchAllRows(counted.build, { total: Promise.resolve({ count: size }) })).to.deep.equal(counted.rows)
    }
  })

  it('asks for every remaining page at once when it knows the count', async () => {
    const t = table(9114)
    await fetchAllRows(t.build, { total: Promise.resolve({ count: 9114 }) })
    expect(t.asked.length).to.equal(2)
    expect(t.asked[1]).to.have.length(9)
  })

  it('still reads to the end when the count is short or missing', async () => {
    const short = table(9114)
    expect(await fetchAllRows(short.build, { total: Promise.resolve({ count: 3000 }) })).to.deep.equal(short.rows)
    const missing = table(9114)
    expect(await fetchAllRows(missing.build, { total: Promise.resolve({ count: null }) })).to.deep.equal(missing.rows)
  })
})

// A table of rows with random uuids behind a fake postgrest builder that
// understands gt/gte/lt/order/limit, the way postgrest-js chains them.
function uuidTable(size: number, skew?: string) {
  const hex = (n: number) => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('')
  const uuid = () => `${skew ?? ''}${hex(8 - (skew?.length ?? 0))}-${hex(4)}-${hex(4)}-${hex(4)}-${hex(12)}`
  const rows = Array.from({ length: size }, () => ({ id: uuid() })).sort((a, b) => (a.id < b.id ? -1 : 1))
  const requests: string[] = []
  const build = (): IdRangeQuery<{ id: string }> => {
    const filters: ((id: string) => boolean)[] = []
    let limit = Infinity
    let ordered = false
    const q: IdRangeQuery<{ id: string }> = {
      gt: (_c, v) => (filters.push((id) => id > v), q),
      gte: (_c, v) => (filters.push((id) => id >= v), q),
      lt: (_c, v) => (filters.push((id) => id < v), q),
      order: () => ((ordered = true), q),
      limit: (n) => ((limit = n), q),
      then(onfulfilled, onrejected) {
        requests.push('page')
        if (!ordered) return Promise.reject(new Error('unordered page')).then(onfulfilled, onrejected)
        const data = rows.filter((r) => filters.every((f) => f(r.id))).slice(0, limit)
        return new Promise<{ data: { id: string }[]; error: null }>((resolve) => setTimeout(() => resolve({ data, error: null }), 1)).then(onfulfilled, onrejected)
      },
    }
    return q
  }
  return { rows, requests, build }
}

describe('fetchAllByIdRange', () => {
  it('reads every row once, in id order', async () => {
    for (const size of [0, 1, 999, 1000, 1001, 5000, 20000]) {
      const t = uuidTable(size)
      expect(await fetchAllByIdRange(t.build)).to.deep.equal(t.rows)
    }
  })

  it('walks a stretch holding many pages to its end', async () => {
    // Every id starting with "7": one stretch, 4.5 pages.
    const t = uuidTable(4500, '7')
    expect(await fetchAllByIdRange(t.build)).to.deep.equal(t.rows)
    // Fifteen empty stretches plus five pages for the full one.
    expect(t.requests).to.have.length(15 + 5)
  })

  it('fails when a page fails, rather than returning part of the table', async () => {
    const build = (): IdRangeQuery<{ id: string }> => {
      const q: IdRangeQuery<{ id: string }> = {
        gt: () => q,
        gte: () => q,
        lt: () => q,
        order: () => q,
        limit: () => q,
        then: (onfulfilled, onrejected) => Promise.resolve({ data: null, error: new Error('permission denied') }).then(onfulfilled, onrejected),
      }
      return q
    }
    await expect(fetchAllByIdRange(build)).rejects.toThrow('permission denied')
  })
})
