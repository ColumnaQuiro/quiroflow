// Copying one appointment type's online hours onto another (Settings ›
// Appointment types › When it is offered). A clinic that keeps the same
// stretches for first visits and free assessments typed the whole week twice,
// and again every time it changed (Vera, 2 Jan 2027). It is a copy, not a
// link: the two types can differ afterwards.
//
// Pure, with no `~` imports: the app auto-imports this directory too.
import type { OnlineBookingWindows } from './bookingSlots'
import type { BusinessHours } from './businessHours'
import { WEEK, fullWeek } from './clinicHours'

/** What the editor holds: everyone's week, and the weeks of those who have their own. */
export interface OnlineHours {
  all: BusinessHours
  own: Record<string, BusinessHours>
}

/** Another type whose hours can be copied. */
export interface OnlineHoursSource {
  id: string
  name: string
  windows: OnlineBookingWindows | null
}

const rangesIn = (week: BusinessHours | null | undefined) => WEEK.reduce((n, d) => n + (week?.[d.key]?.length ?? 0), 0)

/** How many ranges everyone's week has, on which days (0 = Monday), and how many people have their own. */
export function onlineHoursOutline(windows: OnlineBookingWindows | null | undefined): { ranges: number; days: number[]; own: number } {
  return {
    ranges: rangesIn(windows?.all),
    days: WEEK.flatMap((d, i) => ((windows?.all?.[d.key]?.length ?? 0) > 0 ? [i] : [])),
    own: Object.keys(windows?.practitioners ?? {}).length,
  }
}

/** The types worth copying from: those with at least one range, whoever it is for. */
export function onlineHoursSources<T extends OnlineHoursSource>(types: T[]): T[] {
  return types.filter(({ windows }) => rangesIn(windows?.all) > 0 || Object.values(windows?.practitioners ?? {}).some((week) => rangesIn(week) > 0))
}

/**
 * The hours of another type, as new objects. Someone's own hours come too, but
 * only for who does the type they are copied to.
 */
export function copyOnlineHours(windows: OnlineBookingWindows | null | undefined, practitionerIds: string[]): OnlineHours {
  return {
    all: fullWeek(windows?.all),
    own: Object.fromEntries(
      Object.entries(windows?.practitioners ?? {})
        .filter(([id]) => practitionerIds.includes(id))
        .map(([id, week]) => [id, fullWeek(week)]),
    ),
  }
}
