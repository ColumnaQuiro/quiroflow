import type { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { DEFAULT_CLINIC_TIMEZONE } from '~/utils/clinicClock'
import { workdayClock } from '~/utils/workday'
import { sendPushToUsers } from './pushNotifications'

// The pushes about a clocking correction (server/api/time-corrections): to
// whoever has to decide it, and with the answer to whoever started it. What
// the bell keeps of them is the database's: my_bell counts what is waiting,
// and a trigger writes the notice (20261228183000_time_corrections_both_ways).
// Each in the reader's interface language (team_members.language_preference).
type Service = ReturnType<typeof serverSupabaseServiceRole<Database>>
type Correction = Database['public']['Tables']['time_corrections']['Row']
type Moment = 'asked' | 'proposed' | 'approved' | 'rejected'

const TEXT = {
  en: { asked: (by: string) => `${by} asks to correct their clocking`, proposed: (by: string) => `${by} proposes a correction to your clocking`, approved: () => 'Clocking correction approved', rejected: () => 'Clocking correction rejected', kinds: { in: 'In', break_start: 'Break', break_end: 'Back', out: 'Out' }, locale: 'en-GB' },
  es: { asked: (by: string) => `${by} pide corregir su fichaje`, proposed: (by: string) => `${by} propone corregir tu fichaje`, approved: () => 'Corrección de fichaje aprobada', rejected: () => 'Corrección de fichaje rechazada', kinds: { in: 'Entrada', break_start: 'Pausa', break_end: 'Vuelta', out: 'Salida' }, locale: 'es-ES' },
  pt: { asked: (by: string) => `${by} pede para corrigir o seu ponto`, proposed: (by: string) => `${by} propõe corrigir o seu ponto`, approved: () => 'Correção de ponto aprovada', rejected: () => 'Correção de ponto recusada', kinds: { in: 'Entrada', break_start: 'Pausa', break_end: 'Retorno', out: 'Saída' }, locale: 'pt-BR' },
  de: { asked: (by: string) => `${by} bittet um eine Korrektur der Zeiterfassung`, proposed: (by: string) => `${by} schlägt eine Korrektur Ihrer Zeiterfassung vor`, approved: () => 'Korrektur der Zeiterfassung genehmigt', rejected: () => 'Korrektur der Zeiterfassung abgelehnt', kinds: { in: 'Kommen', break_start: 'Pause', break_end: 'Zurück', out: 'Gehen' }, locale: 'de-DE' },
} as const

export function correctionPush(c: Pick<Correction, 'kind' | 'at' | 'work_date'>, moment: Moment, by: string, language: string | null, timeZone: string): { title: string; body: string } {
  const text = TEXT[language as keyof typeof TEXT] ?? TEXT.en
  const day = new Date(`${c.work_date}T12:00:00Z`).toLocaleDateString(text.locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
  return { title: text[moment](by), body: `${day} · ${text.kinds[c.kind as keyof typeof text.kinds] ?? c.kind} ${workdayClock(c.at, timeZone)}` }
}

/** Best-effort: the correction stands whether or not anyone was told. */
export async function pushCorrection(service: Service, c: Correction, moment: Moment, byId: string) {
  try {
    const people = service.from('team_members').select('id, user_id, language_preference').eq('account_id', c.account_id).is('deleted_at', null).neq('id', byId)
    const [{ data: to }, { data: by }, { data: clinic }] = await Promise.all([
      moment === 'asked' ? people.eq('is_owner', true) : people.eq('id', moment === 'proposed' ? c.team_member_id : (c.proposed_by ?? c.team_member_id)),
      service.from('team_members').select('full_name').eq('id', byId).maybeSingle(),
      service.from('clinics').select('timezone').eq('account_id', c.account_id).is('archived_at', null).not('timezone', 'is', null).order('created_at').limit(1).maybeSingle(),
    ])
    for (const person of to ?? []) {
      if (!person.user_id) continue
      const message = correctionPush(c, moment, by?.full_name ?? '', person.language_preference, clinic?.timezone || DEFAULT_CLINIC_TIMEZONE)
      await sendPushToUsers(service, [person.user_id], { ...message, data: { type: 'jornada' } })
    }
  } catch (err) {
    console.error('[time-corrections] push failed', err)
  }
}
