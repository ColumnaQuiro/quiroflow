<script setup lang="ts">
// The calendar on paper (canvas XtMqJBHB, 21 Dec 2026): what pages/calendar.vue
// has on screen, laid out for the printer. Sheet A for a day -- one A4
// portrait sheet per practitioner, with the notes -- and sheet E for a week:
// one A4 landscape sheet, a row per practitioner and a line per visit. A week
// «Con notas» (canvas QKpfEtxh, C, 23 Dec 2026) is an A4 landscape sheet per
// practitioner instead, with each visit's notes under it.
//
// Mounted only while printing, teleported to <body>, and on paper it is the
// only thing there: the print rules below hide every other child of <body>,
// the app included, and lift the app's fixed height so a long day runs onto a
// second page instead of being cut at the first. On screen it never shows.
//
// Its colours are literals, not theme tokens, and that is why it lives here
// and not under components/calendar (which check:theme-tokens keeps to
// tokens): paper is white whatever the theme, and the dark palette's tokens
// would print light grey ink on it.
import { formatTime } from '~/utils/billing'
import { formatMoney } from '~/utils/money'
import { uiLocaleTag } from '~/utils/uiLanguage'
import { toDateKey } from '~/utils/localDates'
import { printDaySheets, printLegend, printWeekRows, type PrintPerson, type PrintVisit } from '~/utils/calendarPrint'

const props = defineProps<{
  mode: 'day' | 'week'
  /** The day (one), or the week's days as the grid shows them. */
  days: Date[]
  visits: PrintVisit[]
  people: PrintPerson[]
  /** The clinic, or «Todas las clínicas». */
  clinicLabel: string
  accountName: string
  /** The visits with nobody on them, where that means on duty («Sala abierta»). */
  noOneName?: string
}>()

const t = useT()
const { weekNotes } = useCalendarPrintNotes()
const { preference } = useLang()
const locale = computed(() => uiLocaleTag(preference.value ?? 'es'))
const printedAt = new Date()

function capitalised(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1)
}
const printedLabel = computed(() => {
  const day = printedAt.toLocaleDateString(locale.value, { day: '2-digit', month: '2-digit' })
  const time = formatTime(printedAt)
  return t(`Printed on ${day} at ${time}`, `Impreso el ${day} a las ${time}`)
})
const personName = (p: PrintPerson) => p.name || props.noOneName || t('No practitioner', 'Sin profesional')

// --- Sheet A: the day ---
const dayTitle = computed(() =>
  capitalised(props.days[0]?.toLocaleDateString(locale.value, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) ?? ''),
)
const sheets = computed(() => (props.mode === 'day' ? printDaySheets(props.visits, props.people) : []))

/** Under the name: what helps in the room, in the order it matters there. */
function visitFacts(v: PrintVisit): string {
  const facts: string[] = []
  if (v.bono) {
    facts.push(v.bono.choices > 1 ? t(`${v.bono.choices} bonos`, `${v.bono.choices} bonos`) : `${v.bono.packageName} · ${t(`${v.bono.remaining} left`, `quedan ${v.bono.remaining}`)}`)
  }
  if (v.owesCents > 0) facts.push(t(`Owes ${formatMoney(v.owesCents)}`, `Debe ${formatMoney(v.owesCents)}`))
  if (v.age !== null) facts.push(t(`${v.age} years`, `${v.age} años`))
  if (v.phone) facts.push(v.phone)
  return facts.join(' · ')
}
function typeStyle(color: string | null) {
  return color ? { '--qfp-type': color } : undefined
}

// --- Sheet E: the week ---
const weekTitle = computed(() => {
  const first = props.days[0]
  const last = props.days[props.days.length - 1]
  if (!first || !last) return ''
  const lastLabel = last.toLocaleDateString(locale.value, { day: 'numeric', month: 'long' })
  const firstLabel = first.getMonth() === last.getMonth() ? String(first.getDate()) : first.toLocaleDateString(locale.value, { day: 'numeric', month: 'long' })
  return t(`Week of ${firstLabel} to ${lastLabel}`, `Semana del ${firstLabel} al ${lastLabel}`)
})
const weekDayLabel = (d: Date) => capitalised(d.toLocaleDateString(locale.value, { weekday: 'short', day: 'numeric' }).replace('.', ''))
const rows = computed(() => (props.mode === 'week' ? printWeekRows(props.visits, props.people, props.days) : []))
const weekCount = computed(() => rows.value.reduce((n, r) => n + r.count, 0))
const legend = computed(() => printLegend(props.visits))
</script>

