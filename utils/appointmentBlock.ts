import type { AppointmentStage } from './appointmentStage'

// What an appointment block has room to say.
//
// A block is as big as its duration and its column allow, which on an iPad in
// week view is 82 px wide and on a 15-minute visit is 26 px tall. Everything
// cannot fit, so the details are ranked and the lowest-ranked go first:
//
//   1 name              always (week: the whole name, cut where the
//                       column ends -- see the week branch below)
//   1½ practitioner     whole-clinic tab only: their initials in their
//                       colour. On that tab "whose visit is this" is the
//                       first question, and the block had no other place
//                       that answered it at every size. Before the name;
//                       on a two-line week block, before the time instead,
//                       which gives way to it (the grid's axis has the
//                       time) -- at 71px, a week column split into rooms,
//                       the badge beside the name cut "P. Mateu" to "P. Ma…"
//   2 stage             always -- the border; the label only where it fits
//                       (week: an icon for the in-clinic stages only)
//   2½ re-exam visit    day: an icon beside the name; the care plan's
//                       review is what the visit IS, so it outranks the money
//   3 owes              always (an icon)
//   4 time·type·pract   day, two-line blocks; week: the time, if it fits
//   5 bono left         day, two-line blocks
//   6 forms pending     an icon beside the name
//   6½ no next visit    an icon beside the name (a calendar struck
//                       through), only when it applies -- in the room or
//                       done today with nothing booked after. It was a
//                       "Sin próxima" chip on the detail line, last in the
//                       ladder, so it only ever showed on tall day blocks:
//                       the moment to book the next visit went unflagged
//                       in week view and on every 30-minute block
//   6¾ birthday         a cake beside the name, when the visit falls on
//                       the patient's birthday
//   7 clinical note     an icon beside the name
//   8 moved count       day, two-line blocks
//
// Below WEEK_NARROW_BELOW_PX a week block is "narrow": a working week of a
// clinic with seven rooms (six tables and a first-visit room) has to fit
// forty sub-columns in a laptop's width, some 28px each, and a full week
// fifty-six at some 20px. There the block keeps only what it is read for:
// the patient's name, as far as it goes, the practitioner as a stripe of
// their colour down the left edge instead of the badge, the red flag, and
// the flags switched on in the calendar's settings. The hover card has the
// rest.
//
// Pure, so the ladder can be pinned in a spec without rendering anything --
// the block measures itself and asks this what to draw.

export type BlockDensity = 'day' | 'week'

export interface LadderInput {
  density: BlockDensity
  /** Rendered size in px. */
  width: number
  height: number
  stage: AppointmentStage
  owes: boolean
  bono: boolean
  note: boolean
  moved: number
  noNext: boolean
  /** The patient has forms sent and not completed (pendingFormsFlag). */
  forms?: boolean
  /** The visit falls on the patient's birthday. */
  birthday?: boolean
  /** A care plan's re-exam visit. */
  marker?: boolean
  /** The practitioner badge's initials, when the block draws one (the
   *  whole-clinic tab). Where it goes, and what gives way to it, is the
   *  ladder's call: see Ladder.badge. */
  badgeText?: string
  /** The stage label as it will print, for sizing the pill. */
  pillText: string
  /** The person switched the stage's pill off (the gear's main marks): no
   *  pill, and its room goes to the name. The border still says the stage. */
  hidePill?: boolean
  /** The patient's name as it will print. The name outranks the label, so
   *  the label gives way to its icon before the name would be cut. */
  nameText?: string
  /** Week view only, where `nameText` is the short "L. Gómez": the name's
   *  two columns (patients.first_name, and last_name with both surnames),
   *  for printing more of it wherever the block has the room. */
  firstName?: string
  lastName?: string
  /** The red-flags icon is drawn after the name (it is never dropped). */
  redFlag?: boolean
  /** The money label as it will print ("Debe 45,00 €"). */
  owesText?: string
  bonoText?: string
  /** The person's order for the optional flags beside the name (the gear's
   *  "Avisos en la cita", utils/calendarView): where only one fits, the one
   *  they put first gets the room. Unlisted flags keep ranks 6, 6½, 6¾. */
  flagOrder?: readonly string[]
  /** The calendar since 6 Dec 2026: every flag a line icon on the name line
   *  -- the stage never as words (only whether a visit is firm, as an icon),
   *  and the money as a 14px euro beside the name rather than an amount on the
   *  detail line. Off (the default) keeps the older layout, which the
   *  ladder's specs still pin. */
  iconsOnly?: boolean
}

