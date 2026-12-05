import { CALENDAR_RETURN_DAY_KEY, isPatientBackTarget, patientBackStorageKey, patientBackTarget } from '~/utils/patientBackLink'

/**
 * Where this record's back arrow goes: the calendar day or the patient list
 * it was opened from, else /patients. See utils/patientBackLink.ts.
 *
 * Read from vue-router's history.state.back, which survives a reload. A tab
 * change pushes the record onto itself, so the target is also remembered per
 * record for the tab's session and read back when the previous page is the
 * record itself.
 */
export function usePatientBackLink(patientId: string) {
  const target = ref('/patients')
  onMounted(() => {
    const key = patientBackStorageKey(patientId)
    try {
      const back = (window.history.state as { back?: unknown } | null)?.back
      const previous = typeof back === 'string' ? back : null
      const found = patientBackTarget(previous, sessionStorage.getItem(CALENDAR_RETURN_DAY_KEY))
      if (found) {
        target.value = found
        sessionStorage.setItem(key, found)
        return
      }
      if (previous?.split(/[?#]/)[0] === `/patients/${patientId}`) {
        const kept = sessionStorage.getItem(key)
        if (isPatientBackTarget(kept)) target.value = kept
        return
      }
      sessionStorage.removeItem(key)
    } catch {
      // Storage refused (private mode, quota): the default stands.
    }
  })
  return target
}
