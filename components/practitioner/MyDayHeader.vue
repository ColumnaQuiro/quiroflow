<script setup lang="ts">
// Mi Día's one header row: the title, ‹ Hoy › and the day, then on the right
// the viewer's clock, whose day it is (for roles that see everyone's) and
// whatever the page adds at the end (the unsigned notes).
// Quiet: ghost buttons, no borders, grey only on hover. Below lg it wraps.
// With a visit open (`visitOpen`) it is the title and the day, and on the
// right only what the visit needs (the #visit slot: Ver ficha and the button
// that finishes it).
interface Member { id: string; full_name: string }
const props = defineProps<{
  dayLabel: string
  canSeeAll: boolean
  referenceLoaded: boolean
  teamMembers: Member[]
  /** The viewer's own clock (Registro de jornada), whoever's day is shown. */
  clock: { accountId: string; teamMemberId: string; timeZone: string } | null
  visitOpen?: boolean
}>()
const practitionerId = defineModel<string>('practitionerId', { required: true })
const emit = defineEmits<{ prev: []; today: []; next: [] }>()
const t = useT()
const memberName = computed(() => props.teamMembers.find((m) => m.id === practitionerId.value)?.full_name ?? '')
</script>

<template>
  <header class="shrink-0 border-b border-line bg-surface">
    <div class="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-7 lg:min-h-16 lg:py-2">
      <h1 class="text-[20px] font-semibold tracking-[-.015em] text-ink-900">{{ t('My Day', 'Mi Día') }}</h1>
      <div v-if="!visitOpen" class="flex items-center gap-0.5">
        <UiIconBtn icon="chevron-left" size="md" :label="t('Previous day', 'Día anterior')" data-cy="myday-prev" @click="emit('prev')" />
        <UiBtn variant="ghost" data-cy="myday-today-btn" @click="emit('today')">{{ t('Today', 'Hoy') }}</UiBtn>
        <UiIconBtn icon="chevron-right" size="md" :label="t('Next day', 'Día siguiente')" data-cy="myday-next" @click="emit('next')" />
      </div>
      <p class="text-[14px] text-ink-600 first-letter:uppercase" data-cy="myday-date">{{ dayLabel }}</p>

      <div v-if="visitOpen" class="ml-auto flex items-center gap-2">
        <slot name="visit" />
      </div>
      <div v-else class="flex flex-wrap items-center gap-1 lg:ml-auto">
        <TimeclockClockCard v-if="clock" :account-id="clock.accountId" :team-member-id="clock.teamMemberId" :time-zone="clock.timeZone" month-to="/jornada?tab=mine" inline ask-to="#myday-clock-ask" />
        <!-- Holds its place until the names arrive. -->
        <UiSkeleton v-if="canSeeAll && !referenceLoaded" class="h-9 w-32 rounded-ctl touch:h-11" />
        <div v-else-if="canSeeAll" class="relative">
          <select
            v-model="practitionerId"
            :aria-label="t('Practitioner', 'Profesional')"
            :title="memberName"
            class="h-9 max-w-[220px] cursor-pointer appearance-none truncate rounded-ctl border-0 bg-transparent pl-2.5 pr-7 text-[13px] text-ink-700 hover:bg-surface-subtle focus:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:h-11"
            data-cy="myday-practitioner"
          >
            <option v-for="m in teamMembers" :key="m.id" :value="m.id">{{ m.full_name }}</option>
          </select>
          <svg width="10" height="10" viewBox="0 0 10 10" class="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-600" aria-hidden="true">
            <path d="M2 4l3 3 3-3" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round" />
          </svg>
        </div>
        <slot />
      </div>
    </div>
    <!-- A forgotten clock-out is asked about on a line of its own: inside a row of
    fixed height it hung over the day's list, which took its clicks. -->
    <div id="myday-clock-ask" class="px-4 pb-3 empty:hidden sm:px-7" />
  </header>
</template>
