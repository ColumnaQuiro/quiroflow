<script setup lang="ts">
import type { NoShowRisk } from '../../utils/noShowRisk'
import { myDayHourGroups, myDayOpenHour } from '../../utils/myDayBoard'
import { uiLocaleTag } from '../../utils/uiLanguage'
import type { MyDayRowVisit } from './MyDayRow.vue'

// The day's list under the "Ahora" card (or, on any other day, the whole of
// it): what was already dealt with folded into one line, a thin line at the
// time it is now, then what is left.
//
// A day with more than four visits in some hour reads as a wall, so it folds
// by hour instead: the current hour open, one 44px line per visit; the later
// hours one line each ("11:00 – 12:00 · 9 citas · Hugo, Sara, …"), opened on
// a click.
type Visit = MyDayRowVisit & { patient_id: string }

const props = withDefaults(
  defineProps<{
    /** Dealt with: completed or no-show. Folded into "Antes" on today. */
    before: Visit[]
    /** Still open, in time order (the "Ahora" visit not among them unless dense). */
    rows: Visit[]
    isToday: boolean
    dense: boolean
    marksArrival: boolean
    /** The "Ahora" visit, to label it in a dense hour. */
    nowId?: string | null
    waitingIds?: string[]
    listings?: Record<string, string>
    forms?: Record<string, number>
    risks?: Map<string, NoShowRisk>
    renewals?: Set<string>
    privacyMode?: boolean
    canReadFlags?: boolean
    canAct?: boolean
    openingId?: string | null
    selectedId?: string | null
  }>(),
  {
    nowId: null,
    waitingIds: () => [],
    listings: () => ({}),
    forms: () => ({}),
    risks: () => new Map(),
    renewals: () => new Set(),
    privacyMode: false,
    canReadFlags: false,
    canAct: true,
    openingId: null,
    selectedId: null,
  },
)
const emit = defineEmits<{ open: [id: string]; details: [id: string]; arrived: [id: string] }>()
const t = useT()
const { preference } = useLang()

// The time it is, kept fresh so the line moves through the morning.
const now = ref(new Date())
let timer: ReturnType<typeof setInterval> | null = null
onMounted(() => (timer = setInterval(() => (now.value = new Date()), 60_000)))
onBeforeUnmount(() => timer && clearInterval(timer))
function hhmm(d: Date | string) {
  return new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}
const nameOf = (v: Visit) => `${v.patients?.first_name ?? ''} ${v.patients?.last_name ?? ''}`.trim()

// --- Antes -------------------------------------------------------------------
const beforeOpen = ref(false)
const listFormat = computed(() => new Intl.ListFormat(uiLocaleTag(preference.value), { type: 'conjunction' }))
const beforeLine = computed(() => {
  const done = props.before.filter((v) => v.status === 'completed')
  const missed = props.before.filter((v) => v.status === 'no_show')
  const parts: string[] = []
  // Names while they fit in a line; counts past that.
  if (props.before.length <= 3) {
    const names = (list: Visit[]) => listFormat.value.format(list.map(nameOf))
    if (done.length === 1) parts.push(t(`${names(done)}, done`, `${names(done)}, hecha`))
    else if (done.length > 1) parts.push(t(`${names(done)}, all done`, `${names(done)}, hechas`))
    if (missed.length === 1) parts.push(t(`${names(missed)} didn't come`, `${names(missed)} no vino`))
    else if (missed.length > 1) parts.push(t(`${names(missed)}: no-shows`, `${names(missed)} no vinieron`))
    return `${t('Before', 'Antes')}: ${parts.join(' · ')}`
  }
  if (done.length) parts.push(t(`${done.length} done`, `${done.length} hechas`))
  if (missed.length === 1) parts.push(t('1 no-show', '1 no vino'))
  else if (missed.length > 1) parts.push(t(`${missed.length} no-shows`, `${missed.length} no vinieron`))
  return `${t('Earlier', 'Antes de ahora')}: ${parts.join(' · ')}`
})

// --- Now line ----------------------------------------------------------------
// Before the first row that starts after now; after the last if none does.
const nowLineBefore = computed(() => {
  if (!props.isToday || props.dense) return null
  const hit = props.rows.find((r) => Date.parse(r.starts_at) > now.value.getTime())
  return hit ? hit.id : 'end'
})

// --- Dense: by hour ----------------------------------------------------------
const groups = computed(() => myDayHourGroups(props.rows))
const openHours = ref<Set<number>>(new Set())
const defaultHour = computed(() => myDayOpenHour(groups.value, now.value))
watch(
  defaultHour,
  (h) => {
    if (h !== null && openHours.value.size === 0) openHours.value = new Set([h])
  },
  { immediate: true },
)
function toggleHour(h: number) {
  const next = new Set(openHours.value)
  if (next.has(h)) next.delete(h)
  else next.add(h)
  openHours.value = next
}
const pad = (n: number) => String(n).padStart(2, '0')
const hourLabel = (h: number) => `${pad(h)}:00 – ${pad((h + 1) % 24)}:00`
function visitsWord(n: number) {
  return n === 1 ? t('1 visit', '1 cita') : t(`${n} visits`, `${n} citas`)
}
function inRoomOf(rows: Visit[]) {
  return rows.filter((r) => props.waitingIds.includes(r.id)).length
}
function firstNames(rows: Visit[]) {
  const names = rows.map((r) => r.patients?.first_name ?? '').filter(Boolean)
  return names.length > 8 ? `${names.slice(0, 8).join(', ')}, …` : names.join(', ')
}
function stateLabel(v: Visit) {
  if (v.id === props.nowId) return t('Now', 'Ahora')
  if (props.marksArrival && props.waitingIds.includes(v.id)) return t('In the room', 'En sala')
  return ''
}
</script>

