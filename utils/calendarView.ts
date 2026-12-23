// How one person likes the calendar drawn: the "Tu vista" half of the
// calendar's settings (the gear in its toolbar, and the app's agenda).
//
// It is per person on purpose. The front desk and a chiropractor read the same
// day differently -- reception wants every name and what is owed at a glance,
// the chiro wants their own column big enough to read across the room -- so a
// clinic-wide setting would make one of them work in the other's view. What the
// whole clinic shares (whether arrivals are marked) lives on the account
// instead, under "De la clínica".
//
// Kept in this browser / this phone, the way the calendar's other display
// choices already are (quiroflow-calendar-display, -stack-mode, -view-mode).
// Read back defensively: only known keys with the expected type are taken, so
// a stale or hand-edited entry cannot put anything else into the view.
//
// Simplified on 6 Dec 2026 (canvas "Ajustes del calendario: versión simple"):
// clinics said the gear had too much nobody understood. Gone: the dashed-border
// look, the check on confirmed visits, the stage / bono / "bono ending" marks
// (the hover card says them), the order of the flags, the Amplia size, and the
// switches for things that are now always on (the now-line, marking the
// patient's days on hover). The day's counts moved into the toolbar's filter.
// Entries saved before then are read into the new shape (parseCalendarView).

import type { BlockView } from '../components/calendar/AppointmentBlock.vue'

/** Compacta: one line, the name, and the flags as coloured stripes. Normal:
 *  name and flags on top, time and type underneath. */
export type CalendarSize = 'compact' | 'normal'
// (A record, not an array literal: scripts/i18n-extract reads any two-string
// array as an English/Spanish pair.)
const SIZE_KEYS: Record<CalendarSize, true> = { compact: true, normal: true }
export const CALENDAR_SIZES = Object.keys(SIZE_KEYS) as readonly CalendarSize[]

/** Suave: a light tint of the type's colour and a thin bar of it down the
 *  left edge (6 Dec 2026, «lujo y simplicidad»). Intenso: the type's colour
 *  fills the visit, with white or near-black text on it as the colour needs
 *  (utils/calendarPalette calendarBlockColors), and a processed visit
 *  keeps a softer version of it instead of going grey -- how every visit looked
 *  before, and what a clinic that reads its day by colour asked to have back
 *  (canvas «Ajustes del calendario: color de las citas», 11 Dec 2026). */
export type CalendarColor = 'soft' | 'solid'
const COLOR_KEYS: Record<CalendarColor, true> = { soft: true, solid: true }
export const CALENDAR_COLORS = Object.keys(COLOR_KEYS) as readonly CalendarColor[]

/** Hour height relative to Normal. Compacta fits most of a working day on one screen. */
export const CALENDAR_SIZE_SCALE: Record<CalendarSize, number> = { compact: 0.6, normal: 1 }

/** What a visit may say on the calendar, each one a line icon beside the name
 *  (or a stripe, in Compacta), in this fixed order. All on until the person
 *  switches one off; switching one off only takes it off the block -- the
 *  hover card and the visit itself still say it.
 *
 *   pending   not confirmed yet (booked online included)   a clock
 *   resched   the patient asked to move it                 two arrows
 *   owes      the patient owes money                       a euro
 *   redFlag   red flags on the record                      a flag
 *   forms     forms sent and not completed                 a clipboard
 *   noNext    nothing booked after this visit              a calendar +
 *   birthday  the visit falls on their birthday            a cake
 *   note      the visit has a note of its own              a note
 *
 *  (Listed from this object rather than as an array literal:
 *  scripts/i18n-extract reads any two-string array as an English/Spanish pair.) */
export type CalendarAviso = 'pending' | 'resched' | 'owes' | 'redFlag' | 'forms' | 'noNext' | 'birthday' | 'note'
const AVISO_DEFAULTS: Record<CalendarAviso, boolean> = { pending: true, resched: true, owes: true, redFlag: true, forms: true, noNext: true, birthday: true, note: true }
export const CALENDAR_AVISOS = Object.keys(AVISO_DEFAULTS) as readonly CalendarAviso[]

export interface CalendarViewPrefs {
  size: CalendarSize
  /** How strongly a visit wears its type's colour (CalendarColor). */
  color: CalendarColor
  /** Which flags the block draws (CalendarAviso). */
  avisos: Record<CalendarAviso, boolean>
  /** On the whole-clinic tab, the practitioner's initial in a fine ring on
   *  each visit. Off: the meta line names them where it has room. */
  practitionerBadge: boolean
}

export const CALENDAR_VIEW_KEY = 'quiroflow-calendar-view'

