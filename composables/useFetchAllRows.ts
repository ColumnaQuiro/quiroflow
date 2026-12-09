// Supabase caps any unpaginated select() at 1000 rows -- silently, no error,
// no warning. Report pages here regularly deal with tables well past that
// (thousands of payments/invoices/appointments), so a plain .select() with
// no .range() quietly drops everything past row 1000. This fetches every
// page and concatenates the results. `build` is deliberately typed as any
// Postgrest builder call (not the exact PostgrestFilterBuilder generic,
// which varies by Supabase version) -- it just needs to be awaitable and
// yield { data, error }.
//
// The first page is fetched on its own, and only if it comes back full do
// the rest go out in parallel waves. Most callers here (a month of payments,
// one patient's invoices) fit in a single page, and those must stay at
// exactly one request -- fanning out speculatively would turn the common
// case into three wasted round-trips. Past that first page latency
// dominates: a 9-page table drops from 9 serial round-trips to 3.
//
// A short page means the end of the table, so anything requested past it in
// the same wave comes back empty and is ignored -- worst case CONCURRENCY-1
// wasted requests once per call, which is cheap next to the latency saved.
//
// `total`, when a caller can give it, is a head-only count of the same query
// sent alongside the first page. Knowing how many rows there are lets every
// remaining page go out in ONE wave instead of waves of four: the whole
// appointments table (9,000 rows) arrives in two round-trips rather than
// four. It only decides how many pages to ask for at once -- the rows are
// still read until a short page, exactly as without it, so a count that is
// off (a row added in between, a count that failed) costs a wave, never a
// row.
export async function fetchAllRows<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>,
  opts: { total?: PromiseLike<{ count: number | null }> } = {},
): Promise<T[]> {
  const PAGE_SIZE = 1000
  const CONCURRENCY = 4
  const all: T[] = []

  const [{ data: firstPage, error: firstError }, counted] = await Promise.all([build(0, PAGE_SIZE - 1), opts.total ?? Promise.resolve(null)])
  if (firstError) throw firstError
  if (!firstPage || firstPage.length === 0) return all
  all.push(...firstPage)
  if (firstPage.length < PAGE_SIZE) return all

  // Pages still to fetch after the first, if the count says; else the usual wave.
  const known = counted?.count != null ? Math.ceil(counted.count / PAGE_SIZE) - 1 : 0
  let next = 1
  for (let wave = 0; ; wave++) {
    const size = wave === 0 && known > 0 ? known : CONCURRENCY
    const pages = await Promise.all(
      Array.from({ length: size }, (_unused, i) => {
        const from = (next + i) * PAGE_SIZE
        // .then() here, not when Promise.all gets round to it. A Postgrest
        // builder sends its request when .then() is called, with whatever
        // range it holds at that moment, and .range() changes the builder in
        // place. A caller that reuses one builder -- (f, t) => query.range(f, t)
        // -- had every page of a wave sent with the LAST page's range: all
        // came back empty, and anything past one page was counted as exactly
        // 1000 (the dashboard's recalls, active patients, statistics).
        return build(from, from + PAGE_SIZE - 1).then((page) => page)
      }),
    )
    next += size

    for (const { data, error } of pages) {
      if (error) throw error
      if (!data || data.length === 0) return all
      all.push(...data)
      if (data.length < PAGE_SIZE) return all
    }
  }
}

// A query fetchAllByIdRange can narrow to one stretch of ids. Every method
// the postgrest-js builder has; callers cast to it as they cast to
// PromiseLike for fetchAllRows.
export interface IdRangeQuery<T> extends PromiseLike<{ data: T[] | null; error: unknown }> {
  gt: (column: 'id', value: string) => IdRangeQuery<T>
  gte: (column: 'id', value: string) => IdRangeQuery<T>
  lt: (column: 'id', value: string) => IdRangeQuery<T>
  order: (column: 'id') => IdRangeQuery<T>
  limit: (count: number) => IdRangeQuery<T>
}

// Every row of a table too big to read by offset, read by id instead.
//
// fetchAllRows asks for page N as "skip N x 1000 rows", and Postgres can only
// skip a row by reading it. Under row-level security it also reads every row
// it then throws away as not the viewer's, so each page walked the table from
// its first id: Statistics on a clinic with 105,000 appointments sent 105
// pages AT ONCE, the last of them reading all 280,000 appointments of every
// clinic to return 1,000 (515 ms alone, 282,000 buffers; 2.3 s on average
// with the other 104 beside it). Opening the page cost the database some 15
// million row reads and was its slowest query by far -- the burst behind the
// low-memory warning of 9 Dec 2026.
//
// Here a page is "the next 1,000 ids after the last one I have", which the
// primary key answers by starting exactly there: 23 ms and 4,400 buffers for
// the same page, and every row of the table is read once in all. To keep
// some parallelism without offsets the id space is cut into sixteen stretches
// by first hex digit, each walked page by page, CONCURRENCY at a time. Rows
// come back in id order, as an .order('id') read by offset returned them.
//
// `build` must return a FRESH builder each call: postgrest-js changes a
// builder in place, and gt/lt/limit are added to it here.
export async function fetchAllByIdRange<T extends { id: string }>(build: () => IdRangeQuery<T>): Promise<T[]> {
  const PAGE_SIZE = 1000
  const CONCURRENCY = 6
  const digits = '0123456789abcdef'
  const start = (d: number) => `${digits[d]}0000000-0000-0000-0000-000000000000`
  const stretches: T[][] = Array.from({ length: digits.length }, () => [])

  async function walk(d: number) {
    const rows = stretches[d]!
    for (;;) {
      const last = rows[rows.length - 1]
      let q = last ? build().gt('id', last.id) : build().gte('id', start(d))
      if (d < digits.length - 1) q = q.lt('id', start(d + 1))
      const { data, error } = await q.order('id').limit(PAGE_SIZE)
      if (error) throw error
      if (data) rows.push(...data)
      if (!data || data.length < PAGE_SIZE) return
    }
  }

  let next = 0
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (next < digits.length) await walk(next++)
    }),
  )
  return stretches.flat()
}

// An .in() filter over a long id list, split into requests the API gateway
// will accept, results concatenated.
//
// A filter travels in the URL, and the gateway refuses a request line past
// about 8 KB with 414 URI Too Long -- measured locally at ~215 uuids, where
// 200 went through and 250 did not. A week of the whole clinic on the
// calendar is several hundred appointments, and a refused request comes back
// as `data: null`, which every caller reads as "nothing found": the week
// simply lost its bono counts and payments without an error anywhere. 150
// ids is ~5.5 KB, with room left for the rest of the query string.
export async function fetchByIds<T>(ids: string[], build: (chunk: string[]) => PromiseLike<{ data: T[] | null; error: any }>, size = 150): Promise<T[]> {
  if (ids.length === 0) return []
  const chunks: string[][] = []
  for (let i = 0; i < ids.length; i += size) chunks.push(ids.slice(i, i + size))
  const results = await Promise.all(chunks.map((chunk) => build(chunk)))
  const all: T[] = []
  for (const { data, error } of results) {
    if (error) throw error
    all.push(...(data ?? []))
  }
  return all
}