export interface Ladder {
  /** One line, vertically centred. */
  compact: boolean
  shortName: boolean
  /** Week view: the fuller name this column has room for on one line, to
   *  print in place of the short one; null where only the short one fits. */
  fullerName: string | null
  /** Week view, where no fuller name fits on one line and the block is tall
   *  enough: the first name, and the surnames on a line of their own. */
  nameLines: [string, string] | null
  /** Three lines in a block only just tall enough for them. */
  tight: boolean
  pill: 'none' | 'icon' | 'label'
  owes: 'none' | 'inline' | 'meta' | 'dot'
  meta: 'none' | 'time' | 'full'
  note: boolean
  forms: boolean
  bono: boolean
  moved: boolean
  noNext: boolean
  birthday: boolean
  marker: boolean
  /** Where the practitioner badge goes: before the name, or leading the
   *  detail line (two-line week blocks). Never dropped for room once asked
   *  for: on the whole-clinic tab it is what the block is read for. On a
   *  narrow block it becomes a stripe of the practitioner's colour down the
   *  left edge ('edge'), the one form of it that takes no room from the name;
   *  under EDGE_TOP_BELOW_PX, across the top ('edge-top'), since even its 3px
   *  down the side cut the two initials of a full week's 20px column. */
  badge: 'none' | 'name' | 'meta' | 'edge' | 'edge-top'
  /** A week block under WEEK_NARROW_BELOW_PX wide. */
  narrow: boolean
  /** Narrow blocks only: the text to print on the name line in place of the
   *  short name -- the first name, or the initials where that does not fit.
   *  Null where the block prints nameLines instead. */
  narrowName: string | null
  /** Tall enough that the detail row may wrap instead of dropping anything. */
  wrap: boolean
  /** Optional flags wanted but left out for room, for the block's "+N". */
  overflow?: number
}

/** Below this a block is a single line. */
export const COMPACT_BELOW_PX = 40
/** A week block with a practitioner badge keeps two lines down to this:
 *  a 30-minute visit at the narrowest week scale (81px an hour) is 38.5px,
 *  and fits the name line (13.2px) over the 14px badge in its 28.5px. One
 *  line would put the badge beside the name, which then lost half its
 *  letters on most of a work week split into rooms. */
export const WEEK_BADGE_TWO_LINES_FROM_PX = 38
/** A week block at least this tall holds a two-line name and the time under
 *  it: three 11px lines with the padding pulled in (Ladder.tight). */
export const WEEK_THREE_LINES_FROM_PX = 44
/** From here the three lines fit at the block's usual spacing. */
export const WEEK_THREE_LINES_ROOMY_FROM_PX = 56
/** At or above this the detail row wraps onto a third line rather than dropping items. */
export const WRAP_FROM_PX = 76
/** Narrower than this, a day block's stage pill shows its icon only. */
export const PILL_LABEL_FROM_PX = 200
/** Narrower than this, a week block is narrow: see the comment at the top. */
export const WEEK_NARROW_BELOW_PX = 56
/** A narrow block at least this tall prints the first name over the surnames. */
export const NARROW_TWO_LINES_FROM_PX = 30
// A narrow block's padding and border: 6px on the left (the 3px bar or
// practitioner stripe plus air, so the name never starts under it), 1px on
// the right and the 1px border each side.
const NARROW_INNER_PAD_PX = 9
/** Narrower than this, a narrow block's practitioner stripe runs across the top. */
export const EDGE_TOP_BELOW_PX = 26

