<script lang="ts">
import type { InjectionKey } from 'vue'

export interface UiMenuItemDef {
  label: string
  /** Run on click. */
  action?: () => void
  /** A page in the app. */
  to?: string
  /** A plain link: another site, or an endpoint that redirects. */
  href?: string
  /** `href` in a new tab: a PDF. */
  newTab?: boolean
  danger?: boolean
  disabled?: boolean
  /** Under the label, in grey: why it is off. */
  note?: string
  /** A hairline above it: the start of another group. */
  divider?: boolean
  cy?: string
}
export const UI_MENU_CLOSE: InjectionKey<() => void> = Symbol('ui-menu-close')
</script>

<script setup lang="ts">
// The ⋯ menu: the secondary actions of one thing, kept off its row or its
// page so they say only what the thing is.
//
// It was two menus in Settings that looked alike and behaved differently
// (one closed on Escape and gave focus back, the other did neither). Now:
//  - `items` for plain actions, links and pages, one line each;
//  - or UiMenuItem children, for an action with a note under it ("why it
//    cannot be done now", "what doing it means") -- the menu is wider then.
// Choosing an item, clicking outside or Escape closes it; Escape puts focus
// back on the ⋯.
const props = defineProps<{
  /** The accessible name of the ⋯, in full: "Más acciones: archivar o eliminar". */
  label?: string
  /** Or what the menu is of, for "Más de <name>". */
  name?: string
  items?: UiMenuItemDef[]
  cy?: string
}>()

const t = useT()
const open = ref(false)
const root = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
const accessibleName = computed(() => props.label ?? t(`More for ${props.name ?? ''}`, `Más de ${props.name ?? ''}`))

function close(restoreFocus = true) {
  if (!open.value) return
  open.value = false
  if (restoreFocus) trigger.value?.focus()
}
function onPointerDown(event: PointerEvent) {
  if (open.value && !root.value?.contains(event.target as Node)) close(false)
}
function onKeydown(event: KeyboardEvent) {
  if (open.value && event.key === 'Escape') close()
}
onMounted(() => {
  document.addEventListener('pointerdown', onPointerDown)
  document.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onPointerDown)
  document.removeEventListener('keydown', onKeydown)
})
provide(UI_MENU_CLOSE, () => close(false))
defineExpose({ close: () => close(false) })

function run(item: UiMenuItemDef) {
  close(false)
  item.action?.()
}

const itemClass = 'block w-full rounded-ctl px-3 py-2 text-left text-[13.5px] text-ink-700 outline-none hover:bg-surface-subtle focus-visible:bg-surface-subtle touch:py-3'
</script>

<template>
  <div ref="root" class="relative inline-flex">
    <button
      ref="trigger"
      type="button"
      :aria-label="accessibleName"
      :title="accessibleName"
      :aria-expanded="open"
      aria-haspopup="menu"
      :data-cy="props.cy"
      class="qf-hit flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-ctl text-ink-muted hover:bg-surface-subtle hover:text-ink-900 touch:h-11 touch:w-11"
      :class="open ? 'bg-surface-subtle text-ink-900' : ''"
      @click.stop="open = !open"
    >
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" class="h-[16px] w-[16px]"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
    </button>

    <div
      v-if="open"
      role="menu"
      class="absolute right-0 top-full z-20 mt-1 flex flex-col rounded-card border border-line bg-surface p-1 shadow-popover"
      :class="props.items ? 'w-[230px]' : 'w-[300px]'"
    >
      <template v-for="item in props.items ?? []" :key="item.label">
        <div v-if="item.divider" class="m-1 h-px bg-line-divider" role="separator" />
        <NuxtLink v-if="item.to" role="menuitem" :to="item.to" :class="[itemClass, item.danger ? '!text-danger-text' : '']" :data-cy="item.cy" @click="close(false)">{{ item.label }}</NuxtLink>
        <a v-else-if="item.href" role="menuitem" :href="item.href" :target="item.newTab ? '_blank' : undefined" :rel="item.newTab ? 'noopener' : undefined" :class="[itemClass, item.danger ? '!text-danger-text' : '']" :data-cy="item.cy" @click="close(false)">{{ item.label }}</a>
        <button v-else type="button" role="menuitem" :disabled="item.disabled" :class="[itemClass, item.danger ? '!text-danger-text' : '', item.disabled ? 'cursor-not-allowed !text-ink-faint' : '']" :data-cy="item.cy" @click="run(item)">
          {{ item.label }}
          <span v-if="item.note" class="block text-[12.5px] leading-snug text-ink-500">{{ item.note }}</span>
        </button>
      </template>
      <slot />
    </div>
  </div>
</template>
