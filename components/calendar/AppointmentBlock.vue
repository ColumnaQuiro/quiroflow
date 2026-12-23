<script setup lang="ts">
// Relative, not ~/: the app (mobile/) draws its agenda with this block too,
// and there ~ is mobile/.
import { formatMoney } from '../../utils/money'
import { blockLadder, surnameFitChunks, type BlockDensity, type CalendarNoteSource } from '../../utils/appointmentBlock'
import { pendingFormsLabel, type AppointmentStage } from '../../utils/appointmentStage'
import { STAGE_TONE, STAGE_TONE_CLASS } from '../../composables/useAppointmentStage'
import type { VisitBono } from '../../utils/visitPayment'
import type { CalendarColor, CalendarSize } from '../../utils/calendarView'
import { calendarBlockColors } from '../../utils/calendarPalette'

// One appointment on the grid, drawn the way the canvas's BlockAnatomy board
// lays it out:
//
// - Not firm yet (unconfirmed, booked online, wants to move): the visit keeps
//   its type's full colour and a line icon says it -- a clock, or two arrows
//   (FlagIcon), at the end of the name line or in the top corner where there
//   is no room. Where the patient is in the visit (arrived, in session), the
//   bono and its sessions, and whether it was booked online are the hover
//   card's, not the block's (canvas "Ajustes del calendario: versión simple",
//   6 Dec 2026). A no-show keeps its warning sign.
// - Every flag is a line icon in the block's own text colour; nothing on the
//   block is red. The icon's tooltip says what it is.
// - The appointment type's colour is a soft tint behind the visit and a thin
//   bar of the full colour down its left edge, with the text in ink (canvas
//   "Calendario — lujo y simplicidad", variant A "Tinte + barra", chosen 6 Dec
//   2026). It used to fill the block solid with white text: the loudest thing
//   on the screen, and everything on it -- done, pending, to come -- shouted
//   at the same volume.
// - Colour means something is left to do. A processed visit (closed with its
//   charge) settles into grey, keeping a faded bar so an Ajuste still tells
//   from a Primera visita; a past visit NOT processed keeps its full tint. In
//   Intenso it keeps its type's colour, softened, instead of the grey.
//
// What fits is decided by utils/appointmentBlock (blockLadder) from the size
// this block actually renders at, which it measures itself.

/** A care plan's re-exam visit (care_plan_marked_visits). */
export interface VisitMarkerView {
  /** Its number in the plan. */
  visit: number
  label: string
  /** Booked as another type than the plan asks for. */
  mismatch: boolean
  expectedTypeId: string | null
  expectedTypeName: string | null
}

/** Whose visit it is, drawn on the whole-clinic tab only (PractitionerBadge). */
export interface PractitionerBadgeView {
  /** practitionerBadgeLabels: "L", or "LM" where L alone is ambiguous. */
  initials: string
  /** team_members.color; null when the visit has no practitioner. */
  color: string | null
  /** The full name; null when the visit has no practitioner. */
  name: string | null
}

export interface BlockView {
  id: string
  name: string
  shortName: string
  /** patients.first_name and last_name (both surnames), trimmed: week view
   *  prints more of the name from them where a block has the room. Absent,
   *  it keeps the short name. */
  firstName?: string
  lastName?: string
  stage: AppointmentStage
  /** "17:36", for "Llegó 17:36". */
  arrivedAt: string | null
  /** "18:00". */
  timeLabel: string
  typeName: string | null
  /** From appointment_types.color -- data, never a literal. */
  typeColor: string | null
  practitionerName: string | null
  /** The patient's whole unpaid balance, not just this visit's. */
  owesCents: number
  bono: VisitBono | null
  /** The visit carries a note -- its own (appointments.note) or the patient's
   *  (patients.sticky_note), the two the hover card shows: an icon beside the
   *  name, the note itself in the hover card and the visit. */
  hasNote: boolean
  /** Whose note it is, for the icon's label (calendarNoteSource). */
  noteFrom?: CalendarNoteSource
  /** Forms sent to the patient and not completed, where worth saying (pendingFormsFlag); 0 for none. */
  pendingForms: number
  /** patients.red_flags, trimmed; null for none. The text only shows to clinical roles. */
  redFlags?: string | null
  /** patients.tags, as the record keeps them. */
  tags?: string[]
  movedCount: number
  noNext: boolean
  /** The visit falls on the patient's birthday (patients.date_of_birth, by
   *  month and day: utils/birthday isBirthdayOn). A cake beside the name. */
  birthday?: boolean
  marker?: VisitMarkerView | null
  /** Deleted ("Eliminar cita"), shown because "Hide deleted" is off. Drawn
   *  with the cancelled look; this only changes the pill's word. */
  deleted?: boolean
  /** Closed with its charge recorded (isProcessedVisit): struck through. */
  processed?: boolean
  /** Set on the whole-clinic tab only: one practitioner's own tab has no
   *  need to say whose each visit is. */
  practitioner?: PractitionerBadgeView | null
  /** Flags this person switched off (the gear's "Qué se ve en la cita",
   *  applyCalendarAvisos). Only the block obeys it: the data stays, so the
   *  hover card and the visit's panel still say what is owed or flagged. */
  hide?: Partial<Record<'owes' | 'redFlag' | 'pending' | 'resched', boolean>>
}

