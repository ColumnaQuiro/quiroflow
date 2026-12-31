<script setup lang="ts">
// The ⋯ of one line of the ledger: a payment, or the receipt it pays.
//
// Fixed to the viewport rather than absolute in its cell: the table scrolls
// sideways in its own box on a phone, and an absolute menu would be clipped by
// it. A fixed menu stays where it opened, so any scroll closes it.
import type { LedgerAction, LedgerActionGroup } from '~/types/accountLedger'

const props = defineProps<{
  groups: LedgerActionGroup[]
  /** What it acts on, for the button's name: "Actions for INV-0452". */
  name: string
  cy: string
}>()
const t = useT()
const label = computed(() => `${t('Actions for', 'Acciones de')} ${props.name}`)

const open = ref(false)
const root = ref<HTMLElement | null>(null)
const style = ref<Record<string, string>>({})
useDismissOnOutside(root, open)

function toggle(e: MouseEvent) {
  if (open.value) {
    open.value = false
    return
  }
  const box = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const viewport = document.documentElement
  const right = `${viewport.clientWidth - box.right}px`
  // Opens upwards when there is not room for a full menu below the button.
  style.value = viewport.clientHeight - box.bottom < 320 && box.top > viewport.clientHeight - box.bottom ? { bottom: `${viewport.clientHeight - box.top + 4}px`, right } : { top: `${box.bottom + 4}px`, right }
  open.value = true
  nextTick(() => root.value?.querySelector<HTMLElement>('[role=menuitem]')?.focus({ preventScroll: true }))
}
function run(a: LedgerAction) {
  open.value = false
  a.run?.()
}
function onKeydown(e: KeyboardEvent) {
  const items = Array.from(root.value?.querySelectorAll<HTMLElement>('[role=menuitem]:not([disabled])') ?? [])
  if (items.length === 0) return
  const at = items.indexOf(document.activeElement as HTMLElement)
  const go = (i: number) => {
    e.preventDefault()
    items[(i + items.length) % items.length]?.focus()
  }
  if (e.key === 'ArrowDown') go(at + 1)
  else if (e.key === 'ArrowUp') go(at - 1)
  else if (e.key === 'Home') go(0)
  else if (e.key === 'End') go(items.length - 1)
  else if (e.key === 'Tab') open.value = false
}
const close = () => (open.value = false)
onMounted(() => window.addEventListener('scroll', close, true))
onBeforeUnmount(() => window.removeEventListener('scroll', close, true))

const itemClass = (a: LedgerAction) => ['flex min-h-9 w-full items-center gap-3 rounded-ctlSm px-2.5 py-1.5 text-left text-[13px] outline-none hover:bg-surface-subtle focus-visible:bg-surface-subtle disabled:cursor-not-allowed disabled:text-ink-faint touch:min-h-11', a.tone === 'danger' ? 'text-danger-text' : 'text-ink-900']
</script>

<template>
  <span ref="root" class="inline-flex" @click.stop>
    <UiIconBtn icon="more" :data-cy="cy" aria-haspopup="menu" :aria-expanded="open" :label="label" @click="toggle" />
    <div v-if="open" role="menu" :aria-label="label" class="fixed z-30 w-64 rounded-card border border-line bg-surface p-1 text-left shadow-popover" :style="style" @keydown="onKeydown">
      <template v-for="(g, i) in groups" :key="g.key">
        <div v-if="i > 0" role="separator" class="m-1 border-t border-line-divider" />
        <template v-for="a in g.actions" :key="a.key">
          <NuxtLink v-if="a.to" role="menuitem" :to="a.to" :data-cy="a.dataCy" :class="itemClass(a)" @click="open = false">{{ a.label }}</NuxtLink>
          <p v-else-if="a.textOnly" class="px-2.5 py-2 text-[13px] text-ink-muted2" :data-cy="a.dataCy">{{ a.label }}</p>
          <span v-else :title="a.disabled ? a.title : undefined" class="block">
            <button type="button" role="menuitem" :disabled="a.disabled" :data-cy="a.dataCy" :class="itemClass(a)" @click="run(a)">
              <span class="flex-1">{{ a.label }}</span>
              <span v-if="a.amount" class="tabular-nums text-ink-muted2">{{ ` ${a.amount}` }}</span>
            </button>
          </span>
        </template>
        <p v-if="g.hint" class="px-2.5 pb-1 text-[12.5px] leading-snug text-ink-muted2">{{ g.hint }}</p>
      </template>
    </div>
  </span>
</template>