// Rough text widths at the block's 11-11.5px type: good enough to decide what
// fits, which is all this is for -- the template cuts the rest.
const CHAR_PX = 6.2
const textPx = (s: string | undefined, pad = 0) => Math.ceil((s?.length ?? 0) * CHAR_PX) + pad

const NAME_MIN_PX = 56
// The name is bolder and larger (13px semibold) than the detail text.
const NAME_CHAR_PX = 7.4
const META_MIN_PX = 64
const NOTE_PX = 17
// The forms chip (AlertChip, 14px): the clipboard and how many, "2".
const FORMS_PX = 28
// A line icon (FlagIcon, 14px) and a hair of room around it.
const ICON_PX = 16
// Week blocks: 12px names (11px until Dec 2026), 5px padding a side plus the border.
const WEEK_NAME_CHAR_PX = 7.2
const WEEK_INNER_PAD_PX = 12
// The red-flags icon at week size.
const WEEK_ICON_PX = 11
/** A week block's flag icon (CalendarFlagIcon at 12px), and the count the
 *  forms icon carries beside it ("2"). */
const WEEK_FLAG_PX = 12
const WEEK_FORMS_COUNT_PX = 8
const MARKER_PX = 14
const MOVED_PX = 26
// The "no next visit" chip: a 14px square.
const NO_NEXT_PX = 16
// The birthday chip: the same 14px square, a cake.
const BIRTHDAY_PX = 16
const GAP_PX = 6
// A circle for one letter (14px in week view, 18px in day), a pill a letter
// wider for two. 16 splits the difference; the template cuts the rest.
const badgePx = (text: string | undefined) => (text ? 16 + Math.max(0, text.length - 1) * 7 : 0)
// The week detail line: the type square and its gap, then "09:30".
const WEEK_SQUARE_PX = 14
const WEEK_TIME_PX = 31
// Checked in and not yet gone: drawn like a confirmed visit, so week view
// keeps their stage icon.
const IN_CLINIC_STAGES = new Set<AppointmentStage>(['arrived', 'withp', 'checkout'])

/**
 * The surnames cut into the pieces the block may stop between: each word, with
 * any particles glued to the word after them. The block shows the first name
 * and then as many WHOLE pieces as fit ("Martín García", never "Martín Garc"
 * nor "Jordi de la"). It used to be all the surnames or none, so a clinic
 * whose patients carry two long surnames saw a column of bare first names
 * whenever three visits shared a slot (clinic feedback, 7 Dec 2026).
 */
export function surnameFitChunks(lastName: string | null | undefined): string[] {
  const words = (lastName ?? '').trim().split(/\s+/).filter(Boolean)
  const out: string[] = []
  let pending: string[] = []
  for (const w of words) {
    pending.push(w)
    // Particles (SURNAME_PARTICLES, below) belong to the word after them.
    if (SURNAME_PARTICLES.has(w.toLocaleLowerCase('es'))) continue
    out.push(pending.join(' '))
    pending = []
  }
  // Particles with nothing after them stay with what came before.
  if (pending.length) {
    if (out.length) out[out.length - 1] += ` ${pending.join(' ')}`
    else out.push(pending.join(' '))
  }
  return out
}

