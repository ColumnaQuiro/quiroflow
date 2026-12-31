<script setup lang="ts">
import { trendSummary } from '../../utils/postureTrend'
import { squatSuggestions } from '../../utils/postureSuggestions'
import { straighten } from '../../utils/posture'
import {
  measureSquat,
  SQUAT_TREND_METRICS,
  squatCallouts,
  squatHeadline,
  squatPlane,
  squatPxPerCm,
  squatTrendValue,
  type SquatFrontMetrics,
  type SquatMetrics,
  type SquatSideMetrics,
  type SquatTrendKey,
  type SquatView,
  type SquatViews,
} from '../../utils/squat'
import type { UiMenuItemDef } from '../ui/Menu.vue'
import type { Figure } from './Figures.vue'

// "Sentadilla" of the record's Valoraciones tab (components/posture/Section.vue):
// the patient's squat assessments (posture_assessments of kind 'squat',
// utils/squat.ts). Two chosen by date: the bottom photo of each, from the
// front or the side, and every measurement then and now. One alone ("no
// comparison"): its standing and bottom photos and both columns. The headline
// numbers, how they have moved over every squat, where the weight falls at the
// bottom, and exercises the measurements suggest. A new one is taken on
// /patients/posture/<id>?kind=squat; that button and "···" are drawn on the
// line of the tabs, `actionsTo`.
//
// Measured again from the points every time it is shown, like posture, so a
// formula refined later reaches the older ones too. Shared with the staff app.
const props = defineProps<{ patientId: string; can: (permission: string) => boolean; actionsTo?: HTMLElement | null }>()

const t = useT()
const supabase = useSupabaseClient()
const { showToast } = useToast()
const lastTab = useState<{ patientId: string; tab: string } | null>('progress-last-tab', () => null)

interface Assessment { id: string; taken_at: string; height_cm: number; views: SquatViews; notes: string | null; team_members: { full_name: string } | null }
const list = ref<Assessment[]>([])
const urls = ref<Record<string, string>>({})
const loading = ref(true)

async function load() {
  loading.value = true
  const { data } = await supabase
    .from('posture_assessments')
    .select('id, taken_at, height_cm, views, notes, team_members(full_name)')
    .eq('patient_id', props.patientId)
    .eq('kind', 'squat')
    .order('taken_at')
  list.value = (data as unknown as Assessment[] | null) ?? []
  const paths = list.value.flatMap((a) => Object.values(a.views).map((v) => v!.photo))
  if (paths.length) {
    const { data: signed } = await supabase.storage.from('patient-files').createSignedUrls(paths, 3600)
    urls.value = Object.fromEntries((signed ?? []).flatMap((s) => (s.signedUrl && s.path ? [[s.path, s.signedUrl] as const] : [])))
  }
  toId.value = list.value[list.value.length - 1]?.id ?? ''
  fromId.value = list.value.length > 1 ? list.value[0]!.id : ''
  loading.value = false
}
watch(() => props.patientId, load, { immediate: true })

const measured = computed(() => new Map(list.value.map((a) => [a.id, measureSquat(a.views, Number(a.height_cm))])))
const metricsOf = (a: Assessment): SquatMetrics => measured.value.get(a.id) ?? {}

const fromId = ref('')
const toId = ref('')
const pair = computed(() => list.value.filter((a) => a.id === fromId.value || a.id === toId.value))
const latest = computed(() => pair.value[pair.value.length - 1] ?? null)
const earlier = computed(() => (pair.value.length === 2 ? pair.value[0]! : null))

const planes = computed(() => {
  const v = latest.value?.views ?? {}
  const out: ('front' | 'side')[] = []
  if (v.front_up || v.front_down) out.push('front')
  if (v.side_up || v.side_down) out.push('side')
  return out
})
const plane = ref<'front' | 'side'>('front')
watch(planes, (ps) => {
  if (ps.length && !ps.includes(plane.value)) plane.value = ps[0]!
}, { immediate: true })