<template>
  <div class="flex flex-col" data-cy="myday-list">
    <!-- Antes: folded, today only. -->
    <template v-if="isToday && before.length">
      <button
        type="button"
        class="flex w-full items-center gap-3 border-b border-line px-1 py-3 text-left text-[13.5px] text-ink-600 hover:bg-surface-subtle"
        :aria-expanded="beforeOpen"
        data-cy="myday-before"
        @click="beforeOpen = !beforeOpen"
      >
        <svg class="h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" stroke-linecap="round" stroke-linejoin="round" /></svg>
        <span class="min-w-0 flex-1" :class="{ 'blur-sm select-none': privacyMode && before.length <= 3 }">{{ beforeLine }}</span>
        <span class="text-[12.5px] text-ink-muted2">{{ beforeOpen ? t('Hide', 'Ocultar') : t('Show', 'Ver') }}</span>
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5" class="shrink-0 text-ink-muted2 transition-transform" :class="{ 'rotate-180': beforeOpen }" aria-hidden="true"><path d="M2 4l3 3 3-3" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
      <ul v-if="beforeOpen" class="border-b border-line" data-cy="myday-before-list">
        <PractitionerMyDayRow
          v-for="v in before"
          :key="v.id"
          :visit="v"
          :dense="dense"
          :listing="listings[v.id] ?? ''"
          :privacy-mode="privacyMode"
          :can-read-flags="canReadFlags"
          :can-act="canAct"
          :opening="openingId === v.id"
          :selected="selectedId === v.id"
          @open="emit('open', v.id)"
          @details="emit('details', v.id)"
        />
      </ul>
    </template>

    <!-- Dense: by hour. -->
    <template v-if="dense">
      <section v-for="g in groups" :key="g.hour" class="border-t border-line first:border-t-0">
        <div v-if="openHours.has(g.hour)">
          <button type="button" class="flex w-full items-baseline gap-2.5 px-1 pb-2 pt-3 text-left" :aria-expanded="true" @click="toggleHour(g.hour)">
            <h3 class="text-[14px] font-semibold tabular-nums text-ink-900">{{ hourLabel(g.hour) }}</h3>
            <span class="text-[12.5px] text-ink-muted2">{{ visitsWord(g.rows.length) }}<template v-if="marksArrival && inRoomOf(g.rows)"> · {{ t(`${inRoomOf(g.rows)} in the room`, `${inRoomOf(g.rows)} en sala`) }}</template></span>
          </button>
          <ul>
            <PractitionerMyDayRow
              v-for="v in g.rows"
              :key="v.id"
              :visit="v"
              dense
              :marks-arrival="marksArrival"
              :listing="listings[v.id] ?? ''"
              :forms-pending="forms[v.id] ?? 0"
              :risk="risks.get(v.patient_id) ?? null"
              :renewal="renewals.has(v.patient_id)"
              :privacy-mode="privacyMode"
              :can-read-flags="canReadFlags"
              :can-act="canAct"
              :state-label="stateLabel(v)"
              :opening="openingId === v.id"
              :selected="selectedId === v.id"
              @open="emit('open', v.id)"
              @details="emit('details', v.id)"
              @arrived="emit('arrived', v.id)"
            />
          </ul>
        </div>
        <button
          v-else
          type="button"
          class="flex w-full items-baseline gap-2.5 px-1 py-3 text-left hover:bg-surface-subtle"
          :aria-expanded="false"
          data-cy="myday-hour-folded"
          @click="toggleHour(g.hour)"
        >
          <span class="w-[104px] shrink-0 text-[14px] font-semibold tabular-nums text-ink-900">{{ hourLabel(g.hour) }}</span>
          <span class="w-[64px] shrink-0 text-[12.5px] text-ink-muted2">{{ visitsWord(g.rows.length) }}</span>
          <span class="min-w-0 flex-1 truncate text-[13px] text-ink-600" :class="{ 'blur-sm select-none': privacyMode }">{{ firstNames(g.rows) }}</span>
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5" class="shrink-0 text-ink-muted2" aria-hidden="true"><path d="M2 4l3 3 3-3" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
      </section>
    </template>

    <!-- Plain: one row per visit, the time it is now drawn between them. -->
    <ul v-else>
      <template v-for="v in rows" :key="v.id">
        <li v-if="nowLineBefore === v.id" class="flex items-center gap-2.5 py-1" aria-hidden="true" data-cy="myday-now-line">
          <span class="text-[11.5px] font-semibold tabular-nums text-brand">{{ hhmm(now) }}</span>
          <span class="h-px flex-1 bg-brand" />
        </li>
        <PractitionerMyDayRow
          :visit="v"
          :marks-arrival="marksArrival"
          :listing="listings[v.id] ?? ''"
          :forms-pending="forms[v.id] ?? 0"
          :risk="risks.get(v.patient_id) ?? null"
          :renewal="renewals.has(v.patient_id)"
          :privacy-mode="privacyMode"
          :can-read-flags="canReadFlags"
          :can-act="canAct"
          :opening="openingId === v.id"
          :selected="selectedId === v.id"
          @open="emit('open', v.id)"
          @details="emit('details', v.id)"
          @arrived="emit('arrived', v.id)"
        />
      </template>
      <li v-if="nowLineBefore === 'end' && rows.length" class="flex items-center gap-2.5 py-1" aria-hidden="true" data-cy="myday-now-line">
        <span class="text-[11.5px] font-semibold tabular-nums text-brand">{{ hhmm(now) }}</span>
        <span class="h-px flex-1 bg-brand" />
      </li>
    </ul>
  </div>
</template>
