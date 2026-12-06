<script setup lang="ts">
// Relative, not ~/: the app (mobile/) draws its agenda with this block too,
// and there ~ is mobile/.
import { formatEur } from '../../utils/billing'
import { blockLadder, type BlockDensity } from '../../utils/appointmentBlock'
import { pendingFormsLabel, type AppointmentStage } from '../../utils/appointmentStage'
import { STAGE_TONE, STAGE_TONE_CLASS } from '../../composables/useAppointmentStage'
import type { VisitBono } from '../../utils/visitPayment'
import { calendarBlockColors } from '../../utils/calendarPalette'
import type { CalendarAviso, CalendarMark, CalendarSize } from '../../utils/calendarView'
import type { StatusBadgeKind } from './StatusBadge.vue'

// One appointment on the grid, drawn the way the canvas's BlockAnatomy board
// lays it out:
//
// - Not firm yet (unconfirmed, booked online, wants to move): by default the
//   visit keeps its type's full colour and a badge says it (StatusBadge, in
//   the pill's place, or in the top corner where there is no room). The
//   person can ask for the old look in the gear (view.statusLook 'dashed'):
//   white with a dashed border, amber for "wants to move".
// - The PILL says where the patient is in the visit.
// - RED means money, and nothing else.
// - The appointment type's colour fills a live visit as chosen, never a bar;
//   the text on it turns white or near-black (calendarBlockColors). Unfirm,
//   done and struck visits keep their own looks, with the colour as an edge
//   or a faint tint.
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
  /** The patient has a sticky clinical note. */
  hasNote: boolean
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
  /** The person's order for the optional flags (the gear's "Avisos en la
   *  cita", applyCalendarAvisos): first first, beside the name and in the
   *  stripes. Absent: forms, no next visit, bono ending. */
  flagOrder?: readonly CalendarAviso[]
  /** "Bono por terminar" switched off: a bono on its last session is drawn
   *  like any other bono, with no warning colour and no stripe of its own. */
  quietLowBono?: boolean
  /** Main marks this person switched off (the gear's "Avisos en la cita",
   *  applyCalendarAvisos). Only the block obeys it: the data stays, so the
   *  hover card and the visit's panel still say what is owed or flagged. */
  hide?: Partial<Record<CalendarMark, boolean>>
  /** How a visit not firm yet is drawn (utils/calendarView statusLook). Absent: the badge. */
  statusLook?: 'icon' | 'dashed'
  /** With the badge, no check on confirmed visits (the gear's "show the check" off). */
  hideConfirmed?: boolean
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
    /** Ring the block: the day's "sin procesar" filter is on and this is one. */
    ring?: boolean
  }>(),
  { selected: false, dim: false, privacy: false, leadTime: false, size: 'normal', ring: false },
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
const owesText = computed(() => t(`Owes ${formatEur(props.view.owesCents)}`, `Debe ${formatEur(props.view.owesCents)}`))
const formsText = computed(() => pendingFormsLabel(props.view.pendingForms, t))
const noNextText = computed(() => t('No next visit booked', 'Sin próxima cita reservada'))
const birthdayText = computed(() => t('Birthday today', 'Cumpleaños hoy'))
// Two or more live bonos (their own and a family one shared with them): the
// checkout asks which pays, so the block names none of them either.
const severalBonos = computed(() => (props.view.bono?.choices ?? 0) > 1)
const bonoText = computed(() => {
  const bono = props.view.bono
  if (!bono) return ''
  return severalBonos.value ? t(`${bono.choices} bonos`, `${bono.choices} bonos`) : `Bono ${bono.remaining}/${bono.total}`
})
// What the alert chips print (AlertChip): the datum alone, since the chip's
// colour and shape already say "owes" and "bono". The words stay in the title
// and the aria label.
const owesChipText = computed(() => formatEur(props.view.owesCents))
const bonoChipText = computed(() => {
  const bono = props.view.bono
  if (!bono) return ''
  return severalBonos.value ? bonoText.value : `${bono.remaining}/${bono.total}`
})

