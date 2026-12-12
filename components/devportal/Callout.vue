<script setup lang="ts">
withDefaults(defineProps<{ tone?: 'info' | 'warning' | 'success' }>(), { tone: 'info' })
const { tr } = useDevPortal()

// A rule on the left in the tone's colour and nothing else: the text stays the
// page's own colour, so a callout reads as an aside rather than an alert. A
// <blockquote>, so the page's Markdown shows it as a quote with its label.
const TONE: Record<string, { border: string; label: [string, string]; text: string }> = {
  info: { border: 'border-line-control', label: ['Note', 'Nota'], text: 'text-ink-900' },
  warning: { border: 'border-warning-accent', label: ['Warning', 'Atención'], text: 'text-warning-text' },
  success: { border: 'border-success-accent', label: ['Tip', 'Consejo'], text: 'text-success-text' },
}
</script>

<template>
  <blockquote class="my-5 border-l-2 py-0.5 pl-4 text-[14px] leading-[1.7] text-ink-muted2" :class="TONE[tone]!.border">
    <strong class="font-semibold" :class="TONE[tone]!.text">{{ tr(...TONE[tone]!.label) }}:</strong>
    <slot />
  </blockquote>
</template>
