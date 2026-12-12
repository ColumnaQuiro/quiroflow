<script setup lang="ts">
// The small hairline tag beside a paid part of Settings › App de pacientes
// (Marca, White label, and the plans that are not included). The canvas said
// «Extra»; «Complemento» is the word the Subscription page already uses for
// an add-on, so it says that.
const t = useT()
</script>

<template>
  <span class="inline-flex h-[18px] shrink-0 items-center rounded-[4px] border border-line-control px-1.5 text-[11px] font-normal text-ink-500" data-cy="addon-tag">{{ t('Add-on', 'Complemento') }}</span>
</template>
