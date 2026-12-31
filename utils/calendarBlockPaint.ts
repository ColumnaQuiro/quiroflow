import type { AppointmentStage } from './appointmentStage'
import type { CalendarColor } from './calendarView'
import { calendarBlockColors } from './calendarPalette'

/**
 * How a calendar visit is painted: the class of its box (styled in
 * components/calendar/AppointmentBlock.vue) and the colours the class reads.
 *
 * Intenso fills a live visit with its type's colour, its text white or
 * near-black as that colour needs. Processed, the colour stays, softened, under
 * the struck name: someone who reads the day by colour counts what was done by
 * type -- first visits, reports -- and the grey every finished visit settled
 * into left nothing to count by (a clinic's request, 22 Dec 2026). A visit with
 * no type colour keeps Suave's looks.
 *
 * A no-show is pink, whatever its type, so it is found at a glance without
 * reading the block (31 Dec 2026): in Suave the bar still says the type, at full
 * colour; in Intenso, where colour fills the block, it is a soft red with no
 * bar. A cancelled visit is a white, dashed box, with the same bar in Suave.
 */
export type CalendarBlockPaint = {
  box: string
  style: Record<string, string>
  /** The type's colour down the left edge. */
  bar: boolean
}

export function calendarBlockPaint(visit: { stage: AppointmentStage; done: boolean; color?: CalendarColor; typeColor?: string | null }): CalendarBlockPaint {
  const style = { '--appt-type': visit.typeColor || 'rgb(var(--color-brand))' }
  const solid = visit.color === 'solid'
  if (visit.stage === 'cancelled') return { box: 'appt-block-cancelled', style, bar: !solid }
  if (visit.stage === 'noshow') return { box: solid ? 'appt-block-noshow appt-block-noshow-solid' : 'appt-block-noshow', style, bar: !solid }
  const strong = solid ? calendarBlockColors(visit.typeColor) : null
  if (visit.done) return { box: strong ? 'appt-block-done-solid' : 'appt-block-done', style, bar: true }
  if (!strong) return { box: 'appt-block-live', style, bar: true }
  return {
    box: 'appt-block-solid',
    style: { ...style, background: strong.fill, borderColor: strong.border, '--appt-on': strong.text, '--appt-on-muted': strong.textMuted },
    bar: false,
  }
}
