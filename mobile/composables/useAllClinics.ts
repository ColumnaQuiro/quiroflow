import type { Ref } from 'vue'
import { reachableClinics, showsClinicMenu, type CalendarClinicMember } from '../../utils/calendarClinics'

// «Todas las clínicas» on the agenda (the web calendar's, canvas option A):
// the day with a column per clinic this person can reach. Offered with two or
// more, only on the day, and remembered on the device.
const KEY = 'quiroflow_agenda_all_clinics'

export function useAllClinics(view: Ref<string>, placing: Ref<unknown>) {
  const { context, clinics } = usePractitionerContext()
  const on = ref(false)
  onMounted(() => {
    try {
      on.value = localStorage.getItem(KEY) === '1'
    } catch {}
  })
  /** Who works where, from the calendar's own reference read. */
  const memberships = ref<CalendarClinicMember[]>([])
  const myClinics = computed(() => (memberships.value.length && context.value ? reachableClinics(clinics.value, { id: context.value.teamMemberId, is_owner: context.value.isOwner }, memberships.value) : []))
  const offersAllClinics = computed(() => showsClinicMenu(clinics.value.length, myClinics.value.length))
  // A visit is placed at one clinic, the one the app is on.
  const allClinics = computed(() => on.value && offersAllClinics.value && view.value === 'day' && !placing.value)
  /** The clinics whose diary is on screen. */
  const clinicIds = computed(() => (allClinics.value ? myClinics.value.map((c) => c.id) : context.value?.clinicId ? [context.value.clinicId] : []))
  function toggleAllClinics() {
    on.value = view.value !== 'day' || !on.value
    view.value = 'day'
    try {
      localStorage.setItem(KEY, on.value ? '1' : '0')
    } catch {}
  }
  return { memberships, myClinics, offersAllClinics, allClinics, clinicIds, toggleAllClinics }
}
