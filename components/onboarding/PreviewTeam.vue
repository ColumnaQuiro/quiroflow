<script setup lang="ts">
// The team step's panel: the calendar as it will look, one column per person
// who sees patients, redrawn as people are added or the owner switches
// "I see patients too" off. The visits in it are shapes, not names.
const props = defineProps<{ names: string[] }>()

const t = useT()

// Three columns at most: past that the names no longer fit the panel, and the
// point -- a column each -- is already made.
const columns = computed(() => props.names.slice(0, 3))
const hidden = computed(() => Math.max(0, props.names.length - 3))

function initialsOf(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0] ?? '')
    .join('')
    .toUpperCase()
}

const SLOTS = ['09:00', '09:30', '10:00', '10:30']
// Which cells hold a visit, per column, so the grid reads as a working diary.
const FILLED = [
  [0, 2],
  [1, 3],
  [0, 3],
]
</script>

<template>
  <OnboardingPreview :eyebrow="t('Updating as you type', 'Se actualiza mientras escribes')" :title="t('This is how your calendar looks', 'Así queda tu agenda')">
    <OnboardingPreviewFragment>
      <div v-if="columns.length" class="grid" :style="{ gridTemplateColumns: `54px repeat(${columns.length}, minmax(0, 1fr))` }">
        <div class="border-b border-line-divider" />
        <div v-for="name in columns" :key="name" class="flex min-w-0 items-center gap-2 border-b border-l border-line-divider px-3 py-2.5">
          <span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-subtle text-[10.5px] font-semibold text-ink-900">{{ initialsOf(name) }}</span>
          <span class="truncate text-[12.5px] text-ink-900">{{ name }}</span>
        </div>
        <template v-for="(slot, row) in SLOTS" :key="slot">
          <div class="h-[52px] pr-2 pt-1.5 text-right text-[11px] text-ink-muted" :class="row < SLOTS.length - 1 && 'border-b border-line-divider'">{{ slot }}</div>
          <div
            v-for="(name, col) in columns"
            :key="name"
            class="h-[52px] border-l border-line-divider p-1"
            :class="row < SLOTS.length - 1 && 'border-b'"
          >
            <div v-if="FILLED[col]?.includes(row)" class="h-full rounded-ctlSm border border-line bg-surface-subtle" />
          </div>
        </template>
      </div>
      <p v-else class="px-4 py-6 text-[13px] text-ink-muted">
        {{ t('Nobody sees patients yet: add someone, or switch on “I see patients too”.', 'Nadie atiende todavía: añade a alguien o activa «Yo también atiendo».') }}
      </p>
      <p v-if="hidden" class="border-t border-line-divider px-4 py-2.5 text-[12.5px] text-ink-muted">
        {{ t(`and ${hidden} more`, `y ${hidden} más`) }}
      </p>
    </OnboardingPreviewFragment>
  </OnboardingPreview>
</template>
