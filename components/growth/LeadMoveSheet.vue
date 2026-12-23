<script setup lang="ts">
// Moves a lead to another stage without dragging: a sheet from the bottom on
// a phone, a small dialog from sm up. Opened from a phone card's "Move" and
// from the stage in the lead drawer, which until now only named the stage --
// so a keyboard, or a finger, had no way to move a lead at all.
const props = defineProps<{
  name: string
  current: string
  stages: { key: string; title: string; count: number }[]
}>()
const emit = defineEmits<{ pick: [key: string]; close: [] }>()
const t = useT()

const currentTitle = computed(() => props.stages.find((s) => s.key === props.current)?.title ?? '')
// Where the keyboard lands: the first stage it can move to.
const firstOther = computed(() => props.stages.findIndex((s) => s.key !== props.current))
</script>

<template>
  <UiModal :title="t('Move to another stage', 'Mover a otra etapa')" size="sm" data-test="lead-move-sheet" @close="emit('close')">
    <p class="mb-3 break-words text-[12.5px] text-ink-muted2"><span class="pii">{{ name }}</span> · {{ t(`now in ${currentTitle}`, `ahora en ${currentTitle}`) }}</p>
    <div role="radiogroup" :aria-label="t('Stage', 'Etapa')" class="overflow-hidden rounded-card border border-line">
      <button
        v-for="(stage, i) in stages"
        :key="stage.key"
        type="button"
        role="radio"
        :aria-checked="stage.key === current"
        :disabled="stage.key === current"
        :data-autofocus="i === firstOther ? '' : undefined"
        :data-test="`lead-move-to-${stage.key}`"
        class="flex min-h-[50px] w-full items-center gap-3 px-3.5 text-left text-[14px] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand"
        :class="[
          i < stages.length - 1 ? 'border-b border-line-divider' : '',
          stage.key === current ? 'bg-surface-subtle text-ink-muted' : stage.key === 'lost' ? 'text-danger-text hover:bg-surface-subtle' : 'text-ink-700 hover:bg-surface-subtle',
        ]"
        @click="emit('pick', stage.key)"
      >
        <span
          class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px]"
          :class="stage.key === current ? 'border-brand' : 'border-line-controlHover'"
          aria-hidden="true"
        ><span v-if="stage.key === current" class="h-2.5 w-2.5 rounded-full bg-brand" /></span>
        <span class="min-w-0 flex-1">{{ stage.title }}</span>
        <span v-if="stage.key === current" class="text-[12px]">{{ t('Current', 'Actual') }}</span>
        <span v-else class="tabular-nums text-[11.5px] text-ink-faint">{{ stage.count }}</span>
      </button>
    </div>
  </UiModal>
</template>
