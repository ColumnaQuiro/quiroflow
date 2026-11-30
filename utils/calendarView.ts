// How one person likes the calendar drawn: the "Tu vista" half of the
// calendar's settings (the gear in its toolbar, and the app's agenda).
//
// It is per person on purpose. The front desk and a chiropractor read the same
// day differently -- reception wants every name and what is owed at a glance,
// the chiro wants their own column big enough to read across the room -- so a
// clinic-wide setting would make one of them work in the other's view. What the
// whole clinic shares (which steps a visit goes through, how the cash is
// closed) lives on the account instead, under "De la clínica".
//
// Kept in this browser / this phone, the way the calendar's other display
// choices already are (quiroflow-calendar-display, -stack-mode, -view-mode).
// Read back defensively: only known keys with the expected type are taken, so
// a stale or hand-edited entry cannot put anything else into the view.

import type { BlockView } from '../components/calendar/AppointmentBlock.vue'

/** Compacta: one line, the name, and the flags as coloured stripes. Normal:
 *  what the block has always drawn. Amplia: taller, so type and practitioner fit. */
export type CalendarSize = 'compact' | 'normal' | 'wide'
export const CALENDAR_SIZES: readonly CalendarSize[] = ['compact', 'normal', 'wide']

/** Hour height relative to Normal. Compacta fits most of a working day on one
 *  screen; Amplia gives a 20-minute visit room for three lines. */
export const CALENDAR_SIZE_SCALE: Record<CalendarSize, number> = { compact: 0.6, normal: 1, wide: 1.35 }

/** The flags a person can switch off. Money owed, the stage of the visit, the bono
 *  and red flags are never optional: they are what the block is for. */
export type CalendarAviso = 'forms' | 'noNext'
// Every flag is on until the person turns it off. (Listed from this object
// rather than as an array literal: scripts/i18n-extract reads any two-string
// array as an English/Spanish pair.)
const AVISO_DEFAULTS: Record<CalendarAviso, boolean> = { forms: true, noNext: true }
export const CALENDAR_AVISOS = Object.keys(AVISO_DEFAULTS) as readonly CalendarAviso[]

/** What a click on a visit opens: the one-screen checkout, or the visit's
 *  full panel (summary, billing, history). */
export type CalendarOpenOn = 'checkout' | 'panel'

export interface CalendarViewPrefs {
  size: CalendarSize
  avisos: Record<CalendarAviso, boolean>
  openOn: CalendarOpenOn
}

export const CALENDAR_VIEW_KEY = 'quiroflow-calendar-view'

export function defaultCalendarView(): CalendarViewPrefs {
  return { size: 'normal', avisos: { ...AVISO_DEFAULTS }, openOn: 'checkout' }
}

/** Parse what was stored; anything unknown or of the wrong type keeps its default. */
export function parseCalendarView(raw: unknown): CalendarViewPrefs {
  const out = defaultCalendarView()
  if (!raw || typeof raw !== 'object') return out
  const r = raw as Record<string, unknown>
  if (typeof r.size === 'string' && (CALENDAR_SIZES as readonly string[]).includes(r.size)) out.size = r.size as CalendarSize
  if (r.openOn === 'checkout' || r.openOn === 'panel') out.openOn = r.openOn
  if (r.avisos && typeof r.avisos === 'object') {
    for (const k of CALENDAR_AVISOS) {
      const v = (r.avisos as Record<string, unknown>)[k]
      if (typeof v === 'boolean') out.avisos[k] = v
    }
  }
  return out
}

export function loadCalendarView(): CalendarViewPrefs {
  try {
    return parseCalendarView(JSON.parse(localStorage.getItem(CALENDAR_VIEW_KEY) ?? 'null'))
  } catch {
    return defaultCalendarView()
  }
}

export function saveCalendarView(v: CalendarViewPrefs): void {
  try {
    localStorage.setItem(CALENDAR_VIEW_KEY, JSON.stringify(v))
  } catch {
    // Storage blocked: remembered for this visit only.
  }
}

/** The block as this person asked to see it: the flags they switched off are
 *  dropped before the block decides what fits, so they free the room too. */
export function applyCalendarAvisos(view: BlockView, avisos: Record<CalendarAviso, boolean>): BlockView {
  if (avisos.forms && avisos.noNext) return view
  return { ...view, pendingForms: avisos.forms ? view.pendingForms : 0, noNext: avisos.noNext ? view.noNext : false }
}
