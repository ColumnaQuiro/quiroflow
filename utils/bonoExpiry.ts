// Bonos that expire (20261214161824_bonos_that_expire.sql).
//
// A template in Settings › Bonos may say a bono lasts N days, weeks, months or
// years, counted from the sale or from its first session. The sale copies the
// rule and, counted from the sale, the date: `expires_at`, the first day the
// bono can NOT be used. The database closes a bono once its date comes, so the
// screens that offer bonos (which all skip closed ones) stop offering it; what
// is here is only how to say it, and how to tell "expired" from PracticeHub's
// "closed".

export type BonoExpiryUnit = 'day' | 'week' | 'month' | 'year'
export type BonoExpiryFrom = 'purchase' | 'first_session'

export interface BonoExpiryRule {
  count: number
  unit: BonoExpiryUnit
  from: BonoExpiryFrom
}

type Translate = (en: string, es: string) => string

const UNITS: readonly BonoExpiryUnit[] = ['day', 'week', 'month', 'year']

/** The rule a template or a sold bono carries, or null when it does not expire. */
export function readBonoExpiryRule(row: { expires_after_count?: number | null; expires_after_unit?: string | null; expires_from?: string | null }): BonoExpiryRule | null {
  const count = row.expires_after_count ?? null
  const unit = row.expires_after_unit ?? null
  if (!count || count < 1 || !unit || !UNITS.includes(unit as BonoExpiryUnit)) return null
  return { count, unit: unit as BonoExpiryUnit, from: row.expires_from === 'first_session' ? 'first_session' : 'purchase' }
}

/**
 * `day` (YYYY-MM-DD) plus the rule's length, the way Postgres adds an
 * interval to a date: a month from 31 Jan is 28 (or 29) Feb, not 3 Mar.
 */
export function addBonoExpiry(day: string, count: number, unit: BonoExpiryUnit): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  if (unit === 'day' || unit === 'week') {
    const date = new Date(Date.UTC(y, m - 1, d + (unit === 'week' ? 7 * count : count)))
    return date.toISOString().slice(0, 10)
  }
  const months = unit === 'year' ? 12 * count : count
  const total = m - 1 + months
  const year = y + Math.floor(total / 12)
  const month = total % 12
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return new Date(Date.UTC(year, month, Math.min(d, lastDay))).toISOString().slice(0, 10)
}

