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
import { STAGE_FILTERS, type StageFilter } from './appointmentStage'

/** Compacta: one line, the name, and the flags as coloured stripes. Normal:
 *  what the block has always drawn. Amplia: taller, so type and practitioner fit. */
export type CalendarSize = 'compact' | 'normal' | 'wide'
export const CALENDAR_SIZES: readonly CalendarSize[] = ['compact', 'normal', 'wide']

/** Hour height relative to Normal. Compacta fits most of a working day on one
 *  screen; Amplia gives a 20-minute visit room for three lines. */
export const CALENDAR_SIZE_SCALE: Record<CalendarSize, number> = { compact: 0.6, normal: 1, wide: 1.35 }

/** The block's main marks: money owed, the stage of the visit's pill, the
 *  bono and red flags. On for everyone until they switch one off -- a
 *  chiropractor reading their own column may not want the money, the front
 *  desk may not want the stage icon on every line. Switching one off only
 *  takes it off the calendar's block: the hover card and the visit's panel
 *  still say it (BlockView.hide). */
export type CalendarMark = 'owes' | 'stage' | 'bono' | 'redFlag'
const MARK_DEFAULTS: Record<CalendarMark, boolean> = { owes: true, stage: true, bono: true, redFlag: true }
export const CALENDAR_MARKS = Object.keys(MARK_DEFAULTS) as readonly CalendarMark[]

/** The flags a person can switch off and put in order, after the main marks
 *  above. Only flags the calendar has the data for are here -- forms
 *  sent and not completed (patients.pending_forms), nothing booked after the
 *  visit (needsNextBookingFlag), a bono on its last session (the bono the
 *  visit draws from) and the patient's birthday falling on the visit's day
 *  (patients.date_of_birth, a cake, as PracticeHub draws it). A flag added
 *  here reaches a stored order at its end (normaliseAvisoOrder). */
export type CalendarAviso = 'forms' | 'noNext' | 'bonoEnding' | 'birthday'
// Every flag is on until the person turns it off, in this order until they
// drag it into another. (Listed from this object rather than as an array
// literal: scripts/i18n-extract reads any two-string array as an
// English/Spanish pair.)
const AVISO_DEFAULTS: Record<CalendarAviso, boolean> = { forms: true, noNext: true, bonoEnding: true, birthday: true }
export const CALENDAR_AVISOS = Object.keys(AVISO_DEFAULTS) as readonly CalendarAviso[]

/** How a visit that is not firm yet (unconfirmed, booked online, wants to
 *  move) is told apart on the grid. 'icon' (the default since 3 Dec 2026):
 *  every visit keeps its type's full colour and a small badge says it
 *  (StatusBadge). 'dashed': the old look, white with a dashed border in the
 *  type's colour, amber for "wants to move". Clinics found the dashed look hid
 *  the type's colour; some may still prefer it. (A record, not an array
 *  literal: scripts/i18n-extract reads any two-string array as a pair.) */
export type CalendarStatusLook = 'icon' | 'dashed'
const STATUS_LOOK_KEYS: Record<CalendarStatusLook, true> = { icon: true, dashed: true }
export const CALENDAR_STATUS_LOOKS = Object.keys(STATUS_LOOK_KEYS) as readonly CalendarStatusLook[]

export interface CalendarViewPrefs {
  size: CalendarSize
  /** Unconfirmed visits as a badge on their colour, or with a dashed border. */
  statusLook: CalendarStatusLook
  /** In the icon look, a check on the confirmed visits too. Off for a clinic
   *  that confirms nearly everything and only wants to see the exceptions. */
  confirmedCheck: boolean
  /** Which of the main marks are on (CalendarMark). */
  marks: Record<CalendarMark, boolean>
  /** Which of the optional flags are on. */
  avisos: Record<CalendarAviso, boolean>
  /** The optional flags, first first: where a block has room for only some
   *  of them, the first ones show and the rest are counted in "+N". Always
   *  every flag, once each. */
  avisoOrder: CalendarAviso[]
  /** The red line at the current time. */
  nowLine: boolean
  /** On the whole-clinic tab, the practitioner's initial in their colour on
   *  each visit. Off: the visit says nothing about whose it is. */
  practitionerBadge: boolean
  /** Hovering a visit marks that patient's days in the month strip, and
   *  rings their visits on the grid. */
  markPatientDays: boolean
  /** The day's counts under the grid (StageFilter keys) this person does not
   *  want. A list of the hidden ones rather than the shown ones, so a count
   *  added later shows up for everyone. */
  hiddenCounts: StageFilter[]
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
  return { size: 'normal', statusLook: 'icon', confirmedCheck: true, marks: { ...MARK_DEFAULTS }, avisos: { ...AVISO_DEFAULTS }, avisoOrder: [...CALENDAR_AVISOS], nowLine: true, practitionerBadge: true, markPatientDays: true, hiddenCounts: [] }
}

