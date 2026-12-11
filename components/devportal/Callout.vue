<script setup lang="ts">
withDefaults(defineProps<{ tone?: 'info' | 'warning' | 'success' }>(), { tone: 'info' })

// A rule on the left in the tone's colour and nothing else: the text stays the
// page's own colour, so a callout reads as an aside rather than an alert. A
// <blockquote>, so the page's Markdown shows it as a quote with its label.
const TONE: Record<string, { border: string; label: string; text: string }> = {
  info: { border: 'border-line-control', label: 'Note', text: 'text-ink-900' },
  warning: { border: 'border-warning-accent', label: 'Warning', text: 'text-warning-text' },
  success: { border: 'border-success-accent', label: 'Tip', text: 'text-success-text' },
}
</script>

<template>
  <blockquote class="my-5 border-l-2 py-0.5 pl-4 text-[14px] leading-[1.7] text-ink-muted2" :class="TONE[tone]!.border">
    <strong class="font-semibold" :class="TONE[tone]!.text">{{ TONE[tone]!.label }}:</strong>
    <slot />
  </blockquote>
</template>