// The photos shown: one session's standing and bottom, or the bottom of two.
const showValues = ref(true)
const photos = computed(() => {
  const a = latest.value
  if (!a) return []
  const pick = (s: Assessment, v: SquatView, caption: string) => {
    const sv = s.views[v]
    if (!sv || !urls.value[sv.photo]) return null
    const up = s.views[`${squatPlane(v)}_up` as SquatView]
    const k = squatPxPerCm(up, squatPlane(v), Number(s.height_cm))
    const callouts = showValues.value ? squatCallouts(v, sv.points, k, sv.facing, sv.tilt ?? null, up ? straighten(up.points, up.tilt ?? null) : null) : null
    return { key: `${s.id}-${v}`, v, src: urls.value[sv.photo]!, sv, caption, callouts }
  }
  const out = earlier.value
    ? [pick(earlier.value, `${plane.value}_down`, day(earlier.value.taken_at)), pick(a, `${plane.value}_down`, day(a.taken_at))]
    : [pick(a, `${plane.value}_up`, t('Standing', 'Arriba')), pick(a, `${plane.value}_down`, t('Bottom', 'Abajo'))]
  return out.filter((p): p is NonNullable<typeof p> => !!p)
})

const head = computed(() => (latest.value ? squatHeadline(metricsOf(latest.value)) : null))
const headBefore = computed(() => (earlier.value ? squatHeadline(metricsOf(earlier.value)) : null))
const kpis = computed<Figure[]>(() => {
  const h = head.value
  if (!h) return []
  const b = headBefore.value
  const all = [
    { key: 'kneeIn', label: t('Knee caving in (more)', 'Rodilla hacia dentro (la que más)'), unit: '°', now: h.kneeIn, then: b?.kneeIn ?? null, note: h.kneeInR !== null ? t(`R ${num(h.kneeInR)}° · L ${num(h.kneeInL)}°`, `D ${num(h.kneeInR)}° · I ${num(h.kneeInL)}°`) : '' },
    { key: 'depth', label: t('Knee angle at the bottom', 'Ángulo de rodilla abajo'), unit: '°', now: h.depth, then: b?.depth ?? null, note: h.hipBelowKnee === null ? '' : h.hipBelowKnee ? t('hip below the knee', 'cadera por debajo de la rodilla') : t('hip above the knee', 'cadera por encima de la rodilla') },
    { key: 'trunk', label: t('Trunk lean', 'Inclinación del tronco'), unit: '°', now: h.trunkLean, then: b?.trunkLean ?? null, note: h.trunkVsTibia !== null ? t(`${num(h.trunkVsTibia)}° more than the shin`, `${num(h.trunkVsTibia)}° más que la tibia`) : '' },
    { key: 'shift', label: t('Pelvis off centre', 'Desplazamiento lateral'), unit: 'cm', now: h.shift === null ? null : Math.abs(h.shift), then: b?.shift === null || b?.shift === undefined ? null : Math.abs(b.shift), note: h.shift === null || Math.abs(h.shift) < 0.5 ? '' : h.shift > 0 ? t('to the right', 'hacia la derecha') : t('to the left', 'hacia la izquierda') },
  ]
  return all.flatMap((k): Figure[] => {
    if (k.now === null) return []
    const base = { key: k.key, cy: `squat-kpi-${k.key}`, label: k.label, value: num(k.now), unit: k.unit === 'cm' ? ' cm' : k.unit }
    if (k.then === null || !earlier.value) return [{ ...base, note: k.note }]
    const d = Math.round((k.now - k.then) * 10) / 10
    const signed = `${d > 0 ? '+' : d < 0 ? '−' : ''}${num(Math.abs(d))}${unitOf(k.unit)}`
    // Lower is the direction a squat improves in, for all four.
    const tone = Math.abs(d) < 0.5 ? null : Math.abs(k.now) < Math.abs(k.then) ? 'better' : 'worse'
    const since = t(`${signed} since ${shortDay(earlier.value.taken_at)}`, `${signed} desde el ${shortDay(earlier.value.taken_at)}`)
    return [{ ...base, tone, note: k.key === 'depth' && tone === 'better' ? `${since} · ${t('goes lower', 'baja más')}` : since }]
  })
})