/** A stored order made whole: known flags once each, in the order stored,
 *  then any it did not mention (one added since it was saved) in their
 *  default place at the end. */
export function normaliseAvisoOrder(raw: unknown): CalendarAviso[] {
  const out: CalendarAviso[] = []
  if (Array.isArray(raw)) {
    for (const k of raw) if (typeof k === 'string' && (CALENDAR_AVISOS as readonly string[]).includes(k) && !out.includes(k as CalendarAviso)) out.push(k as CalendarAviso)
  }
  for (const k of CALENDAR_AVISOS) if (!out.includes(k)) out.push(k)
  return out
}

/** Parse what was stored; anything unknown or of the wrong type keeps its
 *  default. Entries saved before a field existed simply get its default. */
export function parseCalendarView(raw: unknown): CalendarViewPrefs {
  const out = defaultCalendarView()
  if (!raw || typeof raw !== 'object') return out
  const r = raw as Record<string, unknown>
  if (typeof r.size === 'string' && (CALENDAR_SIZES as readonly string[]).includes(r.size)) out.size = r.size as CalendarSize
  if (typeof r.statusLook === 'string' && (CALENDAR_STATUS_LOOKS as readonly string[]).includes(r.statusLook)) out.statusLook = r.statusLook as CalendarStatusLook
  if (typeof r.confirmedCheck === 'boolean') out.confirmedCheck = r.confirmedCheck
  if (r.marks && typeof r.marks === 'object') {
    for (const k of CALENDAR_MARKS) {
      const v = (r.marks as Record<string, unknown>)[k]
      if (typeof v === 'boolean') out.marks[k] = v
    }
  }
  if (r.avisos && typeof r.avisos === 'object') {
    for (const k of CALENDAR_AVISOS) {
      const v = (r.avisos as Record<string, unknown>)[k]
      if (typeof v === 'boolean') out.avisos[k] = v
    }
  }
  out.avisoOrder = normaliseAvisoOrder(r.avisoOrder)
  if (typeof r.nowLine === 'boolean') out.nowLine = r.nowLine
  if (typeof r.practitionerBadge === 'boolean') out.practitionerBadge = r.practitionerBadge
  if (typeof r.markPatientDays === 'boolean') out.markPatientDays = r.markPatientDays
  if (Array.isArray(r.hiddenCounts)) {
    out.hiddenCounts = STAGE_FILTERS.filter((f) => (r.hiddenCounts as unknown[]).includes(f))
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
 *  dropped before the block decides what fits, so they free the room too, and
 *  the ones left carry the person's order. Takes the whole view, or -- as the
 *  calendar first called it -- just the on/off switches.
 *
 *  The main marks are not dropped from the data, only hidden on the block
 *  (BlockView.hide): the same view feeds the hover card and the visit's
 *  panel, and a red flag or a debt switched off on the grid must still be
 *  there when someone opens the visit. */
export function applyCalendarAvisos(
  view: BlockView,
  prefs: (Omit<Record<CalendarAviso, boolean>, 'birthday'> & { birthday?: boolean }) | (Pick<CalendarViewPrefs, 'avisos' | 'avisoOrder'> & Partial<Pick<CalendarViewPrefs, 'marks' | 'statusLook' | 'confirmedCheck'>>),
): BlockView {
  const avisos = 'avisos' in prefs ? prefs.avisos : prefs
  // Absent in the bare on/off form callers wrote before it existed: on.
  const birthday = avisos.birthday !== false
  const order = 'avisoOrder' in prefs ? prefs.avisoOrder : CALENDAR_AVISOS
  const marks = ('avisos' in prefs && prefs.marks) || MARK_DEFAULTS
  const statusLook: CalendarStatusLook = ('avisos' in prefs && prefs.statusLook) || 'icon'
  const confirmedCheck = !('avisos' in prefs) || prefs.confirmedCheck !== false
  const defaultOrder = order.every((k, i) => k === CALENDAR_AVISOS[i])
  const allMarks = CALENDAR_MARKS.every((k) => marks[k])
  if (avisos.forms && avisos.noNext && avisos.bonoEnding && birthday && defaultOrder && allMarks && statusLook === 'icon' && confirmedCheck) return view
  return {
    ...view,
    statusLook: statusLook === 'icon' ? undefined : statusLook,
    hideConfirmed: confirmedCheck ? undefined : true,
    pendingForms: avisos.forms ? view.pendingForms : 0,
    noNext: avisos.noNext ? view.noNext : false,
    quietLowBono: !avisos.bonoEnding || undefined,
    birthday: birthday ? view.birthday : undefined,
    flagOrder: defaultOrder ? undefined : [...order],
    hide: allMarks ? undefined : { owes: !marks.owes, stage: !marks.stage, bono: !marks.bono, redFlag: !marks.redFlag },
  }
}
