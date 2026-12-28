// The commission on the sessions somebody does, when the % depends on how
// much they have done in the month and on whose patient it is.
//
//   the clinic's patients   sessions_pct from the first euro, then each
//                           'centro' bracket from its amount of clinic patients
//   their own patients      own_pct (and own_brackets) over their own; without
//                           an own_pct they are paid as everybody else
//   'all' brackets          count both together, and above their amount they
//                           win over everything else
//
// Like income tax: only the euros above an amount are paid at its %, never the
// ones before it. Sessions are taken in the order they happened, so 10 EUR of
// one visit can be at 60 % and the other 30 EUR at 75 %.
export interface SessionBracket {
  scope: 'centro' | 'all'
  from_cents: number
  pct: number
}
export interface OwnBracket {
  from_cents: number
  pct: number
}
export interface SessionPlan {
  sessions_pct: number
  session_brackets: SessionBracket[]
  own_pct: number | null
  own_brackets: OwnBracket[]
}
export interface SessionLine {
  /** The visit. */
  id?: string
  cents: number
  /** Their own patient, approved by the clinic. */
  own: boolean
}
export interface SessionBucket {
  key: string
  scope: 'centro' | 'own' | 'all'
  fromCents: number
  /** Where the next bracket of the same kind starts; null: no end. */
  toCents: number | null
  /** Which of its kind, from 0. */
  index: number
  pct: number
  activityCents: number
  commissionCents: number
}
export interface SessionPart {
  cents: number
  pct: number
}
export interface SessionSplit {
  /** Every bracket that paid something, in the order the clinic reads them. */
  buckets: SessionBucket[]
  /** What each session paid, by position in `lines`. */
  lines: { commissionCents: number; parts: SessionPart[] }[]
  activityCents: number
  commissionCents: number
}

/** Brackets in order, the ones that mean something: from a positive amount, no duplicates. */
export function cleanBrackets<T extends OwnBracket>(brackets: T[]): T[] {
  const seen = new Set<number>()
  return [...brackets]
    .filter((b) => Number.isFinite(b.from_cents) && b.from_cents > 0 && Number.isFinite(b.pct) && b.pct >= 0)
    .sort((a, b) => a.from_cents - b.from_cents)
    .filter((b) => (seen.has(b.from_cents) ? false : (seen.add(b.from_cents), true)))
}

export function splitSessions(plan: SessionPlan, lines: SessionLine[]): SessionSplit {
  const separate = plan.own_pct !== null
  const steps = {
    centro: [{ from_cents: 0, pct: plan.sessions_pct }, ...cleanBrackets(plan.session_brackets.filter((b) => b.scope === 'centro'))],
    own: separate ? [{ from_cents: 0, pct: plan.own_pct! }, ...cleanBrackets(plan.own_brackets)] : [],
    all: cleanBrackets(plan.session_brackets.filter((b) => b.scope === 'all')),
  }
  const buckets = new Map<string, SessionBucket & { exact: number }>()
  const done = { centro: 0, own: 0 }

  // Where the next euro falls, and how many more fall in the same place.
  function at(scope: 'centro' | 'own') {
    const total = done.centro + done.own
    let index = -1
    steps.all.forEach((b, i) => { if (total >= b.from_cents) index = i })
    if (index >= 0) return { scope: 'all' as const, index, room: (steps.all[index + 1]?.from_cents ?? Infinity) - total }
    steps[scope].forEach((b, i) => { if (done[scope] >= b.from_cents) index = i })
    index = Math.max(0, index)
    return { scope, index, room: Math.min((steps[scope][index + 1]?.from_cents ?? Infinity) - done[scope], (steps.all[0]?.from_cents ?? Infinity) - total) }
  }

  const out = lines.map((line) => {
    const scope = line.own && separate ? 'own' as const : 'centro' as const
    const parts: SessionPart[] = []
    let commissionCents = 0
    let rest = line.cents
    while (rest !== 0) {
      const place = at(scope)
      // Money given back comes off at the % it would be paid at now.
      const take = rest < 0 ? rest : Math.min(rest, place.room)
      const step = steps[place.scope][place.index]!
      const key = `${place.scope}:${place.index}`
      let b = buckets.get(key)
      if (!b) {
        b = { key, scope: place.scope, index: place.index, fromCents: step.from_cents, toCents: steps[place.scope][place.index + 1]?.from_cents ?? null, pct: step.pct, activityCents: 0, commissionCents: 0, exact: 0 }
        buckets.set(key, b)
      }
      b.activityCents += take
      b.exact += take * step.pct
      // Rounded on the bracket's running total, so the visits add up to the
      // bracket and the brackets to the commission, to the cent.
      const paid = Math.round(b.exact / 100)
      commissionCents += paid - b.commissionCents
      b.commissionCents = paid
      const last = parts[parts.length - 1]
      if (last && last.pct === step.pct) last.cents += take
      else parts.push({ cents: take, pct: step.pct })
      done[scope] += take
      rest -= take
    }
    return { commissionCents, parts }
  })

  const order = { centro: 0, own: 1, all: 2 }
  const list = [...buckets.values()]
    .map(({ exact: _exact, ...b }) => b)
    .sort((a, b) => order[a.scope] - order[b.scope] || a.index - b.index)
  return {
    buckets: list,
    lines: out,
    activityCents: list.reduce((s, b) => s + b.activityCents, 0),
    commissionCents: list.reduce((s, b) => s + b.commissionCents, 0),
  }
}
