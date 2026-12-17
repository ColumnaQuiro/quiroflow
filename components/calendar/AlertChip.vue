<script setup lang="ts">
// An alert on an appointment, drawn the way the calendar canvas's option E
// lays it out ("Ficha con el dato", artboard F2-Iconos-Claros, chosen on
// 1 Dec 2026): a SOLID silhouette inside a chip of its own colour, with the
// datum written beside it where there is one -- "30,00 €", "5/10", "2".
//
// The stroke icons before it (1.75-2.4px lines with a "!" or a strike inside)
// smudged at the 11-12px a block draws them, and two of them differed only in
// tint. A filled shape keeps its outline at that size, each alert has a shape
// of its own, and the number says what the icon would have to be learnt for.
//
// Solid red and orange are the urgent ones (money owed, a red flag, a bono on
// its last session); the rest sit in a light tint. The chip carries its own
// background, so it reads the same on any appointment-type colour. Colours
// are theme tokens: the -on text inverts with the fill in dark mode.
//
// The block, the gear's preview and the legend all draw these, on web and in
// the app (mobile/ imports this directory), so a key never describes a
// slightly different shape from the one on the grid.
export type AlertChipKind = 'owes' | 'bono' | 'bonoEnding' | 'redFlag' | 'forms' | 'noNext' | 'birthday'

const props = withDefaults(
  defineProps<{
    kind: AlertChipKind
    /** The datum: "30,00 €", "5/10", "2". None draws the glyph alone. */
    text?: string | null
    /** Height in px; the glyph and the type scale from it. */
    size?: number
    /** What it means, in words, for the title and screen readers. */
    label: string
  }>(),
  { text: null, size: 14 },
)

// Filled glyphs on a 24 grid. fill-rule evenodd: a shape inside another is a
// hole (the card's stripe, the clipboard's lines, the calendar's "+").
const GLYPH: Record<AlertChipKind, string | null> = {
  // Money owed is the amount itself; with no amount, a "€".
  owes: null,
  bono: 'M3 6h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4zM13.5 8h2.2v2.6h-2.2zM13.5 13.4h2.2V16h-2.2z',
  bonoEnding: 'M3 6h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4zM13.5 8h2.2v2.6h-2.2zM13.5 13.4h2.2V16h-2.2z',
  redFlag: 'M4.5 3h2.2v18H4.5zM6.7 4H20l-3.4 4.75L20 13.5H6.7z',
  forms:
    'M6 4.5h2.5v2h7v-2H18a1.5 1.5 0 0 1 1.5 1.5v14a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 20V6A1.5 1.5 0 0 1 6 4.5zM9 2.5h6V6H9zM8 11h8v2.2H8zM8 15.5h5.5v2.2H8z',
  noNext:
    'M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM7 1.5h2.2V4H7zM14.8 1.5H17V4h-2.2zM10.9 9h2.2v3.4h3.4v2.2h-3.4V18h-2.2v-3.4H7.5v-2.2h3.4z',
  // A cake with one candle: the flame, the candle, the iced top tier and the base.
  birthday:
    'M12 1.5c1.3 1.5 1.9 2.5 1.9 3.3a1.9 1.9 0 0 1-3.8 0c0-.8.6-1.8 1.9-3.3zM10.9 7.6h2.2v3.4h-2.2zM5 11.5h14a1.5 1.5 0 0 1 1.5 1.5v2.6h-17V13A1.5 1.5 0 0 1 5 11.5zM3.5 17.2h17v4.3h-17z',
}

const TONE: Record<AlertChipKind, string> = {
  owes: 'bg-danger-text text-danger-on',
  redFlag: 'bg-danger-text text-danger-on',
  bonoEnding: 'bg-warning-accent text-warning-on',
  bono: 'bg-brand-tint text-brand-text ring-1 ring-inset ring-brand-tintBorder',
  forms: 'bg-warning-bg text-warning-text ring-1 ring-inset ring-warning-accent/40',
  noNext: 'bg-surface text-ink-700 ring-1 ring-inset ring-line-control',
  birthday: 'bg-info-bg text-info-text ring-1 ring-inset ring-info-accent/40',
}

const glyph = computed(() => GLYPH[props.kind])
const shown = computed(() => props.text ?? (props.kind === 'owes' ? currencySymbol() : null))
const box = computed(() => {
  const s = props.size
  return {
    height: `${s}px`,
    minWidth: `${s}px`,
    padding: shown.value && glyph.value ? `0 ${Math.round(s * 0.28)}px` : shown.value ? `0 ${Math.round(s * 0.3)}px` : '0',
    borderRadius: `${Math.max(3, Math.round(s * 0.28))}px`,
    gap: `${Math.max(2, Math.round(s * 0.16))}px`,
  }
})
const glyphPx = computed(() => Math.round(props.size * 0.72))
const textStyle = computed(() => ({ fontSize: `${Math.max(9.5, Math.round(props.size * 0.7 * 2) / 2)}px` }))
</script>

<template>
  <span
    class="inline-flex shrink-0 items-center justify-center leading-none"
    :class="TONE[kind]"
    :style="box"
    :title="label"
    role="img"
    :aria-label="label"
    :data-alert="kind"
  >
    <svg v-if="glyph" :width="glyphPx" :height="glyphPx" viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true" class="block shrink-0"><path :d="glyph" /></svg>
    <span v-if="shown" class="whitespace-nowrap tabular-nums font-semibold tracking-[-0.02em]" :style="textStyle" aria-hidden="true">{{ shown }}</span>
  </span>
</template>
