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
 * into left nothing to count by (a clinic's request, 22 Dec 2026). A no-show
 * and a cancelled visit look the same in Suave and Intenso, and a visit with no
 * type colour keeps Suave's looks.
 */
export type CalendarBlockPaint = {
  box: string
  style: Record<string, string>
  /** The type's colour fills the whole block, so it draws no bar. */
  filled: boolean
}

export function calendarBlockPaint(visit: { stage: AppointmentStage; done: boolean; color?: CalendarColor; typeColor?: string | null }): CalendarBlockPaint {
  if (visit.stage === 'cancelled') return { box: 'bg-surface-subtle border border-dashed border-line-control opacity-60', style: {}, filled: false }
  const style = { '--appt-type': visit.typeColor || 'rgb(var(--color-brand))' }
  if (visit.stage === 'noshow') return { box: 'appt-block-noshow', style, filled: false }
  const strong = visit.color === 'solid' ? calendarBlockColors(visit.typeColor) : null
  if (visit.done) return { box: strong ? 'appt-block-done-solid' : 'appt-block-done', style, filled: false }
  if (!strong) return { box: 'appt-block-live', style, filled: false }
  return {
    box: 'appt-block-solid',
    style: { ...style, background: strong.fill, borderColor: strong.border, '--appt-on': strong.text, '--appt-on-muted': strong.textMuted },
    filled: true,
  }
}
