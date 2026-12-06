<script setup lang="ts">
// Mi Día's one header row: the title, ‹ Hoy › and the day, then on the right
// the viewer's clock, whose day it is (for roles that see everyone's), the
// privacy eye and whatever the page adds at the end (the unsigned notes).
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
const privacyMode = defineModel<boolean>('privacyMode', { required: true })
const emit = defineEmits<{ prev: []; today: []; next: [] }>()
const t = useT()
const memberName = computed(() => props.teamMembers.find((m) => m.id === practitionerId.value)?.full_name ?? '')
</script>

<template>
  <header class="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-surface px-4 py-3 sm:px-7 lg:h-16 lg:py-0">
    <h1 class="text-[20px] font-semibold tracking-[-.015em] text-ink-900">{{ t('My Day', 'Mi Día') }}</h1>
    <div v-if="!visitOpen" class="flex items-center gap-0.5">
      <button type="button" class="flex h-9 w-9 items-center justify-center rounded-ctl text-ink-600 hover:bg-surface-subtle touch:h-11 touch:w-11" :title="t('Previous day', 'Día anterior')" :aria-label="t('Previous day', 'Día anterior')" data-cy="myday-prev" @click="emit('prev')">
        <svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M10 3.5L5.5 8l4.5 4.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
      <button type="button" class="flex h-9 items-center rounded-ctl px-2.5 text-[13px] text-ink-600 hover:bg-surface-subtle touch:h-11" data-cy="myday-today-btn" @click="emit('today')">{{ t('Today', 'Hoy') }}</button>
      <button type="button" class="flex h-9 w-9 items-center justify-center rounded-ctl text-ink-600 hover:bg-surface-subtle touch:h-11 touch:w-11" :title="t('Next day', 'Día siguiente')" :aria-label="t('Next day', 'Día siguiente')" data-cy="myday-next" @click="emit('next')">
        <svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M6 3.5L10.5 8 6 12.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
    </div>
    <p class="text-[14px] text-ink-600 first-letter:uppercase" data-cy="myday-date">{{ dayLabel }}</p>

    <div v-if="visitOpen" class="ml-auto flex items-center gap-2">
      <slot name="visit" />
    </div>
    <div v-else class="flex flex-wrap items-center gap-1 lg:ml-auto">
      <TimeclockClockCard v-if="clock" :account-id="clock.accountId" :team-member-id="clock.teamMemberId" :time-zone="clock.timeZone" month-to="/jornada?tab=mine" inline />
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
      <button
        type="button"
        class="flex h-9 w-9 items-center justify-center rounded-ctl touch:h-11 touch:w-11"
        :class="privacyMode ? 'bg-brand-tint text-brand-text' : 'text-ink-600 hover:bg-surface-subtle'"
        :aria-pressed="privacyMode"
        :title="privacyMode ? t('Show names', 'Mostrar nombres') : t('Privacy: hide names', 'Privacidad: ocultar nombres')"
        :aria-label="t('Privacy', 'Privacidad')"
        data-cy="myday-privacy"
        @click="privacyMode = !privacyMode"
      >
        <svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true">
          <path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" />
          <circle cx="8" cy="8" r="2" />
          <path v-if="privacyMode" d="M2.5 2.5l11 11" stroke-linecap="round" />
        </svg>
      </button>
      <slot />
    </div>
  </header>
</template>