// Every measurement of the photos shown, as a table: standing and bottom of
// one, or the bottom of two and how each changed. `aim` is where the number is
// going when the squat improves: towards 0, up, down to true, towards an even
// 50; null for the ones that are neither good nor bad on their own. `more`
// ones wait behind "See all".
interface Row { label: string; unit: string; values: (number | boolean | null)[]; aim: 'zero' | 'up' | 'yes' | 'even' | null; more?: boolean }
const tableCols = computed(() => (earlier.value ? [shortDay(earlier.value.taken_at), shortDay(latest.value!.taken_at)] : [t('Standing', 'Arriba'), t('Bottom', 'Abajo')]))
const frontRows = computed<Row[]>(() => {
  const a = latest.value
  if (!a) return []
  const cols = earlier.value ? [metricsOf(earlier.value).front_down, metricsOf(a).front_down] : [metricsOf(a).front_up, metricsOf(a).front_down]
  if (!cols.some(Boolean)) return []
  const v = (f: (m: SquatFrontMetrics) => number | null) => cols.map((m) => (m ? f(m) : null))
  return [
    { label: t('Right knee inward', 'Rodilla derecha hacia dentro'), unit: '°', values: v((m) => m.kneeInR), aim: 'zero' },
    { label: t('Left knee inward', 'Rodilla izquierda hacia dentro'), unit: '°', values: v((m) => m.kneeInL), aim: 'zero' },
    { label: t('Pelvis tilted', 'Pelvis inclinada'), unit: '°', values: v((m) => m.pelvisTilt), aim: 'zero' },
    { label: t('Pelvis off centre', 'Desplazamiento lateral'), unit: 'cm', values: v((m) => m.shiftCm), aim: 'zero' },
    { label: t('Shoulders', 'Hombros'), unit: '°', values: v((m) => m.shoulderTilt), aim: 'zero' },
    { label: t('Knees ÷ ankles width', 'Rodillas ÷ tobillos'), unit: '', values: v((m) => m.kneeWidth), aim: null, more: true },
    { label: t('Weight over the right foot', 'Peso sobre el pie derecho'), unit: '%', values: v((m) => m.rightShare), aim: 'even', more: true },
  ]
})
const sideRows = computed<Row[]>(() => {
  const a = latest.value
  if (!a) return []
  const cols = earlier.value ? [metricsOf(earlier.value).side_down, metricsOf(a).side_down] : [metricsOf(a).side_up, metricsOf(a).side_down]
  if (!cols.some(Boolean)) return []
  const v = (f: (m: SquatSideMetrics) => number | boolean | null) => cols.map((m) => (m ? f(m) : null))
  return [
    { label: t('Knee angle', 'Ángulo de rodilla'), unit: '°', values: v((m) => m.kneeAngle), aim: 'zero' },
    { label: t('Hip below the knee', 'Cadera bajo la rodilla'), unit: '', values: v((m) => m.hipBelowKnee), aim: 'yes' },
    { label: t('Trunk lean', 'Tronco desde la vertical'), unit: '°', values: v((m) => m.trunkLean), aim: 'zero' },
    { label: t('Shin lean', 'Tibia desde la vertical'), unit: '°', values: v((m) => m.tibiaLean), aim: 'up' },
    { label: t('Heel lift', 'Talón levantado'), unit: 'cm', values: v((m) => m.heelLift), aim: 'zero' },
    { label: t('Hip angle', 'Ángulo de cadera'), unit: '°', values: v((m) => m.hipAngle), aim: null, more: true },
    { label: t('Trunk against shin', 'Tronco frente a tibia'), unit: '°', values: v((m) => m.trunkVsTibia), aim: 'zero', more: true },
    { label: t('Knee ahead of the toes', 'Rodilla por delante del pie'), unit: 'cm', values: v((m) => m.kneePastToe), aim: null, more: true },
  ]
})
const showAll = ref(false)
const table = computed(() => (plane.value === 'front' ? frontRows.value : sideRows.value))
const cell = (x: number | boolean | null | undefined, unit: string) => (x === null || x === undefined ? '—' : typeof x === 'boolean' ? (x ? t('yes', 'sí') : t('no', 'no')) : `${num(x)}${unit === '' ? '' : unit === '°' ? '°' : ` ${unit}`}`)
function change(r: Row): { text: string; verdict: 'better' | 'worse' | 'same' | null } {
  const [b, a] = r.values
  if (b === null || a === null || b === undefined || a === undefined) return { text: '—', verdict: null }
  if (typeof b === 'boolean' || typeof a === 'boolean') return a === b ? { text: t('Same', 'Igual'), verdict: 'same' } : a ? { text: t('Better', 'Mejora'), verdict: 'better' } : { text: t('Worse', 'Empeora'), verdict: 'worse' }
  // How far each is from where it should be; the change is said in the same terms.
  const off = (n: number) => (r.aim === 'up' ? -n : r.aim === 'even' ? Math.abs(n - 50) : r.aim === null ? n : Math.abs(n))
  const d = Math.round((off(a) - off(b)) * 10) / 10
  if (r.aim === null) return { text: d === 0 ? t('Same', 'Igual') : `${d > 0 ? '+' : '−'}${cell(Math.abs(d), r.unit)}`, verdict: null }
  if (Math.abs(d) < 0.5) return { text: t('Same', 'Igual'), verdict: 'same' }
  const by = cell(Math.abs(d), r.unit)
  return d < 0 ? { text: `${t('Better', 'Mejora')} ${by}`, verdict: 'better' } : { text: `${t('Worse', 'Empeora')} ${by}`, verdict: 'worse' }
}

