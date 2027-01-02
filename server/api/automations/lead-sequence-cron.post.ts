import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { RUN_COLUMNS } from '~/server/utils/leadSequences'
import { advanceRun, enrolDueSegments } from '~/server/utils/automationEngine'
import { enrolAudienceEntries, enrolBonosRunningLow, enrolDateTriggers, enrolCarePlanMilestones, enrolCompletedDocs } from '~/server/utils/automationTriggers'
import { enrolCreatedRows } from '~/server/utils/automationAtomRules'
import { enrolBirthdays } from '~/server/utils/birthdayAutomations'
import { sweepMetaConversions } from '~/server/utils/metaConversions'
import { notifyWhatsAppDisconnections } from '~/server/utils/whatsappDisconnections'

// Advances every automation run that is due -- a lead's drip, and since the
// automation engine a patient's run too: a delay that has elapsed, a
// wait_until whose deadline has passed (it takes its timeout path), a step
// deferred by quiet hours or a failed step's retry. It also enrols the
// patients of any scheduled segment rule that has come due. One cron for all
// of it, deliberately: this one is already scheduled in production, and a new
// *-cron endpoint would need a hand-made pg_cron job before it did anything.
//
// Same shape and the same 15-minute tick as the other automation crons, but
// it reads a state row rather than recomputing "is anything due" from
// appointments -- a sequence knows where it got to, which is the whole point
// of the runs table.
//
// The batch cap exists because a clinic that suddenly imports a few hundred
// leads should not turn one tick into a request that outlives the function.
// Whatever is left is simply still due at the next tick.
const MAX_PER_TICK = 100
const CONCURRENCY = 5

export default defineEventHandler(async (event) => {
  const runtimeConfig = useRuntimeConfig()
  const secret = getHeader(event, 'x-cron-secret')
  if (!runtimeConfig.cronSecret || secret !== runtimeConfig.cronSecret) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  const supabase = serverSupabaseServiceRole<Database>(event)
  const origin = getRequestURL(event).origin

  // Enrolment first, so the runs it creates are due in this same tick (up to
  // the cap). A failure here must not stop runs already in flight.
  let enrolled = 0
  try {
    enrolled = await enrolDueSegments(supabase, origin)
  } catch (err) {
    console.error('[lead-sequence-cron] segment enrolment failed:', (err as Error)?.message ?? err)
  }
  // "Form completed", "Care plan milestone" and "Bono running low": what
  // happened since the last tick (server/utils/automationTriggers.ts).
  try {
    enrolled += await enrolCompletedDocs(supabase, origin)
    enrolled += await enrolCarePlanMilestones(supabase, origin)
    enrolled += await enrolBonosRunningLow(supabase, origin)
    enrolled += await enrolAudienceEntries(supabase, origin)
    enrolled += await enrolDateTriggers(supabase, origin)
  } catch (err) {
    console.error('[lead-sequence-cron] event enrolment failed:', (err as Error)?.message ?? err)
  }
  // A patient added, a bono bought, an invoice issued, a form sent, a care
  // plan created, someone joining the waitlist (server/utils/automationAtomRules.ts).
  try {
    enrolled += await enrolCreatedRows(supabase, origin)
  } catch (err) {
    console.error('[lead-sequence-cron] new-row enrolment failed:', (err as Error)?.message ?? err)
  }
  // Birthday messages with an hour of their own; the rest go with the daily cron.
  try {
    enrolled += await enrolBirthdays(supabase, origin, 'timed')
  } catch (err) {
    console.error('[lead-sequence-cron] birthday enrolment failed:', (err as Error)?.message ?? err)
  }

  // Only runs of a rule that is switched on. A paused automation pauses the
  // people inside it too (automationEngine: holdWhilePaused), and leaving its
  // runs out here rather than letting the walk refuse them matters: they stay
  // due the whole time it is paused, oldest first, and would otherwise fill
  // every tick's batch and starve everybody else's.
  const { data: due } = await supabase
    .from('automation_sequence_runs')
    .select(`${RUN_COLUMNS}, automation_rules!inner(enabled)`)
    .eq('status', 'running')
    .eq('automation_rules.enabled', true)
    .lte('resume_at', new Date().toISOString())
    .order('resume_at')
    .limit(MAX_PER_TICK)

  const runs = due ?? []
  let advanced = 0

  for (let i = 0; i < runs.length; i += CONCURRENCY) {
    await Promise.all(
      runs.slice(i, i + CONCURRENCY).map(async (run) => {
        try {
          await advanceRun(supabase, run as never, origin)
          advanced += 1
        } catch (err) {
          // One lead's sequence failing must not stop the rest of the tick.
          // The run stays 'running' and due, so the next tick retries it. A
          // step that fails is handled inside advanceSequenceRun (counted,
          // retried, then parked as 'failed'); reaching here means something
          // around it threw, which is rarer and only in the server log.
          console.error('[lead-sequence-cron] run failed:', (run as { id: string }).id, (err as Error)?.message ?? err)
        }
      }),
    )
  }

  // Facebook lead ads the webhook missed. Last, so a slow Graph API cannot
  // hold up drips that are already due, and on this tick rather than a cron
  // of its own for the reason given at the top: this one is scheduled. Each
  // Page is swept at most hourly (syncDueLeadAdPages), whatever the tick.
  let leadAds: { filed: number } | undefined
  try {
    leadAds = await syncDueLeadAdPages(supabase, origin)
  } catch (err) {
    console.error('[lead-sequence-cron] lead ad sweep failed:', (err as Error)?.message ?? err)
  }

  // What became of each clinic's leads, told to its Meta dataset (the
  // Conversions API). After the lead ad sweep, so a lead filed by it this
  // tick is reported this tick too.
  const capiSent = await sweepMetaConversions(supabase).catch((err) => {
    console.error('[lead-sequence-cron] Conversions API sweep failed:', (err as Error)?.message ?? err)
    return 0
  })

  // A clinic's WhatsApp cut off at Meta's end: its owners and we are told.
  // Here because this cron is already scheduled, every 15 minutes.
  const whatsappLost = await notifyWhatsAppDisconnections(supabase).catch((err) => {
    console.error('[lead-sequence-cron] WhatsApp disconnection notices failed:', (err as Error)?.message ?? err)
    return 0
  })

  return { due: runs.length, advanced, ...(whatsappLost ? { whatsappLost } : {}), ...(enrolled ? { enrolled } : {}), ...(leadAds?.filed ? { leadAdsFiled: leadAds.filed } : {}), ...(capiSent ? { capiSent } : {}) }
})
