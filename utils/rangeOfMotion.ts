// Range of motion (visit_range_of_motion): the chiropractor's cross for one
// visit and zone. Six movements, each marked in quarters from the centre (no
// movement) to the tip of its line (the normal range), and a circle where the
// movement hurts. Canvas Fyh9H8Xf… ("Rango de movimiento"), decided with a
// chiropractor on 17 Dec 2026: quarters are enough, speed over precision.
//
// Shared by My Day, the staff app's visit screen and Ficha › Progreso, so it
// imports nothing from the web's store (mobile/ reaches root utils directly).

export const ROM_REGIONS = ['cx', 'dx', 'lx'] as const
export type RomRegion = (typeof ROM_REGIONS)[number]

export const ROM_MOVES = ['flex', 'ext', 'rl', 'rr', 'sbl', 'sbr'] as const
export type RomMove = (typeof ROM_MOVES)[number]

/** The marks a line takes: a quarter, a half, three quarters, the whole range. 0 = no movement at all. */
export const ROM_STEPS = [0, 0.25, 0.5, 0.75, 1] as const

/** What was marked: only the movements that were. */
export type RomRanges = Partial<Record<RomMove, number>>

export interface RomRecord {
  ranges: RomRanges
  painful: RomMove[]
}

type T = (en: string, es: string) => string

/** "CX", "DX", "LX": what chiropractors write. */
export const regionCode = (r: RomRegion) => r.toUpperCase()

export function regionName(r: RomRegion, t: T): string {
  return r === 'cx' ? t('Cervical', 'Cervical') : r === 'dx' ? t('Thoracic', 'Dorsal') : t('Lumbar', 'Lumbar')
}

/** The abbreviation on the chart, the same in every language (the paper sheet's). */
export const MOVE_LABEL: Record<RomMove, string> = { flex: 'FLEX', ext: 'EXT', rl: 'RL', rr: 'RR', sbl: 'SBL', sbr: 'SBR' }

export function moveName(m: RomMove, t: T): string {
  switch (m) {
    case 'flex': return t('Flexion', 'Flexión')
    case 'ext': return t('Extension', 'Extensión')
    case 'rl': return t('Left rotation', 'Rot. izquierda')
    case 'rr': return t('Right rotation', 'Rot. derecha')
    case 'sbl': return t('Left lateral flexion', 'Flex. lat. izquierda')
    case 'sbr': return t('Right lateral flexion', 'Flex. lat. derecha')
  }
}

/** The short form, for the line in the note: "flexión", "rot. izq.". */
export function moveShort(m: RomMove, t: T): string {
  switch (m) {
    case 'flex': return t('flexion', 'flexión')
    case 'ext': return t('extension', 'extensión')
    case 'rl': return t('left rot.', 'rot. izq.')
    case 'rr': return t('right rot.', 'rot. der.')
    case 'sbl': return t('left lat.', 'lat. izq.')
    case 'sbr': return t('right lat.', 'lat. der.')
  }
}

/** "¼", "½", "¾", "normal"; 0 is "0". */
export function fractionText(v: number, t: T): string {
  if (v >= 1) return t('normal', 'normal')
  if (v === 0.75) return '¾'
  if (v === 0.5) return '½'
  if (v === 0.25) return '¼'
  return '0'
}

/** The nearest quarter, for anything stored or tapped between them. */
export function snapStep(v: number): number {
  const c = Math.min(1, Math.max(0, v))
  return Math.round(c * 4) / 4
}

/** A row read back from the database, made safe to draw: unknown keys dropped, values snapped. */
export function cleanRecord(raw: { ranges?: unknown; painful?: unknown } | null | undefined): RomRecord {
  const ranges: RomRanges = {}
  const r = raw?.ranges
  if (r && typeof r === 'object') {
    for (const m of ROM_MOVES) {
      const v = (r as Record<string, unknown>)[m]
      if (typeof v === 'number' && Number.isFinite(v)) ranges[m] = snapStep(v)
    }
  }
  const painful = Array.isArray(raw?.painful) ? ROM_MOVES.filter((m) => (raw!.painful as unknown[]).includes(m)) : []
  return { ranges, painful }
}

export const isEmptyRecord = (r: RomRecord | null | undefined) => !r || (!Object.keys(r.ranges).length && !r.painful.length)

/**
 * The record as words: "flexión ½, rot. izq. ½ con dolor; resto normal".
 * Only what is short of normal or hurts is named; everything marked and
 * normal is "resto normal", or the whole zone "normal" when nothing is short.
 */
export function romSummary(rec: RomRecord | null | undefined, t: T): string {
  if (!rec) return ''
  const marked = ROM_MOVES.filter((m) => rec.ranges[m] !== undefined || rec.painful.includes(m))
  if (!marked.length) return ''
  const named = marked.filter((m) => (rec.ranges[m] ?? 1) < 1 || rec.painful.includes(m))
  if (!named.length) return t('normal', 'normal')
  const parts = named.map((m) => {
    const v = rec.ranges[m]
    const bits = [moveShort(m, t)]
    if (v !== undefined) bits.push(fractionText(v, t))
    if (rec.painful.includes(m)) bits.push(t('with pain', 'con dolor'))
    return bits.join(' ')
  })
  return parts.join(', ') + (named.length < marked.length ? t('; rest normal', '; resto normal') : '')
}

