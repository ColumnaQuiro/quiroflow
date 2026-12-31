<script setup lang="ts">
import type { PostureView, ViewMetrics } from '../../utils/posture'
import { COMPARE_METRICS, compareBar, compareHighlights, comparePosture, uncomparedPlanes, type CompareAudience, type CompareRow, type UncomparedPlane } from '../../utils/postureCompare'

// Two posture assessments, measure by measure: what each number was, what it
// is now, and whether that is better -- said in words as well as in colour.
// The record reads as a sentence and a table of what changed, the rest behind
// "See all" (components/posture/Section.vue); the patient sees the four their
// chart explains, in their own words, each with where it sits against aligned
// (components/patient/PostureProgress.vue). The
// arithmetic is utils/postureCompare.ts, which the comparison PDF reads too;
// the words are said here through t(), so they follow the interface language
// (the PDF's follow the patient's).
// Shared with mobile/, so its imports are relative.
const props = withDefaults(
  defineProps<{
    before: Partial<Record<PostureView, ViewMetrics>>
    after: Partial<Record<PostureView, ViewMetrics>>
    beforeAt: string
    afterAt: string
    audience?: CompareAudience
  }>(),
  { audience: 'staff' },
)

const t = useT()
const locale = computed(() => t('en-GB', 'es-ES'))
// Which rows there are does not depend on the language; their labels are read below.
const comparison = computed(() => comparePosture(props.before, props.after, 'en', props.audience))
const label = (r: CompareRow) => {
  const m = COMPARE_METRICS.find((x) => x.key === r.key)!
  const pair = props.audience === 'patient' ? m.plain : m.label
  return t(pair.en, pair.es)
}
// The record's table opens on what changed, topped up to five when little did.
const showAll = ref(false)
const shortKeys = computed(() => {
  const rows = comparison.value.rows
  const changed = rows.filter((r) => r.verdict !== 'same')
  const fill = rows.filter((r) => r.verdict === 'same').slice(0, Math.max(0, 5 - changed.length))
  return new Set([...changed, ...fill].map((r) => r.key))
})
const tone = computed(() => (comparison.value.better ? 'better' : comparison.value.worse ? 'worse' : 'same'))

const shortDay = (iso: string) => new Date(iso).toLocaleDateString(regionalLocale(locale.value), { day: 'numeric', month: 'short' })
const value = (n: number, unit: string) => `${(Math.round(n * 10) / 10 || 0).toLocaleString(locale.value, { maximumFractionDigits: 1 })}${unit === '°' ? '°' : ` ${unit}`}`
const delta = (r: CompareRow) => `${r.delta > 0 ? '+' : r.delta < 0 ? '−' : ''}${value(Math.abs(r.delta), r.unit)}`
const verdictLabel = (r: CompareRow) =>
  r.verdict === 'better' ? (props.audience === 'patient' ? t("You're improving", 'Vas mejor') : t('Better', 'Mejora')) : r.verdict === 'worse' ? t('To watch', 'A vigilar') : t('Same', 'Igual')

// A label inside a sentence: lower case, except in German, whose nouns keep their capital.
const inline = (r: CompareRow) => (locale.value.startsWith('de') ? label(r) : label(r).toLowerCase())

// The same summary as the PDF's compareHeadline and compareSentence.
const headline = computed(() => {
  const c = comparison.value
  const n = c.rows.length
  if (!n) return t('These two assessments share no view to compare.', 'Estas dos valoraciones no tienen fotos de la misma vista que comparar.')
  if (c.better) return c.better === 1 ? t(`1 of ${n} measurements improved`, `1 de ${n} medidas mejora`) : t(`${c.better} of ${n} measurements improved`, `${c.better} de ${n} medidas mejoran`)
  if (c.worse) return t(`${c.worse} of ${n} measurements to watch`, `${c.worse} de ${n} medidas a vigilar`)
  return t('The measurements are much the same', 'Las medidas se mantienen parecidas')
})
const sentence = computed(() => {
  const c = comparison.value
  if (!c.rows.length) return ''
  const h = compareHighlights(c)
  const list = (rows: CompareRow[]) =>
    new Intl.ListFormat(locale.value, { style: 'long', type: 'conjunction' }).format(
      rows.map((r) => t(`${inline(r)} (from ${value(r.before, r.unit)} to ${value(r.after, r.unit)})`, `${inline(r)} (de ${value(r.before, r.unit)} a ${value(r.after, r.unit)})`)),
    )
  const out: string[] = []
  if (h.better.length) out.push(t(`What improved most: ${list(h.better)}.`, `Lo que más ha mejorado: ${list(h.better)}.`))
  if (h.worse.length) out.push(t(`To watch: ${list(h.worse)}.`, `A vigilar: ${list(h.worse)}.`))
  if (!h.better.length && !h.worse.length) out.push(t('The measurements are much the same in both assessments.', 'Las medidas se mantienen parecidas entre las dos valoraciones.'))
  else if (h.same) out.push(h.same === 1 ? t('The other measurement is much the same.', 'La otra medida se mantiene parecida.') : t('The rest is much the same.', 'El resto se mantiene parecido.'))
  return out.join(' ')
})
const verdictWord = (r: CompareRow) => (r.verdict === 'better' ? `${t('Better', 'Mejora')} ${value(Math.abs(r.delta), r.unit)}` : r.verdict === 'worse' ? `${t('Worse', 'Empeora')} ${value(Math.abs(r.delta), r.unit)}` : t('Same', 'Igual'))
// A plane the two share no view of (one from the front, the other from the
// back, say): said in a line, so a frontal row is not just missing.
const uncompared = computed(() => uncomparedPlanes(props.before, props.after))
const viewWords = (v: PostureView | null) =>
  v === 'front' ? t('the front photo', 'la foto de frente') : v === 'back' ? t('the back photo', 'la foto de espalda') : v === 'right' ? t('the right side', 'la del lado derecho') : v === 'left' ? t('the left side', 'la del lado izquierdo') : t('no photo from there', 'ninguna foto de ese lado')
