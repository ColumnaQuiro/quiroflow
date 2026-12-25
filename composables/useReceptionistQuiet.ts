// Relative, not `~`: the staff app auto-imports this directory too, and
// there `~` is mobile/.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '../types/database.types'
import { RECEPTIONIST_TRIAL_REPLIES, receptionistLimitReached, receptionistOnTrialAllowance } from '../utils/receptionistAllowance'

// Whether the AI receptionist is writing in this clinic at all right now,
// for the Inbox: switched off, stopped by the clinic's monthly reply limit,
// or a trial that has used its allowance (RECEPTIONIST_TRIAL_REPLIES). Either way the only other sign in the Inbox is drafts quietly not
// arriving, which reads as the receptionist being broken.
//
// Read with the member's own client: receptionist_config and the month's
// count are readable by every member of the account, which the settings
// endpoint (communication_config) is not.

export type ReceptionistQuiet = 'off' | 'limit' | 'trial' | null

/** Why the receptionist is writing nowhere, as the Inbox says it. Null while it is. */
export function receptionistQuietText(quiet: ReceptionistQuiet | undefined, t: (en: string, es: string) => string): string | null {
  if (quiet === 'limit') return t('The receptionist has reached its monthly reply limit, so it is not drafting or answering until the 1st.', 'La recepcionista ha llegado a su límite mensual de respuestas, así que no redacta ni contesta hasta el día 1.')
  if (quiet === 'trial') return t(`The receptionist has used the free trial's ${RECEPTIONIST_TRIAL_REPLIES} replies. Add it under Subscription to keep it answering.`, `La recepcionista ha usado las ${RECEPTIONIST_TRIAL_REPLIES} respuestas de la prueba. Añádela en Suscripción para que siga respondiendo.`)
  if (quiet === 'off') return t('The receptionist is switched off, so nothing is drafted here.', 'La recepcionista está desactivada, así que aquí no se redacta nada.')
  return null
}

export function useReceptionistQuiet(enabled: Ref<boolean> | ComputedRef<boolean>, accountId: () => string | null | undefined) {
  const supabase = useSupabaseClient()
  const quiet = ref<ReceptionistQuiet>(null)

  async function load() {
    const id = accountId()
    if (!enabled.value || !id) {
      quiet.value = null
      return
    }
    try {
      const [{ data: config }, { data: count }, { data: subscription }] = await Promise.all([
        supabase.from('receptionist_config').select('enabled, monthly_reply_limit').eq('account_id', id).maybeSingle(),
        supabase.rpc('receptionist_replies_this_month', { p_account_id: id }),
        supabase.from('subscriptions').select('plan_id, growth_addon, receptionist_addon, status, comped, created_at').eq('account_id', id).maybeSingle(),
      ])
      // No row yet: the defaults, which are off.
      if (!config?.enabled) quiet.value = 'off'
      else if (receptionistLimitReached(Number(count ?? 0), config.monthly_reply_limit)) quiet.value = 'limit'
      else if (receptionistOnTrialAllowance(subscription) && (await countReceptionistTrialReplies(supabase, id, subscription?.created_at)) >= RECEPTIONIST_TRIAL_REPLIES) quiet.value = 'trial'
      else quiet.value = null
    } catch {
      // Unknown is said as nothing rather than as a false alarm.
      quiet.value = null
    }
  }

  watch([enabled, accountId], load, { immediate: true })

  return { quiet, reload: load }
}

/**
 * A trial's AI receptionist replies so far, as server/utils/receptionistUsage.ts
 * counts them: since the subscription began. The Inbox and Subscription both ask.
 */
export async function countReceptionistTrialReplies(supabase: SupabaseClient<Database>, accountId: string, since: string | null | undefined): Promise<number> {
  let query = supabase.from('receptionist_replies').select('id', { count: 'exact', head: true }).eq('account_id', accountId)
  if (since) query = query.gte('created_at', since)
  const { count } = await query
  return count ?? 0
}
