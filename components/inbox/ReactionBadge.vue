<script setup lang="ts">
// The reactions on a message, drawn the way WhatsApp draws them: a small
// round chip hanging off the bottom of the bubble it reacts to, on the
// bubble's outer side -- the patient's and the clinic's together, and one
// emoji with a 2 when both chose the same. The bubble's wrapper must be
// `relative`, with room below it for the chip (it overlaps the bubble's edge
// by half its height). Shared by the web Inbox, its lead threads and the
// staff app's Inbox.
const props = defineProps<{ contact?: string | null; clinic?: string | null; side: 'left' | 'right' }>()
const t = useT()

const emojis = computed(() => [...new Set([props.contact, props.clinic].filter((e): e is string => !!e))])
const both = computed(() => Boolean(props.contact && props.clinic))
const label = computed(() =>
  [
    props.contact ? t(`Reacted with ${props.contact}`, `Ha reaccionado con ${props.contact}`) : null,
    props.clinic ? t(`You reacted with ${props.clinic}`, `Has reaccionado con ${props.clinic}`) : null,
  ]
    .filter(Boolean)
    .join(' · '),
)
</script>

<template>
  <span
    v-if="emojis.length"
    class="pointer-events-none absolute -bottom-[14px] z-[1] flex h-[24px] min-w-[24px] items-center justify-center gap-0.5 rounded-pill border border-line bg-surface px-1.5 text-[14px] leading-none shadow-card"
    :class="side === 'right' ? 'right-2' : 'left-2'"
    role="img"
    :aria-label="label"
    data-cy="message-reaction"
  >
    <span v-for="e in emojis" :key="e">{{ e }}</span>
    <span v-if="both && emojis.length === 1" class="ml-0.5 text-[11px] text-ink-muted">2</span>
  </span>
</template>
