<script setup lang="ts">
// The bar every full-height screen opens with: the same height, type and back
// chevron everywhere (there were five variants). `back` shows the chevron and
// emits `back`; `backHidden` hides it at a width where the screen sits beside
// its list (the iPad split views). Anything on the right goes in the slot.
//
// It is the screen's head (assets/css/main.css): the page's own white, with a
// hairline under it unless `lip="none"`, where the head carries on below it
// (My Day's figures, a calendar's toolbar). `lip="surface"` is kept for the
// screens that pass it and draws the same. `sub` is a line under the title,
// for the screens whose title alone does not say whose it is.
withDefaults(defineProps<{ title: string; back?: boolean; backHiddenClass?: string; lip?: 'sheet' | 'surface' | 'none'; sub?: string }>(), { lip: 'sheet', sub: undefined, backHiddenClass: undefined })
const emit = defineEmits<{ back: [] }>()
const t = useT()
</script>

<template>
  <div class="qf-plane shrink-0 px-3 md:px-5" :class="[lip !== 'none' && 'qf-lip qf-fade', lip === 'surface' && 'qf-lip-surface']">
    <div class="flex min-h-14 items-center gap-2 pt-1">
      <button
        v-if="back"
        type="button"
        class="-ml-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-900 active:bg-surface-subtle"
        :class="backHiddenClass"
        :aria-label="t('Back', 'Atrás')"
        data-cy="page-back"
        @click="emit('back')"
      >
        <AppChevron dir="left" :size="24" />
      </button>
      <div class="min-w-0 flex-1" :class="back ? '' : 'pl-1'">
        <h1 v-if="title" class="truncate text-[22px] font-semibold leading-tight tracking-[-0.02em] text-ink-900">{{ title }}</h1>
        <p v-if="sub" class="truncate text-[13.5px] text-ink-muted">{{ sub }}</p>
      </div>
      <slot />
    </div>
  </div>
</template>
