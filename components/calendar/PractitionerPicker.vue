<script setup lang="ts">
// Whose agenda the calendar shows, as a drop-down in the toolbar: the whole
// clinic, one practitioner, or the visits with nobody.
//
// It used to be a row of pills. With three practitioners on a laptop at
// 100 % they no longer fitted beside the date, the view and the actions,
// and scrolled sideways with the scrollbar hidden, so a clinic saw "Toda la
// clínica" and the one chosen and nothing said the others were there. A
// list holds any number of them, each with their badge, which keeps it the
// legend for the colours on the whole-clinic grid.

const props = defineProps<{
  modelValue: string
  members: { id: string; full_name: string; color: string | null }[]
  /** practitionerBadgeLabels: the initials on each badge. */
  labels: Map<string, string>
  allValue: string
  unassignedValue: string
}>()
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()

const t = useT()
const open = ref(false)
const root = ref<HTMLElement | null>(null)
const menu = ref<HTMLElement | null>(null)

const chosen = computed(() => props.members.find((m) => m.id === props.modelValue) ?? null)
const label = computed(() => {
  if (props.modelValue === props.unassignedValue) return t('No practitioner', 'Sin profesional')
  return chosen.value?.full_name ?? t('Whole clinic', 'Toda la clínica')
})

function choose(value: string) {
  emit('update:modelValue', value)
  open.value = false
}

function items(): HTMLElement[] {
  return [...(menu.value?.querySelectorAll<HTMLElement>('[role=menuitemradio]') ?? [])]
}
// Opening puts the focus on the one chosen, so the arrows start from there.
watch(open, async (isOpen) => {
  if (!isOpen) return
  await nextTick()
  const list = items()
  ;(list.find((el) => el.getAttribute('aria-checked') === 'true') ?? list[0])?.focus()
})
function onMenuKey(e: KeyboardEvent) {
  const list = items()
  const i = list.indexOf(document.activeElement as HTMLElement)
  const next = e.key === 'ArrowDown' ? list[(i + 1) % list.length]
    : e.key === 'ArrowUp' ? list[(i - 1 + list.length) % list.length]
      : e.key === 'Home' ? list[0]
        : e.key === 'End' ? list[list.length - 1]
          : null
  if (next) {
    e.preventDefault()
    next.focus()
  } else if (e.key === 'Escape' || e.key === 'Tab') {
    open.value = false
    if (e.key === 'Escape') root.value?.querySelector<HTMLElement>('[data-cy=practitioner-picker]')?.focus()
  }
}

// A press anywhere else closes it, as the toolbar's other popovers do.
function onPointer(e: PointerEvent) {
  if (open.value && !root.value?.contains(e.target as Node)) open.value = false
}
onMounted(() => document.addEventListener('pointerdown', onPointer, true))
onBeforeUnmount(() => document.removeEventListener('pointerdown', onPointer, true))

const itemClass = 'flex h-9 w-full items-center gap-2.5 px-3.5 text-left text-[13px] text-ink-900 hover:bg-surface-subtle focus:bg-surface-subtle focus:outline-none touch:h-11'
</script>

<template>
  <!-- Gives way to the rest of the toolbar down to a short name ("Inés R…")
       on a laptop, and never further. -->
  <div ref="root" class="relative min-w-[7.5rem] shrink" data-testid="practitioner-tabs">
    <button
      type="button"
      data-cy="practitioner-picker"
      aria-haspopup="menu"
      :aria-expanded="open"
      :aria-label="t(`Whose agenda: ${label}`, `Agenda de: ${label}`)"
      class="flex h-8 w-full items-center gap-1.5 rounded-ctl border px-2 text-[12.5px] font-normal touch:h-11"
      :class="open ? 'border-brand-tintBorder bg-brand-tint text-brand-text' : 'border-line-control bg-surface text-ink-700 hover:border-line-controlHover hover:bg-surface-subtle'"
      @click="open = !open"
    >
      <CalendarPractitionerBadge v-if="chosen" size="md" :initials="labels.get(chosen.id) ?? ''" :color="chosen.color || null" :name="chosen.full_name" />
      <CalendarPractitionerBadge v-else-if="modelValue === unassignedValue" size="md" initials="" :color="null" :name="null" class="bg-surface" />
      <svg v-else width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" class="shrink-0 text-ink-faint" aria-hidden="true"><circle cx="5.6" cy="6" r="2.2" /><circle cx="11.2" cy="6.6" r="1.7" /><path d="M1.8 13c.4-2 1.8-3.2 3.8-3.2S9 11 9.4 13M10.6 10.2c1.8 0 3 .9 3.5 2.6" /></svg>
      <span class="min-w-0 max-w-[13rem] flex-1 truncate text-left">{{ label }}</span>
      <svg width="10" height="7" viewBox="0 0 11 7" fill="none" class="shrink-0 text-ink-faint" aria-hidden="true"><path d="M1 1L5.5 6L10 1" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
    </button>

    <div
      v-if="open"
      ref="menu"
      role="menu"
      :aria-label="t('Whose agenda', 'Agenda de')"
      class="absolute left-0 top-[calc(100%+6px)] z-40 max-h-[min(70vh,28rem)] w-64 overflow-y-auto overscroll-contain rounded-card border border-line bg-surface py-1 shadow-popover"
      data-cy="practitioner-picker-menu"
      @keydown="onMenuKey"
    >
      <button
        type="button"
        role="menuitemradio"
        data-testid="practitioner-tab-all"
        :aria-checked="modelValue === allValue"
        :class="itemClass"
        @click="choose(allValue)"
      >
        <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" class="shrink-0 text-ink-faint" aria-hidden="true"><circle cx="5.6" cy="6" r="2.2" /><circle cx="11.2" cy="6.6" r="1.7" /><path d="M1.8 13c.4-2 1.8-3.2 3.8-3.2S9 11 9.4 13M10.6 10.2c1.8 0 3 .9 3.5 2.6" /></svg>
        <span class="min-w-0 flex-1 truncate">{{ t('Whole clinic', 'Toda la clínica') }}</span>
        <svg v-if="modelValue === allValue" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-brand-text" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" /></svg>
      </button>
      <div class="my-1 h-px bg-line-divider" />
      <button
        v-for="m in members"
        :key="m.id"
        type="button"
        role="menuitemradio"
        data-testid="practitioner-tab"
        :aria-checked="modelValue === m.id"
        :class="itemClass"
        @click="choose(m.id)"
      >
        <CalendarPractitionerBadge size="md" :initials="labels.get(m.id) ?? ''" :color="m.color || null" :name="m.full_name" />
        <span class="min-w-0 flex-1 truncate">{{ m.full_name }}</span>
        <svg v-if="modelValue === m.id" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-brand-text" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" /></svg>
      </button>
      <div class="my-1 h-px bg-line-divider" />
      <button
        type="button"
        role="menuitemradio"
        data-testid="practitioner-tab-unassigned"
        :aria-checked="modelValue === unassignedValue"
        :class="[itemClass, 'text-ink-muted']"
        @click="choose(unassignedValue)"
      >
        <CalendarPractitionerBadge size="md" initials="" :color="null" :name="null" class="bg-surface" />
        <span class="min-w-0 flex-1 truncate">{{ t('No practitioner', 'Sin profesional') }}</span>
        <svg v-if="modelValue === unassignedValue" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-brand-text" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" /></svg>
      </button>
    </div>
  </div>
</template>
