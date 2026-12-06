<script setup lang="ts">
import { noShowRiskReason, type NoShowRisk } from '../../utils/noShowRisk'

// A visit's no-show risk beside the patient's name: nothing for someone who
// turns up, so it only appears where it is worth a phone call.
//
// `plain`: the web's Mi Día, which is monochrome -- a line icon and the words
// in grey, no coloured pill. The staff app keeps the pill.
const props = defineProps<{ risk: NoShowRisk | null | undefined; plain?: boolean }>()
const t = useT()
const label = computed(() => {
  const r = props.risk
  if (!r || r.level === 'none') return ''
  if (r.level === 'new') return t('First visit', 'Primera visita')
  return r.level === 'high' ? t('No-show risk', 'Riesgo de ausencia') : t('Missed one', 'Faltó una vez')
})
// A first visit is not a mark against anyone: brand, not a warning colour.
const tone = computed(() => (props.risk?.level === 'high' ? 'danger' : props.risk?.level === 'new' ? 'brand' : 'warning'))
</script>

<template>
  <span
    v-if="label && plain"
    class="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[12.5px] text-ink-600"
    :title="risk ? noShowRiskReason(risk, t) : ''"
    data-cy="no-show-risk"
    :data-level="risk?.level"
  >
    <svg v-if="risk?.level !== 'new'" class="h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M8 5v3.5M8 11h.01" stroke-linecap="round" /></svg>
    <svg v-else class="h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><circle cx="8" cy="5.5" r="2.5" /><path d="M3 13.5c.6-2.4 2.6-4 5-4s4.4 1.6 5 4" stroke-linecap="round" /></svg>
    {{ label }}
  </span>
  <UiPill
    v-else-if="label"
    :tone="tone"
    class="shrink-0 whitespace-nowrap"
    :title="risk ? noShowRiskReason(risk, t) : ''"
    data-cy="no-show-risk"
    :data-level="risk?.level"
  >{{ label }}</UiPill>
</template>
