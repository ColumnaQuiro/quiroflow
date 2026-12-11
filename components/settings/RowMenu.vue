<script setup lang="ts">
// The ⋯ at the end of a settings row: the secondary actions of one thing
// (Volver a conectar, Configurar a mano, Desconectar…), kept off the row so
// the row itself says only what the thing is and how it is doing. The same
// look as PaymentConnectionMenu, which Stripe and GoCardless keep for their
// own dialogs.
export interface RowMenuItem {
  label: string
  /** Run on click. */
  action?: () => void
  /** A page in the app. */
  to?: string
  /** A plain link: another site, or an endpoint that redirects. */
  href?: string
  danger?: boolean
  cy?: string
}

const props = defineProps<{
  items: RowMenuItem[]
  /** What the menu is of, for its accessible name: "Más de WhatsApp". */
  name: string
  cy?: string
}>()

const t = useT()
const open = ref(false)
const root = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)

function close(restoreFocus = true) {
  if (!open.value) return
  open.value = false
  if (restoreFocus) trigger.value?.focus()
}
function onPointerDown(event: PointerEvent) {
  if (open.value && !root.value?.contains(event.target as Node)) close(false)
}
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') close()
}
onMounted(() => {
  document.addEventListener('pointerdown', onPointerDown)
  document.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onPointerDown)
  document.removeEventListener('keydown', onKeydown)
})

function run(item: RowMenuItem) {
  close(false)
  item.action?.()
}

const itemClass = 'block w-full px-3 py-2 text-left text-[13.5px] text-ink-700 outline-none hover:bg-surface-subtle focus-visible:bg-surface-subtle touch:py-3'
</script>

<template>
  <div ref="root" class="relative inline-flex">
    <button
      ref="trigger"
      type="button"
      :aria-label="t(`More for ${props.name}`, `Más de ${props.name}`)"
      :title="t(`More for ${props.name}`, `Más de ${props.name}`)"
      :aria-expanded="open"
      aria-haspopup="menu"
      :data-cy="cy"
      class="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-ctl text-ink-muted hover:bg-surface-subtle hover:text-ink-900 touch:h-11 touch:w-11"
      :class="open ? 'bg-surface-subtle text-ink-900' : ''"
      @click.stop="open = !open"
    >
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" class="h-[16px] w-[16px]"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
    </button>

    <div v-if="open" role="menu" class="absolute right-0 top-full z-20 mt-1 w-[230px] rounded-card border border-line bg-surface py-1 shadow-popover">
      <template v-for="item in items" :key="item.label">
        <NuxtLink v-if="item.to" role="menuitem" :to="item.to" :class="[itemClass, item.danger ? '!text-danger-text' : '']" :data-cy="item.cy" @click="close(false)">{{ item.label }}</NuxtLink>
        <a v-else-if="item.href" role="menuitem" :href="item.href" :class="[itemClass, item.danger ? '!text-danger-text' : '']" :data-cy="item.cy" @click="close(false)">{{ item.label }}</a>
        <button v-else type="button" role="menuitem" :class="[itemClass, item.danger ? '!text-danger-text' : '']" :data-cy="item.cy" @click="run(item)">{{ item.label }}</button>
      </template>
    </div>
  </div>
</template>
