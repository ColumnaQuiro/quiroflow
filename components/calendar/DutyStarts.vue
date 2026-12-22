<script setup lang="ts">
// What the «De turno» column says besides its visits: at each start its time,
// how many are booked of how many fit and who is not on duty then, and a
// dashed row per free place (design canvas WKR1feYffPRc38wdWyRzSv, option 2A).
import type { DutyPlan } from '~/utils/openRoom'
import type { HourTops } from '~/utils/calendarRows'

const props = defineProps<{
  plan: DutyPlan<unknown>
  tops: HourTops
  rowPx: number
  /** Width of the time and count beside the rows. */
  railPx: number
  insetPx: number
  gutterPx: number
  readOnly: boolean
  /** "16:00" for a minute of the grid. */
  timeOf: (min: number) => string
  typeName: (id: string | null) => string
  /** «Ana en primera visita»: why somebody working is not on duty then. */
  busyNote: (start: number, busyIds: string[]) => string
}>()
const emit = defineEmits<{ book: [free: { start: number; typeId: string | null }] }>()
const t = useT()

const topOf = (band: number, offset: number) => props.tops[band] + offset * props.rowPx
const starts = computed(() =>
  props.plan.starts.map((s) => {
    const count = s.places
      ? s.booked >= s.places
        ? t(`${s.booked} of ${s.places} · full`, `${s.booked} de ${s.places} · lleno`)
        : t(`${s.booked} of ${s.places}`, `${s.booked} de ${s.places}`)
      : t('Nobody on duty', 'Nadie de turno')
    return { ...s, key: `${s.start}-${s.typeId}`, time: props.timeOf(s.start), count, note: props.busyNote(s.start, s.busyIds), type: props.typeName(s.typeId) }
  }),
)
const free = computed(() => props.plan.free.map((f, i) => ({ ...f, key: `${f.start}-${i}`, time: props.timeOf(f.start), type: props.typeName(f.typeId) })))
</script>

<template>
  <!-- Where one start ends and the next begins: its rows run on without a gap. -->
  <div
    v-for="s in starts"
    :key="`line-${s.key}`"
    aria-hidden="true"
    class="pointer-events-none absolute left-0 right-0 border-t border-line"
    :style="{ top: `${topOf(s.band, s.offset) - 1}px` }"
  />
  <div
    v-for="s in starts"
    :key="s.key"
    data-cy="duty-start"
    :data-time="s.time"
    :data-over="s.over || undefined"
    class="pointer-events-none absolute flex overflow-hidden pl-2 leading-[1.25] tabular-nums"
    :class="s.rows === 1 ? 'items-center gap-1.5' : 'flex-col pt-1'"
    :style="{ top: `${topOf(s.band, s.offset) + 1}px`, height: `${s.rows * rowPx - 3}px`, left: `${insetPx}px`, width: `${railPx - 6}px` }"
    :title="[s.time, s.type, s.count, s.note].filter(Boolean).join(' · ')"
  >
    <span class="shrink-0 text-[12.5px] text-ink-900">{{ s.time }}</span>
    <span class="truncate text-[11.5px]" :class="s.over && s.places ? 'text-warning-text' : 'text-ink-muted'" data-cy="duty-count">{{ s.count }}</span>
    <span v-if="s.note && s.rows > 1" class="text-[11px] text-ink-faint" :class="s.rows > 2 ? 'line-clamp-2' : 'truncate'" data-cy="duty-note">{{ s.note }}</span>
  </div>
  <button
    v-for="f in free"
    :key="`free-${f.key}`"
    type="button"
    data-cy="duty-free"
    :data-time="f.time"
    class="absolute z-[12] flex items-center truncate rounded-tile border border-dashed border-line-control bg-surface px-2.5 text-left text-[12px] text-ink-muted hover:border-ink-500 hover:text-ink-900"
    :style="{ top: `${topOf(f.band, f.offset) + 1}px`, height: `${rowPx - 3}px`, left: `${insetPx + railPx}px`, right: `${gutterPx + insetPx}px` }"
    :aria-label="t(`Book ${f.type} at ${f.time}`, `Reservar ${f.type} a las ${f.time}`)"
    :disabled="readOnly"
    @pointerdown.stop
    @click.stop="emit('book', { start: f.start, typeId: f.typeId })"
  >
    {{ t('Free place', 'Plaza libre') }}
  </button>
</template>
