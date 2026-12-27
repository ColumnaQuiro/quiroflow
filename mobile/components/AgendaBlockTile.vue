<script setup lang="ts">
// Blocked time and bands on the agenda, as the web calendar draws them: a
// block is stripes (in its colour when it has one) with what it is for; a
// band is a flat tint behind the visits with its name. A tap opens either in
// BlockTimeSheet, for whoever may change it.
//
// A hold still books: on a band, which blocks nothing, and on somebody else's
// block in the whole clinic's column. `blocking` is the block that closes the
// column it is drawn in, and is marked data-block for the agenda's taps.
import { blockKindName } from '../../utils/blockKinds'
import type { EditedBlock } from '../utils/blockRows'

const props = defineProps<{
  block: EditedBlock
  blocking: boolean
  editable: boolean
  narrow: boolean
  /** Whose it is, when the column does not say so. */
  who?: string | null
}>()
const emit = defineEmits<{ open: [] }>()
const t = useT()

const label = computed(() => {
  const b = props.block
  if (b.band) return b.note || t('Band', 'Franja')
  const kind = blockKindName(b.kind)
  const what = kind ? t(kind.en, kind.es) : t('Blocked', 'Bloqueado')
  return [what, b.note, props.who].filter(Boolean).join(' · ')
})
</script>

<template>
  <component
    :is="editable ? 'button' : 'div'"
    :type="editable ? 'button' : undefined"
    :data-block="blocking ? '' : undefined"
    class="absolute flex items-start overflow-hidden rounded-tile py-1 text-left text-[11.5px] text-ink-muted"
    :class="[block.band ? 'agenda-band' : 'agenda-blocked border border-line', block.color ? 'agenda-tinted' : '', narrow ? 'left-0.5 right-0.5 px-1' : 'left-1 right-1 px-2']"
    :style="block.color ? { '--block-color': block.color } : undefined"
    :aria-label="editable ? (block.band ? t(`Edit band: ${label}`, `Editar franja: ${label}`) : t(`Edit block: ${label}`, `Editar bloqueo: ${label}`)) : undefined"
    :data-cy="block.band ? 'agenda-band' : 'agenda-blocked'"
    @click="editable && emit('open')"
  >
    <span class="min-w-0 truncate" :class="block.color && !block.band ? 'rounded-[4px] bg-surface px-1 text-ink-700' : ''">{{ label }}</span>
  </component>
</template>

<style scoped>
.agenda-blocked {
  /* Theme variables, so the stripes follow a dark theme too. */
  background: repeating-linear-gradient(135deg, rgb(var(--color-line-row)), rgb(var(--color-line-row)) 6px, rgb(var(--color-surface-subtle)) 6px, rgb(var(--color-surface-subtle)) 12px);
}
.agenda-blocked.agenda-tinted {
  border-color: color-mix(in srgb, var(--block-color) 55%, rgb(var(--color-surface)));
  background: repeating-linear-gradient(
    135deg,
    color-mix(in srgb, var(--block-color) 34%, rgb(var(--color-surface))) 0 4px,
    color-mix(in srgb, var(--block-color) 12%, rgb(var(--color-surface))) 4px 10px
  );
}
.agenda-band {
  --band: var(--block-color, rgb(var(--color-ink-500)));
  background: color-mix(in srgb, var(--band) 16%, transparent);
  box-shadow: inset 3px 0 0 var(--band);
}
</style>
