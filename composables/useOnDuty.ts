// Which visits are seen by whoever is on duty («Sala abierta»): a type marked
// so (appointment_types.on_duty) at a location with the switch on
// (clinics.open_room). Read once and kept five minutes, for the screens that
// open one visit -- its window, Mi día, the staff app -- and are not the
// calendar, which has it with its own reading (calendar_reference).
//
// Relative imports, not ~/: composables/ is auto-imported by mobile/ too.
import { ref } from 'vue'

interface DutyType { id: string; practitioner_ids: string[] | null }

const openClinics = ref<Set<string>>(new Set())
const dutyTypes = ref<Map<string, DutyType>>(new Map())
let pending: Promise<void> | null = null
let loadedFor: string | null = null
let loadedAt = 0
const MAX_AGE_MS = 5 * 60 * 1000

/** Settings changed a location's switch or a type's «Con quién». */
export function invalidateOnDuty() {
  loadedAt = 0
}

export function useOnDuty(supabase: any, accountId: () => string | null | undefined) {
  /** Never throws: a location that cannot be read works as one without the switch. */
  async function ensure(): Promise<void> {
    const account = accountId()
    if (!account || typeof window === 'undefined') return
    if (loadedFor === account && Date.now() - loadedAt < MAX_AGE_MS) return
    pending ??= (async () => {
      const clinics = await supabase.from('clinics').select('id').eq('account_id', account).eq('open_room', true).is('archived_at', null)
      const open = new Set(((clinics.data ?? []) as { id: string }[]).map((c) => c.id))
      const types = open.size ? await supabase.from('appointment_types').select('id, practitioner_ids').eq('account_id', account).eq('on_duty', true).is('class_capacity', null) : null
      if (clinics.error || types?.error) {
        console.error('on duty: not read', clinics.error ?? types?.error)
        return
      }
      openClinics.value = open
      dutyTypes.value = new Map(((types?.data ?? []) as DutyType[]).map((x) => [x.id, x]))
      loadedFor = account
      loadedAt = Date.now()
    })().finally(() => {
      pending = null
    })
    await pending
  }

  function isDuty(clinicId: string | null | undefined, typeId: string | null | undefined): boolean {
    return !!clinicId && !!typeId && openClinics.value.has(clinicId) && dutyTypes.value.has(typeId)
  }
  /** Nobody's yet, and this practitioner may see it. */
  function awaits(visit: { clinic_id?: string | null; appointment_type_id: string | null; practitioner_id: string | null }, practitionerId: string): boolean {
    if (visit.practitioner_id || !isDuty(visit.clinic_id, visit.appointment_type_id)) return false
    const only = dutyTypes.value.get(visit.appointment_type_id!)?.practitioner_ids ?? []
    return only.length === 0 || only.includes(practitionerId)
  }
  /** Whether this location, or any when none is given, has the switch on. */
  const isOpenRoom = (clinicId?: string | null) => (clinicId === undefined ? openClinics.value.size > 0 : !!clinicId && openClinics.value.has(clinicId))

  return { ensure, isDuty, awaits, isOpenRoom }
}
