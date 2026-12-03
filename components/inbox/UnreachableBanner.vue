<script setup lang="ts">
import { whatsappUnreachableText } from '../../composables/useWhatsappReach'

// "No le están llegando los WhatsApp": shown on a conversation, above the
// composer, when the patient has stopped receiving the clinic's messages
// (useWhatsappReach). Replying here would only add another grey tick, so it
// says why and points at the phone. Web Inbox and the staff app's both show it.
const props = defineProps<{
  since: string
  /** tel: number to offer a call on, when the host has one. */
  phone?: string | null
  timeZone?: string
}>()

const t = useT()
const text = computed(() => whatsappUnreachableText(props.since, t, props.timeZone))
const tel = computed(() => (props.phone ? `tel:+${props.phone.replace(/\D/g, '')}` : null))
</script>

<template>
  <div role="alert" class="mb-2 flex items-start gap-3 rounded-ctl border border-warning-border bg-warning-bg px-3 py-2.5" data-cy="thread-whatsapp-unreachable">
    <!-- Stroked, not filled: a filled triangle needs a hole of the banner's
    own colour for its "!", which a fixed white gets wrong in dark mode. -->
    <svg width="16" height="16" viewBox="0 0 16 16" class="mt-0.5 shrink-0 text-warning-text" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M7.13 2.5a1 1 0 0 1 1.74 0l5.9 10.25a1 1 0 0 1-.87 1.5H2.1a1 1 0 0 1-.87-1.5Z" />
      <path d="M8 6.2v3.2M8 11.6v.05" />
    </svg>
    <div class="min-w-0 flex-1">
      <p class="text-[13px] font-semibold leading-snug text-warning-text">{{ text.title }}</p>
      <p class="mt-0.5 text-[12.5px] leading-snug text-warning-text">{{ text.detail }}</p>
    </div>
    <a v-if="tel" :href="tel" class="shrink-0 rounded-ctl border border-warning-border bg-surface px-3 py-1.5 text-[12.5px] font-semibold text-ink-900 hover:bg-surface-subtle" data-cy="thread-whatsapp-unreachable-call">
      {{ t('Call', 'Llamar') }}
    </a>
  </div>
</template>
