import { fetchAllRows } from './useFetchAllRows'
import type { BusinessHours } from '../utils/businessHours'
import { addDays, startOfMonth } from '../utils/localDates'
import { monthOccupancy, type OccupancyRange } from '../utils/monthOccupancy'

// A month of the calendar, day by day: how full each day is and how much time
// is still free (utils/monthOccupancy.ts). Read here for the web's Month view
// (components/calendar/MonthOccupancy.vue) and the app's (mobile's
// AgendaMonth.vue), which only lay it out.
//
// Whose time: the practitioners on the tab that is open -- one, or everyone
// at the clinic -- counted at every clinic they work at, since a visit at the
// other one takes the same hour.
//
// Relative imports, not ~/: the app auto-imports this directory too.
export function useMonthOccupancy(props: {
  month: Date
  clinicId: string
  clinicHours: BusinessHours | null | undefined
  practitioners: { id: string; business_hours: BusinessHours | null }[]
}) {
  const supabase = useSupabaseClient()

  // Monday-first weeks, as the week view.
  const gridDays = computed(() => {
    const first = startOfMonth(props.month)
    const start = addDays(first, -((first.getDay() + 6) % 7))
    const last = new Date(first.getFullYear(), first.getMonth() + 1, 0)
    const end = addDays(last, 6 - ((last.getDay() + 6) % 7))
    const days: Date[] = []
    for (let d = start; d <= end; d = addDays(d, 1)) days.push(d)
    return days
  })
  const inMonth = (d: Date) => d.getMonth() === props.month.getMonth()

  const appointments = ref<OccupancyRange[]>([])
  const blocks = ref<OccupancyRange[]>([])
  const loading = ref(true)
  const failed = ref(false)

  let run = 0
  async function load() {
    const mine = ++run
    loading.value = true
    failed.value = false
    const ids = props.practitioners.map((p) => p.id)
    const from = gridDays.value[0]!.toISOString()
    const to = addDays(gridDays.value[gridDays.value.length - 1]!, 1).toISOString()
    try {
      const [appts, blockRows] = await Promise.all([
        ids.length
          ? fetchAllRows<OccupancyRange>((f, tt) =>
              supabase
                .from('appointments')
                .select('practitioner_id, room_id, starts_at, ends_at')
                .in('practitioner_id', ids)
                .is('deleted_at', null)
                .not('status', 'in', '(cancelled,no_show)')
                .lt('starts_at', to)
                .gt('ends_at', from)
                .order('starts_at')
                .range(f, tt) as any,
            )
          : Promise.resolve([] as OccupancyRange[]),
        // Their own blocks anywhere, and this clinic's closures.
        fetchAllRows<OccupancyRange & { clinic_id: string }>((f, tt) =>
          supabase
            .from('availability_blocks')
            .select('practitioner_id, room_id, starts_at, ends_at, clinic_id')
            .or(`clinic_id.eq.${props.clinicId}${ids.length ? `,practitioner_id.in.(${ids.join(',')})` : ''}`)
            .lt('starts_at', to)
            .gt('ends_at', from)
            .range(f, tt) as any,
        ),
      ])
      if (mine !== run) return
      appointments.value = appts
      blocks.value = blockRows.filter((b) => (b.practitioner_id ? ids.includes(b.practitioner_id) : b.clinic_id === props.clinicId))
    } catch {
      if (mine === run) failed.value = true
    } finally {
      if (mine === run) loading.value = false
    }
  }
  watch(() => [props.month.getFullYear(), props.month.getMonth(), props.clinicId, props.practitioners.map((p) => p.id).join(',')], load, { immediate: true })

  const days = computed(() =>
    monthOccupancy({ days: gridDays.value, practitioners: props.practitioners, clinicHours: props.clinicHours, appointments: appointments.value, blocks: blocks.value }),
  )
  const totals = computed(() => {
    const list = days.value.filter((d) => inMonth(d.day))
    const measured = list.every((d) => d.capacityMin !== null)
    const capacity = list.reduce((s, d) => s + (d.capacityMin ?? 0), 0)
    const booked = list.reduce((s, d) => s + d.bookedMin, 0)
    return {
      visits: list.reduce((s, d) => s + d.visits, 0),
      booked,
      free: measured ? list.reduce((s, d) => s + (d.freeMin ?? 0), 0) : null,
      share: measured && capacity ? booked / capacity : null,
    }
  })

  return { days, totals, inMonth, loading, failed, load }
}

/** Full is a fact, not a warning: amber from three quarters, red when there is under half an hour left in a working day. */
export function occupancyTone(d: { share: number | null; freeMin: number | null; capacityMin: number | null }): string {
  if (d.share === null) return 'bg-line-control'
  if (d.capacityMin && (d.freeMin ?? 0) < 30) return 'bg-danger-text'
  if (d.share >= 0.75) return 'bg-warning-text'
  return 'bg-brand'
}
