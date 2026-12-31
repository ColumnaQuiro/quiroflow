<script setup lang="ts">
import { BLOCK_COLORS } from '~/utils/calendarPalette'

// The colour of a block or a band: the nine presets on one row, "Sin color"
// ('' -- the grey stripes every block had before colours), and beside the
// code the system's own picker for any other. No red among the presets: on
// the agenda red means money owed.
const model = defineModel<string>({ required: true })
const t = useT()
const labelId = useId()
const chosen = computed(() => BLOCK_COLORS.find((c) => c.hex === model.value) ?? null)
const { isCustom, pickerValue, input, onPick, code, codeErrorId, codeError, onCodeInput, onCodeLeave, pickPreset, warnings, rainbow } = useColorCode(model, {
  presets: () => BLOCK_COLORS.map((c) => c.hex),
  set: (hex) => (model.value = hex),
})

defineExpose({
  /** Settles the code as typed; false while it is half-written, which would save the colour before it. */
  settle() {
    onCodeLeave()
    return !codeError.value
  },
})
</script>

<template>
  <div>
    <div role="radiogroup" :aria-labelledby="labelId">
      <div class="flex items-baseline justify-between">
        <span :id="labelId" class="text-[14px] text-ink-900">{{ t('Colour', 'Color') }}</span>
        <button
          type="button"
          role="radio"
          :aria-checked="model === ''"
          data-cy="block-color-none"
          class="rounded-ctlSm text-[13px] outline-none focus-visible:shadow-focus"
          :class="model === '' ? 'text-ink-900' : 'text-ink-muted hover:text-ink-900 hover:underline'"
          @click="pickPreset('')"
        >{{ t('No colour', 'Sin color') }}</button>
      </div>
      <div class="mt-2 grid grid-cols-9 justify-items-start">
        <button
          v-for="c in BLOCK_COLORS"
          :key="c.hex"
          type="button"
          role="radio"
          :aria-checked="model === c.hex"
          :title="t(c.en, c.es)"
          :aria-label="t(c.en, c.es)"
          data-cy="block-color"
          :data-color="c.hex"
          class="flex h-[34px] w-[34px] items-center justify-center rounded-full border-2 outline-none focus-visible:shadow-focus"
          :class="model === c.hex ? 'border-ink-900' : 'border-transparent hover:border-line-controlHover'"
          @click="pickPreset(c.hex)"
        >
          <span class="h-[26px] w-[26px] rounded-full" :style="{ background: c.hex }" />
        </button>
      </div>
    </div>
    <div class="mt-2.5 flex gap-2">
      <label
        class="relative flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-ctl focus-within:shadow-focus"
        :class="isCustom ? 'border-2 border-ink-900' : 'border border-line-control hover:border-line-controlHover'"
        :title="t('Choose any colour', 'Elige cualquier color')"
      >
        <span class="h-[26px] w-[26px] rounded-full" :style="{ background: rainbow }" aria-hidden="true" />
        <input ref="input" type="color" :value="pickerValue" :aria-label="t('Choose any colour', 'Elige cualquier color')" class="absolute inset-0 h-full w-full cursor-pointer opacity-0" data-cy="block-color-any" @input="onPick" />
      </label>
      <label
        class="flex h-10 min-w-0 flex-1 items-center gap-1.5 rounded-ctl border px-3 text-[13px] text-ink-muted focus-within:border-brand"
        :class="codeError ? 'border-danger-text' : 'border-line-control hover:border-line-controlHover'"
      >
        {{ t('Code', 'Código') }}
        <span aria-hidden="true">#</span>
        <input
          :value="code"
          type="text"
          autocomplete="off"
          autocapitalize="characters"
          spellcheck="false"
          :aria-invalid="codeError ? true : undefined"
          :aria-describedby="codeError ? codeErrorId : undefined"
          class="w-0 min-w-0 flex-1 bg-transparent text-[14px] uppercase tabular-nums text-ink-900 outline-none touch:text-[16px]"
          data-cy="block-color-code"
          @input="onCodeInput"
          @focus="($event.target as HTMLInputElement).select()"
          @blur="onCodeLeave"
          @keydown.enter.prevent="onCodeLeave"
        />
      </label>
      <span
        class="h-10 w-10 shrink-0 rounded-ctl"
        :class="model ? '' : 'cal-block-swatch-none border border-line'"
        :style="model ? { background: model } : undefined"
        :title="chosen ? t(chosen.en, chosen.es) : model || t('No colour', 'Sin color')"
        data-cy="block-color-preview"
        aria-hidden="true"
      />
    </div>
    <p v-if="codeError" :id="codeErrorId" role="alert" class="mt-1.5 text-[12.5px] text-danger-text" data-cy="block-color-error">{{ codeError }}</p>
    <p v-for="w in warnings" :key="w" class="mt-1.5 text-[12.5px] text-warning-text">{{ w }}</p>
  </div>
</template>

<style scoped>
/* "No colour" is the block as it has always looked: grey stripes. */
.cal-block-swatch-none {
  background: repeating-linear-gradient(135deg, rgb(var(--color-cal-block-stripe)) 0 3px, rgb(var(--color-surface)) 3px 7px);
}
</style>