const props = withDefaults(
  defineProps<{
    view: BlockView
    density: BlockDensity
    /** Rendered height in px -- the grid knows it; width is measured. */
    height: number
    selected?: boolean
    dim?: boolean
    privacy?: boolean
    /** Lead a one-line block with its start time. The calendar's rows mode
     *  stacks visits one per line, off their exact times, so the line says it. */
    leadTime?: boolean
    /** The person's chosen size (utils/calendarView). Compacta draws one line
     *  -- the name, and the red flag -- with every other flag as a stripe of
     *  colour along the bottom edge; Normal and Amplia draw what fits (Amplia
     *  is taller, so more of it does). */
    size?: CalendarSize
    /** The person's chosen colour (utils/calendarView): Suave tints the visit
     *  and draws a bar; Intenso fills it with the type's colour. */
    color?: CalendarColor
    /** Ring the block: the day's "sin procesar" filter is on and this is one. */
    ring?: boolean
  }>(),
  { selected: false, dim: false, privacy: false, leadTime: false, size: 'normal', color: 'soft', ring: false },
)

const t = useT()
const { stageLabel } = useStageLabels()

const root = ref<HTMLElement | null>(null)
// A guess until the first measurement lands: wide enough for the label pill,
// so a day block does not flash its icon-only form on mount.
const width = ref(props.density === 'week' ? 82 : 240)
let observer: ResizeObserver | null = null
onMounted(() => {
  if (!root.value) return
  width.value = root.value.offsetWidth || width.value
  // Border box: the ladder budgets the padding and border itself.
  observer = new ResizeObserver(([entry]) => (width.value = entry.borderBoxSize?.[0]?.inlineSize ?? (entry.target as HTMLElement).offsetWidth))
  observer.observe(root.value)
})
onBeforeUnmount(() => observer?.disconnect())

const pillText = computed(() => (props.view.deleted ? t('Deleted', 'Eliminada') : stageLabel(props.view.stage, props.view.arrivedAt)))
const owesText = computed(() => t(`Owes ${formatMoney(props.view.owesCents)}`, `Debe ${formatMoney(props.view.owesCents)}`))
const formsText = computed(() => pendingFormsLabel(props.view.pendingForms, t))
const noNextText = computed(() => t('No next visit booked', 'Sin próxima cita reservada'))
const birthdayText = computed(() => t('Birthday today', 'Cumpleaños hoy'))
const noteText = computed(() =>
  props.view.noteFrom === 'patient'
    ? t('Patient note', 'Nota del paciente')
    : props.view.noteFrom === 'both'
      ? t('Appointment and patient notes', 'Nota de la cita y del paciente')
      : t('Appointment note', 'Nota de la cita'),
)
// Each icon's tooltip: what it is, with its datum where the block has it.
const redFlagText = computed(() => t('Red flags on the record', 'Bandera roja en la ficha'))

