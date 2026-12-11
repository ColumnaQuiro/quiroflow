import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import { sendResendEmail } from '~/server/utils/resend'

// Emails about a signed representation document: to QuiroFlow's owners when a
// clinic uploads one, and to the clinic's owners when QuiroFlow confirms or
// returns it. Never throws: the document and the decision are saved either
// way, and the platform's list and the clinic's page both show where it stands.

export const VERIFACTU_SETTINGS_URL = 'https://app.quiroflow.com/settings/verifactu'

/** Email addresses of an account's owners. */
export async function accountOwnerEmails(admin: SupabaseClient<Database>, accountId: string): Promise<string[]> {
  const { data: owners } = await admin
    .from('team_members')
    .select('user_id')
    .eq('account_id', accountId)
    .eq('is_owner', true)
    .is('deleted_at', null)
    .not('user_id', 'is', null)
  const emails: string[] = []
  for (const userId of new Set((owners ?? []).map((o) => o.user_id as string))) {
    const { data } = await admin.auth.admin.getUserById(userId)
    if (data?.user?.email) emails.push(data.user.email)
  }
  return [...new Set(emails)]
}

/** The name a clinic's records carry: the first clinic's legal name, else its name. */
export async function delegatingClinic(admin: SupabaseClient<Database>, accountId: string): Promise<{ name: string; nif: string | null }> {
  const { data } = await admin.from('clinics').select('legal_name, name, tax_id').eq('account_id', accountId).order('created_at').limit(1).maybeSingle()
  return { name: data?.legal_name || data?.name || 'la clínica', nif: data?.tax_id ?? null }
}

export async function mailOwners(admin: SupabaseClient<Database>, accountId: string, mail: { subject: string; html: string }): Promise<string[]> {
  const errors: string[] = []
  try {
    for (const to of await accountOwnerEmails(admin, accountId)) {
      try {
        await sendResendEmail({ to, ...mail })
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err))
      }
    }
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err))
  }
  if (errors.length) console.warn('[verifactu delegation mail]', errors.join('; '))
  return errors
}
