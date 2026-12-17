<script setup lang="ts">
import { MOVE_LABEL, ROM_GEOMETRY, ROM_MOVES, ROM_VIEWBOX, crossPath, fullPath, partPath, pointAt, type RomMove, type RomRecord } from '../../utils/rangeOfMotion'

// The range-of-motion cross, drawn (utils/rangeOfMotion.ts): six lines from
// the centre, each filled up to where it was marked, an × at the mark, a
// circle in the clinic's colour where it hurts, and in grey the × of the
// visit it is compared with. Editable, a tap near a quarter of a line marks
// it there. Shared by the visit panel and Ficha › Progreso, on the web and
// in the staff app (relative imports: in mobile/, `~` is mobile/).
const props = withDefaults(defineProps<{ record: RomRecord; previous?: RomRecord | null; editable?: boolean; label: string }>(), { previous: null, editable: false })
const emit = defineEmits<{ set: [move: RomMove, value: number] }>()

const QUARTERS = [0.25, 0.5, 0.75] as const
const TARGETS = [0.25, 0.5, 0.75, 1] as const

const axes = computed(() =>
  ROM_MOVES.map((m) => {
    const v = props.record.ranges[m]
    const marked = v !== undefined
    const at = pointAt(m, marked ? v : 0)
    const prev = props.previous?.ranges[m]
    const g = ROM_GEOMETRY[m]
    return {
      m,
      full: fullPath(m),
      part: marked ? partPath(m, v) : '',
      marked,
      mark: crossPath(at),
      pain: props.record.painful.includes(m),
      painAt: at,
      ghost: prev !== undefined ? crossPath(pointAt(m, prev)) : '',
      ticks: QUARTERS.map((q) => pointAt(m, q)),
      targets: TARGETS.map((q) => ({ q, at: pointAt(m, q) })),
      label: g.label,
      text: MOVE_LABEL[m],
    }
  }),
)
</script>

<template>
  <svg :viewBox="`0 0 ${ROM_VIEWBOX.w} ${ROM_VIEWBOX.h}`" class="block h-auto w-full" role="img" :aria-label="label" data-cy="rom-cross">
    <path v-for="a in axes" :key="`f-${a.m}`" :d="a.full" fill="none" class="stroke-line-control" stroke-width="2" stroke-linecap="round" />
    <g v-for="a in axes" :key="a.m" :data-cy="`rom-axis-${a.m}`">
      <path v-if="a.part" :d="a.part" fill="none" class="stroke-ink-900" stroke-width="3" stroke-linecap="round" />
      <circle v-for="(p, i) in a.ticks" :key="i" :cx="p[0]" :cy="p[1]" r="2.2" class="fill-ink-faint" />
      <path v-if="a.ghost" :d="a.ghost" fill="none" class="stroke-ink-faint" stroke-width="2.4" stroke-linecap="round" data-cy="rom-ghost" />
      <path v-if="a.marked" :d="a.mark" fill="none" class="stroke-ink-900" stroke-width="2.8" stroke-linecap="round" data-cy="rom-mark" />
      <circle v-if="a.pain && a.marked" :cx="a.painAt[0]" :cy="a.painAt[1]" r="11" fill="none" class="stroke-brand" stroke-width="2.2" data-cy="rom-pain" />
      <text :x="a.label[0]" :y="a.label[1]" :text-anchor="a.label[2]" class="fill-ink-700" font-size="13" font-weight="600">{{ a.text }}</text>
      <template v-if="editable">
        <circle
          v-for="tg in a.targets"
          :key="tg.q"
          :cx="tg.at[0]"
          :cy="tg.at[1]"
          r="13"
          fill="transparent"
          class="cursor-pointer"
          :data-cy="`rom-target-${a.m}-${tg.q * 4}`"
          @click="emit('set', a.m, tg.q)"
        />
      </template>
    </g>
    <circle cx="180" cy="140" r="3.5" class="fill-ink-900" />
  </svg>
</template>
