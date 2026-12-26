import { askedTimes } from './receptionistAskedTimes'

// The times somebody of the team proposes on WhatsApp by hand, read from
// their words. Until they book it, the diary knows nothing of it:
//   - a patient accepted "28 de diciembre a las 18h?" and was told the next
//     day that it had filled up; she accepted 17:30 instead, which the web
//     had just given to somebody else, and ended with no visit (25 Dec 2026);
//   - another accepted the Tuesday at 11:45, which stayed at 10:00 in the
//     diary until the owner noticed (24 Dec);
//   - a draft offered a third person that same 17:30, three hours after the
//     owner had proposed it (25 Dec).
//
// Only a message naming one day and up to three times is read: "Lunes 11h y
// Martes 10h" says which time is which day only to a person.
//
// A plain module (no Nuxt auto-imports, no `~`): the unit tests pin it.

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

export interface TeamProposal {
  /** YYYY-MM-DD, the clinic's. */
  date: string
  /** HH:MM, in order. */
  times: string[]
}

/** Not a proposal: a time that is gone, or a visit being taken away. */
const NOT_A_PROPOSAL = /\b(?:cancelad|anulad|cancelo|anulo|ya no (?:queda|esta|tengo)|no (?:queda|hay|tengo|tenemos|puede|podemos)|llen[oa]|complet[oa]|ocupad[oa])/

/** The day and times a message of the team's proposes, sent on `sentOn` (clinic date); null when it proposes none, or more than can be told apart. */
export function teamProposal(body: string | null | undefined, sentOn: string): TeamProposal | null {
  const text = body ?? ''
  if (!text.trim() || NOT_A_PROPOSAL.test(fold(text))) return null
  const asked = askedTimes([text], sentOn).filter((a) => a.dates.length > 0)
  const dates = [...new Set(asked.flatMap((a) => a.dates))]
  if (dates.length !== 1) return null
  const times = [...new Set(asked.flatMap((a) => a.times))].sort()
  return times.length >= 1 && times.length <= 3 ? { date: dates[0]!, times } : null
}

const YES = /\b(?:si|sii+|vale|perfecto|perfecta|genial|estupendo|ok|okey|okay|de acuerdo|me va (?:bien|genial|perfecto)|me viene (?:bien|genial|perfecto)|alli estare|apuntame|confirmado|yes|great|perfect|fine)\b/
/** Anything that makes a yes something else: a no, another time, a condition. */
const BUT = /\?|\b(?:no|otro|otra|mejor|imposible|cambiar|mas tarde|mas temprano|antes|despues|a partir|depende|pero|intentar\w*|n se|te (?:l |lo )?(?:digo|dire|confirmo|aviso)|can't|cannot)\b/

/**
 * The time of the proposal they accept in what they wrote after it, or null.
 * Named ("11,45"), it is that one; not named, a yes accepts it only when one
 * time was proposed.
 */
export function acceptedProposalTime(proposal: TeamProposal, inbound: string[]): string | null {
  const text = fold(inbound.join(' \n '))
  if (!text || text.length > 160 || BUT.test(text)) return null
  const named = new Set<string>()
  for (const m of text.matchAll(/(?<![\d:.,])([01]?\d|2[0-3])[:.,h]([0-5]\d)(?!\d)|\b(?:a )?las ([01]?\d|2[0-3])\b(?![:.,h]\d)|(?<![\d:.,])([01]?\d|2[0-3]) ?hs?\b/g)) {
    named.add(m[1] !== undefined ? `${m[1].padStart(2, '0')}:${m[2]}` : `${(m[3] ?? m[4])!.padStart(2, '0')}:00`)
  }
  if (named.size) {
    const theirs = proposal.times.filter((t) => named.has(t) || [...named].some((n) => n === `${String(Number(t.slice(0, 2)) - 12).padStart(2, '0')}${t.slice(2)}`))
    return named.size === 1 && theirs.length === 1 ? theirs[0]! : null
  }
  return proposal.times.length === 1 && YES.test(text) ? proposal.times[0]! : null
}

/** Whether what they wrote turns the proposal down, so its time is nobody's. */
export function declinesProposal(inbound: string[]): boolean {
  return /\bno\b|\bimposible\b|\botr[oa] (?:dia|hora)\b/.test(fold(inbound.join(' \n ')))
}

const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

/** The words every such task carries: what keeps it to one per time. */
export const TEAM_TIME_MARK = 'que le propusisteis'

/** Why a person is told. */
export function teamTimeUnbookedReason(date: string, time: string): string {
  const day = new Date(`${date}T12:00:00Z`)
  return `Aceptó el ${WEEKDAYS[day.getUTCDay()]} ${day.getUTCDate()} de ${MONTHS[day.getUTCMonth()]} a las ${Number(time.slice(0, 2))}:${time.slice(3)}, ${TEAM_TIME_MARK} por WhatsApp, y esa cita no está en la agenda. Resérvasela.`
}
