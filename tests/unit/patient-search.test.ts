import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, onScopeDispose, ref, watch } from 'vue'
import { searchNameFilter, searchNameWords } from '../../utils/searchText'

// usePatientSearch is a composable (Nuxt auto-imports), so what it reaches
// for globally is put there before it is loaded.
type Row = { id: string; first_name: string; last_name: string | null }
interface Read { filter: string; limit: number; eq: [string, string][]; order: string | null }
let reads: Read[] = []
// How long each read takes, and what it finds, by the first typed word.
let answers: Record<string, { ms: number; rows: Row[] }> = {}
let matching: { filters: unknown; limit: number }[] = []

function fakeClient() {
  return {
    // patients_matching, the search by any field.
    rpc: (name: string, args: { p_filters: unknown }) => {
      expect(name).toBe('patients_matching')
      const builder = {
        select: () => builder,
        order: () => builder,
        limit(n: number) {
          matching.push({ filters: args.p_filters, limit: n })
          return Promise.resolve({ data: [{ id: 'p', first_name: 'Ana', last_name: null }], error: null })
        },
      }
      return builder
    },
    from: () => ({
      select: () => {
        const read: Read = { filter: '', limit: 0, eq: [], order: null }
        const builder = {
          or(f: string) { read.filter = f; return builder },
          eq(c: string, v: string) { read.eq.push([c, v]); return builder },
          order(c: string) { read.order = c; return builder },
          limit(n: number) {
            read.limit = n
            reads.push(read)
            const word = /%([^%]+)%/.exec(read.filter)?.[1] ?? ''
            const answer = answers[word] ?? { ms: 0, rows: [] }
            const result = { data: answer.rows, error: null }
            return answer.ms ? new Promise((resolve) => setTimeout(() => resolve(result), answer.ms)) : Promise.resolve(result)
          },
        }
        return builder
      },
    }),
  }
}

let usePatientSearch: typeof import('../../composables/usePatientSearch').usePatientSearch
beforeAll(async () => {
  Object.assign(globalThis, { ref, watch, onScopeDispose, searchNameFilter, searchNameWords, useSupabaseClient: fakeClient })
  ;({ usePatientSearch } = await import('../../composables/usePatientSearch'))
})
beforeEach(() => {
  vi.useFakeTimers()
  reads = []
  matching = []
  answers = {}
})
afterEach(() => vi.useRealTimers())

const row = (id: string, first_name: string): Row => ({ id, first_name, last_name: null })

function setup(options: Parameters<typeof usePatientSearch>[1] = {}) {
  const query = ref('')
  const scope = effectScope()
  const search = scope.run(() => usePatientSearch<Row>(query, options))!
  return { query, scope, ...search }
}

describe('usePatientSearch', () => {
  it('reads once, 250 ms after the last keystroke, by search_name', async () => {
    const { query, results } = setup()
    answers = { ana: { ms: 0, rows: [row('1', 'Ana')] } }
    query.value = 'a'
    await nextTick()
    query.value = 'an'
    await nextTick()
    query.value = 'Ana'
    await nextTick()
    await vi.advanceTimersByTimeAsync(249)
    expect(reads).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(reads).toEqual([{ filter: 'search_name.ilike.%ana%', limit: 8, eq: [], order: 'first_name' }])
    expect(results.value.map((r) => r.id)).toEqual(['1'])
  })

  it('keeps the answer to the newest search when an older one arrives late', async () => {
    const { query, results, searching } = setup()
    answers = { an: { ms: 1000, rows: [row('old', 'Andrés')] }, ana: { ms: 10, rows: [row('new', 'Ana')] } }
    query.value = 'an'
    await nextTick()
    await vi.advanceTimersByTimeAsync(250) // "an" is now being read, slowly
    query.value = 'ana'
    await nextTick()
    await vi.advanceTimersByTimeAsync(260) // "ana" answered
    expect(results.value.map((r) => r.id)).toEqual(['new'])
    expect(searching.value).toBe(false)
    await vi.advanceTimersByTimeAsync(1000) // "an" lands late
    expect(results.value.map((r) => r.id)).toEqual(['new'])
  })

  it('leaves out the excluded and still fills the list', async () => {
    const { query, results } = setup({ limit: 2, exclude: () => ['me', null] })
    answers = { ana: { ms: 0, rows: [row('me', 'Ana'), row('a', 'Ana'), row('b', 'Ana'), row('c', 'Ana')] } }
    query.value = 'ana'
    await nextTick()
    await vi.advanceTimersByTimeAsync(250)
    expect(reads[0].limit).toBe(3)
    expect(results.value.map((r) => r.id)).toEqual(['a', 'b'])
  })

  it('clears, without reading, when the box is emptied or too short', async () => {
    const { query, results, searching } = setup({ minLength: 2, activeOnly: true, order: null })
    answers = { ana: { ms: 0, rows: [row('1', 'Ana')] } }
    query.value = 'ana'
    await nextTick()
    await vi.advanceTimersByTimeAsync(250)
    expect(reads[0]).toMatchObject({ eq: [['status', 'active']], order: null })
    expect(results.value).toHaveLength(1)
    query.value = 'a'
    await nextTick()
    expect(results.value).toEqual([])
    expect(searching.value).toBe(false)
    query.value = '  ,() '
    await nextTick()
    await vi.advanceTimersByTimeAsync(500)
    expect(reads).toHaveLength(1)
  })

  it('finds a phone number through patients_matching when any field counts', async () => {
    const { query, results } = setup({ anyField: true, activeOnly: true })
    query.value = ' 612 34 56 78 '
    await nextTick()
    await vi.advanceTimersByTimeAsync(250)
    expect(matching).toEqual([{ filters: { q: '612 34 56 78', status: 'active', clinic: 'all' }, limit: 8 }])
    expect(reads).toHaveLength(0)
    expect(results.value.map((r) => r.id)).toEqual(['p'])
  })

  it('stops waiting when its scope is disposed', async () => {
    const { query, scope } = setup()
    query.value = 'ana'
    await nextTick()
    scope.stop()
    await vi.advanceTimersByTimeAsync(500)
    expect(reads).toHaveLength(0)
  })
})
