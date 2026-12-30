import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import { DEFAULT_CLINIC_TIMEZONE, nextDate, startOfLocalDate } from '~/utils/clinicClock'

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

/** { from, to } as YYYY-MM-DD on the clinic's clock: the instants they span, `end` exclusive. 400 when they are not days in order. */
export async function reportPeriod(supabase: SupabaseClient<Database>, from: unknown, to: unknown): Promise<{ from: string; to: string; start: string; end: string; tz: string }> {
  if (typeof from !== 'string' || typeof to !== 'string' || !ISO_DAY.test(from) || !ISO_DAY.test(to) || to < from) {
    throw createError({ statusCode: 400, statusMessage: 'from and to are required (YYYY-MM-DD)' })
  }
  const { data: clinic } = await supabase.from('clinics').select('timezone').is('archived_at', null).order('created_at').limit(1).maybeSingle()
  const tz = clinic?.timezone || DEFAULT_CLINIC_TIMEZONE
  return { from, to, start: startOfLocalDate(from, tz).toISOString(), end: startOfLocalDate(nextDate(to), tz).toISOString(), tz }
}