const showOwes = computed(() => props.view.owesCents > 0 && !props.view.hide?.owes)
const showRedFlag = computed(() => !!props.view.redFlags && !props.view.hide?.redFlag)
// Not firm yet: a clock (unconfirmed, booked online or not), or two arrows
// (wants to move). Confirmed visits carry no mark.
type StatusKind = 'pending' | 'resched'
const statusKind = computed<StatusKind | null>(() => {
  const v = props.view
  if (v.deleted) return null
  if ((v.stage === 'pending' || v.stage === 'online') && !v.hide?.pending) return 'pending'
  if (v.stage === 'resched' && !v.hide?.resched) return 'resched'
  return null
})
// A no-show keeps its warning sign where the stage used to be.
const noShowSign = computed(() => props.view.stage === 'noshow' && !props.view.deleted)
// Where the icon goes when the line has no room for it: the top corner, at a
// size the block can carry (9px on a 15-minute visit in a compact week).
const cornerBadge = computed(() => !!statusKind.value && (props.size === 'compact' || ladder.value.pill === 'none'))
const cornerSize = computed(() => (props.height < 18 ? 10 : width.value < 40 ? 10 : 12))

// "09:30" and its gap, at the 11.5px mono the time is set in.
const LEAD_TIME_PX = 40
const ladder = computed(() =>
  blockLadder({
    density: props.density,
    width: width.value - (props.leadTime ? LEAD_TIME_PX : 0),
    height: props.height,
    stage: props.view.stage,
    owes: showOwes.value,
    bono: false,
    note: props.view.hasNote,
    forms: props.view.pendingForms > 0,
    moved: props.view.movedCount,
    noNext: props.view.noNext,
    birthday: !!props.view.birthday,
    // The care plan's re-exam mark is no longer drawn on the block (calendar
    // redesign, 30 Nov): the visit's panel and the new-visit panel still show
    // it, with the "booked as the wrong type" warning and its fix.
    marker: false,
    // The practitioner's initial (PractitionerBadge), on the whole-clinic tab
    // when the person keeps it on: the ladder budgets its room.
    badgeText: props.view.practitioner ? props.view.practitioner.initials || '?' : undefined,
    pillText: pillText.value,
    hidePill: !statusKind.value && !noShowSign.value,
    iconsOnly: true,
    nameText: props.density === 'week' ? props.view.shortName : props.view.name,
    firstName: props.view.firstName,
    lastName: props.view.lastName,
    redFlag: showRedFlag.value,
  }),
)

const week = computed(() => props.density === 'week')
const typeColor = computed(() => props.view.typeColor || 'rgb(var(--color-brand))')
// Every look below reads the type's colour from one variable: the tint, the
// bar, and the faded versions of both on a finished visit and a no-show.
// Done = processed (closed with its charge recorded, isProcessedVisit). A
// visit completed with nothing charged is still the desk's to finish, so it
// keeps the live tint, the same as a past visit never closed.
const done = computed(() => props.view.stage === 'completed' && !!props.view.processed)
// Intenso: a live visit filled with its type's colour, its text white or
// near-black as that colour needs. Only a live one: a no-show and a cancelled
// visit look the same in both, and a processed one is `doneSolid`.
// A visit with no type colour keeps the tint.
const solid = computed(() => {
  if (props.color !== 'solid' || done.value || props.view.stage === 'noshow' || props.view.stage === 'cancelled') return null
  return calendarBlockColors(props.view.typeColor)
})
// Intenso, processed: the type's colour stays, softened, under the struck name.
// Someone who reads the day by colour counts what was done by type -- first
// visits, reports -- and the grey every finished visit settled into left
// nothing to count by (a clinic's request, 22 Dec 2026). Suave keeps the grey.
const doneSolid = computed(() => props.color === 'solid' && done.value && !!calendarBlockColors(props.view.typeColor))
const boxStyle = computed(() => {
  if (props.view.stage === 'cancelled') return {}
  if (solid.value) return { '--appt-type': typeColor.value, background: solid.value.fill, borderColor: solid.value.border, '--appt-on': solid.value.text, '--appt-on-muted': solid.value.textMuted }
  return { '--appt-type': typeColor.value }
})
const boxClass = computed(() => {
  if (props.view.stage === 'cancelled') return 'bg-surface-subtle border border-dashed border-line-control opacity-60'
  if (props.view.stage === 'noshow') return 'appt-block-noshow'
  if (doneSolid.value) return 'appt-block-done-solid'
  if (done.value) return 'appt-block-done'
  if (solid.value) return 'appt-block-solid'
  return 'appt-block-live'
})
// The bar down the left edge, unless that edge already carries the
// practitioner's colour (a block too narrow for their initial).
const showBar = computed(() => props.view.stage !== 'cancelled' && !solid.value && (compactSize.value || (ladder.value.badge !== 'edge' && ladder.value.badge !== 'edge-top')))

