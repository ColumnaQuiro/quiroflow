<script setup lang="ts">
import { PREVIEW_APPOINTMENTS, PREVIEW_DAYS, PREVIEW_SLOTS, PREVIEW_WEEK } from './previewFixtures'

const t = useT()

// The staff sign-in shows the same calendar under its own heading.
const props = defineProps<{ eyebrow?: string; title?: string; body?: string }>()

// Every visit in the same grey: the preview shows the shape of a week, and
// colour is kept for the one button on the left.
const TONE = {
  brand: { box: 'bg-surface-subtle border-line', dot: 'bg-ink-500' },
  success: { box: 'bg-surface-subtle border-line', dot: 'bg-ink-500' },
  neutral: { box: 'bg-surface-subtle border-line', dot: 'bg-ink-faint' },
}

function at(day: number, slot: number) {
  return PREVIEW_APPOINTMENTS.find((a) => a.day === day && a.slot === slot)
}
</script>

<template>
  <OnboardingPreview
    :eyebrow="props.eyebrow ?? t('What it looks like inside', 'Así se ve por dentro')"
    :title="props.title ?? t('Every appointment knows its clinic and room', 'Cada cita sabe en qué clínica y sala está')"
    :body="props.body"
  >
    <OnboardingPreviewFragment>
      <div class="flex items-center gap-3 border-b border-line-divider px-4 py-[13px]">
        <span class="text-[14px] font-normal text-ink-900">{{ t(PREVIEW_WEEK.label, PREVIEW_WEEK.labelEs) }}</span>
        <span class="text-[12.5px] text-ink-muted">Valencia</span>
        <span class="flex-1" />
        <span class="flex items-center gap-1 text-[12.5px] text-ink-muted">
          Sala 1
          <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" class="h-3 w-3"><path d="M4 6.5L8 10.5L12 6.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </span>
      </div>

      <div class="grid" style="grid-template-columns: 54px repeat(5, minmax(0, 1fr))">
        <div class="h-[34px] border-b border-line-divider" />
        <div
          v-for="day in PREVIEW_DAYS"
          :key="day.date"
          class="flex h-[34px] items-center gap-[5px] border-b border-l border-line-divider pl-[9px]"
        >
          <span class="text-[12px] font-normal text-ink-900">{{ t(day.name, day.nameEs) }}</span>
          <span class="text-[12px] text-ink-muted">{{ day.date }}</span>
        </div>

        <template v-for="(slot, row) in PREVIEW_SLOTS" :key="slot">
          <div class="h-[62px] pr-2 pt-[5px] text-right" :class="row < PREVIEW_SLOTS.length - 1 && 'border-b border-line-divider'">
            <span class="text-[11px] text-ink-muted">{{ slot }}</span>
          </div>
          <div
            v-for="(day, col) in PREVIEW_DAYS"
            :key="day.date"
            class="h-[62px] border-l border-line-divider p-1"
            :class="row < PREVIEW_SLOTS.length - 1 && 'border-b'"
          >
            <div
              v-if="at(col, row)"
              class="flex h-full flex-col gap-[3px] rounded-ctlSm border px-2 py-1.5"
              :class="TONE[at(col, row)!.tone].box"
            >
              <div class="flex items-center gap-[5px]">
                <span class="h-[5px] w-[5px] shrink-0 rounded-full" :class="TONE[at(col, row)!.tone].dot" />
                <span class="truncate text-[11.5px] font-normal text-ink-900">{{ t(at(col, row)!.patient, at(col, row)!.patientEs ?? at(col, row)!.patient) }}</span>
              </div>
              <span class="truncate text-[11px] text-ink-500">{{ t(at(col, row)!.detail, at(col, row)!.detailEs) }}</span>
            </div>
          </div>
        </template>
      </div>
    </OnboardingPreviewFragment>
  </OnboardingPreview>
</template>