export function blockLadder(input: LadderInput): Ladder {
  const week = input.density === 'week'
  const compact = input.height < (week && input.badgeText ? WEEK_BADGE_TWO_LINES_FROM_PX : COMPACT_BELOW_PX)
  // Completed needs no label: the muted fill already says so, and a pill on
  // every past visit is the noise this redesign exists to remove.
  const pillHidden = input.stage === 'completed' || !!input.hidePill
  const badgeRoom = input.badgeText ? badgePx(input.badgeText) + GAP_PX : 0

  if (week) {
    // Week view is read for WHO is coming, so the name gets the line. It is
    // printed whole -- first name, then both surnames -- and simply cut where
    // the column ends: no "L. Gómez", no "…" (three dots cost a letter and a
    // half, and "L. Gó…" in a 58px room column said nothing at all). Where it
    // does not fit on one line and the block is tall enough, the first name
    // takes a line and the surnames the next.
    //
    // The stage is the border and fill (dashed, amber, struck, grey). Beside
    // the name: the red flag, the one thing on the block about the patient's
    // safety; the in-clinic stages (arrived, with the practitioner, at
    // checkout), whose looks are otherwise a confirmed visit's and which only
    // ever apply to today's few visits; and the flags -- money, forms, "no
    // next visit", the birthday, the note -- as the same icons the day view
    // draws. They used to be a 3px strip of colour along the bottom edge,
    // which cost the name nothing but which nobody could read without a
    // legend (11 Dec 2026). Which flags show is the calendar's settings'
    // call ("Qué se ve en la cita", applyCalendarAvisos): every one switched
    // on is drawn, and takes its room from the name. The re-exam marker is
    // the hover card's: its pink type already sets the visit apart.
    const narrow = input.width < WEEK_NARROW_BELOW_PX
    const edgeTop = narrow && input.width < EDGE_TOP_BELOW_PX
    const badge: Ladder['badge'] = !input.badgeText ? 'none' : narrow ? (edgeTop ? 'edge-top' : 'edge') : compact ? 'name' : 'meta'
    const pill: Ladder['pill'] = !narrow && !input.hidePill && IN_CLINIC_STAGES.has(input.stage) ? 'icon' : 'none'
    const first = (input.firstName ?? '').trim()
    const last = (input.lastName ?? '').trim()
    const full = first && last ? `${first} ${last}` : first || last || input.nameText || ''
    const flagCount = [input.owes, input.forms, input.noNext, input.birthday, input.note].filter(Boolean).length
    const lineRoom =
      input.width -
      (narrow ? NARROW_INNER_PAD_PX : WEEK_INNER_PAD_PX) -
      (badge === 'name' ? badgeRoom : 0) -
      (pill === 'icon' ? 18 + GAP_PX : 0) -
      (input.redFlag ? WEEK_ICON_PX + 2 : 0) -
      flagCount * (WEEK_FLAG_PX + 2) -
      (input.forms ? WEEK_FORMS_COUNT_PX : 0)
    const fitsOne = Math.ceil(full.length * WEEK_NAME_CHAR_PX) <= lineRoom
    const threeLines = input.height >= WEEK_THREE_LINES_FROM_PX
    // Two name lines need the height, and on the whole-clinic tab a line
    // for the badge under them as well (it is never dropped).
    const twoLinesTall = narrow ? input.height >= NARROW_TWO_LINES_FROM_PX : !compact && (threeLines || !input.badgeText)
    const nameLines: Ladder['nameLines'] = !fitsOne && twoLinesTall && !!first && !!last ? [first, last] : null
    // Two lines: the badge leads the second, and the time keeps its place
    // beside it only where both fit.
    const timeFits = !input.badgeText || input.width - WEEK_INNER_PAD_PX - badgeRoom - WEEK_SQUARE_PX >= WEEK_TIME_PX
    return {
      compact: narrow ? !nameLines : compact,
      shortName: false,
      fullerName: nameLines ? null : full,
      nameLines,
      tight: narrow ? !!nameLines : !!nameLines && threeLines && input.height < WEEK_THREE_LINES_ROOMY_FROM_PX,
      pill,
      owes: input.owes ? 'inline' : 'none',
      meta: narrow || compact || !timeFits || (nameLines && !threeLines) ? 'none' : 'time',
      forms: !!input.forms,
      note: !!input.note,
      bono: false,
      moved: false,
      noNext: input.noNext,
      birthday: !!input.birthday,
      marker: false,
      badge,
      wrap: false,
      narrow,
      narrowName: null,
    }
  }

  const inner = input.width - 20 - badgeRoom // padding + border, and the badge before the name
  // The owes chip (AlertChip): the amount, "30,00 €", and its padding.
  const owesPx = input.owes ? (input.iconsOnly ? ICON_PX : textPx(input.owesText ?? '00,00 €', 12)) : 0
  // Rank 1 before rank 2: the label is shown only if the whole name still
  // fits beside it (and beside the money, on a one-line block). Spanish
  // labels are long -- "Online · sin confirmar" -- and at iPad widths they
  // used to leave "Lucía Fern…".
  const namePx = input.nameText ? Math.ceil(input.nameText.length * NAME_CHAR_PX) : NAME_MIN_PX
  const beside = compact && input.owes ? owesPx + GAP_PX : 0
  const labelFits = inner - Math.max(namePx, NAME_MIN_PX) - beside - GAP_PX >= textPx(input.pillText, 26)
  const pill: Ladder['pill'] = pillHidden ? 'none' : input.iconsOnly ? 'icon' : input.width >= PILL_LABEL_FROM_PX && labelFits ? 'label' : 'icon'
  const pillPx = pill === 'none' ? 0 : pill === 'icon' ? 18 : textPx(input.pillText, 26)

  // Line one: name, [marker], [forms], [no next], [note], pill, and -- on a one-line
  // block -- the money.
  let line1 = inner - Math.max(namePx, NAME_MIN_PX) - (pillPx ? pillPx + GAP_PX : 0)
  if ((compact || input.iconsOnly) && input.owes) line1 -= owesPx + GAP_PX
  const marker = !!input.marker
  if (marker) line1 -= MARKER_PX + GAP_PX
  // Forms, "no next visit" and the birthday in the person's order (6, 6½
  // and 6¾ by default): the one they put first takes the room when only one fits.
  let forms = false
  let noNext = false
  let birthday = false
  const optional: { key: 'forms' | 'noNext' | 'birthday'; want: boolean; px: number }[] = [
    { key: 'forms', want: !!input.forms, px: input.iconsOnly ? ICON_PX + 7 : FORMS_PX },
    { key: 'noNext', want: input.noNext, px: NO_NEXT_PX },
    { key: 'birthday', want: !!input.birthday, px: BIRTHDAY_PX },
  ]
  const rank = (k: string) => {
    const i = input.flagOrder?.indexOf(k) ?? -1
    return i === -1 ? Number.MAX_SAFE_INTEGER : i
  }
  if (input.flagOrder?.length) optional.sort((a, b) => rank(a.key) - rank(b.key))
  let overflow = 0
  for (const f of optional) {
    if (!f.want) continue
    if (line1 < f.px + GAP_PX) {
      overflow++
      continue
    }
    line1 -= f.px + GAP_PX
    if (f.key === 'forms') forms = true
    else if (f.key === 'noNext') noNext = true
    else birthday = true
  }
  const note = input.note && line1 >= NOTE_PX + GAP_PX

  if (compact) {
    return { compact, shortName: false, fullerName: null, nameLines: null, tight: false, pill, owes: input.owes ? 'inline' : 'none', meta: 'none', forms, note, bono: false, moved: false, noNext, birthday, marker, badge: input.badgeText ? 'name' : 'none', wrap: false, narrow: false, narrowName: null, overflow }
  }

  const wrap = input.height >= WRAP_FROM_PX
  // Line two, filled in rank order until it runs out: the money first (rank
  // 3), then enough of the time/type/practitioner text to be worth showing,
  // then the optional chips.
  let line2 = inner + badgeRoom - 14 // the type square and its gap; the badge is line one's only
  if (input.owes && !input.iconsOnly) line2 -= owesPx + GAP_PX
  const meta: Ladder['meta'] = wrap || line2 >= META_MIN_PX ? 'full' : 'none'
  if (meta === 'full') line2 -= META_MIN_PX
  // Strictly in rank order: once one item does not fit, nothing ranked below
  // it is shown either, even if it is narrower. A block showing "moved twice"
  // but not what the visit is would have its priorities upside down.
  let open = meta === 'full'
  const take = (want: boolean, px: number) => {
    if (!want) return false
    if (wrap) return true
    if (!open || line2 < px + GAP_PX) {
      open = false
      return false
    }
    line2 -= px + GAP_PX
    return true
  }
  // The bono chip: the ticket, then "5/10" (or "2 bonos").
  const bono = take(input.bono, textPx(input.bonoText ?? '00/00', 26))
  const moved = take(input.moved > 0, MOVED_PX)

  return { compact, shortName: false, fullerName: null, nameLines: null, tight: false, pill, owes: input.owes ? (input.iconsOnly ? 'inline' : 'meta') : 'none', meta, forms, note, bono, moved, noNext, birthday, marker, badge: input.badgeText ? 'name' : 'none', wrap, narrow: false, narrowName: null, overflow }
}