// The optional flags, in their fixed order (utils/calendarView CALENDAR_AVISOS).
type NameFlag = 'forms' | 'noNext' | 'birthday'
const FLAG_ORDER: readonly NameFlag[] = ['forms', 'noNext', 'birthday']
const flagFits = (k: NameFlag) => (k === 'forms' && ladder.value.forms) || (k === 'noNext' && ladder.value.noNext) || (k === 'birthday' && ladder.value.birthday)
const flagOrder = computed(() => FLAG_ORDER)
// Beside the name: forms, "no next visit" and the birthday, where the ladder
// found them room (day view counts the ones left out in "+N"; week view draws
// every one the calendar's settings switch on).
const nameFlags = computed(() => flagOrder.value.filter(flagFits))
// Struck through: cancelled, or processed -- closed with its charge recorded --
// the way PracticeHub strikes a processed visit. What is left unstruck on a
// past day is what still needs someone. A no-show is not struck: it keeps its
// type's colour, faded, and a warning sign (.appt-block-noshow, the pill), so
// it reads as a visit of that type that did not happen rather than as one
// more grey block (canvas "Cita no presentada", option B, 6 Dec 2026).
const struck = computed(() => props.view.stage === 'cancelled' || !!props.view.processed)
// A 1px line, a step lighter than the name: it says "done" without crossing
// the name out so hard that a struck day stops being readable (clinic
// feedback, Dec 2026: the 1.5px ink line read as heavy).
const strikeClass = 'line-through decoration-ink-500 decoration-1'

// Whose visit it is, on the whole-clinic tab: their initial in their colour
// (PractitionerBadge), before the name or leading the meta line, as the ladder
// places it; their colour down the edge where the block is too narrow for it.
// An underline under the name was tried (28 Nov) and dropped: it read as a
// text underline rather than as the practitioner. The gear can switch the
// initial off (calendarView.practitionerBadge).
const struckOrDone = computed(() => props.view.stage === 'completed' || props.view.stage === 'noshow' || struck.value)
// The name's colour: muted for a finished visit, a step lighter than ink for a
// no-show (its faded fill would make full ink shout), ink otherwise.
const nameTone = computed(() => (done.value ? 'text-ink-muted' : props.view.stage === 'noshow' ? 'text-ink-500' : 'text-ink-900'))
// The stage pill's colour. A no-show's is the warning amber, not the grey the
// stage carries elsewhere: on the block the sign is what says it did not happen.
const pillToneClass = computed(() => (props.view.stage === 'noshow' ? 'text-warning-accent' : STAGE_TONE_CLASS[STAGE_TONE[props.view.stage]]))

// What follows the time on the meta line. The time is its own span and never
// shrinks: in a narrow week column the whole line used to truncate as one,
// and the time itself came out as "10:…", the one thing the line is for.
const metaRest = computed(() => {
  if (ladder.value.meta === 'time') return ''
  // The initial already says whose visit it is; without it, the name does.
  return [props.view.typeName, props.view.practitioner ? null : props.view.practitionerName].filter(Boolean).join(' · ')
})

// The name, first name first, then as many WHOLE surname words as fit on the
// line after it (surnameFitChunks: "de la Rosa" counts as one), and a first
// name that does not fit is cut where the block ends. Never initials, never
// half a word ("Lucía Fer"): a cut surname reads as a different one, and the
// rest of the name is the hover card's. Done in CSS (.fit-name: each word is a
// flex item, and the first that does not fit wraps, with every word after it,
// onto a line that is clipped away) because only the browser knows the text's
// real width.
// Week and narrow blocks that print the name on two lines keep doing that.
const fitFirst = computed(() => (props.view.firstName ?? '').trim())
const fitLast = computed(() => surnameFitChunks(props.view.lastName))
const fitName = computed(() => !!fitFirst.value && !ladder.value.nameLines && !ladder.value.narrowName)

