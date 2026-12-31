<script setup lang="ts">
// One number across visits or assessments: a black line, hollow dots, the
// last one filled, its value over each dot and its date under it; what is
// aligned, when there is such a thing, as a dashed grey line.
//
// Drawn at the width it has on screen, so its labels are 12px on a phone too
// rather than a wide drawing shrunk to fit. Shared with mobile/.
const props = defineProps<{
  points: { key: string; value: number; text: string; date: string }[]
  /** The value of the dashed line. */
  ideal?: number | null
  idealLabel?: string
  /** A fixed scale (pain, 0 to 10); otherwise it fits the values and the ideal. */
  range?: [number, number]
}>()

const svg = ref<SVGSVGElement | null>(null)
const W = ref(720)
const H = 210
const PAD = { x: 22, t: 32, b: 48 }
let watcher: ResizeObserver | null = null
onMounted(() => {
  if (typeof ResizeObserver === 'undefined' || !svg.value) return
  // 0 while its tab is hidden: keep the last real width.
  watcher = new ResizeObserver(([entry]) => {
    const w = Math.round(entry!.contentRect.width)
    if (w > 0) W.value = w
  })
  watcher.observe(svg.value)
})
onBeforeUnmount(() => watcher?.disconnect())

const scale = computed<[number, number]>(() => {
  if (props.range) return props.range
  const all = props.points.map((p) => p.value)
  if (props.ideal !== null && props.ideal !== undefined) all.push(props.ideal)
  const lo = Math.min(...all)
  const hi = Math.max(...all)
  // A change of half a degree must not look like a cliff.
  const span = Math.max(hi - lo, Math.abs(hi) * 0.2, 1)
  const spare = (span - (hi - lo)) / 2
  return [lo - spare, hi + spare]
})
const y = (v: number) => {
  const [lo, hi] = scale.value
  return PAD.t + ((hi - v) * (H - PAD.t - PAD.b)) / (hi - lo)
}
const drawn = computed(() => {
  const n = props.points.length
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(W.value / 64))))
  return props.points.map((p, i) => ({
    ...p,
    x: n <= 1 ? W.value / 2 : PAD.x + (i * (W.value - 2 * PAD.x)) / (n - 1),
    y: y(p.value),
    last: i === n - 1,
    // The first, the last and every few between, so labels never collide.
    labelled: i === n - 1 || (i % every === 0 && n - 1 - i >= every),
    anchor: (n > 1 && i === 0 ? 'start' : n > 1 && i === n - 1 ? 'end' : 'middle') as 'start' | 'end' | 'middle',
    shift: n > 1 && i === 0 ? -6 : n > 1 && i === n - 1 ? 6 : 0,
  }))
})
</script>

<template>
  <svg ref="svg" :viewBox="`0 0 ${W} ${H}`" class="block h-auto w-full border-b border-line-divider" role="img">
    <template v-if="ideal !== null && ideal !== undefined">
      <line :x1="PAD.x" :x2="W - PAD.x" :y1="y(ideal)" :y2="y(ideal)" class="stroke-ink-faint" stroke-width="1" stroke-dasharray="4 4" />
      <text v-if="idealLabel" :x="PAD.x" :y="y(ideal) + 15" class="fill-ink-muted" font-size="12">{{ idealLabel }}</text>
    </template>
    <polyline v-if="drawn.length > 1" :points="drawn.map((p) => `${p.x},${p.y}`).join(' ')" fill="none" class="stroke-ink-900" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
    <g v-for="p in drawn" :key="p.key">
      <circle :cx="p.x" :cy="p.y" r="5" class="stroke-ink-900" :class="p.last ? 'fill-ink-900' : 'fill-surface'" stroke-width="2" />
      <template v-if="p.labelled">
        <text :x="p.x + p.shift" :y="p.y - 13" :text-anchor="p.anchor" class="fill-ink-900 tabular-nums" font-size="12.5">{{ p.text }}</text>
        <text :x="p.x + p.shift" :y="H - 10" :text-anchor="p.anchor" class="fill-ink-muted" font-size="12.5">{{ p.date }}</text>
      </template>
    </g>
  </svg>
</template>
