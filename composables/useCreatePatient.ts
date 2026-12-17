import type { Json, TablesInsert } from '../types/database.types'

// A new patient, with their phone number and the clinic's own fields, in one
// transaction: create_patient (supabase/migrations/…_create_patient_atomic.sql).
//
// Every screen that creates a patient -- New patient, the calendar's "new
// patient" while booking, the Inbox's "create from this number", and the
// same in the app -- used to insert the patient, then the number, then the
// fields, and carried its own paragraph for "the patient exists but the
// number did not save", because a retry by then would have created them
// twice. Now a refusal leaves nothing behind, and the form can simply be
// sent again.
//
// The RPC runs as the caller, so row-level security applies as it did. A
// practitioner who sees only their own patients still has to be the new
// patient's default practitioner (each screen sets it), or the number is
// refused -- and with it, now, the patient, instead of one they cannot see.
export interface NewPatientPhone {
  countryCode: string
  number: string
  isWhatsapp?: boolean
}

export interface NewPatientAttribute {
  attribute_id: string
  value: string
  updated_by: string | null
}

export type NewPatient = Omit<TablesInsert<'patients'>, 'id'> & { account_id: string; first_name: string }

export interface NewPatientExtras {
  phone?: NewPatientPhone | null
  attributes?: NewPatientAttribute[]
}

/**
 * What create_patient is sent. A number that is only spaces is no number; the
 * WhatsApp flag is left out unless given, so the column's default applies.
 */
export function createPatientArgs(patient: NewPatient, extra: NewPatientExtras = {}) {
  const number = extra.phone?.number.trim() ?? ''
  const phone = extra.phone && number
    ? { country_code: extra.phone.countryCode, number, ...(extra.phone.isWhatsapp === undefined ? {} : { is_whatsapp: extra.phone.isWhatsapp }) }
    : null
  return {
    p_patient: patient as unknown as Json,
    p_phone: phone as Json | null,
    p_attributes: (extra.attributes ?? []) as unknown as Json,
  }
}

export function useCreatePatient() {
  const supabase = useSupabaseClient()

  return async function createPatient(
    patient: NewPatient,
    extra: NewPatientExtras = {},
  ): Promise<{ id: string; error: null } | { id: null; error: { message: string } }> {
    const { data, error } = await supabase.rpc('create_patient', createPatientArgs(patient, extra))
    if (error || typeof data !== 'string') return { id: null, error: error ?? { message: 'create_patient returned no id' } }
    return { id: data, error: null }
  }
}
