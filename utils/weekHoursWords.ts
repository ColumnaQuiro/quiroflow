import type { BusinessHours } from './businessHours'

// A week of working hours said in one line, as Mi cuenta shows it (canvas
// «Ajustes 11», 19 Dec 2026) instead of a seven-row table:
//
//   «Lunes a jueves, 9:00–14:00 y 16:00–20:00 · viernes hasta las 19:00»
//
// Days in a row with the same shifts are one group; the group most days
// share is said in full, and one that differs from it only by when the day
// ends (or starts) says just that. Days off are left out. '' for a week
// with no hours at all.

type Translate = (en: string, es: string) => string

const WEEK: { key: string; en: string; es: string }[] = [
  { key: 'mon', en: 'Monday', es: 'Lunes' },
  { key: 'tue', en: 'Tuesday', es: 'Martes' },
  { key: 'wed', en: 'Wednesday', es: 'Miércoles' },
  { key: 'thu', en: 'Thursday', es: 'Jueves' },
  { key: 'fri', en: 'Friday', es: 'Viernes' },
  { key: 'sat', en: 'Saturday', es: 'Sábado' },
  { key: 'sun', en: 'Sunday', es: 'Domingo' },
]

/** «09:00» → «9:00». */
function shortTime(time: string) {
  return time.replace(/^0(\d)/, '$1')
}

function sameWindows(a: [string, string][], b: [string, string][]) {
  return a.length === b.length && a.every(([s, e], i) => s === b[i]![0] && e === b[i]![1])
}

/**
 * `lowercaseDays`: Spanish and Portuguese write a weekday in lower case
 * inside a sentence; English and German do not.
 */
export function weekHoursInWords(hours: BusinessHours | null | undefined, t: Translate, lowercaseDays = false): string {
  const groups: { from: number; to: number; windows: [string, string][] }[] = []
  WEEK.forEach((day, i) => {
    const windows = hours?.[day.key] ?? []
    if (!windows.length) return
    const last = groups[groups.length - 1]
    if (last && last.to === i - 1 && sameWindows(last.windows, windows)) last.to = i
    else groups.push({ from: i, to: i, windows })
  })
  if (!groups.length) return ''

  const main = groups.reduce((best, g) => (g.to - g.from > best.to - best.from ? g : best), groups[0]!)

  const dayName = (i: number, startsSentence: boolean) => {
    const name = t(WEEK[i]!.en, WEEK[i]!.es)
    return lowercaseDays && !startsSentence ? name.toLowerCase() : name
  }
  const ranges = (windows: [string, string][]) => {
    const parts = windows.map(([a, b]) => `${shortTime(a)}–${shortTime(b)}`)
    if (parts.length === 1) return parts[0]!
    const last = parts.pop()!
    return t(`${parts.join(', ')} and ${last}`, `${parts.join(', ')} y ${last}`)
  }

  return groups
    .map((g, index) => {
      const first = dayName(g.from, index === 0)
      const lastDay = dayName(g.to, false)
      const days = g.from === g.to ? first : g.to === g.from + 1 ? t(`${first} and ${lastDay}`, `${first} y ${lastDay}`) : t(`${first} to ${lastDay}`, `${first} a ${lastDay}`)
      if (g !== main && g.windows.length === main.windows.length && !sameWindows(g.windows, main.windows)) {
        const n = g.windows.length - 1
        const sameStarts = g.windows.every(([s], i) => s === main.windows[i]![0])
        const sameButLastEnd = sameStarts && g.windows.every(([, e], i) => i === n || e === main.windows[i]![1])
        if (sameButLastEnd) {
          const end = shortTime(g.windows[n]![1])
          return t(`${days} until ${end}`, `${days} hasta las ${end}`)
        }
        const sameEnds = g.windows.every(([, e], i) => e === main.windows[i]![1])
        const sameButFirstStart = sameEnds && g.windows.every(([s], i) => i === 0 || s === main.windows[i]![0])
        if (sameButFirstStart) {
          const start = shortTime(g.windows[0]![0])
          return t(`${days} from ${start}`, `${days} desde las ${start}`)
        }
      }
      return `${days}, ${ranges(g.windows)}`
    })
    .join(' · ')
}
