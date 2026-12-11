import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { DEFAULT_CLINIC_TIMEZONE } from '~/utils/clinicClock'

// "Test connection" for PracticeHub 2.0: which account the saved key reaches,
// and how much is there -- the numbers a clinic recognises, so a key for the
// wrong clinic shows itself before anything is imported.
//
// GET /me says who the key is (the integration's name, as the clinic named it
// under Developers > API Keys, and its scopes) and the account's own clock
// and currency. Both matter to an import: PracticeHub's visit times are the
// clinic's wall clock with no zone, read here in the clinic's time zone, and
// its amounts are in the account's one currency, read here as euros. So a
// PracticeHub account on another zone or currency is said out loud, not
// found later in shifted visits or wrong totals.
interface Me {
  data?: {
    type?: string
    name?: string | null
    scopes?: string[] | null
    account?: { name?: string | null; timezone?: string | null; currency?: string | null } | null
  }
}

export default defineEventHandler(async (event) => {
  const { teamMember } = await requireSettingsPermission(event, 'data_admin')
  const admin = serverSupabaseServiceRole<Database>(event)
  const conn = await practicehubV3Connection(admin, teamMember.account_id)
  type Page = { meta?: { total?: number } }
  // One after another: practicehubV3Get paces them anyway, and /me failing
  // (a revoked key) is the answer without spending two more requests.
  const me = await practicehubV3Get<Me>(conn, '/me')
  const patients = await practicehubV3Get<Page>(conn, '/patients', { page_size: '1' })
  const carePlans = await practicehubV3Get<Page>(conn, '/care_plans', { page_size: '1' })
  const { data: clinics } = await admin.from('clinics').select('timezone').eq('account_id', teamMember.account_id).is('archived_at', null)

  const scopes = me.data?.scopes ?? []
  const timezone = me.data?.account?.timezone ?? null
  const currency = me.data?.account?.currency ?? null
  const zonesHere = [...new Set((clinics ?? []).map((c) => c.timezone || DEFAULT_CLINIC_TIMEZONE))]
  return {
    accountName: me.data?.account?.name ?? null,
    /** The key's own name: the integration, as named in PracticeHub > Developers > API Keys. */
    integrationName: me.data?.name ?? null,
    scopes,
    canWrite: scopes.includes('write'),
    timezone,
    currency,
    /** PracticeHub's account zone is none of this account's clinics' zones. */
    timezoneDiffers: !!timezone && zonesHere.length > 0 && !zonesHere.includes(timezone),
    clinicTimezones: zonesHere,
    /** Amounts are read here as euros. */
    currencyDiffers: !!currency && currency.toUpperCase() !== 'EUR',
    patients: patients.meta?.total ?? null,
    carePlans: carePlans.meta?.total ?? null,
  }
})
