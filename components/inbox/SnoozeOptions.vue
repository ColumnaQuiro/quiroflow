<script setup lang="ts">
import { snoozePresets } from '../../utils/inboxSnooze'
import { DEFAULT_CLINIC_TIMEZONE, clinicDateOf, wallClockToUtc } from '../../utils/clinicClock'

// "Posponer": hide a conversation from my Inbox until a time, when it comes
// back to the top as a follow-up (inbox_snoozes; the rule is in the view).
// Just for the person who snoozes it, like archiving. The choices only: the
// web Inbox and the staff app both show them inside the conversation's ···
// menu (InboxChatActions), where "Posponer…" opens them.
const props = defineProps<{ snoozedUntil?: string | null; timeZone?: string | null }>()
const emit = defineEmits<{ snooze: [at: string]; unsnooze: [] }>()

const t = useT()
const tz = computed(() => props.timeZone || DEFAULT_CLINIC_TIMEZONE)
const presets = computed(() => snoozePresets(new Date(), tz.value))
const PRESET_LABEL = computed<Record<string, string>>(() => ({ later: t('Later today', 'Más tarde hoy'), tomorrow: t('Tomorrow', 'Mañana'), next_week: t('Next week', 'La semana que viene') }))
const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
function when(at: Date | string) {
  const d = new Date(at)
  const day = clinicDateOf(d, tz.value)
  const today = clinicDateOf(new Date(), tz.value)
  const time = d.toLocaleTimeString(locale.value, { ...clockHourOptions(), minute: '2-digit', timeZone: tz.value })
  if (day === today) return t(`today ${time}`, `hoy ${time}`)
  return `${d.toLocaleDateString(locale.value, { weekday: 'short', day: 'numeric', month: 'short', timeZone: tz.value })}, ${time}`
}

// A date and time of the person's own choosing, read on the clinic's clock.
const customDate = ref('')
const customTime = ref('09:00')
const customAt = computed(() => (customDate.value && /^\d{2}:\d{2}$/.test(customTime.value) ? new Date(wallClockToUtc(customDate.value, customTime.value, tz.value)) : null))
const customValid = computed(() => !!customAt.value && customAt.value.getTime() > Date.now())
const minDate = computed(() => clinicDateOf(new Date(), tz.value))

const snoozed = computed(() => !!props.snoozedUntil && Date.parse(props.snoozedUntil) > Date.now())
</script>

<template>
  <div role="group" :aria-label="t('Snooze until', 'Posponer hasta')" data-cy="thread-snooze-menu">
    <p class="px-2.5 pb-1 pt-1.5 text-[12.5px] font-normal text-ink-muted">
      {{ snoozed ? t(`Snoozed until ${when(snoozedUntil!)}. Hide it until…`, `Pospuesta hasta ${when(snoozedUntil!)}. Ocultar hasta…`) : t('Hide it until…', 'Ocultar hasta…') }}
    </p>
    <button
      v-for="p in presets"
      :key="p.key"
      type="button"
      role="menuitem"
      class="flex min-h-10 w-full items-center justify-between gap-2 rounded-ctlSm px-2.5 text-left text-[14px] text-ink-900 hover:bg-surface-subtle"
      :data-cy="`thread-snooze-${p.key}`"
      @click="emit('snooze', p.at.toISOString())"
    >
      <span>{{ PRESET_LABEL[p.key] }}</span>
      <span class="text-[12.5px] text-ink-muted">{{ when(p.at) }}</span>
    </button>
    <div class="mt-1 border-t border-line-row px-2.5 pb-1 pt-2">
      <p class="text-[12.5px] text-ink-muted">{{ t('Another time', 'Otra fecha') }}</p>
      <div class="mt-1 flex gap-1.5">
        <input v-model="customDate" type="date" :min="minDate" class="h-10 min-w-0 flex-1 rounded-ctl border border-line-control bg-surface px-2 text-[14px] text-ink-900" data-cy="thread-snooze-date" />
        <input v-model="customTime" type="time" class="h-10 w-[96px] rounded-ctl border border-line-control bg-surface px-2 text-[14px] text-ink-900" data-cy="thread-snooze-time" />
      </div>
      <button type="button" class="mt-1.5 h-10 w-full rounded-ctl bg-brand text-[13.5px] font-normal text-brand-on disabled:opacity-50" :disabled="!customValid" data-cy="thread-snooze-custom" @click="customAt && emit('snooze', customAt.toISOString())">
        {{ t('Snooze', 'Posponer') }}
      </button>
    </div>
    <button v-if="snoozed" type="button" role="menuitem" class="mt-1 flex min-h-10 w-full items-center rounded-ctlSm border-t border-line-row px-2.5 text-left text-[14px] text-danger-text hover:bg-surface-subtle" data-cy="thread-unsnooze" @click="emit('unsnooze')">
      {{ t('Stop snoozing', 'Quitar la posposición') }}
    </button>
    <p class="px-2.5 pb-1 pt-1.5 text-[11.5px] leading-snug text-ink-faint">{{ t('Only for you. It comes back sooner if they write.', 'Solo para ti. Vuelve antes si te escriben.') }}</p>
  </div>
</template>
