<script setup lang="ts">
import type { WaitlistTimeMode } from '~/utils/waitlistOffer'

// When a waitlisted patient can come: any time, at one time, or between two.
// The three choices map to waitlist_entries.preferred_time_from/to through
// waitlistTimeFromForm (utils/waitlistOffer.ts), which is also where the rule
// for matching a freed slot against them lives.
const mode = defineModel<WaitlistTimeMode>('mode', { required: true })
const from = defineModel<string>('from', { required: true })
const to = defineModel<string>('to', { required: true })

const t = useT()
const id = useId()
const options = computed<{ key: WaitlistTimeMode; label: string }[]>(() => [
  { key: 'any', label: t('Any time', 'Cualquier hora') },
  { key: 'at', label: t('At a time', 'A una hora') },
  { key: 'between', label: t('Between…', 'Entre…') },
])
const option = (on: boolean) =>
  `flex min-h-9 cursor-pointer items-center justify-center rounded-ctl px-2 text-center text-[13px] has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand touch:min-h-11 ${on ? 'border-[1.5px] border-brand bg-brand-tint text-brand-text' : 'border border-line-control bg-surface text-ink-700'}`
const field = 'h-9 w-full rounded-ctl border border-line-control bg-surface px-3 text-[13px] text-ink-900 focus:border-brand focus:outline-none touch:h-11'
</script>

<template>
  <div data-cy="waitlist-time">
    <p :id="`${id}-label`" class="block text-[12.5px] font-normal text-ink-600">{{ t('When they can come', 'Cuándo puede venir') }}</p>
    <div class="mt-1 grid grid-cols-3 gap-2" role="radiogroup" :aria-labelledby="`${id}-label`">
      <label v-for="o in options" :key="o.key" :class="option(mode === o.key)" :data-cy="`waitlist-time-${o.key}`">
        <input v-model="mode" type="radio" :value="o.key" class="sr-only" />
        {{ o.label }}
      </label>
    </div>
    <div v-if="mode === 'at'" class="mt-2">
      <label :for="`${id}-at`" class="sr-only">{{ t('Time', 'Hora') }}</label>
      <input :id="`${id}-at`" v-model="from" type="time" step="300" :class="field" data-cy="waitlist-time-at-input" />
      <p class="mt-1 text-[12px] text-ink-muted2">{{ t('Only a slot starting exactly at this time is offered to them.', 'Solo se le ofrece un hueco que empiece justo a esa hora.') }}</p>
    </div>
    <div v-else-if="mode === 'between'" class="mt-2">
      <div class="flex items-center gap-2">
        <label :for="`${id}-from`" class="sr-only">{{ t('From', 'Desde') }}</label>
        <input :id="`${id}-from`" v-model="from" type="time" step="300" :class="field" data-cy="waitlist-time-from" />
        <span class="shrink-0 text-[13px] text-ink-muted2">{{ t('and', 'y') }}</span>
        <label :for="`${id}-to`" class="sr-only">{{ t('To', 'Hasta') }}</label>
        <input :id="`${id}-to`" v-model="to" type="time" step="300" :class="field" data-cy="waitlist-time-to" />
      </div>
      <p class="mt-1 text-[12px] text-ink-muted2">{{ t('The whole visit has to fit: it starts at or after the first time and is over by the second.', 'La cita entera tiene que caber: empieza a partir de la primera hora y termina como tarde a la segunda.') }}</p>
    </div>
  </div>
</template>