/** The line in the note's Objective: "Movilidad CX: flexión ½; resto normal". Empty when nothing is marked. */
export function romNoteLine(region: RomRegion, rec: RomRecord | null | undefined, t: T): string {
  const s = romSummary(rec, t)
  return s ? `${t('Range of motion', 'Movilidad')} ${regionCode(region)}: ${s}` : ''
}

// The label in every interface language, so a line written in one is still found in another.
const LINE_LABELS: readonly string[] = ['Range of motion', 'Movilidad', 'Mobilidade', 'Beweglichkeit']

/**
 * The note's text with this zone's line set to `line`: replaced where it is,
 * added at the end, or removed when empty. A line is recognised by its label
 * (in any of `labels`, and always the Spanish and English ones) and the zone.
 */
export function syncRomLine(text: string, region: RomRegion, line: string, labels: readonly string[] = []): string {
  const code = regionCode(region)
  const prefixes = [...new Set([...labels, ...LINE_LABELS])].map((l) => `${l} ${code}:`)
  const lines = text ? text.split('\n') : []
  const at = lines.findIndex((l) => prefixes.some((p) => l.startsWith(p)))
  if (at >= 0) {
    if (line) lines[at] = line
    else lines.splice(at, 1)
  } else if (line) {
    if (lines.length && lines[lines.length - 1]!.trim() === '') lines[lines.length - 1] = line
    else lines.push(line)
  }
  return lines.join('\n')
}

// ---- The cross, drawn ----
//
// A 360 × 290 box with the centre at (180, 140): flexion straight up,
// extension straight down, the lateral flexions left and right, and the
// rotations curving down to the lower corners, as on the paper sheet.

export const ROM_VIEWBOX = { w: 360, h: 290 }
const C: [number, number] = [180, 140]
type Pt = [number, number]
interface Geo { line?: [Pt, Pt]; curve?: [Pt, Pt, Pt, Pt]; label: [number, number, 'start' | 'middle' | 'end'] }

export const ROM_GEOMETRY: Record<RomMove, Geo> = {
  flex: { line: [C, [180, 28]], label: [180, 16, 'middle'] },
  ext: { line: [C, [180, 252]], label: [180, 274, 'middle'] },
  rl: { curve: [C, [122, 140], [84, 178], [74, 240]], label: [62, 262, 'middle'] },
  rr: { curve: [C, [238, 140], [276, 178], [286, 240]], label: [298, 262, 'middle'] },
  sbl: { line: [C, [68, 140]], label: [56, 145, 'end'] },
  sbr: { line: [C, [292, 140]], label: [304, 145, 'start'] },
}

const lerp = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
const r1 = (n: number) => Math.round(n * 10) / 10

/** The point `t` of the way along a movement's line (0 = centre, 1 = tip). */
export function pointAt(m: RomMove, t: number): Pt {
  const g = ROM_GEOMETRY[m]
  if (g.line) {
    const p = lerp(g.line[0], g.line[1], t)
    return [r1(p[0]), r1(p[1])]
  }
  const [p0, p1, p2, p3] = g.curve!
  const a = lerp(p0, p1, t), b = lerp(p1, p2, t), c = lerp(p2, p3, t)
  const p = lerp(lerp(a, b, t), lerp(b, c, t), t)
  return [r1(p[0]), r1(p[1])]
}

/** The whole line, as an SVG path. */
export function fullPath(m: RomMove): string {
  const g = ROM_GEOMETRY[m]
  if (g.line) return `M${g.line[0].join(' ')} L${g.line[1].join(' ')}`
  const [p0, p1, p2, p3] = g.curve!
  return `M${p0.join(' ')} C${p1.join(' ')} ${p2.join(' ')} ${p3.join(' ')}`
}

/** The line from the centre to `t`, as an SVG path (the curve split where it ends). */
export function partPath(m: RomMove, t: number): string {
  if (t <= 0) return ''
  const g = ROM_GEOMETRY[m]
  if (g.line) {
    const e = lerp(g.line[0], g.line[1], t)
    return `M${g.line[0].join(' ')} L${r1(e[0])} ${r1(e[1])}`
  }
  const [p0, p1, p2, p3] = g.curve!
  const a = lerp(p0, p1, t), b = lerp(p1, p2, t), c = lerp(p2, p3, t)
  const ab = lerp(a, b, t), bc = lerp(b, c, t), p = lerp(ab, bc, t)
  return `M${p0.join(' ')} C${r1(a[0])} ${r1(a[1])} ${r1(ab[0])} ${r1(ab[1])} ${r1(p[0])} ${r1(p[1])}`
}

/** An × centred on a point. */
export function crossPath([x, y]: Pt, s = 6): string {
  return `M${r1(x - s)} ${r1(y - s)} L${r1(x + s)} ${r1(y + s)} M${r1(x - s)} ${r1(y + s)} L${r1(x + s)} ${r1(y - s)}`
}