/**
 * A click on a visit always opens its salida (CalendarCheckoutDialog) -- there
 * is no setting for it any more; the full panel is a button inside it. The
 * one exception is the e2e suite, whose specs were written against the panel:
 * cypress/support/e2e.ts stores this key so a click lands there directly.
 * Nothing in the app sets it. (It used to be a gear option, "Al pulsar una
 * cita se abre", stored in the view above; a stored "panel" from then is
 * ignored, so nobody stays stuck on the panel.)
 */
export const CALENDAR_CLICK_OPENS_PANEL_KEY = 'quiroflow-calendar-click-opens-panel'
export function clickOpensPanel(): boolean {
  try {
    return localStorage.getItem(CALENDAR_CLICK_OPENS_PANEL_KEY) === '1'
  } catch {
    return false
  }
}

export function defaultCalendarView(): CalendarViewPrefs {
  return { size: 'normal', color: 'soft', avisos: { ...AVISO_DEFAULTS }, practitionerBadge: true }
}

/** Parse what was stored; anything unknown or of the wrong type keeps its
 *  default. An entry from before 6 Dec 2026 is read into the new shape: Amplia
 *  becomes Normal, and the money and red-flag switches that lived under
 *  `marks` keep their value. Everything else it held is no longer a choice. */
export function parseCalendarView(raw: unknown): CalendarViewPrefs {
  const out = defaultCalendarView()
  if (!raw || typeof raw !== 'object') return out
  const r = raw as Record<string, unknown>
  if (typeof r.size === 'string') {
    if ((CALENDAR_SIZES as readonly string[]).includes(r.size)) out.size = r.size as CalendarSize
    else if (r.size === 'wide') out.size = 'normal'
  }
  if (typeof r.color === 'string' && (CALENDAR_COLORS as readonly string[]).includes(r.color)) out.color = r.color as CalendarColor
  const read = (from: unknown, keys: readonly CalendarAviso[]) => {
    if (!from || typeof from !== 'object') return
    for (const k of keys) {
      const v = (from as Record<string, unknown>)[k]
      if (typeof v === 'boolean') out.avisos[k] = v
    }
  }
  read(r.marks, ['owes', 'redFlag'])
  read(r.avisos, CALENDAR_AVISOS)
  if (typeof r.practitionerBadge === 'boolean') out.practitionerBadge = r.practitionerBadge
  return out
}

export function loadCalendarView(): CalendarViewPrefs {
  try {
    return parseCalendarView(JSON.parse(localStorage.getItem(CALENDAR_VIEW_KEY) ?? 'null'))
  } catch {
    return defaultCalendarView()
  }
}

/** Save the view. Takes what changed as well as the whole thing: whatever it
 *  is not given keeps its stored value, so a screen that only knows some of
 *  the fields (the app's agenda saves the size alone) does not wipe the rest. */
export function saveCalendarView(v: Partial<CalendarViewPrefs>): void {
  try {
    localStorage.setItem(CALENDAR_VIEW_KEY, JSON.stringify(parseCalendarView({ ...loadCalendarView(), ...JSON.parse(JSON.stringify(v)) })))
  } catch {
    // Storage blocked: remembered for this visit only.
  }
}

/** The block as this person asked to see it: the flags they switched off are
 *  dropped before the block decides what fits, so they free the room too.
 *  Takes the whole view, or just the on/off switches.
 *
 *  Money, the red flag and the confirmation state are not dropped from the
 *  data, only hidden on the block (BlockView.hide): the same view feeds the
 *  hover card and the visit's panel, and a red flag or a debt switched off on
 *  the grid must still be there when someone opens the visit. */
export function applyCalendarAvisos(view: BlockView, prefs: Pick<CalendarViewPrefs, 'avisos'> | Partial<Record<CalendarAviso, boolean>>): BlockView {
  const avisos: Partial<Record<CalendarAviso, boolean>> = 'avisos' in prefs && prefs.avisos && typeof prefs.avisos === 'object' ? prefs.avisos : (prefs as Partial<Record<CalendarAviso, boolean>>)
  const on = (k: CalendarAviso) => avisos[k] !== false
  if (CALENDAR_AVISOS.every(on)) return view
  return {
    ...view,
    pendingForms: on('forms') ? view.pendingForms : 0,
    noNext: on('noNext') ? view.noNext : false,
    birthday: on('birthday') ? view.birthday : undefined,
    hasNote: on('note') ? view.hasNote : false,
    hide: { owes: !on('owes'), redFlag: !on('redFlag'), pending: !on('pending'), resched: !on('resched') },
  }
}
