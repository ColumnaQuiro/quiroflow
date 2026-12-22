import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import type { OfferedType, ReceptionistConfig } from '~/server/utils/receptionist'
import { matchClinicName, offeredAtClinic } from '~/utils/typeClinics'

// Which clinic a time is looked up, offered and booked at, for an account
// with several. It used to be worked out from the time alone: whoever was
// free first at that hour, wherever they were, so a visit offered at one
// clinic could be booked at another.

/** Said when a visit, or the clinic they want, is not one the receptionist works for (receptionist_config.clinic_ids). */
function notItsClinic(name: string | null, what: string): string {
  return `${what} is at ${name ?? 'another of the clinics'}, and you do not arrange visits there. Call hand_over_to_colleague saying which clinic it is and the day and time they want; do not offer times there and do not say anything is booked, moved or cancelled.`
}

/** Whether this visit is at a clinic the receptionist leaves to the team. */
export function atAnotherTeamsClinic(config: Pick<ReceptionistConfig, 'clinicIds'>, visit: { clinicId?: string | null }): boolean {
  return Boolean(visit.clinicId) && !offeredAtClinic(config.clinicIds, visit.clinicId)
}

export function visitElsewhereRefusal(visit: { clinicName?: string | null }): string {
  return notItsClinic(visit.clinicName ?? null, 'That visit')
}

/**
 * The clinic a tool call names, or null when it names none or the account has
 * only one. A move stays at the visit's own clinic, whatever is named.
 */
export async function clinicForCall(
  service: SupabaseClient<Database>,
  accountId: string,
  config: Pick<ReceptionistConfig, 'clinicIds'>,
  named: unknown,
  moving: { clinicId?: string | null; clinicName?: string | null } | null = null,
): Promise<{ clinic: { id: string; name: string | null } | null } | { error: string }> {
  if (moving?.clinicId && atAnotherTeamsClinic(config, moving)) return { error: visitElsewhereRefusal(moving) }
  const own = moving?.clinicId ? { id: moving.clinicId, name: moving.clinicName ?? null } : null
  const wanted = typeof named === 'string' ? named.replace(/\s+/g, ' ').trim().slice(0, 120) : ''
  if (!wanted) return { clinic: own }

  const { data, error } = await service.from('clinics').select('id, name').eq('account_id', accountId).is('archived_at', null).order('created_at')
  if (error) return { error: 'The clinics could not be read. Do not offer or book a time: call hand_over_to_colleague saying the clinic, day and time they want.' }
  const clinics = (data ?? []) as { id: string; name: string }[]
  if (clinics.length < 2) return { clinic: own }
  const theirs = clinics.filter((c) => offeredAtClinic(config.clinicIds, c.id))
  const found = matchClinicName(clinics, wanted)
  if (!found || found === 'ambiguous') {
    return { error: `"${wanted}" ${found ? 'fits more than one clinic' : 'is not one of the clinics'}. Name it exactly as one of: ${theirs.map((c) => c.name).join(', ')}. If they have not said which, ask them.` }
  }
  if (own && found.id !== own.id) {
    return { error: `That visit is at ${own.name ?? 'another clinic'}, and a move stays at its clinic. If they want it at ${found.name} instead, call hand_over_to_colleague saying so; do not say anything is moved.` }
  }
  if (!offeredAtClinic(config.clinicIds, found.id)) return { error: notItsClinic(found.name, 'What they want') }
  return { clinic: found }
}

/** The same settings, looking at one clinic only. */
export function configAtClinic(config: ReceptionistConfig, clinicId: string | null | undefined): ReceptionistConfig {
  return clinicId ? { ...config, clinicIds: [clinicId] } : config
}

/** A visit they already have keeps its type where it is, even where that type is not offered to anybody new. */
export function typeForItsClinic(type: OfferedType, moving: { clinicId?: string | null } | null): OfferedType {
  return moving?.clinicId && type.clinicIds?.length ? { ...type, clinicIds: [] } : type
}
