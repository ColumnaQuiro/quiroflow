<script setup lang="ts">
import { BUILDER_STAGES, type BuilderStage } from '~/composables/useBuilderStage'
import { isBroadcastRule } from '~/composables/useAutomationBuilder'
import { ONE_OFF_SEND_TONE, oneOffSendLabel, oneOffSendStatus } from '~/utils/oneOffSendStatus'

// The builder's four steps in a row: kind and channel, when, the flow, and
// the review. Any of them can be opened at any time -- they edit one draft,
// saved as it changes -- so this is a way around, not a gate. On the right,
// how many patients it reaches today, on every step (a group only: an event
// automation has no population to count), and the way to the next step.

const props = defineProps<{ modelValue: BuilderStage }>()
const emit = defineEmits<{ 'update:modelValue': [BuilderStage] }>()
const t = useT()
const audience = useSharedSegmentPreview()

const LABELS: Record<BuilderStage, [string, string]> = {
  type: ['Kind and channel', 'Tipo y canal'],
  when: ['When', 'Cuándo'],
  flow: ['Flow', 'Flujo'],
  review: ['Review', 'Revisar'],
}
const index = computed(() => BUILDER_STAGES.indexOf(props.modelValue))
const next = computed(() => BUILDER_STAGES[index.value + 1] ?? null)
const count = computed(() => (audience?.isGroup.value ? audience.preview.value?.count : undefined))

// A saved one-off send says where it stands -- scheduled, going out, sent --
// as the Sends list does (utils/oneOffSendStatus.ts).
const b = useBuilder()
const { timeZone } = useAccountTimeZone()
const sendStatus = computed(() => {
  if (b.isNew.value || !isBroadcastRule(b.draft.value.rule)) return null
  const live = b.stats.value.rule
  return oneOffSendStatus(
    { enabled: b.draft.value.enabled, segment: b.draft.value.rule.segment, segment_last_run_at: b.lastRunAt.value },
    { running: (live?.inside ?? 0) - (live?.failedRuns ?? 0) },
  )
})
</script>

<template>
  <div class="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line bg-surface px-4 py-2 sm:px-5" data-test="builder-stepper">
    <nav class="flex flex-wrap items-center gap-1" :aria-label="t('Steps', 'Pasos')">
      <template v-for="(s, i) in BUILDER_STAGES" :key="s">
        <span v-if="i > 0" class="h-px w-4 bg-line-control sm:w-6" aria-hidden="true" />
        <button
          type="button"
          class="flex h-8 items-center gap-2 rounded-ctl px-2 text-[13px] touch:h-11"
          :class="s === modelValue ? 'bg-brand-tint font-semibold text-ink-900' : 'text-ink-muted hover:bg-surface-subtle hover:text-ink-700'"
          :aria-current="s === modelValue ? 'step' : undefined"
          :data-test="`stage-${s}`"
          @click="emit('update:modelValue', s)"
        >
          <span
            class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold"
            :class="s === modelValue ? 'bg-brand text-brand-on' : i < index ? 'bg-ink-900 text-surface' : 'border border-line-controlHover text-ink-muted'"
            aria-hidden="true"
          >
            <svg v-if="i < index" width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
            <template v-else>{{ i + 1 }}</template>
          </span>
          {{ t(LABELS[s][0], LABELS[s][1]) }}
        </button>
      </template>
    </nav>
    <div class="flex items-center gap-2">
      <UiPill v-if="sendStatus" :tone="ONE_OFF_SEND_TONE[sendStatus.state]" dot :data-test="`builder-send-status-${sendStatus.state}`">{{ oneOffSendLabel(sendStatus, t, timeZone) }}</UiPill>
      <span v-if="count !== undefined" class="inline-flex h-7 items-center gap-1.5 rounded-pill bg-brand-tint px-3 text-[12.5px] font-semibold text-brand-text" data-test="builder-count">
        <span class="font-mono">{{ count }}</span>{{ t('patients', 'pacientes') }}
      </span>
      <UiBtn v-if="next && modelValue === 'flow'" size="sm" variant="primary" data-test="stage-next" @click="emit('update:modelValue', next)">{{ t('Next: review', 'Siguiente: revisar') }}</UiBtn>
    </div>
  </div>
</template>