const compactSize = computed(() => props.size === 'compact')
// Day view, nothing after the name on its line (no red flag, stage, money,
// forms, note): the name runs on to the block's edge, less the few px the
// rounded corner needs, instead of stopping a padding's width short of it.
// Week keeps its own tight padding.
const nameRunsToEdge = computed(() => {
  if (week.value || showRedFlag.value) return false
  if (compactSize.value) return true
  const l = ladder.value
  return l.pill === 'none' && l.owes !== 'inline' && l.owes !== 'dot' && !l.note && !l.marker && nameFlags.value.length === 0
})
// Compacta's stripes, left to right: money, then the flags in their order.
// The stage and the bono are the hover card's now (6 Dec 2026).
const compactStripes = computed(() => {
  const v = props.view
  const out: { key: string; cls: string; title: string }[] = []
  if (showOwes.value) out.push({ key: 'owes', cls: 'bg-danger-text', title: owesText.value })
  for (const k of flagOrder.value) {
    if (k === 'forms' && v.pendingForms > 0) out.push({ key: 'forms', cls: 'bg-warning-text', title: formsText.value })
    if (k === 'noNext' && v.noNext) out.push({ key: 'noNext', cls: 'bg-ink-500', title: noNextText.value })
    if (k === 'birthday' && v.birthday) out.push({ key: 'birthday', cls: 'bg-info-accent', title: birthdayText.value })
  }
  if (v.hasNote) out.push({ key: 'note', cls: 'bg-ink-700', title: noteText.value })
  return out
})

const ariaLabel = computed(() =>
  [
    props.view.name,
    props.view.practitioner ? (props.view.practitioner.name ?? t('No practitioner', 'Sin profesional')) : null,
    props.view.timeLabel,
    props.view.typeName,
    pillText.value,
    props.view.owesCents > 0 ? owesText.value : null,
    props.view.pendingForms > 0 ? formsText.value : null,
    props.view.noNext ? noNextText.value : null,
    props.view.birthday ? birthdayText.value : null,
    props.view.hasNote ? noteText.value : null,
    props.view.redFlags ? t('Red flags on the record', 'Señales rojas en la ficha') : null,
  ]
    .filter(Boolean)
    .join(', '),
)
</script>