// The main marks, less the ones this person switched off (view.hide). A
// bono on its last session still shows with "Bono" off while "Bono ending"
// is on: off-but-warn-me-when-it-ends is what that pair of switches says.
const showOwes = computed(() => props.view.owesCents > 0 && !props.view.hide?.owes)
const showRedFlag = computed(() => !!props.view.redFlags && !props.view.hide?.redFlag)
const showStage = computed(() => !props.view.hide?.stage)
// The badge in place of the dashed border. It stays with "Estado" switched
// off for a visit not firm yet, as the border it replaces did; the check on a
// confirmed one goes with the rest of the stage.
const dashedLook = computed(() => props.view.statusLook === 'dashed')
// Where the badge goes when the line has no pill for it: the top corner, at a
// size the block can carry (9px on a 15-minute visit in a compact week).
const cornerBadge = computed(() => !!statusKind.value && (props.size === 'compact' || ladder.value.pill === 'none'))
const cornerSize = computed(() => (props.height < 18 ? 9 : width.value < 40 ? 10 : 12))
const statusKind = computed<StatusBadgeKind | null>(() => {
  const v = props.view
  if (dashedLook.value || v.deleted) return null
  if (v.stage === 'pending' || v.stage === 'online' || v.stage === 'resched') return v.stage
  if (v.stage === 'confirmed' && showStage.value && !v.hideConfirmed) return 'confirmed'
  return null
})
const lowBono = computed(() => !!props.view.bono && !severalBonos.value && props.view.bono.remaining <= 1 && !props.view.quietLowBono)
const showBono = computed(() => !!props.view.bono && (!props.view.hide?.bono || lowBono.value))

// "09:30" and its gap, at the 11.5px mono the time is set in.
const LEAD_TIME_PX = 40
const ladder = computed(() =>
  blockLadder({
    density: props.density,
    width: width.value - (props.leadTime ? LEAD_TIME_PX : 0),
    height: props.height,
    stage: props.view.stage,
    owes: showOwes.value,
    bono: showBono.value,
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
    hidePill: statusKind.value ? false : !showStage.value || (!dashedLook.value && props.view.stage === 'confirmed' && !!props.view.hideConfirmed),
    nameText: props.density === 'week' ? props.view.shortName : props.view.name,
    firstName: props.view.firstName,
    lastName: props.view.lastName,
    redFlag: showRedFlag.value,
    owesText: owesChipText.value,
    bonoText: bonoChipText.value,
    flagOrder: props.view.flagOrder,
  }),
)

const week = computed(() => props.density === 'week')
const typeColor = computed(() => props.view.typeColor || 'rgb(var(--color-brand))')
const mix = (pct: number) => `color-mix(in srgb, ${typeColor.value} ${pct}%, rgb(var(--color-surface)))`
// A live visit is painted in its type's colour exactly as the clinic chose it
// (Settings > Appointment types): a deeper pick is a deeper block, a softer
// pick a softer one, and the text turns white or near-black to stay readable.
// The calendar does not tone it down; how loud it is is the clinic's call.
const solid = computed(() => calendarBlockColors(props.view.typeColor))
// A finished visit keeps its type's colour, greyed and a shade deeper than
// a live one (the .appt-block-done rule below). Dropping the colour entirely
// made a morning of done visits one grey slab, with no telling an Ajuste
// from a Primera visita.

