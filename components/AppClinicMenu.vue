<script setup lang="ts">
// The clinic, at the left of the top bar below lg -- where the hamburger was.
// The switcher used to live only in the sidebar drawer, and the bottom bar
// (AppBottomNav.vue) replaced the drawer there. With one clinic it is a name,
// not a button.
const store = useAccountStore()
const t = useT()

const open = ref(false)
const root = ref<HTMLElement | null>(null)
useDismissOnOutside(root, open)

const many = computed(() => store.clinics.length > 1)
const name = computed(() => store.currentClinic?.name ?? t('Clinic', 'Clínica'))
const initials = computed(() =>
  (store.currentClinic?.name ?? '').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('') || 'CL',
)

function select(id: string) {
  store.setCurrentClinic(id)
  open.value = false
}
</script>

<template>
  <div ref="root" class="relative min-w-0">
    <component
      :is="many ? 'button' : 'div'"
      :type="many ? 'button' : undefined"
      data-cy="topbar-clinic"
      class="flex h-11 min-w-0 items-center gap-2 rounded-ctl px-1.5 text-left text-[13.5px] font-normal text-ink-700"
      :class="many ? 'hover:bg-surface-subtle' : ''"
      :aria-haspopup="many ? 'menu' : undefined"
      :aria-expanded="many ? open : undefined"
      :aria-label="many ? t(`Clinic: ${name}`, `Clínica: ${name}`) : undefined"
      @click="many && (open = !open)"
    >
      <span class="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[7px] bg-brand text-[11px] font-semibold text-brand-on" aria-hidden="true">{{ initials }}</span>
      <span class="min-w-0 truncate">{{ name }}</span>
      <svg v-if="many" width="10" height="10" viewBox="0 0 10 10" class="shrink-0 text-ink-faint" aria-hidden="true"><path d="M2 4l3 3 3-3" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round" /></svg>
    </component>
    <div v-if="open" role="menu" data-cy="topbar-clinic-menu" class="absolute left-0 top-full z-40 mt-1 min-w-[220px] rounded-ctl border border-line bg-surface py-1 shadow-popover">
      <button
        v-for="c in store.clinics"
        :key="c.id"
        type="button"
        role="menuitemradio"
        :aria-checked="c.id === store.currentClinicId"
        class="flex min-h-11 w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] hover:bg-surface-subtle"
        :class="c.id === store.currentClinicId ? 'font-normal text-brand-text' : 'text-ink-600'"
        @click="select(c.id)"
      >
        <span class="min-w-0 flex-1 truncate">{{ c.name }}</span>
        <svg v-if="c.id === store.currentClinicId" width="12" height="12" viewBox="0 0 12 12" class="shrink-0" aria-hidden="true"><path d="M2.5 6.3l2.3 2.3 4.7-5" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
    </div>
  </div>
</template>
