<script setup lang="ts">
import { isRouteAllowed } from '~/utils/routePermissions'

// The name on the hours kept for booking online (utils/calendarBookingWindows).
// The calendar paints those by itself, from each type's own settings, and the
// name looked like a band's -- which opens when it is pressed -- but did
// nothing (Vera, 1 Jan 2027). It now leads to where the hours are set: the
// type's page, or a choice when several types share the stretch. Plain text
// for whoever cannot change them.
defineProps<{
  types: { id: string; name: string }[]
  text: string
}>()

const t = useT()
const store = useAccountStore()
const editable = computed(() => isRouteAllowed(store, '/settings/appointment-types'))
const hoursOf = (id: string) => ({ path: `/settings/appointment-types/${id}`, query: { at: 'hours' }, hash: '#online' })
const look = 'pointer-events-auto relative z-[1] max-w-full truncate rounded-[4px] text-left outline-none hover:bg-surface/70 hover:text-ink-900 focus-visible:shadow-focus'
const title = computed(() => t('Online booking hours', 'Horas de reserva online'))

const trigger = ref<HTMLButtonElement | null>(null)
const menu = ref<HTMLElement | null>(null)
const open = ref(false)
// The name counts as inside, so pressing it again closes the menu.
const inside = computed(() => [trigger.value, menu.value])
useDismissOnOutside(inside, open)
const place = ref({ left: 0, top: 0 })
const EDGE = 8
async function toggle() {
  open.value = !open.value
  if (!open.value || !trigger.value) return
  // Under the name, moved in as far as it takes to fit.
  const at = trigger.value.getBoundingClientRect()
  place.value = { left: at.left, top: at.bottom + 4 }
  await nextTick()
  const el = menu.value
  if (!el) return
  place.value = {
    left: Math.max(EDGE, Math.min(at.left, window.innerWidth - el.offsetWidth - EDGE)),
    top: Math.max(EDGE, Math.min(at.bottom + 4, window.innerHeight - el.offsetHeight - EDGE)),
  }
  el.querySelector<HTMLElement>('a')?.focus()
}
function move(by: 1 | -1) {
  const items = [...(menu.value?.querySelectorAll<HTMLElement>('a') ?? [])]
  items[(items.indexOf(document.activeElement as HTMLElement) + by + items.length) % items.length]?.focus()
}
</script>

<template>
  <span v-if="!editable" class="truncate">{{ text }}</span>
  <NuxtLink v-else-if="types.length === 1" :to="hoursOf(types[0]!.id)" :class="look" :title="title" draggable="false" data-cy="online-window-label" @click.stop>{{ text }}</NuxtLink>
  <template v-else>
    <button ref="trigger" type="button" :class="look" :title="title" aria-haspopup="menu" :aria-expanded="open" data-cy="online-window-label" @click.stop="toggle">{{ text }}</button>
    <Teleport v-if="open" to="body">
      <div
        ref="menu"
        role="menu"
        :aria-label="title"
        class="fixed z-50 w-64 rounded-card border border-line bg-surface p-1.5 shadow-popover"
        :style="{ left: `${place.left}px`, top: `${place.top}px` }"
        data-cy="online-window-menu"
        @keydown.down.prevent="move(1)"
        @keydown.up.prevent="move(-1)"
        @keydown.tab="open = false"
      >
        <p class="px-3 pb-1 pt-1.5 text-[13px] text-ink-muted">{{ title }}</p>
        <NuxtLink
          v-for="type in types"
          :key="type.id"
          :to="hoursOf(type.id)"
          role="menuitem"
          class="flex min-h-10 w-full items-center rounded-ctlSm px-3 text-[14px] text-ink-900 outline-none hover:bg-surface-subtle focus-visible:bg-surface-subtle touch:min-h-11"
          data-cy="online-window-type"
        >{{ type.name }}</NuxtLink>
      </div>
    </Teleport>
  </template>
</template>