<template>
  <Teleport to="body">
    <div class="qfp-root" data-cy="calendar-print">
      <template v-if="mode === 'day'">
        <section v-for="sheet in sheets" :key="sheet.person.id ?? 'none'" class="qfp-sheet qfp-portrait" data-cy="calendar-print-day">
          <header class="qfp-head">
            <div>
              <h1 class="qfp-title">{{ dayTitle }}</h1>
              <p class="qfp-sub">{{ personName(sheet.person) }} · {{ clinicLabel }} · {{ t(`${sheet.count} appointments`, `${sheet.count} citas`) }}</p>
            </div>
            <div class="qfp-meta">
              <p class="qfp-strong">{{ accountName }}</p>
              <p>{{ printedLabel }}</p>
            </div>
          </header>

          <table class="qfp-day">
            <colgroup><col style="width: 52px" /><col style="width: 30%" /><col style="width: 15%" /><col /><col /></colgroup>
            <thead>
              <tr>
                <th>{{ t('Time', 'Hora') }}</th>
                <th>{{ t('Patient', 'Paciente') }}</th>
                <th>{{ t('Type', 'Tipo') }}</th>
                <th>{{ t('Appointment note', 'Nota de la cita') }}</th>
                <th>{{ t('Patient note', 'Nota del paciente') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!sheet.lines.length">
                <td colspan="5" class="qfp-gap">{{ t('No appointments', 'Sin citas') }}</td>
              </tr>
              <template v-for="(line, i) in sheet.lines" :key="line.kind === 'visit' ? line.visit.id : `gap-${i}`">
                <tr v-if="line.kind === 'gap'">
                  <td colspan="5" class="qfp-gap">{{ t(`No appointments from ${formatTime(line.from)} to ${formatTime(line.to)}`, `Sin citas de ${formatTime(line.from)} a ${formatTime(line.to)}`) }}</td>
                </tr>
                <tr v-else data-cy="calendar-print-visit">
                  <td class="qfp-time">{{ formatTime(line.visit.startsAt) }}</td>
                  <td>
                    <div class="qfp-name">{{ line.visit.patientName }}</div>
                    <div v-if="visitFacts(line.visit)" class="qfp-facts">{{ visitFacts(line.visit) }}</div>
                  </td>
                  <td>
                    <span v-if="line.visit.typeName" class="qfp-type" :class="{ 'qfp-tinted': line.visit.typeColor }" :style="typeStyle(line.visit.typeColor)">{{ line.visit.typeName }}</span>
                  </td>
                  <td :class="line.visit.note ? '' : 'qfp-none'">{{ line.visit.note || '—' }}</td>
                  <td :class="line.visit.patientNote ? '' : 'qfp-none'">{{ line.visit.patientNote || '—' }}</td>
                </tr>
              </template>
            </tbody>
          </table>

          <footer class="qfp-foot">{{ t(`Morning ${sheet.morning} · Afternoon ${sheet.afternoon}`, `Mañana ${sheet.morning} · Tarde ${sheet.afternoon}`) }}</footer>
        </section>
      </template>

      <!-- The week with notes: the day's sheet per practitioner, over the week. -->
      <template v-else-if="weekNotes && rows.length">
        <section v-for="row in rows" :key="row.person.id ?? 'none'" class="qfp-sheet qfp-landscape" data-cy="calendar-print-week-notes">
          <table class="qfp-week qfp-week-notes">
            <thead>
              <!-- In the table's head so a week that runs onto a second page says whose it is there too. -->
              <tr>
                <td :colspan="days.length">
                <header class="qfp-head">
                  <div>
                    <h1 class="qfp-title">{{ personName(row.person) }}</h1>
                    <p class="qfp-sub">{{ weekTitle }} · {{ clinicLabel }} · {{ t(`${row.count} appointments`, `${row.count} citas`) }}</p>
                  </div>
                  <div class="qfp-meta">
                    <p>{{ t('Under each appointment, its note. The patient note is in italics.', 'Debajo de cada cita, su nota. En cursiva, la nota del paciente.') }}</p>
                    <p>{{ accountName }} · {{ printedLabel }}</p>
                    <p v-if="legend.length" class="qfp-legend">
                      <span v-for="l in legend" :key="l.name"><i :style="typeStyle(l.color)" />{{ l.name }}</span>
                    </p>
                  </div>
                </header>
                </td>
              </tr>
              <tr>
                <th v-for="d in days" :key="toDateKey(d)">{{ weekDayLabel(d) }}</th>
              </tr>
              <tr>
                <td :colspan="days.length" class="qfp-air" />
              </tr>
            </thead>
            <tbody>
              <tr>
                <td v-for="d in days" :key="toDateKey(d)">
                  <div v-for="v in row.days[toDateKey(d)]" :key="v.id" class="qfp-visit" data-cy="calendar-print-week-visit">
                    <div class="qfp-line" :class="{ 'qfp-tinted': v.typeColor }" :style="typeStyle(v.typeColor)"><b>{{ formatTime(v.startsAt) }}</b> {{ v.shortName }}</div>
                    <div v-if="v.note || v.patientNote" class="qfp-note">{{ v.note }}<template v-if="v.note && v.patientNote"> · </template><em v-if="v.patientNote">{{ v.patientNote }}</em></div>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </section>
      </template>

      <section v-else class="qfp-sheet qfp-landscape" data-cy="calendar-print-week">
        <header class="qfp-head">
          <div>
            <h1 class="qfp-title">{{ weekTitle }}</h1>
            <p class="qfp-sub">{{ clinicLabel }} · {{ t(`${rows.length} practitioners`, `${rows.length} profesionales`) }} · {{ t(`${weekCount} appointments`, `${weekCount} citas`) }}</p>
          </div>
          <div class="qfp-meta">
            <p>{{ t('One line per appointment: time and patient. The notes are on each practitioner\'s day sheet.', 'Una línea por cita: hora y paciente. Las notas van en la hoja del día de cada profesional.') }}</p>
            <p>{{ accountName }} · {{ printedLabel }}</p>
            <p v-if="legend.length" class="qfp-legend">
              <span v-for="l in legend" :key="l.name"><i :style="typeStyle(l.color)" />{{ l.name }}</span>
            </p>
          </div>
        </header>

        <table class="qfp-week">
          <colgroup><col style="width: 112px" /><col v-for="d in days" :key="toDateKey(d)" /></colgroup>
          <thead>
            <tr>
              <th />
              <th v-for="d in days" :key="toDateKey(d)">{{ weekDayLabel(d) }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="!rows.length">
              <td :colspan="days.length + 1" class="qfp-gap">{{ t('No appointments', 'Sin citas') }}</td>
            </tr>
            <tr v-for="row in rows" :key="row.person.id ?? 'none'" data-cy="calendar-print-week-row">
              <th scope="row">
                <div class="qfp-person">{{ personName(row.person) }}</div>
                <div class="qfp-facts">{{ t(`${row.count} appointments`, `${row.count} citas`) }}</div>
              </th>
              <td v-for="d in days" :key="toDateKey(d)">
                <div
                  v-for="v in row.days[toDateKey(d)]"
                  :key="v.id"
                  class="qfp-line"
                  :class="{ 'qfp-tinted': v.typeColor }"
                  :style="typeStyle(v.typeColor)"
                ><b>{{ formatTime(v.startsAt) }}</b> {{ v.shortName }}</div>
              </td>
            </tr>
          </tbody>
        </table>
      </section>
    </div>
  </Teleport>
</template>

<style>
/* Not scoped: the rules reach <html>, <body> and @page. */
@media screen {
  .qfp-root {
    display: none;
  }
}
@media print {
  html:has(.qfp-root),
  html:has(.qfp-root) body {
    height: auto !important;
    min-height: 0 !important;
    overflow: visible !important;
    background: #fff !important;
  }
  body:has(> .qfp-root) > :not(.qfp-root) {
    display: none !important;
  }
}
@page qfp-portrait {
  size: A4 portrait;
  margin: 12mm;
}
@page qfp-landscape {
  size: A4 landscape;
  margin: 10mm;
}
.qfp-root {
  color: #15171e;
  font-size: 11px;
  line-height: 1.35;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.qfp-portrait {
  page: qfp-portrait;
}
.qfp-landscape {
  page: qfp-landscape;
}
.qfp-sheet + .qfp-sheet {
  break-before: page;
}
.qfp-root p {
  margin: 0;
}
.qfp-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: 24px;
  padding-bottom: 10px;
  border-bottom: 2px solid #15171e;
}
.qfp-title {
  margin: 0;
  font-size: 20px;
  font-weight: 600;
  letter-spacing: -0.01em;
}
.qfp-sub {
  margin-top: 3px !important;
  font-size: 12.5px;
  color: #3b3f4c;
}
.qfp-meta {
  text-align: right;
  color: #5b6070;
}
.qfp-strong {
  font-weight: 600;
  color: #15171e;
}
.qfp-root table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
}
.qfp-root th {
  text-align: left;
  font-weight: 400;
  color: #5b6070;
}
.qfp-day thead th {
  padding: 8px 10px 5px 0;
  border-bottom: 1px solid #15171e;
}
.qfp-day td {
  padding: 6px 10px 6px 0;
  border-bottom: 1px solid #d9dbe1;
  vertical-align: top;
  overflow-wrap: anywhere;
}
.qfp-day tr {
  break-inside: avoid;
}
.qfp-time {
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}
.qfp-name,
.qfp-person {
  font-weight: 600;
}
.qfp-person {
  font-size: 12.5px;
  color: #15171e;
}
.qfp-facts {
  margin-top: 1px;
  font-size: 10.5px;
  color: #5b6070;
}
.qfp-none {
  color: #8a8f9c;
}
.qfp-type {
  display: inline-block;
  padding: 2px 6px;
  border-radius: 4px;
  font-weight: 500;
}
.qfp-tinted {
  background: color-mix(in srgb, var(--qfp-type) 24%, #fff);
}
.qfp-gap {
  padding: 7px 0 !important;
  text-align: center;
  color: #5b6070;
}
.qfp-foot {
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid #15171e;
  color: #5b6070;
}
.qfp-legend span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: 10px;
}
.qfp-legend i {
  display: inline-block;
  width: 9px;
  height: 9px;
  border-radius: 2px;
  background: var(--qfp-type);
}
.qfp-week {
  margin-top: 4px;
  font-size: 10.5px;
}
.qfp-week thead th {
  padding: 6px 6px 5px;
  font-weight: 600;
  font-size: 12px;
  color: #15171e;
  border-bottom: 2px solid #15171e;
}
.qfp-week thead th + th,
.qfp-week td {
  border-left: 1px solid #d9dbe1;
}
.qfp-week tbody th {
  padding: 6px 8px 6px 0;
  vertical-align: top;
}
.qfp-week tbody tr {
  border-bottom: 1px solid #15171e;
}
.qfp-week td {
  padding: 4px 5px;
  vertical-align: top;
}
.qfp-line {
  margin-bottom: 2px;
  padding: 1px 4px;
  border-radius: 3px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  break-inside: avoid;
}
.qfp-week-notes {
  margin-top: 0;
  font-size: 12.5px;
}
.qfp-week-notes thead td {
  padding: 0;
}
.qfp-week-notes .qfp-head {
  font-size: 11px;
}
/* Between the days and the first visit, on every page. */
.qfp-week-notes thead .qfp-air {
  height: 5px;
}
.qfp-week-notes tbody td {
  padding-top: 0;
}
.qfp-week-notes thead th:first-child,
.qfp-week-notes td:first-child {
  border-left: 0;
}
.qfp-visit {
  margin-bottom: 5px;
  break-inside: avoid;
}
/* Two lines at most: the whole note is on the day sheet. */
.qfp-note {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  padding: 0 4px;
  font-size: 12px;
  line-height: 1.3;
  color: #3b3f4c;
  overflow-wrap: anywhere;
}
.qfp-line b {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
</style>
