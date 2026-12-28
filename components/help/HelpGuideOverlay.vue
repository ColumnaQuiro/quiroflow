<script setup lang="ts">
import { helpGuide } from '../../utils/helpScreens'

// "Llévame allí": points at the real control on the page, one after another,
// while the panel ticks the steps. The page stays usable: the ring lets
// clicks through, and doing the thing moves on by itself.
const help = useHelp()
const { guide } = help
const t = useT()

const steps = computed(() => helpGuide(guide.value?.key)?.steps ?? [])
const step = computed(() => (guide.value && !guide.value.done ? (steps.value[guide.value.step] ?? null) : null))
const last = computed(() => !!guide.value && guide.value.step === steps.value.length - 1)

const box = ref<{ top: number; left: number; width: number; height: number } | null>(null)
const cardHeight = ref(120)
const card = ref<HTMLElement | null>(null)
let target: HTMLElement | null = null
let timer: ReturnType<typeof setInterval> | undefined
let waited = 0
const EVERY_MS = 120
// A slow page still counts; a control this clinic does not have does not.
const GIVE_UP_MS = 10_000

function find(name: string): HTMLElement | null {
  return [...document.querySelectorAll<HTMLElement>(`[data-cy="${name}"]`)].find((el) => el.getClientRects().length > 0) ?? null
}
/** Moved on by doing it: a field once it changes, a button once it is pressed. */
function onDone(e: Event) {
  if (!target || !(e.target instanceof Node) || !target.contains(e.target)) return
  const field = target.matches('select, input, textarea')
  if (e.type === (field ? 'change' : 'click')) help.nextGuideStep()
}
function look() {
  const s = step.value
  if (!s) return
  const el = find(s.target)
  if (!el) {
    box.value = null
    target = null
    waited += EVERY_MS
    // Left on the right screen, with the steps written beside it.
    if (waited > GIVE_UP_MS) guide.value = null
    return
  }
  waited = 0
  if (el !== target) {
    target = el
    el.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }
  const r = el.getBoundingClientRect()
  const b = box.value
  if (!b || b.top !== r.top || b.left !== r.left || b.width !== r.width || b.height !== r.height) box.value = { top: r.top, left: r.left, width: r.width, height: r.height }
  if (card.value) cardHeight.value = card.value.offsetHeight
}
watch(step, () => {
  box.value = null
  target = null
  waited = 0
  look()
})
onMounted(() => {
  look()
  timer = setInterval(look, EVERY_MS)
  document.addEventListener('click', onDone, true)
  document.addEventListener('change', onDone, true)
})
onBeforeUnmount(() => {
  clearInterval(timer)
  document.removeEventListener('click', onDone, true)
  document.removeEventListener('change', onDone, true)
})

const CARD = 290
const cardStyle = computed(() => {
  const b = box.value
  if (!b) return undefined
  const left = Math.min(Math.max(12, b.left + b.width - CARD), window.innerWidth - CARD - 12)
  const under = b.top + b.height + 10
  const top = under + cardHeight.value + 12 > window.innerHeight ? Math.max(12, b.top - cardHeight.value - 10) : under
  return { left: `${left}px`, top: `${top}px`, width: `${CARD}px` }
})
function next() {
  // The next control is inside what this one opens. Pressing it moves on.
  if (step.value?.press && target) return target.click()
  help.nextGuideStep()
}
</script>

<template>
  <Teleport to="body">
    <template v-if="step && box">
      <div class="pointer-events-none fixed z-40 rounded-ctl ring-[3px] ring-brand" :style="{ top: `${box.top}px`, left: `${box.left}px`, width: `${box.width}px`, height: `${box.height}px` }" data-cy="help-guide-ring" />
      <div ref="card" class="fixed z-40 rounded-xl bg-ink-900 p-4 text-surface shadow-popover" :style="cardStyle" role="status" data-cy="help-guide">
        <p class="text-[14px] leading-[1.45]">{{ t(step.text[0], step.text[1]) }}</p>
        <div class="mt-3.5 flex items-center justify-between">
          <span class="text-[13px] tabular-nums opacity-70">{{ steps.length > 1 ? t(`${guide!.step + 1} of ${steps.length}`, `${guide!.step + 1} de ${steps.length}`) : '' }}</span>
          <!-- ui-primitives-ok: on the guide's dark card, where no variant of UiBtn reads -->
          <button type="button" class="h-8 rounded-ctl bg-surface px-3.5 text-[13.5px] font-medium text-ink-900 touch:h-11" data-cy="help-guide-next" @click.stop="next">{{ last ? t('Done', 'Hecho') : t('Next', 'Siguiente') }}</button>
        </div>
      </div>
    </template>
  </Teleport>
</template>