// Evolución, as on posture: one number across every squat.
const series = (key: SquatTrendKey) => list.value.flatMap((a) => {
  const v = squatTrendValue(metricsOf(a), key)
  return v === null ? [] : [{ takenAt: a.taken_at, value: Math.round(v * 10) / 10 }]
})
const trendMetrics = computed(() => SQUAT_TREND_METRICS.filter((m) => series(m.key).length > 1))
const trendKey = ref<SquatTrendKey>('kneeIn')
watch(trendMetrics, (ms) => {
  if (ms.length && !ms.some((m) => m.key === trendKey.value)) trendKey.value = ms[0]!.key
}, { immediate: true })
const trendMetric = computed(() => trendMetrics.value.find((m) => m.key === trendKey.value) ?? null)
const trendLabel = computed(() => (trendMetric.value ? t(trendMetric.value.label.en, trendMetric.value.label.es) : ''))
const chart = computed(() => {
  const m = trendMetric.value
  if (!m) return null
  const s = series(m.key)
  return { points: s.map((p) => ({ key: p.takenAt, value: p.value, text: `${num(p.value)}${unitOf(m.unit)}`, date: shortDay(p.takenAt) })), summary: trendSummary(s, 0), first: s[0]!, last: s[s.length - 1]! }
})
const sinceFirst = computed(() => {
  const c = chart.value
  if (!c?.summary) return ''
  const signed = `${c.summary.delta > 0 ? '+' : c.summary.delta < 0 ? '−' : ''}${num(Math.abs(c.summary.delta))}${unitOf(trendMetric.value!.unit)}`
  return t(`${signed} since ${shortDay(c.first.takenAt)}`, `${signed} desde el ${shortDay(c.first.takenAt)}`)
})
const trendShort = (key: SquatTrendKey) => ({ kneeIn: t('Knee', 'Rodilla'), depth: t('Depth', 'Profundidad'), trunkVsTibia: t('Trunk', 'Tronco'), shift: t('Pelvis', 'Pelvis'), heelLift: t('Heel', 'Talón') })[key]

const balance = computed(() => {
  const m = latest.value ? metricsOf(latest.value) : null
  return { right: m?.front_down?.rightShare ?? null, forward: m?.side_down?.forwardCm ?? null }
})
const suggestions = computed(() => (latest.value ? squatSuggestions(metricsOf(latest.value)) : []))

const removing = ref<Assessment | null>(null)
async function remove() {
  const a = removing.value
  removing.value = null
  if (!a) return
  const { error } = await supabase.from('posture_assessments').delete().eq('id', a.id)
  if (error) return showToast(error.message, 'error')
  await supabase.storage.from('patient-files').remove(Object.values(a.views).map((v) => v!.photo))
  await load()
}

const redating = ref<Assessment | null>(null)
const nameOf = (a: Assessment) => (list.value.some((x) => x.id !== a.id && day(x.taken_at) === day(a.taken_at)) ? `${day(a.taken_at)}, ${new Date(a.taken_at).toLocaleTimeString(regionalLocale(t('en-GB', 'es-ES')), { hour: '2-digit', minute: '2-digit' })}` : day(a.taken_at))
const menu = computed<UiMenuItemDef[]>(() => {
  const a = latest.value
  if (!a) return []
  const items: UiMenuItemDef[] = []
  if (props.can('visit_notes_edit')) items.push({ label: t('Change the date', 'Cambiar la fecha'), note: nameOf(a), action: () => (redating.value = a), cy: 'squat-change-date' })
  if (props.can('visit_notes_delete')) {
    const erase = (x: Assessment, cy: string): UiMenuItemDef => ({ label: t(`Delete the one of ${nameOf(x)}`, `Borrar la del ${nameOf(x)}`), action: () => (removing.value = x), danger: true, cy })
    items.push(erase(a, 'squat-delete'))
    if (earlier.value) items.push(erase(earlier.value, 'squat-delete-earlier'))
  }
  return items
})

const day = (iso: string) => new Date(iso).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short', year: 'numeric' })
const shortDay = (iso: string) => new Date(iso).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short' })
const num = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n.toLocaleString(t('en-GB', 'es-ES'), { maximumFractionDigits: 2 }))
const unitOf = (unit: string) => (unit === '°' ? '°' : ` ${unit}`)
</script>

