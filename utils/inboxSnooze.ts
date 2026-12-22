// Snoozing a conversation (inbox_snoozes, per person): the times offered,
// the rule for a lead thread, whose list is not inbox_conversations, and the
// write and its notice -- the same on the web and in the app.
//
// No `~` imports: the staff app auto-imports this directory too.
import { clinicDateOf, wallClock, wallClockToUtc } from './clinicClock'
import { regionalLocale } from './uiLanguage'
import { clockHourOptions } from './regionalClock'

export interface SnoozePreset {
  key: 'later' | 'tomorrow' | 'next_week'
  at: Date
}

function plusDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/**
 * "Later today" (three hours on, to the next quarter hour), "Tomorrow 9:00"
 * and "Next Monday 9:00" -- on the clinic's clock, so a 9:00 follow-up is the
 * clinic's 9:00 whatever zone the device is in.
 */
export function snoozePresets(now: Date, timeZone: string): SnoozePreset[] {
  const quarter = 15 * 60000
  const later = new Date(Math.ceil((now.getTime() + 3 * 3600000) / quarter) * quarter)
  const today = clinicDateOf(now, timeZone)
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay()
  const toMonday = ((8 - dow) % 7) || 7
  const out: SnoozePreset[] = []
  // Past the clinic's evening, "later today" is tomorrow anyway.
  if (clinicDateOf(later, timeZone) === today && wallClock(later, timeZone).hour < 21) out.push({ key: 'later', at: later })
  out.push({ key: 'tomorrow', at: new Date(wallClockToUtc(plusDays(today, 1), '09:00', timeZone)) })
  out.push({ key: 'next_week', at: new Date(wallClockToUtc(plusDays(today, toMonday), '09:00', timeZone)) })
  return out
}

export interface SnoozeRow {
  snoozed_until: string
  created_at: string
}

/**
 * The view's rule (inbox_conversations my_snoozed_until / my_follow_up),
 * for a lead thread: out of sight while the time has not come and nothing
 * has been written since it was snoozed; a follow-up once it has come and
 * the thread has not been opened since.
 */
export function snoozeStateOf(snooze: SnoozeRow | null | undefined, lastMessageAt: string | null, lastReadAt: string | null | undefined, now = new Date()): 'hidden' | 'follow_up' | null {
  if (!snooze) return null
  const until = Date.parse(snooze.snoozed_until)
  if (until > now.getTime()) return !lastMessageAt || Date.parse(lastMessageAt) <= Date.parse(snooze.created_at) ? 'hidden' : null
  return !lastReadAt || Date.parse(lastReadAt) < until ? 'follow_up' : null
}

/**
 * Snoozes `key` for `teamMemberId` until `at`, or brings it back with null.
 * `createdAt` is what the rule above compares later messages with, so a
 * caller that keeps its own copy of the row passes the same instant.
 * Returns the error message, or null.
 */
export async function setInboxSnooze(supabase: any, row: { accountId: string; teamMemberId: string; key: string; at: string | null; createdAt?: string }): Promise<string | null> {
  const { error } = row.at
    ? await supabase.from('inbox_snoozes').upsert({ account_id: row.accountId, team_member_id: row.teamMemberId, conversation_key: row.key, snoozed_until: row.at, created_at: row.createdAt ?? new Date().toISOString() })
    : await supabase.from('inbox_snoozes').delete().eq('team_member_id', row.teamMemberId).eq('conversation_key', row.key)
  return error?.message ?? null
}

/** What the screen says once a snooze is written, or failed to be. */
export function inboxSnoozedNotice(at: string | null, failed: boolean, t: (en: string, es: string) => string): string {
  if (failed) return t("Couldn't snooze it. Try again.", 'No se ha podido posponer. Inténtalo de nuevo.')
  if (!at) return t('Back in your Inbox.', 'De vuelta en tu bandeja.')
  return t(`Snoozed until ${new Date(at).toLocaleString(regionalLocale(t('en-GB', 'es-ES')), { weekday: 'short', day: 'numeric', month: 'short', ...clockHourOptions(), minute: '2-digit' })}.`, `Pospuesta hasta el ${new Date(at).toLocaleString(regionalLocale('es-ES'), { weekday: 'short', day: 'numeric', month: 'short', ...clockHourOptions(), minute: '2-digit' })}.`)
}

/** `teamMemberId`'s snoozes, by conversation key. `prefix` as readInboxReads takes it. */
export async function readInboxSnoozes(supabase: any, teamMemberId: string, prefix?: string): Promise<Record<string, SnoozeRow>> {
  let query = supabase.from('inbox_snoozes').select('conversation_key, snoozed_until, created_at').eq('team_member_id', teamMemberId)
  if (prefix) query = query.like('conversation_key', `${prefix}%`)
  const { data } = await query
  return Object.fromEntries(((data ?? []) as (SnoozeRow & { conversation_key: string })[]).map((r) => [r.conversation_key, { snoozed_until: r.snoozed_until, created_at: r.created_at }]))
}