const uncomparedLine = (u: UncomparedPlane) => {
  const plane = u.plane === 'front' ? t('From the front', 'De frente') : t('From the side', 'De lado')
  const [b, a] = [viewWords(u.before), viewWords(u.after)]
  return t(
    `${plane}, not compared: ${shortDay(props.beforeAt)} has ${b} and ${shortDay(props.afterAt)} ${a}. Only photos of the same view are compared.`,
    `${plane}, sin comparar: el ${shortDay(props.beforeAt)} tiene ${b} y el ${shortDay(props.afterAt)}, ${a}. Solo se comparan fotos de la misma vista.`,
  )
}
const pct = (f: number) => `${(f * 100).toFixed(1)}%`
function bar(r: CompareRow) {
  const b = compareBar(r)
  return { ...b, from: Math.min(b.before, b.after), width: Math.abs(b.after - b.before) }
}
</script>

<template>
  <div class="flex flex-col gap-3" data-cy="posture-comparison" :data-better="comparison.better" :data-worse="comparison.worse" :data-same="comparison.same">
    <template v-if="audience === 'staff'">
      <p v-if="comparison.rows.length" class="text-[14px] leading-relaxed text-ink-700"><span class="font-medium text-ink-900" data-cy="posture-comparison-headline">{{ headline }}</span>. <span data-cy="posture-comparison-sentence">{{ sentence }}</span></p>
      <p v-else class="text-[14px] text-ink-700" data-cy="posture-comparison-headline">{{ headline }}</p>
      <table v-if="comparison.rows.length" class="w-full border-collapse text-[13.5px]">
        <thead>
          <tr class="border-b border-line-divider text-[12.5px] text-ink-muted">
            <th scope="col" class="py-2 pr-2 text-left font-normal">{{ t('Measure', 'Medida') }}</th>
            <th scope="col" class="whitespace-nowrap px-1.5 py-2 text-right font-normal sm:px-3">{{ shortDay(beforeAt) }}</th>
            <th scope="col" class="whitespace-nowrap px-1.5 py-2 text-right font-normal sm:px-3">{{ shortDay(afterAt) }}</th>
            <th scope="col" class="py-2 pl-1.5 text-right font-normal sm:w-[130px]">{{ t('Change', 'Cambio') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in comparison.rows" v-show="showAll || shortKeys.has(r.key)" :key="r.key" class="border-b border-line-divider" :data-cy="`posture-comparison-row-${r.key}`" :data-verdict="r.verdict">
            <td class="py-2.5 pr-2 text-ink-900">{{ label(r) }}</td>
            <td class="whitespace-nowrap px-1.5 py-2.5 text-right tabular-nums text-ink-muted sm:px-3">{{ value(r.before, r.unit) }}</td>
            <td class="whitespace-nowrap px-1.5 py-2.5 text-right tabular-nums text-ink-900 sm:px-3">{{ value(r.after, r.unit) }}</td>
            <td class="py-2.5 pl-1.5 text-right tabular-nums" :class="r.verdict === 'better' ? 'text-success-text' : r.verdict === 'worse' ? 'text-danger-text' : 'text-ink-muted'">{{ verdictWord(r) }}</td>
          </tr>
        </tbody>
      </table>
      <UiBtn v-if="shortKeys.size < comparison.rows.length" variant="link" tone="muted" class="self-start underline decoration-line-control underline-offset-[3px]" :aria-expanded="showAll" data-cy="posture-comparison-all" @click="showAll = !showAll">
        {{ showAll ? t('See fewer', 'Ver menos') : t(`See all ${comparison.rows.length} measurements`, `Ver las ${comparison.rows.length} medidas`) }}
      </UiBtn>
      <p v-for="u in uncompared" :key="u.plane" class="text-[12.5px] text-ink-muted" :data-cy="`posture-comparison-uncompared-${u.plane}`">{{ uncomparedLine(u) }}</p>
    </template>

    <template v-else>
    <div
      class="rounded-ctl border p-3.5"
      :class="tone === 'better' ? 'border-success-border bg-success-bg' : tone === 'worse' ? 'border-warning-border bg-warning-bg' : 'border-line bg-surface-subtle'"
    >
      <p class="text-[13px] font-normal text-ink-700">{{ t(`Compared: ${shortDay(beforeAt)} and ${shortDay(afterAt)}`, `Comparadas: ${shortDay(beforeAt)} y ${shortDay(afterAt)}`) }}</p>
      <p class="mt-1 text-[17px] font-semibold text-ink-900" data-cy="posture-comparison-headline">{{ headline }}</p>
      <p v-if="sentence" class="mt-1 text-[13px] leading-relaxed text-ink-700" data-cy="posture-comparison-sentence">{{ sentence }}</p>
    </div>

    <div class="flex flex-col">
      <ul class="flex flex-col divide-y divide-line-divider">
        <li v-for="r in comparison.rows" :key="r.key" class="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5" :data-cy="`posture-comparison-row-${r.key}`" :data-verdict="r.verdict">
          <p class="w-full min-w-0 text-[13.5px] font-normal text-ink-900 sm:w-auto sm:flex-1">{{ label(r) }}</p>
          <span
            class="shrink-0 rounded-pill px-2.5 py-0.5 text-[12.5px] font-normal"
            :class="r.verdict === 'better' ? 'bg-success-bg text-success-text' : r.verdict === 'worse' ? 'bg-warning-bg text-warning-text' : 'bg-surface-subtle text-ink-700'"
          >{{ r.verdict === 'same' ? verdictLabel(r) : `${delta(r)} · ${verdictLabel(r)}` }}</span>
          <div class="flex w-full items-center gap-3">
            <span class="w-[68px] shrink-0 text-right tabular-nums text-[12.5px] text-ink-muted">{{ value(r.before, r.unit) }}</span>
            <!-- Aligned is the green tick; the hollow dot is before, the full one now. -->
            <div class="relative h-4 min-w-0 flex-1" aria-hidden="true">
              <div class="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-pill bg-surface-subtle" />
              <div class="absolute top-1/2 h-1 -translate-y-1/2 rounded-pill" :class="r.verdict === 'better' ? 'bg-success-text' : r.verdict === 'worse' ? 'bg-warning-text' : 'bg-ink-muted'" :style="{ left: pct(bar(r).from), width: pct(bar(r).width) }" />
              <div class="absolute top-0 h-4 w-0.5 -translate-x-1/2 bg-success-text" :style="{ left: pct(bar(r).ideal) }" />
              <div class="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-ink-muted bg-surface" :style="{ left: pct(bar(r).before) }" />
              <div class="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full" :class="r.verdict === 'better' ? 'bg-success-text' : r.verdict === 'worse' ? 'bg-warning-text' : 'bg-ink-700'" :style="{ left: pct(bar(r).after) }" />
            </div>
            <span class="w-[68px] shrink-0 tabular-nums text-[13px] font-normal text-ink-900">{{ value(r.after, r.unit) }}</span>
          </div>
        </li>
      </ul>
    </div>

    <p v-for="u in uncompared" :key="u.plane" class="rounded-ctl border border-line bg-surface-subtle px-3 py-2 text-[12.5px] text-ink-700" :data-cy="`posture-comparison-uncompared-${u.plane}`">{{ uncomparedLine(u) }}</p>

    <p v-if="comparison.rows.length" class="text-[12px] text-ink-muted">
      {{ t(`On each bar: hollow dot, ${shortDay(beforeAt)}; full dot, ${shortDay(afterAt)}; green mark, aligned. The closer to the mark, the better.`, `En cada barra: punto hueco, ${shortDay(beforeAt)}; punto lleno, ${shortDay(afterAt)}; marca verde, lo alineado. Cuanto más cerca de la marca, mejor.`) }}
    </p>
    </template>
  </div>
</template>