// Fill and border per stage. Only the type-tinted ones need inline style; the
// rest are tokens.
const boxStyle = computed(() => {
  switch (props.view.stage) {
    case 'pending':
    case 'online':
      if (dashedLook.value) return { background: 'rgb(var(--color-surface))', border: `1.5px dashed ${solid.value?.fill ?? mix(80)}` }
      return liveStyle()
    case 'completed':
      return { '--appt-type': typeColor.value }
    case 'resched':
      return dashedLook.value ? {} : liveStyle()
    case 'noshow':
      return { '--appt-type': typeColor.value }
    case 'cancelled':
      return {}
    default:
      return liveStyle()
  }
})
// A live visit in its type's colour: confirmed and on, and -- in the badge
// look -- the ones not firm yet too.
function liveStyle(): Record<string, string> {
  if (solid.value) {
    return { background: solid.value.fill, border: `1px solid ${solid.value.border}`, '--appt-on': solid.value.text, '--appt-on-muted': solid.value.textMuted }
  }
  return { background: mix(16), border: `1px solid ${mix(50)}` }
}
const isSolid = computed(() => !!solid.value && !['completed', 'noshow', 'cancelled', ...(dashedLook.value ? ['pending', 'online', 'resched'] : [])].includes(props.view.stage))
const boxClass = computed(() => {
  switch (props.view.stage) {
    case 'completed':
      return 'appt-block-done'
    case 'resched':
      return dashedLook.value ? 'bg-warning-bg border-[1.5px] border-dashed border-warning-accent' : ''
    case 'noshow':
      return 'appt-block-noshow'
    case 'cancelled':
      return 'bg-surface-subtle border border-dashed border-line-control opacity-60'
    default:
      return ''
  }
})

// The optional flags in the person's order (utils/calendarView).
const DEFAULT_FLAG_ORDER: readonly CalendarAviso[] = ['forms', 'noNext', 'bonoEnding', 'birthday']
type NameFlag = 'forms' | 'noNext' | 'birthday'
const flagFits = (k: CalendarAviso): k is NameFlag => (k === 'forms' && ladder.value.forms) || (k === 'noNext' && ladder.value.noNext) || (k === 'birthday' && ladder.value.birthday)
const flagOrder = computed<readonly CalendarAviso[]>(() => props.view.flagOrder ?? DEFAULT_FLAG_ORDER)
// Beside the name (day view): forms, "no next visit" and the birthday, where
// the ladder found them room. The bono's own pill says it is ending, by its colour.
const nameFlags = computed(() => (week.value ? [] : flagOrder.value.filter(flagFits)))
// Week view's bottom strip, after the money.
const weekStripFlags = computed(() => flagOrder.value.filter(flagFits))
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
const nameTone = computed(() => (props.view.stage === 'completed' ? 'text-ink-muted' : props.view.stage === 'noshow' ? 'text-ink-500' : 'text-ink-900'))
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