<template>
  <section class="flex flex-col gap-8" data-cy="squat-section" :data-ready="loading ? undefined : 'true'">
    <Teleport v-if="actionsTo" :to="actionsTo">
      <UiMenu v-if="menu.length" :label="t('More actions of the assessment', 'Más acciones de la valoración')" :items="menu" cy="squat-menu" />
      <UiBtn v-if="can('visit_notes_access')" variant="primary" :to="`/patients/posture/${patientId}?kind=squat`" data-cy="squat-new" @click="lastTab = { patientId, tab: 'squat' }">{{ t('New assessment', 'Nueva valoración') }}</UiBtn>
    </Teleport>

    <div v-if="loading" class="h-40 w-full animate-pulse rounded-card bg-surface-subtle" />
    <p v-else-if="!list.length" class="py-6 text-[13.5px] text-ink-muted" data-cy="squat-empty">
      {{ t('No squat assessments yet: a photo standing and one at the bottom, from the front, the side or both.', 'Aún no hay valoraciones de sentadilla: una foto de pie y otra abajo, de frente, de lado o las dos.') }}
    </p>

    <template v-else>
      <div class="flex flex-col gap-3">
        <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h3 class="flex items-center text-[15px] font-medium text-ink-900">
            {{ pair.length === 2 ? pair.map((a) => shortDay(a.taken_at)).join(t(' vs ', ' frente a ')) : day(latest!.taken_at) }}
            <UiInfoTip :text="t('Estimates from photos, to document and explain — not a diagnosis.', 'Estimaciones a partir de fotos, para documentar y explicar — no para diagnosticar.')" />
          </h3>
          <PostureDatePair v-if="list.length > 1" v-model:from="fromId" v-model:to="toId" optional class="w-full sm:w-auto" :items="list.map((a) => ({ id: a.id, at: a.taken_at }))" cy="squat" />
        </div>
        <PostureFigures v-if="kpis.length" :items="kpis" />
      </div>

      <div class="flex flex-col gap-3">
        <div class="flex flex-wrap items-center justify-between gap-x-5 gap-y-1">
          <div class="flex items-center gap-4">
            <PostureTextTabs v-model="plane" :label="t('Angle', 'Ángulo')" :options="planes.map((p) => ({ value: p, label: p === 'front' ? t('From the front', 'De frente') : t('From the side', 'De lado'), cy: `squat-plane-${p}` }))" />
            <span class="text-[12.5px] text-ink-muted">{{ earlier ? t('Bottom', 'Abajo') : t('Standing and bottom', 'Arriba y abajo') }}</span>
          </div>
          <label class="flex items-center gap-1.5 text-[13px] text-ink-700 touch:min-h-11"><input v-model="showValues" type="checkbox" class="accent-ink-900" data-cy="squat-values" />{{ t('Values on the photo', 'Valores en la foto') }}</label>
        </div>
        <div class="grid gap-3" :class="photos.length > 1 ? 'grid-cols-2' : 'grid-cols-1 max-w-[360px]'">
          <figure v-for="p in photos" :key="p.key" class="m-0 flex min-w-0 flex-col gap-1.5" data-cy="squat-photo">
            <PostureOverlay :src="p.src" :width="p.sv.width" :height="p.sv.height" :view="p.v" :points="p.sv.points" :tilt="p.sv.tilt ?? null" :labels="false" :callouts="p.callouts" />
            <figcaption class="text-[12.5px] text-ink-muted">{{ p.caption }}</figcaption>
          </figure>
        </div>
        <ul class="flex flex-col gap-1 text-[12.5px] text-ink-muted">
          <li v-for="a in pair" :key="a.id" data-cy="squat-row">
            <span class="text-ink-900">{{ day(a.taken_at) }}</span> · {{ [a.team_members?.full_name, t(`${Object.keys(a.views).length} photos`, `${Object.keys(a.views).length} fotos`)].filter(Boolean).join(' · ') }}<span v-if="a.notes" class="block whitespace-pre-line text-ink-700">{{ a.notes }}</span>
          </li>
        </ul>
      </div>

      <div v-if="table.length" class="flex flex-col gap-2">
        <table class="w-full border-collapse text-[13.5px]" :data-cy="`squat-table-${plane}`">
          <thead>
            <tr class="border-b border-line-divider text-[12.5px] text-ink-muted">
              <th scope="col" class="py-2 pr-2 text-left font-normal">{{ plane === 'front' ? t('From the front', 'De frente') : t('From the side', 'De lado') }}</th>
              <th v-for="(c, i) in tableCols" :key="i" scope="col" class="whitespace-nowrap px-1.5 py-2 text-right font-normal sm:px-3">{{ c }}</th>
              <th v-if="earlier" scope="col" class="py-2 pl-1.5 text-right font-normal sm:w-[130px]">{{ t('Change', 'Cambio') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in table" v-show="showAll || !r.more" :key="r.label" class="border-b border-line-divider">
              <td class="py-2.5 pr-2 text-ink-900">{{ r.label }}</td>
              <td v-for="(x, j) in r.values" :key="j" class="whitespace-nowrap px-1.5 py-2.5 text-right tabular-nums sm:px-3" :class="j === 0 && r.values.length > 1 ? 'text-ink-muted' : 'text-ink-900'">{{ cell(x, r.unit) }}</td>
              <td v-if="earlier" class="py-2.5 pl-1.5 text-right tabular-nums" :class="change(r).verdict === 'better' ? 'text-success-text' : change(r).verdict === 'worse' ? 'text-danger-text' : 'text-ink-muted'">{{ change(r).text }}</td>
            </tr>
          </tbody>
        </table>
        <UiBtn variant="link" tone="muted" class="self-start underline decoration-line-control underline-offset-[3px]" :aria-expanded="showAll" data-cy="squat-table-all" @click="showAll = !showAll">
          {{ showAll ? t('See fewer', 'Ver menos') : t(`See all ${table.length} measurements`, `Ver las ${table.length} medidas`) }}
        </UiBtn>
      </div>

      <section v-if="balance.right !== null || balance.forward !== null" class="flex flex-col gap-3">
        <h4 class="border-b border-line-divider pb-3 text-[15px] font-medium text-ink-900">{{ t('Where the weight falls at the bottom', 'Dónde cae el peso abajo') }}</h4>
        <PostureBalance :right-share="balance.right" :forward-cm="balance.forward" from="midfoot" />
      </section>

      <PostureSuggestions :patient-id="patientId" :suggestions="suggestions" />

      <section v-if="chart && trendMetric" class="flex flex-col gap-3" data-cy="squat-evolution">
        <div class="flex flex-wrap items-center justify-between gap-x-5 gap-y-1 border-b border-line-divider pb-3">
          <h4 class="text-[15px] font-medium text-ink-900">{{ t('Progress', 'Evolución') }}</h4>
          <PostureTextTabs v-model="trendKey" :label="t('Measurement', 'Medida')" :options="trendMetrics.map((m) => ({ value: m.key, label: trendShort(m.key), cy: `squat-trend-${m.key}` }))" />
        </div>
        <p class="text-[12.5px] text-ink-muted">{{ trendLabel }}</p>
        <PostureLineTrend
          :points="chart.points"
          :ideal="trendMetric.idealLabel ? 0 : null"
          :ideal-label="trendMetric.idealLabel ? t(trendMetric.idealLabel.en, trendMetric.idealLabel.es) : undefined"
          :aria-label="t(`${trendLabel}: from ${num(chart.first.value)} to ${num(chart.last.value)}${unitOf(trendMetric.unit)}`, `${trendLabel}: de ${num(chart.first.value)} a ${num(chart.last.value)}${unitOf(trendMetric.unit)}`)"
          data-cy="squat-trend"
        />
        <p v-if="chart.summary" class="text-[13.5px] tabular-nums" :class="chart.summary.better === true ? 'text-success-text' : chart.summary.better === false ? 'text-danger-text' : 'text-ink-900'" data-cy="squat-trend-summary">{{ sinceFirst }}</p>
        <p class="text-[12.5px] leading-relaxed text-ink-muted">{{ t(trendMetric.help.en, trendMetric.help.es) }}</p>
      </section>
    </template>

    <PostureChangeDate v-if="redating" :assessment="redating" @done="redating = null; load()" @cancel="redating = null" />

    <UiConfirmDialog
      v-if="removing"
      tone="danger"
      :title="t(`Delete the squat of ${day(removing.taken_at)}?`, `¿Eliminar la sentadilla del ${day(removing.taken_at)}?`)"
      :confirm-label="t('Delete', 'Eliminar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="remove"
      @cancel="removing = null"
    >
      <p class="text-[14px] text-ink-700">{{ t('Its photos are deleted too.', 'Se borran también sus fotos.') }}</p>
    </UiConfirmDialog>
  </section>
</template>
