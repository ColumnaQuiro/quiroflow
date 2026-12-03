<script setup lang="ts">
// "You can't see this" for a report, or for one block of a report page.
//
// A report that a role cannot see used to render anyway, with every figure at
// 0 €: a front-desk role with "Only their own figures" is pinned to itself,
// and someone who sees no patients has no takings of their own. That reads as
// a bug or an empty month, not as a permission. This says which it is, and
// who can change it.
//
// `compact` is the block-sized version, for a report page where some blocks
// show and others do not. Shared with the app (mobile/ renders
// components/reports/Block.vue), so nothing here may need the account store.
const props = withDefaults(
  defineProps<{
    /** Why, in a sentence: which permission or which setting of the role stands in the way. */
    reason?: string | null
    /** A block on a report page rather than a whole report. */
    compact?: boolean
    /** Only an owner can ever see it (commissions, profitability): no role grants it, so do not send them to Roles. */
    ownerOnly?: boolean
  }>(),
  { reason: null, compact: false, ownerOnly: false },
)

const t = useT()
const title = computed(() => (props.compact ? t("You don't have permission to see this figure", 'No tienes permiso para ver esta cifra') : t("You don't have permission to see this report", 'No tienes permiso para ver este informe')))
const who = computed(() =>
  props.ownerOnly
    ? t('Only the clinic owner can see it.', 'Solo puede verlo el propietario de la clínica.')
    : t('The clinic owner can give it to you in Settings → Roles.', 'Puede dártelo el propietario de la clínica en Ajustes → Roles.'))
// One string, so the space between the two sentences survives the template
// compiler (it trims whitespace between a <template> and an interpolation).
const text = computed(() => (props.reason ? `${props.reason} ${who.value}` : who.value))
</script>

<template>
  <!-- The icon sits on the title's line rather than in a column of its own:
  a block can be a quarter of the page wide, and a second column left the
  sentence a word or two per line. -->
  <div v-if="compact" class="min-w-0 rounded-ctl border border-line-divider bg-surface-subtle px-3 py-2.5 text-[12.5px] leading-snug" data-cy="report-no-permission" role="note">
    <p class="flex items-start gap-1.5 font-medium text-ink-900">
      <svg class="mt-[2px] shrink-0 text-ink-muted" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
      </svg>
      <span>{{ title }}</span>
    </p>
    <p class="mt-1 text-ink-muted2 [overflow-wrap:anywhere]">{{ text }}</p>
  </div>

  <UiEmptyState v-else :title="title" :description="text" data-cy="report-no-permission">
    <template #icon>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
      </svg>
    </template>
  </UiEmptyState>
</template>