// "de la Fuente Ruiz" starts with a surname of three words, not one.
const SURNAME_PARTICLES = new Set(['de', 'del', 'la', 'las', 'los', 'da', 'das', 'do', 'dos', 'di', 'van', 'von', 'der', 'den', 'y', 'i'])
/** The first surname of "Gómez Pardo" or "de la Fuente Ruiz", particles kept. */
function firstSurname(last: string): string {
  const words = last.split(/\s+/)
  let end = 0
  while (end < words.length - 1 && SURNAME_PARTICLES.has(words[end]!.toLocaleLowerCase('es'))) end++
  return words.slice(0, end + 1).join(' ')
}

/** "Laura Gómez" -> "L. Gómez", for week view's narrow columns. */
export function shortPatientName(first: string | null | undefined, last: string | null | undefined): string {
  const f = (first ?? '').trim()
  const l = (last ?? '').trim()
  if (!l) return f
  if (!f) return l
  return `${f[0]}. ${firstSurname(l)}`
}

/**
 * A patient's name from most to least complete, for a week block to print
 * the first that fits on its line: "Laura Gómez Pardo", then "Laura Gómez".
 * `last_name` holds both surnames; there is no column for the second.
 */
export function fullerPatientNames(first: string | null | undefined, last: string | null | undefined): string[] {
  const f = (first ?? '').trim()
  const l = (last ?? '').trim()
  if (!f || !l) return []
  return [...new Set([`${f} ${l}`, `${f} ${firstSurname(l)}`])]
}