// The name, first name first: the surname is added only when the whole of it
// fits on the line after the first name, and a first name that does not fit
// is cut where the block ends. Never initials, never half a surname ("Lucía
// Fer"): which Lucía is answered by the hover card, and a cut surname reads as
// a different one. Done in CSS (.fit-name: the surname wraps onto a line that
// is clipped away) because only the browser knows the text's real width.
// Week and narrow blocks that print the name on two lines keep doing that.
const fitFirst = computed(() => (props.view.firstName ?? '').trim())
const fitLast = computed(() => (props.view.lastName ?? '').trim())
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
// Compacta's stripes, left to right in the order they matter: where the
// patient is (only the in-clinic stages: the rest are the block's own look),
// money, the bono, then the person's own flags in the order they chose.
const compactStripes = computed(() => {
  const v = props.view
  const out: { key: string; cls: string; title: string }[] = []
  if (showStage.value && (v.stage === 'arrived' || v.stage === 'withp' || v.stage === 'checkout')) out.push({ key: 'stage', cls: STAGE_TONE_CLASS[STAGE_TONE[v.stage]], title: pillText.value })
  if (showOwes.value) out.push({ key: 'owes', cls: 'bg-danger-text', title: owesText.value })
  if (v.bono && !v.hide?.bono) out.push({ key: 'bono', cls: 'bg-brand', title: bonoText.value })
  for (const k of flagOrder.value) {
    if (k === 'forms' && v.pendingForms > 0) out.push({ key: 'forms', cls: 'bg-warning-text', title: formsText.value })
    if (k === 'noNext' && v.noNext) out.push({ key: 'noNext', cls: 'bg-ink-500', title: noNextText.value })
    if (k === 'bonoEnding' && lowBono.value) out.push({ key: 'bonoEnding', cls: 'bg-warning-accent', title: bonoText.value })
    if (k === 'birthday' && v.birthday) out.push({ key: 'birthday', cls: 'bg-info-accent', title: birthdayText.value })
  }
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
      isSolid ? 'appt-solid' : '',
      'rounded-tile',
      compactSize
        ? (week || width < 70 ? 'justify-center px-1' : ['justify-center pl-2', nameRunsToEdge ? 'pr-1' : 'pr-2'])
        : ladder.narrow
        ? ladder.badge === 'edge-top' || width < 26
          ? ['justify-center px-0', ladder.badge === 'edge-top' ? 'pt-[2px]' : '']
          : ['justify-center pr-px', ladder.badge === 'edge' ? 'pl-[4px]' : 'pl-px']
        : ladder.compact
        ? (week ? 'justify-center px-1 py-0.5' : ['justify-center pl-2', nameRunsToEdge ? 'pr-1' : 'pr-2'])
        : week ? (ladder.tight ? 'justify-center gap-px px-[5px] py-px' : 'gap-px px-[5px] py-1') : ['gap-[3px] py-1.5 pl-[9px]', nameRunsToEdge ? 'pr-1' : 'pr-[9px]'],
      selected ? 'ring-1 ring-brand ring-offset-2 ring-offset-brand-tint' : '',
      dim ? 'opacity-[.28]' : '',
      ring ? 'ring-2 ring-warning-accent ring-offset-1 ring-offset-surface' : '',
    ]"
    :style="[boxStyle, cornerBadge ? { paddingRight: `${cornerSize + 4}px` } : {}]"
    :data-stage="view.stage"
    :data-size="size"
    :aria-label="ariaLabel"
  >
    <!-- Compacta: the name (first name first, the surname only if it all
         fits) and the red flag; everything else is the stripe underneath. -->
    <template v-if="compactSize">
      <div class="flex min-w-0 items-center gap-1">
        <CalendarPractitionerBadge
          v-if="view.practitioner && !week && width >= 70"
          :initials="view.practitioner.initials"
          :color="view.practitioner.color"
          :name="view.practitioner.name"
          size="sm"
          :class="struckOrDone ? 'opacity-70' : ''"
        />
        <span
          class="min-w-0 shrink font-normal leading-[1.2]"
          :class="[week ? 'text-[12px]' : 'text-[12.5px]', nameTone, struck ? strikeClass : '', privacy ? 'select-none blur-sm' : '']"
          data-cy="appt-block-name"
        >
          <span v-if="fitFirst" class="fit-name"><span class="fit-first">{{ fitFirst }}</span> <span v-if="fitLast" class="fit-last">{{ fitLast }}</span></span>
          <span v-else class="block overflow-hidden whitespace-nowrap">{{ view.name }}</span>
        </span>
        <CalendarAlertChip v-if="showRedFlag" kind="redFlag" :size="12" :label="t('Red flags on the record', 'Señales rojas en la ficha')" data-cy="appt-block-red-flags" />
      </div>
      <div v-if="compactStripes.length" class="pointer-events-none absolute inset-x-0 bottom-0 flex h-[3px]" data-cy="appt-block-strip">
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
      ><span v-if="fitName" class="fit-name"><span class="fit-first">{{ fitFirst }}</span> <span v-if="fitLast" class="fit-last">{{ fitLast }}</span></span><template v-else>{{ ladder.narrowName ?? ladder.nameLines?.[0] ?? ladder.fullerName ?? (ladder.shortName ? view.shortName : view.name) }}</template></span>
      <!-- Before anything else after the name, and never dropped for room:
           it is the one thing on the block about the patient's safety. -->
      <CalendarAlertChip v-if="showRedFlag" kind="redFlag" :size="week ? 12 : 14" :label="t('Red flags on the record', 'Señales rojas en la ficha')" data-cy="appt-block-red-flags" />
      <!-- Forms (a clipboard, with how many) and "no next visit", in the person's order. -->
      <template v-for="k in nameFlags" :key="k">
        <CalendarAlertChip v-if="k === 'forms'" kind="forms" :text="String(view.pendingForms)" :size="14" :label="formsText" data-cy="appt-block-forms" />
        <CalendarAlertChip v-else-if="k === 'birthday'" kind="birthday" :size="14" :label="birthdayText" data-cy="appt-block-birthday" />
        <CalendarAlertChip v-else kind="noNext" :size="14" :label="noNextText" data-cy="appt-block-no-next" />
      </template>
      <span v-if="ladder.note" class="inline-flex shrink-0 text-warning-accent" :title="t('Clinical note', 'Nota clínica')" data-cy="appt-block-note">
        <CalendarBlockIcon kind="note" />
      </span>
      <span class="grow" />
      <!-- Not firm yet, or confirmed: the badge, with its words where they fit. -->
      <CalendarStatusBadge v-if="statusKind && ladder.pill !== 'none'" :kind="statusKind" :size="week ? 14 : 16" :label="ladder.pill === 'label' ? pillText : null" :title="pillText" />
      <span
        v-else-if="ladder.pill !== 'none'"
        class="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full font-normal leading-none"
        :class="[pillToneClass, week ? 'text-[11px]' : 'text-[11px]', ladder.pill === 'label' ? 'px-[7px] py-[3px]' : 'p-[2px]']"
        :title="pillText"
        data-cy="appt-block-stage"
      >
        <CalendarStageIcon :stage="view.stage" />
        <span v-if="ladder.pill === 'label'">{{ pillText }}</span>
      </span>
      <CalendarAlertChip v-if="ladder.owes === 'inline'" kind="owes" :text="owesChipText" :size="16" :label="owesText" data-cy="appt-block-owes" />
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

    <div v-if="ladder.meta !== 'none' || ladder.owes === 'meta' || (ladder.badge === 'meta' && view.practitioner)" class="flex min-w-0 items-center gap-1.5 text-[11.5px] text-ink-muted" :class="[ladder.wrap ? 'flex-wrap' : '', ladder.tight ? 'leading-none' : '']">
      <CalendarPractitionerBadge
        v-if="ladder.badge === 'meta' && view.practitioner"
        :initials="view.practitioner.initials"
        :color="view.practitioner.color"
        :name="view.practitioner.name"
        :class="struckOrDone ? 'opacity-70' : ''"
      />
      <span v-if="ladder.meta !== 'none'" class="shrink-0 whitespace-nowrap tabular-nums" data-cy="appt-block-time">{{ view.timeLabel }}</span>
      <span v-if="ladder.meta !== 'none' && metaRest" class="-ml-1 min-w-0 shrink truncate">{{ `· ${metaRest}` }}</span>
      <span class="grow" />
      <span v-if="ladder.moved" class="inline-flex shrink-0 items-center gap-0.5" :title="t('Moved before', 'Movida antes')" data-cy="appt-block-moved">
        <CalendarBlockIcon kind="moved" />{{ view.movedCount }}
      </span>
      <CalendarAlertChip v-if="ladder.bono" :kind="lowBono ? 'bonoEnding' : 'bono'" :text="bonoChipText" :size="16" :label="bonoText" data-cy="appt-block-bono" />
      <CalendarAlertChip v-if="ladder.owes === 'meta'" kind="owes" :text="owesChipText" :size="16" :label="owesText" data-cy="appt-block-owes" />
    </div>

    <span
      v-if="ladder.owes === 'dot'"
      class="absolute flex items-center justify-center rounded-full bg-danger-text font-semibold text-danger-on"
      :class="ladder.narrow ? 'bottom-px right-px h-[10px] w-[10px] text-[8px]' : 'bottom-[3px] right-[3px] h-[13px] w-[13px] text-[11px]'"
      :title="owesText"
      data-cy="appt-block-owes"
    >€</span>

    <!-- Week view's flags, a strip of colour along the bottom edge: they
         cost the name nothing. The hover card names them. -->
    <div v-if="week && ladder.strip" class="pointer-events-none absolute inset-x-0 bottom-0 flex h-[3px]" data-cy="appt-block-strip">
      <span v-if="ladder.owes === 'strip'" class="flex-1 bg-danger-text" :title="owesText" data-cy="appt-block-owes" />
      <template v-for="k in weekStripFlags" :key="k">
        <span v-if="k === 'forms'" class="flex-1 bg-warning-accent" :title="formsText" data-cy="appt-block-forms" />
        <span v-else-if="k === 'birthday'" class="flex-1 bg-info-accent" :title="birthdayText" data-cy="appt-block-birthday" />
        <span v-else class="flex-1 bg-ink-500" :title="noNextText" data-cy="appt-block-no-next" />
      </template>
    </div>

    </template>

    <!-- No room for the badge on the line (Compacta, narrow columns): a small one in the corner. -->
    <span v-if="cornerBadge && statusKind" class="pointer-events-none absolute right-[2px] top-[2px] flex" data-cy="appt-block-status-corner">
      <CalendarStatusBadge :kind="statusKind" :size="cornerSize" :title="pillText" />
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

/* Done: the type's hue at less strength than a live visit (16% into the
   surface), mixed into a base a step DEEPER than the surface -- the chip grey
   in light, the page background in dark, where the chip grey is lighter than
   the surface and would lift the block instead of settling it. */
.appt-block-done {
  --appt-done-base: var(--color-chip-bg);
  background: color-mix(in srgb, var(--appt-type) 10%, rgb(var(--appt-done-base)));
  border: 1px solid color-mix(in srgb, var(--appt-type) 22%, rgb(var(--color-line-control)));
}
[data-theme='dark'] .appt-block-done {
  --appt-done-base: var(--color-surface-page);
}

/* Live and filled with the type's colour: the block's own text follows the
   fill (--appt-on, set from calendarBlockColors). The alerts are chips with
   their own fill (AlertChip), so they keep their meaning on any colour; the
   one marker still drawn bare, the note, sits on a surface chip. */
.appt-solid {
  color: rgb(var(--appt-on));
}
.appt-solid [data-cy='appt-block-name'],
.appt-solid [data-cy='appt-block-surname'] {
  color: rgb(var(--appt-on));
}
.appt-solid [data-cy='appt-block-lead-time'],
.appt-solid .text-ink-muted {
  color: rgb(var(--appt-on-muted));
}
.appt-solid [data-cy='appt-block-note'] {
  background: rgb(var(--color-surface));
  border-radius: 9999px;
  padding: 1px;
}
/* "Confirmada" is muted text with no chip of its own. */
.appt-solid [data-cy='appt-block-stage']:not([class*='bg-']) {
  background: rgb(var(--color-surface));
  color: rgb(var(--color-ink-700));
}

/* A no-show keeps its slot and its type's colour, faded into the surface, so
   the day still says what kind of visit it was; the amber warning sign in its
   pill says it did not happen. PracticeHub fades the block too, but in red,
   and red here is money only. Mixed into the surface rather than the chip
   grey that .appt-block-done uses, so it sits lighter than a finished visit. */
.appt-block-noshow {
  background: color-mix(in srgb, var(--appt-type) 13%, rgb(var(--color-surface)));
  border: 1px solid color-mix(in srgb, var(--appt-type) 38%, rgb(var(--color-surface)));
}
</style>