<template>
  <div
    ref="root"
    class="relative flex h-full w-full flex-col overflow-hidden text-ink-900 transition-opacity"
    :class="[
      boxClass,
      'rounded-tile',
      compactSize
        ? (week || width < 70 ? 'justify-center pl-[6px] pr-1' : ['justify-center pl-[11px]', nameRunsToEdge ? 'pr-1' : 'pr-2'])
        : ladder.narrow
        // The 3px bar (or practitioner stripe) down the left edge is drawn over
        // the padding, so the name starts past it with a little air: with
        // pl-px it began under the bar and lost its first letter.
        ? ladder.badge === 'edge-top' || width < 26
          ? ['justify-center pl-[4px] pr-0', ladder.badge === 'edge-top' ? 'pt-[2px]' : '']
          : 'justify-center pl-[6px] pr-px'
        : ladder.compact
        ? (week ? 'justify-center py-0.5 pl-[7px] pr-1' : ['justify-center pl-[11px]', nameRunsToEdge ? 'pr-1' : 'pr-2'])
        : week ? (ladder.tight ? 'justify-center gap-px py-px pl-[7px] pr-[5px]' : 'gap-px py-1 pl-[7px] pr-[5px]') : ['gap-[3px] py-1.5 pl-[12px]', nameRunsToEdge ? 'pr-1' : 'pr-[9px]'],
      selected ? 'ring-1 ring-brand ring-offset-2 ring-offset-brand-tint' : '',
      dim ? 'opacity-[.28]' : '',
      ring ? 'ring-2 ring-warning-accent ring-offset-1 ring-offset-surface' : '',
      // Compacta's stripes along the bottom: the name keeps a little air above them.
      compactSize && compactStripes.length ? (height < 20 ? 'pb-[3px]' : 'pb-[4px]') : '',
    ]"
    :style="[boxStyle, cornerBadge ? { paddingRight: `${cornerSize + 4}px` } : {}]"
    :data-stage="view.stage"
    :data-size="size"
    :aria-label="ariaLabel"
  >
    <span v-if="showBar" class="appt-bar pointer-events-none absolute inset-y-0 left-0 w-[3px]" aria-hidden="true" data-cy="appt-block-bar" />
    <!-- Compacta: the name (first name first, the surname only if it all
         fits) and the red flag; everything else is the stripe underneath. -->
    <template v-if="compactSize">
      <div class="flex min-w-0 items-center gap-1">
        <CalendarPractitionerBadge
          v-if="view.practitioner && !week && width >= 70"
          :initials="view.practitioner.initials"
          :color="view.practitioner.color"
          :name="view.practitioner.name"
          ring
          size="sm"
          :class="struckOrDone ? 'opacity-70' : ''"
        />
        <span
          class="min-w-0 shrink font-normal leading-[1.2]"
          :class="[week ? 'text-[12px]' : 'text-[12.5px]', nameTone, struck ? strikeClass : '', privacy ? 'select-none blur-sm' : '']"
          data-cy="appt-block-name"
        >
          <span v-if="fitFirst" class="fit-name"><span class="fit-first">{{ fitFirst }}</span> <span v-for="(w, i) in fitLast" :key="i" class="fit-last">{{ w }}</span></span>
          <span v-else class="block overflow-hidden whitespace-nowrap">{{ view.name }}</span>
        </span>
        <CalendarFlagIcon v-if="showRedFlag" kind="redFlag" :size="12" :label="redFlagText" data-cy="appt-block-red-flags" />
      </div>
      <div v-if="compactStripes.length" class="pointer-events-none absolute inset-x-0 bottom-0 flex" :class="height < 20 ? 'h-[2px]' : 'h-[3px]'" data-cy="appt-block-strip">
        <span v-for="s in compactStripes" :key="s.key" class="flex-1" :class="s.cls" :title="s.title" :data-cy="`appt-block-strip-${s.key}`" />
      </div>
    </template>
    <template v-else>
    <!-- A narrow block's practitioner: their colour down the left edge (or
         along the top), where the initial would have taken the whole name
         line. Dashed grey for a visit nobody is down for, as the initial does. -->
    <span
      v-if="view.practitioner && (ladder.badge === 'edge' || ladder.badge === 'edge-top')"
      class="absolute left-0"
      :class="[
        ladder.badge === 'edge' ? 'inset-y-0 w-[3px]' : 'inset-x-0 top-0 h-[3px]',
        view.practitioner.color ? '' : ladder.badge === 'edge' ? 'border-l border-dashed border-ink-faint3' : 'border-t border-dashed border-ink-faint3',
      ]"
      :style="view.practitioner.color ? { background: `color-mix(in srgb, ${view.practitioner.color} 66%, rgb(var(--color-ink-900)))` } : {}"
      :title="view.practitioner.name ?? t('No practitioner', 'Sin profesional')"
      data-cy="appt-block-edge"
    />
    <div class="flex min-w-0 items-center" :class="ladder.narrow ? 'gap-0' : 'gap-[5px]'">
      <span v-if="leadTime && ladder.compact" class="shrink-0 tabular-nums text-[11.5px] text-ink-muted" data-cy="appt-block-lead-time">{{ view.timeLabel }}</span>
      <CalendarPractitionerBadge
        v-if="ladder.badge === 'name' && view.practitioner"
        :initials="view.practitioner.initials"
        :color="view.practitioner.color"
        :name="view.practitioner.name"
        ring
        :size="week ? 'sm' : 'md'"
        :class="struckOrDone ? 'opacity-70' : ''"
      />
      <span
        class="min-w-0 shrink overflow-hidden whitespace-nowrap font-normal"
        :class="[
          ladder.tight ? 'leading-[1.15]' : 'leading-[1.2]',
          ladder.narrow ? (ladder.badge === 'edge-top' || width < 26 ? 'w-full text-center text-[9.5px] tracking-[-0.03em]' : 'text-[10.5px] tracking-[-0.01em]') : week ? 'text-[12px]' : 'text-[13px]',
          nameTone,
          struck ? strikeClass : '',
          privacy ? 'select-none blur-sm' : '',
        ]"
        data-cy="appt-block-name"
      ><span v-if="fitName" class="fit-name"><span class="fit-first">{{ fitFirst }}</span> <span v-for="(w, i) in fitLast" :key="i" class="fit-last">{{ w }}</span></span><template v-else>{{ ladder.narrowName ?? ladder.nameLines?.[0] ?? ladder.fullerName ?? (ladder.shortName ? view.shortName : view.name) }}</template></span>
      <!-- Before anything else after the name, and never dropped for room:
           it is the one thing on the block about the patient's safety. -->
      <CalendarFlagIcon v-if="showRedFlag" kind="redFlag" :size="week ? 12 : 14" :label="redFlagText" data-cy="appt-block-red-flags" />
      <!-- Forms (a clipboard, with how many), "no next visit" and the birthday;
           the ones with no room are counted, and the hover card names them. -->
      <template v-for="k in nameFlags" :key="k">
        <CalendarFlagIcon v-if="k === 'forms'" kind="forms" :count="view.pendingForms" :size="week ? 12 : 14" :label="formsText" data-cy="appt-block-forms" />
        <CalendarFlagIcon v-else-if="k === 'birthday'" kind="birthday" :size="week ? 12 : 14" :label="birthdayText" data-cy="appt-block-birthday" />
        <CalendarFlagIcon v-else kind="noNext" :size="week ? 12 : 14" :label="noNextText" data-cy="appt-block-no-next" />
      </template>
      <span v-if="!week && ladder.overflow" class="shrink-0 text-[11px] opacity-80" data-cy="appt-block-more">+{{ ladder.overflow }}</span>
      <CalendarFlagIcon v-if="ladder.note" kind="note" :size="week ? 12 : 14" :label="noteText" data-cy="appt-block-note" />
      <span class="grow" />
      <CalendarFlagIcon v-if="ladder.owes === 'inline'" kind="owes" :size="week ? 12 : 14" :label="owesText" data-cy="appt-block-owes" />
      <!-- Not firm yet: a clock or two arrows. A no-show: its warning sign. -->
      <CalendarFlagIcon v-if="statusKind && ladder.pill !== 'none'" :kind="statusKind" :size="week ? 12 : 14" :label="pillText" data-cy="appt-status-badge" :data-kind="statusKind" />
      <span
        v-else-if="noShowSign && ladder.pill !== 'none'"
        class="inline-flex shrink-0 items-center p-[2px] leading-none"
        :class="pillToneClass"
        :title="pillText"
        data-cy="appt-block-stage"
      >
        <CalendarStageIcon :stage="view.stage" />
      </span>
    </div>

    <!-- Week view's narrow columns: the surnames under the first name. They
         start with a space, which a line never draws at its start, so the
         block's text still reads "Lucía Ferrer", not "LucíaFerrer", to search,
         copy and screen readers. In the text, not as a node of its own: a
         separate whitespace node here broke two calendar specs on CI. -->
    <span
      v-if="ladder.nameLines"
      class="min-w-0 self-start truncate text-[12px] font-normal"
      :class="[ladder.tight ? 'leading-[1.15]' : 'leading-[1.2]', nameTone, struck ? strikeClass : '', privacy ? 'select-none blur-sm' : '', 'text-clip', ladder.narrow ? 'font-normal tracking-[-0.01em]' : '']"
      data-cy="appt-block-surname"
    >{{ ' ' + ladder.nameLines[1] }}</span>

    <div v-if="ladder.meta !== 'none' || (ladder.badge === 'meta' && view.practitioner)" class="flex min-w-0 items-center gap-1.5 text-[11.5px] text-ink-muted" :class="[ladder.wrap ? 'flex-wrap' : '', ladder.tight ? 'leading-none' : '']">
      <CalendarPractitionerBadge
        v-if="ladder.badge === 'meta' && view.practitioner"
        :initials="view.practitioner.initials"
        :color="view.practitioner.color"
        :name="view.practitioner.name"
        ring
        :class="struckOrDone ? 'opacity-70' : ''"
      />
      <span v-if="ladder.meta !== 'none'" class="shrink-0 whitespace-nowrap tabular-nums" data-cy="appt-block-time">{{ view.timeLabel }}</span>
      <span v-if="ladder.meta !== 'none' && metaRest" class="-ml-1 min-w-0 shrink truncate">{{ `· ${metaRest}` }}</span>
      <span class="grow" />
      <span v-if="ladder.moved" class="inline-flex shrink-0 items-center gap-0.5" :title="t('Moved before', 'Movida antes')" data-cy="appt-block-moved">
        <CalendarBlockIcon kind="moved" />{{ view.movedCount }}
      </span>
    </div>

    <span
      v-if="ladder.owes === 'dot'"
      class="absolute flex items-center justify-center rounded-full bg-danger-text font-semibold text-danger-on"
      :class="ladder.narrow ? 'bottom-px right-px h-[10px] w-[10px] text-[8px]' : 'bottom-[3px] right-[3px] h-[13px] w-[13px] text-[11px]'"
      :title="owesText"
      data-cy="appt-block-owes"
    >{{ currencySymbol() }}</span>

    </template>

    <!-- No room for the icon on the line (Compacta, narrow columns): a small one in the corner. -->
    <span v-if="cornerBadge && statusKind" class="absolute right-[3px] top-[3px] flex" data-cy="appt-block-status-corner">
      <CalendarFlagIcon :kind="statusKind" :size="cornerSize" :label="pillText" data-cy="appt-status-badge" :data-kind="statusKind" />
    </span>

    <div v-if="selected && !week" class="absolute bottom-0.5 left-1/2 h-1 w-7 -translate-x-1/2 rounded-sm bg-brand" aria-hidden="true" />
  </div>
