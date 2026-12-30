import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { quirocitasLogin } from '~/server/utils/quirocitas'
import { startImportSlice } from '~/server/utils/importJobs'
import { QUIROCITAS_STEPS } from '~/utils/quirocitasImport'
import { PRACTICEHUB_STEPS } from '~/utils/practicehubImport/types'
import { practiceHubSavedConnection } from '~/server/utils/practicehubImportJob'
import { QUIROHIRO_STEPS } from '~/utils/quirohiroImport'
import { quirohiroSavedConnection } from '~/server/utils/quirohiro'
import { MINDBODY_STEPS } from '~/utils/mindbodyImport'
import { mindbodySavedConnection } from '~/server/utils/mindbody'
import { ORGANIZATE_STEPS } from '~/utils/organizateImport'
import { organizateSavedConnection } from '~/server/utils/organizate'

// Starts an import job on the server (server/utils/importJobs.ts) and returns
// it at once: the browser only watches import_jobs from here on, and can be
// closed. One step from the step-by-step screens, the read, or everything in
// order -- "Import everything". Quirocitas, PracticeHub, QuiroHiro,
// Mindbody or Organízate.
const ORDER: Record<string, string[]> = {
  quirocitas: ['read', ...QUIROCITAS_STEPS],
  practicehub: ['read', ...PRACTICEHUB_STEPS],
  quirohiro: ['read', ...QUIROHIRO_STEPS],
  mindbody: ['read', ...MINDBODY_STEPS],
  organizate: ['read', ...ORGANIZATE_STEPS],
}

export default defineEventHandler(async (event) => {
  const { teamMember } = await requireSettingsPermission(event, 'data_admin')
  const accountId = teamMember.account_id
  const body = await readBody<{ source?: string; steps?: string[]; clinicId?: string | null; options?: { lang?: string; quietUpcoming?: boolean; fromScratch?: boolean; dryRun?: boolean; who?: string; locationClinics?: unknown } }>(event)
  const source = body?.source
  if (source !== 'quirocitas' && source !== 'practicehub' && source !== 'quirohiro' && source !== 'mindbody' && source !== 'organizate') throw createError({ statusCode: 400, statusMessage: 'Unknown source' })

  // Always in the order they depend on each other, whatever order they came in.
  const asked = new Set(body.steps ?? [])
  const steps = ORDER[source]!.filter((s) => asked.has(s))
  if (!steps.length || asked.size !== steps.length) throw createError({ statusCode: 400, statusMessage: 'steps' })

  const admin = serverSupabaseServiceRole<Database>(event)
  if (source === 'quirocitas' && !(await quirocitasLogin(admin, accountId))) throw createError({ statusCode: 400, statusMessage: 'Save the Quirocitas connection first.' })
  if (source === 'practicehub' && !(await practiceHubSavedConnection(admin, accountId))) throw createError({ statusCode: 400, statusMessage: 'Save the PracticeHub connection first, in Settings > Import > Connection.' })
  if (source === 'quirohiro' && !(await quirohiroSavedConnection(admin, accountId))) throw createError({ statusCode: 400, statusMessage: 'Save the QuiroHiro connection first, in Settings > Import > QuiroHiro > Connection.' })
  if (source === 'mindbody' && !(await mindbodySavedConnection(admin, accountId, ''))) throw createError({ statusCode: 400, statusMessage: 'Save the Mindbody connection first, in Settings > Import > Mindbody > Connection.' })
  if (source === 'organizate' && !(await organizateSavedConnection(admin, accountId))) throw createError({ statusCode: 400, statusMessage: 'Save the Organízate connection first, in Settings > Import > Organízate > Connection.' })

  // Appointments are booked into a clinic, and the browser importer always
  // refused to guess which.
  let clinicId: string | null = null
  if (body.clinicId) {
    const { data } = await admin.from('clinics').select('id').eq('id', body.clinicId).eq('account_id', accountId).maybeSingle()
    if (!data) throw createError({ statusCode: 400, statusMessage: 'clinicId' })
    clinicId = data.id
  }
  // PracticeHub's Patients step files new patients under a clinic too, as its
  // screen's clinic dropdown did.
  if ((steps.includes('appointments') || (source === 'practicehub' && steps.includes('patients'))) && !clinicId) {
    throw createError({ statusCode: 400, statusMessage: 'Choose the clinic these appointments belong to, in the clinic switcher in the sidebar.' })
  }

  const o = body.options ?? {}

  // PracticeHub: which clinic each PracticeHub location's appointments go
  // into, as chosen in Settings > Import (utils/practicehubImport/locations.ts).
  // Each must be one of this account's clinics that is not archived. A job
  // started without a choice -- an older screen, a single step -- keeps the
  // last one made, so a sync never sends a location back to the default.
  let locationClinics: Record<string, string> | undefined
  if (source === 'practicehub' && steps.includes('appointments')) {
    const { data: clinics, error: clinicsError } = await admin.from('clinics').select('id').eq('account_id', accountId).is('archived_at', null)
    if (clinicsError) throw createError({ statusCode: 500, statusMessage: clinicsError.message })
    const live = new Set((clinics ?? []).map((c) => c.id))
    if (o.locationClinics !== undefined && o.locationClinics !== null) {
      const given = o.locationClinics
      if (typeof given !== 'object' || Array.isArray(given) || Object.keys(given).length > 200) throw createError({ statusCode: 400, statusMessage: 'locationClinics' })
      locationClinics = {}
      for (const [location, clinic] of Object.entries(given as Record<string, unknown>)) {
        if (!/^\d{1,12}$/.test(location) || typeof clinic !== 'string' || !live.has(clinic)) throw createError({ statusCode: 400, statusMessage: 'locationClinics' })
        locationClinics[location] = clinic
      }
    } else {
      const { data: last } = await admin
        .from('import_jobs')
        .select('options')
        .eq('account_id', accountId)
        .eq('source', 'practicehub')
        .not('options->locationClinics', 'is', null)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      const kept = (last?.options as { locationClinics?: Record<string, string> } | null)?.locationClinics
      if (kept && typeof kept === 'object') {
        locationClinics = Object.fromEntries(Object.entries(kept).filter(([, clinic]) => typeof clinic === 'string' && live.has(clinic)))
      }
    }
  }
  const { data: job, error } = await admin
    .from('import_jobs')
    .insert({
      account_id: accountId,
      clinic_id: clinicId,
      source,
      steps,
      options: {
        lang: typeof o.lang === 'string' ? o.lang.slice(0, 5) : 'es',
        quietUpcoming: o.quietUpcoming !== false,
        fromScratch: o.fromScratch === true,
        ...(source !== 'quirocitas' && o.dryRun === true ? { dryRun: true } : {}),
        // QuiroHiro holds the clinic's leads beside its patients, and Mindbody its prospects; whether they come in is the clinic's choice.
        ...(source === 'quirohiro' || source === 'mindbody' ? { who: o.who === 'everyone' ? 'everyone' : 'patients' } : {}),
        ...(locationClinics && Object.keys(locationClinics).length ? { locationClinics } : {}),
      },
      started_by: teamMember.id,
    })
    .select('*')
    .single()
  if (error?.code === '23505') throw createError({ statusCode: 409, statusMessage: 'An import is already running for this clinic.' })
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })

  await startImportSlice(getRequestURL(event).origin, job.id)
  return job
})
