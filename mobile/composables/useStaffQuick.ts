// What is open over the staff screens from the bars: the «+» in the middle of
// the tabs (components/StaffQuickActions.vue) and the person's own sheet
// behind their photo (components/StaffAccountSheet.vue).
export type QuickStep = 'menu' | 'search' | 'charge' | 'patient' | 'task'

const step = ref<QuickStep | null>(null)
const accountOpen = ref(false)
// Goes up when the «+» has charged a visit, for the screen underneath to read again.
const changed = ref(0)

export function useStaffQuick() {
  return { step, accountOpen, changed }
}