/** Today on this device's calendar, YYYY-MM-DD: the clinic's, for its staff. */
export function bonoLocalToday(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

/** Whole days from `today` to `day`, both YYYY-MM-DD. */
export function bonoExpiryDaysLeft(day: string, today: string): number {
  return Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
}

/** Days before its date when a bono starts saying so in amber. */
export const BONO_EXPIRY_SOON_DAYS = 30

export type BonoExpiryState = 'none' | 'waiting' | 'active' | 'soon' | 'expired'

/**
 * - none: it does not expire.
 * - waiting: it expires, counted from a first session not taken yet.
 * - active / soon: it has a date still to come (soon: within 30 days).
 * - expired: the date has come. The database closes it; between midnight and
 *   the next run of close_expired_bonos it is expired here and still open there.
 */
export function bonoExpiryState(
  bono: { expires_at?: string | null; expires_after_count?: number | null; expires_after_unit?: string | null; expires_from?: string | null },
  today: string,
): BonoExpiryState {
  const at = bono.expires_at ?? null
  if (at) {
    const left = bonoExpiryDaysLeft(at, today)
    if (left <= 0) return 'expired'
    return left <= BONO_EXPIRY_SOON_DAYS ? 'soon' : 'active'
  }
  const rule = readBonoExpiryRule(bono)
  return rule?.from === 'first_session' ? 'waiting' : 'none'
}

export function bonoIsExpired(bono: { expires_at?: string | null }, today: string): boolean {
  return !!bono.expires_at && bonoExpiryDaysLeft(bono.expires_at, today) <= 0
}

/** "12 months", "1 week": the rule's length in words. */
export function bonoExpiryLengthText(count: number, unit: BonoExpiryUnit, t: Translate): string {
  if (unit === 'day') return count === 1 ? t('1 day', '1 día') : t(`${count} days`, `${count} días`)
  if (unit === 'week') return count === 1 ? t('1 week', '1 semana') : t(`${count} weeks`, `${count} semanas`)
  if (unit === 'month') return count === 1 ? t('1 month', '1 mes') : t(`${count} months`, `${count} meses`)
  return count === 1 ? t('1 year', '1 año') : t(`${count} years`, `${count} años`)
}

/** "expires after 12 months", for the list in Settings › Bonos. */
export function bonoExpiryRuleText(rule: BonoExpiryRule, t: Translate): string {
  const length = bonoExpiryLengthText(rule.count, rule.unit, t)
  // "a los 12 meses", but "al año": Spanish does not say "a los 1 año".
  const after = rule.count === 1 ? t(`after ${length}`, { day: 'al día', week: 'a la semana', month: 'al mes', year: 'al año' }[rule.unit]) : t(`after ${length}`, `a los ${length}`)
  return rule.from === 'first_session'
    ? t(`expires ${after} from the first session`, `caduca ${after} de la 1.ª sesión`)
    : t(`expires ${after}`, `caduca ${after}`)
}

export interface BonoExpiryLine {
  text: string
  /** expired: greyed, offers nothing; soon: amber; active: plain. */
  state: 'expired' | 'soon' | 'active'
}

/**
 * The line a bono list prints about its date, the web Billing tab's words:
 * «Caducado el 3 dic 2026 · 4 sin usar» once it has come, «caduca el 14 dic
 * 2027» before (amber in its last 30 days). Null when it has no date.
 * `dateText` turns a YYYY-MM-DD into the screen's own date format.
 */
export function bonoExpiryLine(
  bono: { expires_at?: string | null; sessions_total: number; sessions_used: number },
  today: string,
  t: Translate,
  dateText: (day: string) => string,
): BonoExpiryLine | null {
  const at = bono.expires_at ?? null
  if (!at) return null
  const date = dateText(at)
  const left = bonoExpiryDaysLeft(at, today)
  if (left <= 0) {
    const unused = Math.max(0, bono.sessions_total - bono.sessions_used)
    return {
      state: 'expired',
      text: unused > 0 ? t(`Expired on ${date} · ${unused} unused`, `Caducado el ${date} · ${unused} sin usar`) : t(`Expired on ${date}`, `Caducado el ${date}`),
    }
  }
  return { state: left <= BONO_EXPIRY_SOON_DAYS ? 'soon' : 'active', text: t(`expires on ${date}`, `caduca el ${date}`) }
}

/** A bono a session can still come off: open, not past its date, sessions left. */
export function bonoUsable(bono: { is_closed?: boolean; expires_at?: string | null; sessions_total: number; sessions_used: number }, today: string): boolean {
  return !bono.is_closed && !bonoIsExpired(bono, today) && bono.sessions_used < bono.sessions_total
}

/**
 * The words after the price line on the web Billing tab's bono card: «caduca
 * el 14 dic 2027»; «caduca en 12 días, el 26 dic» in its last 30 days (`soon`,
 * amber); «caduca 6 meses después de la 1.ª sesión» while it waits for that
 * session. Null when it does not expire, and once it has: the card says
 * "Caducado" itself. `dateText` turns a YYYY-MM-DD into the screen's format.
 */
export function bonoCardExpiryNote(
  bono: { expires_at?: string | null; expires_after_count?: number | null; expires_after_unit?: string | null; expires_from?: string | null },
  today: string,
  t: Translate,
  dateText: (day: string) => string,
): { text: string; soon: boolean } | null {
  const state = bonoExpiryState(bono, today)
  const at = bono.expires_at ?? null
  if (state === 'active' && at) return { text: t(`expires on ${dateText(at)}`, `caduca el ${dateText(at)}`), soon: false }
  if (state === 'soon' && at) {
    const days = bonoExpiryDaysLeft(at, today)
    const date = dateText(at)
    return {
      text: days === 1 ? t(`expires tomorrow, ${date}`, `caduca mañana, el ${date}`) : t(`expires in ${days} days, on ${date}`, `caduca en ${days} días, el ${date}`),
      soon: true,
    }
  }
  const rule = state === 'waiting' ? readBonoExpiryRule(bono) : null
  if (rule) {
    const length = bonoExpiryLengthText(rule.count, rule.unit, t)
    return { text: t(`expires ${length} after its first session`, `caduca ${length} después de la 1.ª sesión`), soon: false }
  }
  return null
}

/** The bono card's expiry button: to extend once it has expired, to change or set it otherwise. */
export function bonoExpiryButtonLabel(bono: { expires_at?: string | null }, today: string, t: Translate): string {
  if (bonoIsExpired(bono, today)) return t('Extend expiry', 'Ampliar caducidad')
  return bono.expires_at ? t('Change expiry', 'Cambiar caducidad') : t('Expiry', 'Caducidad')
}