</template>

<style scoped>
/* The name, first name first (fitName above): first name and surname are two
   flex items on a one-line box. A surname that does not fit whole wraps onto a
   second line, and the box clips that line away; a first name that does not
   fit shrinks and is cut where the block ends, with no "…": the dots cost a
   letter and a half, and on a phone's day column split into lanes "Vale…"
   said less than "Valent". The same in day and week view. */
.fit-name {
  display: flex;
  flex-wrap: wrap;
  column-gap: 0.28em;
  height: 1.2em;
  line-height: 1.2;
  overflow: hidden;
  min-width: 0;
}
.fit-first {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: clip;
  white-space: nowrap;
}
.fit-last {
  flex: none;
  white-space: nowrap;
}

/* Live: a soft tint of the type's colour, no border of its own (a transparent
   one keeps the box the size the ladder budgets for). Stronger in dark, where
   the same share of colour into a near-black surface barely shows. */
.appt-block-live {
  background: color-mix(in srgb, var(--appt-type) 14%, rgb(var(--color-surface)));
  border: 1px solid transparent;
}
[data-theme='dark'] .appt-block-live {
  background: color-mix(in srgb, var(--appt-type) 24%, rgb(var(--color-surface)));
}
/* Intenso: the type's colour fills the visit (background and border set inline
   from calendarBlockColors), and its text, icons and the muted meta line follow
   the fill rather than the ink tokens. */