/**
 * The shortest initials that still tell a clinic's practitioners apart, for
 * the calendar's practitioner badge: "L" when Léa is the only L, "LM" and
 * "LS" when there are two. A badge is 16px, so one letter is the goal; the
 * second letter is only spent where the first would be ambiguous. Two people
 * whose two letters still match keep them, and their colours tell them apart.
 */
export function practitionerBadgeLabels(members: { id: string; full_name: string | null }[]): Map<string, string> {
  const words = (name: string | null) => (name ?? '').trim().split(/\s+/).filter(Boolean)
  const first = (name: string | null) => (words(name)[0]?.[0] ?? '?').toLocaleUpperCase('es')
  const two = (name: string | null) => {
    const w = words(name)
    return w.length > 1 ? `${w[0][0]}${w[w.length - 1][0]}`.toLocaleUpperCase('es') : first(name)
  }
  // Á and A are one letter for this: "Á" beside "A" at 16px is no help.
  const key = (name: string | null) => first(name).normalize('NFD').replace(/\p{M}/gu, '')
  const count = new Map<string, number>()
  for (const m of members) count.set(key(m.full_name), (count.get(key(m.full_name)) ?? 0) + 1)
  return new Map(members.map((m) => [m.id, (count.get(key(m.full_name)) ?? 0) > 1 ? two(m.full_name) : first(m.full_name)]))
}

/** Which note a calendar block flags: the visit's own (appointments.note), the
 *  patient's (patients.sticky_note), both, or none. The block's note icon
 *  stood for the visit's own note alone, while the hover card shows both --
 *  so a desk that wrote the patient's note saw it on hover and no icon on the
 *  block (Horizon, 10 Dec 2026). */
export type CalendarNoteSource = 'appointment' | 'patient' | 'both'
export function calendarNoteSource(appointmentNote: string | null | undefined, patientNote: string | null | undefined): CalendarNoteSource | null {
  const own = !!appointmentNote?.trim()
  const patient = !!patientNote?.trim()
  return own && patient ? 'both' : own ? 'appointment' : patient ? 'patient' : null
}
