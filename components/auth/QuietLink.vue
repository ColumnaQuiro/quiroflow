<script setup lang="ts">
// "¿Eres paciente? Entra aquí": a grey question and an ink link, underlined
// with a hairline. The secondary way out of a sign-in screen, as text rather
// than a button, so the only colour on the screen stays on the primary one.
defineProps<{ to: string; label: string }>()
</script>

<template>
  <p class="text-center text-[13.5px] text-ink-muted">
    <slot />
    {{ ' ' }}<NuxtLink
      :to="to"
      class="text-ink-900 underline decoration-line-control underline-offset-[3px] outline-none hover:decoration-ink-900 focus-visible:shadow-focus"
    >{{ label }}</NuxtLink>
  </p>
</template>
