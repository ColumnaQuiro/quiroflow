// /calendar?new=1: "+ › Nueva cita" from another screen (AppNewMenu), or a
// free time pressed in Help, which also says when (`at=2026-12-29T12:00`),
// with whom, of what type and where. On the web calendar and the app's.
export interface NewVisitLink { date: string; time: string; practitionerId?: string; typeId?: string; clinicId?: string }

/**
 * Hands the link over once and takes it out of the address, so a reload or
 * Back does not open it again. `ready` is false while the page still loads:
 * it calls `take` itself when it is done. Null is "a new visit", no more said.
 */
export function useNewVisitLink(ready: () => boolean, open: (at: NewVisitLink | null) => unknown) {
  const route = useRoute()
  async function take() {
    if (route.query.new !== '1') return
    const one = (v: unknown) => (typeof v === 'string' && v ? v : undefined)
    const { at, practitioner, type, clinic } = route.query
    const [, date, time] = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(one(at) ?? '') ?? []
    await navigateTo({ query: { ...route.query, new: undefined, at: undefined, practitioner: undefined, type: undefined, clinic: undefined } }, { replace: true })
    await open(date && time ? { date, time, practitionerId: one(practitioner), typeId: one(type), clinicId: one(clinic) } : null)
  }
  watch(() => route.query.new, () => { if (ready()) void take() }, { immediate: true })
  return { take }
}
