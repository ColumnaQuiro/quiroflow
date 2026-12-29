import { attendVisit } from '../../utils/attendVisit'

interface DutyVisit { clinic_id?: string | null; appointment_type_id: string | null; practitioner_id: string | null }

// Which visits are this person's, and starting one: Mi día and the strip
// above the tabs ask the same thing.
export function useMyVisits() {
  const supabase = useSupabaseClient()
  const t = useT()
  const { showToast } = useToast()
  const { context, restricted } = usePractitionerContext()
  const { open } = useOpenVisit()
  // The ones on duty nobody has yet («Sala abierta») are on everybody's day
  // until somebody presses «Empezar visita», or signs the note.
  const onDuty = useOnDuty(supabase, () => context.value?.accountId)

  /** Of visits that are theirs or nobody's: theirs, and nobody's they may see. */
  async function keepMine<T extends DutyVisit>(rows: T[]): Promise<T[]> {
    const me = context.value?.teamMemberId ?? ''
    await onDuty.ensure()
    if (!rows.some((r) => onDuty.awaits(r, me))) return rows.filter((r) => r.practitioner_id === me)
    // Only at the locations this person works at, and only for practitioners.
    const { data } = await supabase.rpc('my_on_duty_slots' as never)
    const here = new Set(((data as unknown as { clinic_id: string }[] | null) ?? []).map((m) => m.clinic_id))
    return rows.filter((r) => r.practitioner_id === me || (here.has(r.clinic_id ?? '') && onDuty.awaits(r, me)))
  }

  // «Empezar visita» on one nobody has yet is «Atender»: it becomes theirs.
  const starting = ref(false)
  /** False when somebody else got there first: the caller reads its list again. */
  async function startVisit(a: { id: string; practitioner_id: string | null }): Promise<boolean> {
    if (starting.value) return true
    if (!restricted('calendar_read_only') && !a.practitioner_id) {
      starting.value = true
      const { row, error } = await attendVisit(supabase, a.id)
      starting.value = false
      if (!row && !error) {
        showToast(t('Somebody else is already seeing them.', 'Ya le está atendiendo otra persona.'), 'info')
        return false
      }
    }
    open(a.id)
    await navigateTo(`/calendar/${a.id}`)
    return true
  }
  return { keepMine, startVisit, starting }
}