.appt-block-solid {
  border: 1px solid transparent;
  color: rgb(var(--appt-on));
}
.appt-block-solid :is(.text-ink-900, .text-ink-800, .text-ink-700, [data-cy='appt-block-name'], [data-cy='appt-block-surname']) {
  color: rgb(var(--appt-on));
}
.appt-block-solid :is(.text-ink-muted, .text-ink-500, [data-cy='appt-block-lead-time']) {
  color: rgb(var(--appt-on-muted));
}
/* The bar: the type's colour, a touch deeper so a very pale pick still shows. */
.appt-bar {
  background: color-mix(in srgb, var(--appt-type) 88%, rgb(var(--color-ink-900)));
}

/* Done (processed): grey, with only a breath of the type in it, and the bar
   faded -- so a morning of finished visits settles back without becoming one
   grey slab where an Ajuste no longer tells from a Primera visita. */
.appt-block-done {
  background: color-mix(in srgb, var(--appt-type) 4%, rgb(var(--color-surface-subtle)));
  border: 1px solid transparent;
}
/* Done, in Intenso: the type's colour at under half strength, so it still tells
   the type and still reads as finished beside a live visit's full fill. The
   text goes back to ink: the muted grey does not read on it. Less colour in
   dark, where the text is the light one (every palette colour keeps 4.5:1). */
.appt-block-done-solid {
  background: color-mix(in srgb, var(--appt-type) 45%, rgb(var(--color-surface)));
  border: 1px solid transparent;
}
[data-theme='dark'] .appt-block-done-solid {
  background: color-mix(in srgb, var(--appt-type) 35%, rgb(var(--color-surface)));
}
.appt-block-done-solid :is(.text-ink-muted, .text-ink-500, [data-cy='appt-block-lead-time']) {
  color: rgb(var(--color-ink-800));
}
.appt-block-done-solid .line-through {
  text-decoration-color: currentcolor;
}
.appt-block-done .appt-bar,
.appt-block-noshow .appt-bar {
  background: color-mix(in srgb, var(--appt-type) 40%, rgb(var(--color-line-control)));
}

/* A no-show keeps its slot and a faint tint of its type, so the day still says
   what kind of visit it was; the amber warning sign says it did not happen
   (canvas "Cita no presentada", option B, 6 Dec 2026). Red is money only. */
.appt-block-noshow {
  background: color-mix(in srgb, var(--appt-type) 7%, rgb(var(--color-surface)));
  border: 1px solid transparent;
}
</style>
