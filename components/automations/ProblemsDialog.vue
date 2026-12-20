<script setup lang="ts">
import type { Problem } from '~/utils/automationTree'

// "Faltan N cosas para activarla": what is missing, one row each, with a way
// to the step it belongs to. Leaving it paused is always possible -- the
// quiet action on the left of the primary one, which goes to the first step
// that needs something.

const props = defineProps<{
  problems: Problem[]
  draftLabel?: string | null
  busy?: boolean
  /** What and where a step is, under its problem ("WhatsApp · recuperar_revision"). */
  where?: (stepId: string) => string
}>()
const emit = defineEmits<{ draft: []; review: []; goto: [stepId: string | null] }>()
const t = useT()
const n = computed(() => props.problems.length)
const title = computed(() => n.value === 1
  ? t('1 thing is missing to switch it on', 'Falta 1 cosa para activarla')
  : t(`${n.value} things are missing to switch it on`, `Faltan ${n.value} cosas para activarla`))
const firstStep = computed(() => props.problems.find((p) => p.stepId)?.stepId ?? null)
</script>

<template>
  <UiModal :title="title" size="md" :busy="busy" @close="emit('review')">
    <ul class="-mt-1 flex flex-col border-t border-line-row" data-test="problems-list">
      <li v-for="(p, i) in problems" :key="i" class="flex items-center gap-4 border-b border-line-row py-3">
        <div class="min-w-0 flex-1">
          <p class="text-[14.5px] text-ink-900">{{ t(p.message[0], p.message[1]) }}</p>
          <p v-if="p.stepId && where?.(p.stepId)" class="mt-0.5 truncate text-[13px] text-ink-muted">{{ where(p.stepId) }}</p>
        </div>
        <button v-if="p.stepId" type="button" class="shrink-0 text-[13.5px] text-ink-900 underline underline-offset-2 hover:text-brand-text touch:min-h-11" data-test="problem-goto" @click="emit('goto', p.stepId)">{{ t('Go to the step', 'Ir al paso') }}</button>
      </li>
    </ul>
    <template #footer>
      <UiBtn variant="ghost" :disabled="busy" data-test="problems-draft" @click="emit('draft')">{{ draftLabel ?? t('Leave as draft', 'Dejar en borrador') }}</UiBtn>
      <UiBtn variant="primary" data-test="problems-review" @click="firstStep ? emit('goto', firstStep) : emit('review')">{{ firstStep ? t('Go to the first', 'Ir al primero') : t('Review', 'Revisar') }}</UiBtn>
    </template>
  </UiModal>
</template>
