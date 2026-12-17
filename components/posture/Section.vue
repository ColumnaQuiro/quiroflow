<script setup lang="ts">
import { alignmentIndex, postureBalance, postureCallouts, scaleRightShare, postureHeadline, postureMissing, POSTURE_VIEWS, VIEW_LABELS, type PostureView, type StoredViews, type ViewMetrics } from '../../utils/posture'
import { postureSuggestions } from '../../utils/postureSuggestions'
import { ghostPoints } from '../../utils/postureCompare'
import { remeasure, TREND_METRICS, trendLayout, trendSeries, trendSummary, type TrendKey } from '../../utils/postureTrend'

// "Postura" on the record's Progreso tab: the patient's posture assessments
// (posture_assessments), two of them side by side in any view with the same
// points and vertical drawn, the headline numbers then and now, every measure
// of the two compared (Compare.vue) with a PDF of that comparison, sending
// that comparison to the patient's app with a comment (posture_comparisons)
// and the ones already sent, how the head has moved over time, and whether the patient may see each one in their
// app. A new one is taken on /patients/posture/<id>. The numbers are part of
// the "Informe de revisión" PDF (data-pdf-*), the photos are not.
// `can`: the staff app passes its own (usePractitionerContext). It has no
// web account store: usePermission() calls useAccountStore(), which the app
// does not even import, so calling it there threw in setup and the whole
// section silently never rendered on any patient. Only the web calls it.
//
// "Postura | Sentadilla" switches the section to the patient's squat
// assessments (components/posture/Squat.vue), which share the table, the
// capture screen and the photo drawing, and nothing else here. "Movilidad",
// when the clinic has range of motion on, shows the cross compared visit by
// visit (components/rom/Progress.vue), which shares nothing with either.
const props = defineProps<{ patientId: string; can?: (permission: string) => boolean }>()

const t = useT()
const supabase = useSupabaseClient()
const webPermission = props.can ? null : usePermission()
const can = (permission: string) => (props.can ? props.can(permission) : webPermission!.can(permission as never))
const { showToast } = useToast()
const mode = ref<'posture' | 'squat' | 'rom'>('posture')
const clinicType = useClinicType()
const romOn = computed(() => clinicType.on('rom'))

interface Assessment {
  id: string
  taken_at: string
  height_cm: number
  views: StoredViews
  metrics: Partial<Record<PostureView, ViewMetrics>>
  notes: string | null
  shared_with_patient: boolean
  /** kg on the scale under each foot, when the clinic weighed the patient. */
  scale_left_kg: number | null
  scale_right_kg: number | null
  team_members: { full_name: string } | null
}
const list = ref<Assessment[]>([])
const urls = ref<Record<string, string>>({})
const loading = ref(true)

async function load() {
  loading.value = true
  const { data } = await supabase
    .from('posture_assessments')
    .select('id, taken_at, height_cm, views, metrics, notes, shared_with_patient, scale_left_kg, scale_right_kg, team_members(full_name)')
    .eq('patient_id', props.patientId)
    .eq('kind', 'posture')
    .order('taken_at')
  list.value = (data as unknown as Assessment[] | null) ?? []
  const paths = list.value.flatMap((a) => Object.values(a.views).map((v) => v!.photo))
  if (paths.length) {
    const { data: signed } = await supabase.storage.from('patient-files').createSignedUrls(paths, 3600)
    urls.value = Object.fromEntries((signed ?? []).flatMap((s) => (s.signedUrl && s.path ? [[s.path, s.signedUrl] as const] : [])))
  }
  await loadSent()
  // Compare the first with the latest unless someone picked otherwise.
  picked.value = list.value.length >= 2 ? [list.value[0]!.id, list.value[list.value.length - 1]!.id] : list.value.map((a) => a.id)
  loading.value = false
}
watch(() => props.patientId, load, { immediate: true })

const picked = ref<string[]>([])
function toggle(id: string) {
  picked.value = picked.value.includes(id) ? picked.value.filter((x) => x !== id) : [...picked.value.slice(-1), id]
}
const pair = computed(() => list.value.filter((a) => picked.value.includes(a.id)))
const views = computed(() => POSTURE_VIEWS.filter((v) => pair.value.length && pair.value.every((a) => a.views[v])))
const view = ref<PostureView>('right')
// Every photo of the two being compared, fetched ahead, so switching view
// shows the next photo at once instead of waiting on the network.
watch(pair, (as) => {
  for (const a of as) for (const v of Object.values(a.views)) if (urls.value[v!.photo]) new Image().src = urls.value[v!.photo]!
})
watch(views, (vs) => {
  if (vs.length && !vs.includes(view.value)) view.value = vs.includes('right') ? 'right' : vs[0]!
})

// The two compared, measure by measure (Compare.vue), measured again from
// their points like the chart below, so an older one has the knees too.
const compared = computed(() => (pair.value.length === 2 ? pair.value.map((a) => remeasure({ takenAt: a.taken_at, heightCm: Number(a.height_cm), views: a.views, metrics: a.metrics })) : null))
// The earlier figure, dashed, over the later photo: what moved, not where
// the camera stood (utils/postureCompare.ts).
const showGhost = ref(true)
const ghost = computed(() => {
  const [b, a] = pair.value
  const bv = b?.views[view.value]
  const av = a?.views[view.value]
  return showGhost.value && bv && av ? ghostPoints(view.value, bv, av) : null
})

const first = computed(() => (pair.value[0] ? postureHeadline(pair.value[0].metrics) : null))
const last = computed(() => (pair.value.length > 1 ? postureHeadline(pair.value[pair.value.length - 1]!.metrics) : first.value))
const delta = (a: number | null | undefined, b: number | null | undefined) => (a === null || a === undefined || b === null || b === undefined || pair.value.length < 2 ? null : Math.round((b - a) * 10) / 10)
const again = (a: Assessment) => remeasure({ takenAt: a.taken_at, heightCm: Number(a.height_cm), views: a.views, metrics: a.metrics })
// The alignment index (utils/posture.ts) from each one's points, so older
// assessments have it too; null without a side and a front-or-back photo.
const indexThen = computed(() => (pair.value[0] ? alignmentIndex(again(pair.value[0])) : null))
const indexNow = computed(() => (pair.value.length ? alignmentIndex(again(pair.value[pair.value.length - 1]!)) : null))
const kpis = computed(() => {
  if (!first.value || !last.value) return []
  return [
    { key: 'alignment', label: t('Alignment index', 'Índice de alineación'), unit: '/100', now: indexNow.value, then: indexThen.value, higherBetter: true },
    { key: 'weight', label: t('Effective head weight', 'Peso efectivo de la cabeza'), unit: 'kg', now: last.value.headWeight, then: first.value.headWeight },
    { key: 'forward', label: t('Head ahead of shoulder', 'Cabeza por delante del hombro'), unit: 'cm', now: last.value.headForward, then: first.value.headForward },
    { key: 'shoulders', label: t('Shoulder tilt', 'Inclinación de hombros'), unit: '°', now: last.value.shoulderTilt, then: first.value.shoulderTilt },
    { key: 'pelvis', label: t('Pelvic tilt', 'Inclinación de pelvis'), unit: '°', now: last.value.hipTilt, then: first.value.hipTilt },
  ].filter((k) => k.now !== null)
})
// An assessment can be a single photo (postureMissing): its row and the
// numbers above say which plane it lacks, rather than leave them out silently.
const viewsNote = (a: Assessment) => {
  const m = postureMissing(a.views)
  if (m.includes('frontal')) return t('side only', 'solo de lado')
  if (m.includes('side')) return t('no side photo', 'sin foto de lado')
  return !a.views.front && a.views.back ? t('from the back, no front', 'de espalda, sin frente') : null
}
const newestMissing = computed(() => (pair.value.length ? postureMissing(pair.value[pair.value.length - 1]!.views) : []))
// Whether a change in a KPI is towards aligned: lower for every one but the index.
const kpiClass = (k: { now: number | null; then: number | null; higherBetter?: boolean }) => {
  const d = delta(k.then, k.now)
  if (d === null || Math.abs(d) < 0.05) return ''
  const better = k.higherBetter ? k.now! > k.then! : Math.abs(k.now!) < Math.abs(k.then!)
  return better ? 'text-success-text' : 'text-warning-text'
}

// The latest of the two picked (or the one): where its weight falls over the
// feet, and the exercises its measurements suggest.
const newest = computed(() => pair.value[pair.value.length - 1] ?? null)
// Two scales, one under each foot, measure the left-right split outright, so
// when they were read the points' estimate only stands beside it.
const scaleOf = (a: Assessment) => (a.scale_left_kg === null || a.scale_right_kg === null ? null : { leftKg: Number(a.scale_left_kg), rightKg: Number(a.scale_right_kg) })
const balance = computed(() => {
  const a = newest.value
  if (!a) return null
  const photo = postureBalance(a.views, Number(a.height_cm))
  const scale = scaleOf(a)
  const measured = scale ? scaleRightShare(scale.leftKg, scale.rightKg) : null
  return { rightShare: measured ?? photo.rightShare, forwardCm: photo.forwardCm, scale: measured === null ? null : scale, estimate: measured === null ? null : photo.rightShare }
})
// Weighing is optional and often written down after the photos, so the
// readings can be added or corrected here on the newest assessment.
const scaleEditing = ref(false)
const scaleLeft = ref<number | ''>('')
const scaleRight = ref<number | ''>('')
const scaleSaving = ref(false)
const kgOk = (v: number | '') => typeof v === 'number' && v >= 0 && v <= 300
const scaleValid = computed(() => kgOk(scaleLeft.value) && kgOk(scaleRight.value) && Number(scaleLeft.value) + Number(scaleRight.value) > 0)
function editScale() {
  const a = newest.value
  scaleLeft.value = a?.scale_left_kg === null || a?.scale_left_kg === undefined ? '' : Number(a.scale_left_kg)
  scaleRight.value = a?.scale_right_kg === null || a?.scale_right_kg === undefined ? '' : Number(a.scale_right_kg)
  scaleEditing.value = true
}
async function saveScale(clear = false) {
  const a = newest.value
  if (!a || (!clear && !scaleValid.value)) return
  const values = clear ? { scale_left_kg: null, scale_right_kg: null } : { scale_left_kg: Number(scaleLeft.value), scale_right_kg: Number(scaleRight.value) }
  scaleSaving.value = true
  const { error } = await supabase.from('posture_assessments').update(values).eq('id', a.id)
  scaleSaving.value = false
  if (error) return showToast(error.message, 'error')
  Object.assign(a, values)
  scaleEditing.value = false
}
watch(() => newest.value?.id, () => (scaleEditing.value = false))
const suggestions = computed(() => (newest.value ? postureSuggestions(again(newest.value)) : []))
// The measurements beside their points on the photos compared.
const showValues = ref(false)
const calloutsOf = (a: Assessment) => {
  const sv = a.views[view.value]
  return showValues.value && sv ? postureCallouts(view.value, sv.points, Number(a.height_cm), sv.facing, sv.tilt ?? null) : null
}

// Evolución: any one of the headline numbers across every assessment, as
// its distance from aligned (utils/postureTrend.ts), so lower is better and
// the green line is aligned for all of them. Measured again from each one's
// points, so an older assessment has the knees too.
const measured = computed(() => list.value.map((a) => ({ takenAt: a.taken_at, metrics: remeasure({ takenAt: a.taken_at, heightCm: Number(a.height_cm), views: a.views, metrics: a.metrics }) })))
// Only the numbers measured at least twice: one point is not a trend.
const trendMetrics = computed(() => TREND_METRICS.filter((m) => trendSeries(measured.value, m.key).length > 1))
const trendKey = ref<TrendKey>('headWeight')
watch(trendMetrics, (ms) => {
  if (ms.length && !ms.some((m) => m.key === trendKey.value)) trendKey.value = ms[0]!.key
}, { immediate: true })
const trendMetric = computed(() => trendMetrics.value.find((m) => m.key === trendKey.value) ?? null)
const W = 760
const TH = 270
const chart = computed(() => {
  const m = trendMetric.value
  if (!m) return null
  const series = trendSeries(measured.value, m.key)
  const layout = trendLayout(series, m.ideal, { width: W, height: TH, left: 44, right: 24, top: 30, bottom: 40 })
  const pts = layout.points
  return {
    ...layout,
    line: pts.map((p) => `${p.x},${p.y}`).join(' '),
    area: `M${pts[0]!.x},${layout.baseY} L${pts.map((p) => `${p.x},${p.y}`).join(' L')} L${pts[pts.length - 1]!.x},${layout.baseY} Z`,
    summary: trendSummary(series, m.ideal),
    first: series[0]!,
    last: series[series.length - 1]!,
  }
})
const unitOf = (unit: string) => (unit === '°' ? '°' : ` ${unit}`)
const shortDay = (iso: string) => new Date(iso).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short' })

async function setShared(a: Assessment, shared: boolean) {
  const { error } = await supabase.from('posture_assessments').update({ shared_with_patient: shared }).eq('id', a.id)
  if (error) return showToast(error.message, 'error')
  a.shared_with_patient = shared
}
// X-rays marked in Archivos: two of them side by side.
const xrays = ref<{ id: string; file_name: string; created_at: string; url: string | null }[]>([])
const xrayPick = ref<string[]>([])
async function loadXrays() {
  const { data } = await supabase.from('patient_files').select('id, file_name, created_at, storage_path').eq('patient_id', props.patientId).eq('is_xray', true).not('storage_path', 'is', null).order('created_at')
  const rows = (data as { id: string; file_name: string; created_at: string; storage_path: string }[] | null) ?? []
  const { data: signed } = rows.length ? await supabase.storage.from('patient-files').createSignedUrls(rows.map((r) => r.storage_path), 3600) : { data: [] }
  const byPath = new Map((signed ?? []).map((x) => [x.path, x.signedUrl]))
  xrays.value = rows.map((r) => ({ id: r.id, file_name: r.file_name, created_at: r.created_at, url: byPath.get(r.storage_path) ?? null }))
  xrayPick.value = xrays.value.slice(-2).map((x) => x.id)
}
watch(() => props.patientId, loadXrays, { immediate: true })
function toggleXray(id: string) {
  xrayPick.value = xrayPick.value.includes(id) ? xrayPick.value.filter((x) => x !== id) : [...xrayPick.value.slice(-1), id]
}
const xrayPair = computed(() => xrays.value.filter((x) => xrayPick.value.includes(x.id)))

// The posture report for the patient (server/api/posture/[id]/report): built
// on the server, opened from a link, which is what works in the app's WebView
// as well as on the web -- see utils/openWhenReady.ts.
const reporting = ref<string | null>(null)
function openReport(a: Assessment) {
  reporting.value = a.id
  openWhenReady(async () => {
    try {
      const { url } = await useStaffFetch<{ url: string }>(`/api/posture/${a.id}/report`, { method: 'POST' })
      return url
    } catch (e) {
      showToast((e as { data?: { statusMessage?: string } })?.data?.statusMessage ?? t('Could not prepare the report.', 'No se ha podido preparar el informe.'), 'error')
      return null
    } finally {
      reporting.value = null
    }
  })
}

// The same for the two compared (server/api/posture/[id]/comparison): their
// photos side by side, every measure then and now, and what improved.
const comparing = ref(false)
function openComparison() {
  const [b, a] = pair.value
  if (!a || !b) return
  comparing.value = true
  openWhenReady(async () => {
    try {
      const { url } = await useStaffFetch<{ url: string }>(`/api/posture/${a.id}/comparison`, { method: 'POST', body: { withId: b.id } })
      return url
    } catch (e) {
      showToast((e as { data?: { statusMessage?: string } })?.data?.statusMessage ?? t('Could not prepare the report.', 'No se ha podido preparar el informe.'), 'error')
      return null
    } finally {
      comparing.value = false
    }
  })
}

// "Enviar al paciente": the pair being compared, with what the practitioner
// says about it, becomes a posture_comparisons row -- which is what shows it
// in the patient's app, whether or not each assessment is shared on its own
// -- and a push tells them (server/api/posture/comparisons.post.ts). One per
// pair: sending the same two again edits the comment.
interface SentComparison { id: string; before_assessment_id: string; after_assessment_id: string; note: string | null; shared_with_patient: boolean; updated_at: string; team_members: { full_name: string } | null }
const sent = ref<SentComparison[]>([])
async function loadSent() {
  const { data } = await supabase
    .from('posture_comparisons')
    .select('id, before_assessment_id, after_assessment_id, note, shared_with_patient, updated_at, team_members(full_name)')
    .eq('patient_id', props.patientId)
    .order('updated_at', { ascending: false })
  sent.value = (data as unknown as SentComparison[] | null) ?? []
}
const takenAt = (id: string) => list.value.find((a) => a.id === id)?.taken_at ?? null
const currentSent = computed(() => {
  const [b, a] = pair.value
  return (a && b && sent.value.find((s) => s.before_assessment_id === b.id && s.after_assessment_id === a.id)) || null
})
const sending = ref(false)
const sendNote = ref('')
const sendBusy = ref(false)
function startSend() {
  sendNote.value = currentSent.value?.note ?? ''
  sending.value = true
}
async function send() {
  const [b, a] = pair.value
  if (!a || !b) return
  sendBusy.value = true
  try {
    const { notified } = await useStaffFetch<{ id: string; notified: boolean }>('/api/posture/comparisons', { method: 'POST', body: { beforeId: b.id, afterId: a.id, note: sendNote.value } })
    sending.value = false
    await loadSent()
    showToast(notified ? t('Sent. The patient has been notified in their app.', 'Enviada. El paciente ha recibido un aviso en su app.') : t('Sent. The patient will find it under Progress in their app.', 'Enviada. El paciente la verá en Progreso, en su app.'), 'success')
  } catch (e) {
    showToast((e as { data?: { statusMessage?: string } })?.data?.statusMessage ?? t('Could not send the comparison.', 'No se ha podido enviar la comparativa.'), 'error')
  } finally {
    sendBusy.value = false
  }
}
async function setSentShared(c: SentComparison, shared: boolean) {
  const { error } = await supabase.from('posture_comparisons').update({ shared_with_patient: shared }).eq('id', c.id)
  if (error) return showToast(error.message, 'error')
  c.shared_with_patient = shared
}
const unsending = ref<SentComparison | null>(null)
async function unsend() {
  const c = unsending.value
  unsending.value = null
  if (!c) return
  const { error } = await supabase.from('posture_comparisons').delete().eq('id', c.id)
  if (error) return showToast(error.message, 'error')
  await loadSent()
}
function showSent(c: SentComparison) {
  picked.value = [c.before_assessment_id, c.after_assessment_id]
}

const removing = ref<Assessment | null>(null)
async function remove() {
  const a = removing.value
  removing.value = null
  if (!a) return
  const { error } = await supabase.from('posture_assessments').delete().eq('id', a.id)
  if (error) return showToast(error.message, 'error')
  // The photos, and the report built from them if one ever was.
  const photos = Object.values(a.views).map((v) => v!.photo)
  await supabase.storage.from('patient-files').remove([...photos, photos[0]!.replace(/[^/]+$/, 'informe.pdf')])
  await load()
}

const day = (iso: string) => new Date(iso).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short', year: 'numeric' })
const num = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n.toLocaleString('es-ES'))
</script>

<template>
  <section class="flex flex-col gap-3" data-cy="posture-section" :data-ready="loading ? undefined : 'true'">
    <div class="flex flex-wrap items-center gap-3" data-pdf-skip>
      <h3 class="text-[15px] font-semibold text-ink-900">{{ mode === 'squat' ? t('Squat', 'Sentadilla') : mode === 'rom' ? t('Range of motion', 'Movilidad') : t('Posture', 'Postura') }}</h3>
      <div class="inline-flex overflow-hidden rounded-ctl border border-line-control" role="group" :aria-label="t('Assessment', 'Valoración')">
        <button type="button" class="h-8 px-3 text-[12.5px] font-normal touch:h-11" :class="mode === 'posture' ? 'bg-brand-tint text-brand-text' : 'bg-surface text-ink-700'" :aria-pressed="mode === 'posture'" data-cy="posture-mode-posture" @click="mode = 'posture'">{{ t('Posture', 'Postura') }}</button>
        <button type="button" class="h-8 px-3 text-[12.5px] font-normal touch:h-11" :class="mode === 'squat' ? 'bg-brand-tint text-brand-text' : 'bg-surface text-ink-700'" :aria-pressed="mode === 'squat'" data-cy="posture-mode-squat" @click="mode = 'squat'">{{ t('Squat', 'Sentadilla') }}</button>
        <button v-if="romOn" type="button" class="h-8 px-3 text-[12.5px] font-normal touch:h-11" :class="mode === 'rom' ? 'bg-brand-tint text-brand-text' : 'bg-surface text-ink-700'" :aria-pressed="mode === 'rom'" data-cy="posture-mode-rom" @click="mode = 'rom'">{{ t('Range of motion', 'Movilidad') }}</button>
      </div>
      <span v-if="mode !== 'rom'" class="text-[12.5px] text-ink-muted">{{ t('Estimates from photos, to document and explain', 'Estimaciones a partir de fotos, para documentar y explicar') }}</span>
      <span class="flex-1" />
      <NuxtLink v-if="mode !== 'rom' && can('visit_notes_access')" :to="mode === 'squat' ? `/patients/posture/${patientId}?kind=squat` : `/patients/posture/${patientId}`" class="inline-flex h-9 items-center rounded-ctl bg-brand px-3.5 text-[13px] font-normal text-brand-on touch:h-11" :data-cy="mode === 'squat' ? 'squat-new' : 'posture-new'">{{ mode === 'squat' ? t('New squat', 'Nueva sentadilla') : t('New assessment', 'Nueva valoración') }}</NuxtLink>
    </div>

    <PostureSquat v-if="mode === 'squat'" :patient-id="patientId" :can="can" />
    <RomProgress v-else-if="mode === 'rom'" :patient-id="patientId" />

    <template v-else>
    <p v-if="!loading && !list.length" class="rounded-card border border-dashed border-line-control p-6 text-center text-[13.5px] text-ink-muted" data-cy="posture-empty">
      {{ t('No posture assessments yet: three photos, the points placed for you, and the measurements at once.', 'Aún no hay valoraciones de postura: tres fotos, los puntos se colocan solos y las medidas salen al momento.') }}
    </p>

    <template v-else-if="list.length">
      <div class="grid grid-cols-2 gap-3 md:grid-cols-5" data-pdf-block="kpis">
        <div v-for="k in kpis" :key="k.key" class="rounded-card border border-line bg-surface p-3.5 shadow-card" data-pdf-kpi :data-cy="`posture-kpi-${k.key}`">
          <p class="text-[11px] font-medium uppercase tracking-[.04em] text-ink-muted" data-pdf-label>{{ k.label }}</p>
          <p class="mt-1 tabular-nums text-[22px] font-semibold text-ink-900" data-pdf-value>{{ num(k.now) }}<span class="ml-1 text-[12.5px] font-normal text-ink-muted">{{ k.unit }}</span></p>
          <p class="text-[12px] text-ink-muted" data-pdf-note>
            <template v-if="delta(k.then, k.now) !== null">{{ t(`${day(pair[0]!.taken_at)}: ${num(k.then)} ${k.unit}`, `${day(pair[0]!.taken_at)}: ${num(k.then)} ${k.unit}`) }} · <span :class="kpiClass(k)">{{ delta(k.then, k.now)! > 0 ? '+' : '' }}{{ num(delta(k.then, k.now)) }}</span></template>
            <template v-else>{{ day(pair[pair.length - 1]?.taken_at ?? list[list.length - 1]!.taken_at) }}</template>
          </p>
        </div>
      </div>
      <p v-if="newestMissing.length" class="-mt-1 text-[12.5px] text-ink-muted" data-cy="posture-kpi-missing">
        {{ newestMissing.includes('frontal')
          ? t('This assessment has no front or back photo: no shoulder or pelvis tilt, and no alignment index.', 'Esta valoración no tiene foto de frente ni de espalda: sin inclinación de hombros ni de pelvis, ni índice de alineación.')
          : t('This assessment has no side photo: no head weight, no head-forward measurement, and no alignment index.', 'Esta valoración no tiene foto de lado: sin peso de la cabeza, cabeza adelantada ni índice de alineación.') }}
      </p>

      <div class="grid grid-cols-1 gap-3 lg:grid-cols-[260px_minmax(0,1fr)]" data-pdf-skip>
        <ul class="flex flex-col divide-y divide-line-row overflow-hidden rounded-card border border-line bg-surface">
          <li v-for="a in [...list].reverse()" :key="a.id" class="flex items-start gap-2.5 px-3 py-2.5" data-cy="posture-row">
            <input type="checkbox" class="mt-1" :checked="picked.includes(a.id)" :aria-label="t(`Compare ${day(a.taken_at)}`, `Comparar ${day(a.taken_at)}`)" @change="toggle(a.id)" />
            <div class="min-w-0 flex-1">
              <p class="text-[13.5px] font-normal text-ink-900">{{ day(a.taken_at) }}</p>
              <p class="text-[12px] text-ink-muted">{{ [a.team_members?.full_name, (Object.keys(a.views).length === 1 ? t('1 photo', '1 foto') : t(`${Object.keys(a.views).length} photos`, `${Object.keys(a.views).length} fotos`)), viewsNote(a)].filter(Boolean).join(' · ') }}</p>
              <label class="mt-1 flex items-center gap-1.5 text-[12px] text-ink-700"><input type="checkbox" :checked="a.shared_with_patient" :disabled="!can('visit_notes_edit')" data-cy="posture-share" @change="setShared(a, ($event.target as HTMLInputElement).checked)" />{{ t('Patient can see it', 'Lo ve el paciente') }}</label>
              <button type="button" class="mt-1.5 inline-flex h-8 items-center rounded-ctl border border-line-control px-2.5 text-[12px] font-normal text-ink-700 hover:bg-surface-subtle disabled:opacity-60" :disabled="reporting === a.id" data-cy="posture-report" @click="openReport(a)">{{ reporting === a.id ? t('Preparing…', 'Preparando…') : t('Report (PDF)', 'Informe (PDF)') }}</button>
            </div>
            <button v-if="can('visit_notes_delete')" type="button" class="text-[12px] text-ink-muted hover:text-danger-text" :aria-label="t('Delete', 'Eliminar')" @click="removing = a">✕</button>
          </li>
        </ul>

        <div class="flex flex-col gap-2 rounded-card border border-line bg-surface p-3.5">
          <div class="flex flex-wrap items-center gap-2">
            <p class="text-[13.5px] font-normal text-ink-900">{{ pair.map((a) => day(a.taken_at)).join(t(' vs ', ' frente a ')) }}</p>
            <span class="flex-1" />
            <label class="flex items-center gap-1.5 text-[12.5px] text-ink-700"><input v-model="showValues" type="checkbox" data-cy="posture-values" />{{ t('Values on the photo', 'Valores en la foto') }}</label>
            <div class="inline-flex overflow-hidden rounded-ctl border border-line-control" role="group" :aria-label="t('View', 'Vista')">
              <button v-for="v in views" :key="v" type="button" class="h-8 px-3 text-[12.5px] font-normal" :class="view === v ? 'bg-brand-tint text-brand-text' : 'bg-surface text-ink-700'" :aria-pressed="view === v" :data-cy="`posture-compare-${v}`" @click="view = v">{{ VIEW_LABELS[v] }}</button>
            </div>
          </div>
          <div class="grid gap-3" :class="pair.length > 1 ? 'grid-cols-2' : 'grid-cols-1 max-w-[360px]'">
            <figure v-for="(a, i) in pair" :key="a.id" class="m-0 flex flex-col gap-1" data-cy="posture-compare-photo">
              <PostureOverlay v-if="a.views[view] && urls[a.views[view]!.photo]" :src="urls[a.views[view]!.photo]!" :width="a.views[view]!.width" :height="a.views[view]!.height" :view="view" :points="a.views[view]!.points" :tilt="a.views[view]!.tilt ?? null" :callouts="calloutsOf(a)" :labels="false" :ghost="i === 1 ? ghost : null" />
              <figcaption class="text-center text-[12px] text-ink-muted">{{ day(a.taken_at) }}</figcaption>
            </figure>
          </div>
          <template v-if="compared">
            <label v-if="views.length" class="flex items-center gap-1.5 text-[12.5px] text-ink-700">
              <input v-model="showGhost" type="checkbox" data-cy="posture-ghost-toggle" />
              {{ t(`Draw the posture of ${day(pair[0]!.taken_at)} over the later photo (dashed white)`, `Dibujar la postura del ${day(pair[0]!.taken_at)} sobre la foto posterior (blanco discontinuo)`) }}
            </label>
            <div class="mt-1 flex flex-wrap items-center gap-2 border-t border-line-divider pt-3">
              <h4 class="flex-1 text-[14px] font-semibold text-ink-900">{{ t('Comparison', 'Comparativa') }}</h4>
              <button type="button" class="inline-flex h-9 items-center rounded-ctl border border-line-control px-3 text-[13px] font-normal text-ink-700 hover:bg-surface-subtle disabled:opacity-60 touch:h-11" :disabled="comparing" data-cy="posture-comparison-report" @click="openComparison">{{ comparing ? t('Preparing…', 'Preparando…') : t('Comparison report (PDF)', 'Informe comparativo (PDF)') }}</button>
              <button v-if="can('visit_notes_access')" type="button" class="inline-flex h-9 items-center rounded-ctl bg-brand px-3.5 text-[13px] font-normal text-brand-on touch:h-11" data-cy="posture-comparison-send" @click="startSend">{{ currentSent ? t('Edit what was sent', 'Editar lo enviado') : t('Send to the patient', 'Enviar al paciente') }}</button>
            </div>
            <p v-if="currentSent" class="rounded-ctl border border-line bg-surface-subtle px-3 py-2 text-[12.5px] text-ink-700" data-cy="posture-comparison-sent-note">
              <span class="font-normal text-ink-900">{{ currentSent.shared_with_patient ? t(`Sent to the patient on ${day(currentSent.updated_at)}`, `Enviada al paciente el ${day(currentSent.updated_at)}`) : t('Saved, but the patient cannot see it now', 'Guardada, pero el paciente no la ve ahora') }}</span><template v-if="currentSent.note"> · {{ currentSent.note }}</template>
            </p>
            <PostureCompare :before="compared[0]!" :after="compared[1]!" :before-at="pair[0]!.taken_at" :after-at="pair[1]!.taken_at" />
          </template>
          <p v-else-if="list.length > 1" class="text-[12.5px] text-ink-muted">{{ t('Tick two assessments in the list to compare them measure by measure.', 'Marca dos valoraciones en la lista para compararlas medida a medida.') }}</p>
        </div>
      </div>

      <section v-if="balance && (balance.rightShare !== null || balance.forwardCm !== null || can('visit_notes_edit'))" class="rounded-card border border-line bg-surface p-3.5" data-pdf-skip data-cy="posture-balance-card">
        <h4 class="mb-2 text-[14px] font-semibold text-ink-900">{{ t(`Where the weight falls · ${day(newest!.taken_at)}`, `Dónde cae el peso · ${day(newest!.taken_at)}`) }}</h4>
        <PostureBalance :right-share="balance.rightShare" :forward-cm="balance.forwardCm" from="ankle" :scale="balance.scale" :estimate="balance.estimate">
          <template v-if="can('visit_notes_edit')">
            <form v-if="scaleEditing" class="mt-2 flex flex-wrap items-end gap-2" data-cy="posture-scale-form" @submit.prevent="saveScale()">
              <label class="flex flex-col gap-1 text-[12px] font-normal text-ink-700">
                {{ t('Left foot', 'Pie izquierdo') }}
                <span class="flex items-center gap-1.5"><input v-model.number="scaleLeft" type="number" inputmode="decimal" min="0" max="300" step="0.1" class="h-9 w-[84px] rounded-ctl border border-line-control bg-surface px-2.5 tabular-nums text-[14px] touch:h-11" data-cy="posture-scale-left" /><span class="font-normal text-ink-muted">kg</span></span>
              </label>
              <label class="flex flex-col gap-1 text-[12px] font-normal text-ink-700">
                {{ t('Right foot', 'Pie derecho') }}
                <span class="flex items-center gap-1.5"><input v-model.number="scaleRight" type="number" inputmode="decimal" min="0" max="300" step="0.1" class="h-9 w-[84px] rounded-ctl border border-line-control bg-surface px-2.5 tabular-nums text-[14px] touch:h-11" data-cy="posture-scale-right" /><span class="font-normal text-ink-muted">kg</span></span>
              </label>
              <button type="submit" class="inline-flex h-9 items-center rounded-ctl bg-brand px-3.5 text-[13px] font-normal text-brand-on disabled:opacity-60 touch:h-11" :disabled="!scaleValid || scaleSaving" data-cy="posture-scale-save">{{ t('Save', 'Guardar') }}</button>
              <button v-if="balance.scale" type="button" class="inline-flex h-9 items-center rounded-ctl border border-line-control px-3 text-[13px] font-normal text-ink-700 hover:bg-surface-subtle disabled:opacity-60 touch:h-11" :disabled="scaleSaving" data-cy="posture-scale-clear" @click="saveScale(true)">{{ t('Remove', 'Quitar') }}</button>
              <button type="button" class="inline-flex h-9 items-center px-2 text-[13px] text-ink-muted hover:text-ink-900 touch:h-11" @click="scaleEditing = false">{{ t('Cancel', 'Cancelar') }}</button>
            </form>
            <button v-else type="button" class="mt-1 self-start text-[12.5px] font-normal text-brand-text hover:underline" data-cy="posture-scale-edit" @click="editScale">{{ balance.scale ? t('Edit scale readings', 'Editar pesos de báscula') : t('Add scale readings (one under each foot)', 'Añadir pesos de báscula (una bajo cada pie)') }}</button>
          </template>
        </PostureBalance>
      </section>

      <PostureSuggestions :patient-id="patientId" :suggestions="suggestions" />

      <section v-if="sent.length" class="rounded-card border border-line bg-surface p-3.5" data-pdf-skip data-cy="posture-sent">
        <div class="flex flex-wrap items-baseline gap-2">
          <h4 class="text-[14px] font-semibold text-ink-900">{{ t('Comparisons sent to the patient', 'Comparativas enviadas al paciente') }}</h4>
          <span class="text-[12px] text-ink-muted">{{ t('They see them under Progress in their app, with your comment', 'Las ve en Progreso, en su app, con tu comentario') }}</span>
        </div>
        <ul class="mt-1 flex flex-col divide-y divide-line-divider">
          <li v-for="c in sent" :key="c.id" class="flex flex-wrap items-start gap-x-3 gap-y-1 py-2.5" data-cy="posture-sent-row">
            <div class="min-w-0 flex-[1_1_260px]">
              <p class="text-[13.5px] font-normal text-ink-900">{{ [takenAt(c.before_assessment_id), takenAt(c.after_assessment_id)].map((d) => (d ? day(d) : '—')).join(t(' vs ', ' frente a ')) }}</p>
              <p class="text-[12px] text-ink-muted">{{ [c.team_members?.full_name, t(`sent ${day(c.updated_at)}`, `enviada el ${day(c.updated_at)}`)].filter(Boolean).join(' · ') }}</p>
              <p v-if="c.note" class="mt-0.5 whitespace-pre-line text-[13px] text-ink-700">{{ c.note }}</p>
            </div>
            <label class="flex h-9 items-center gap-1.5 text-[12.5px] text-ink-700 touch:h-11"><input type="checkbox" :checked="c.shared_with_patient" :disabled="!can('visit_notes_access')" data-cy="posture-sent-share" @change="setSentShared(c, ($event.target as HTMLInputElement).checked)" />{{ t('Patient can see it', 'Lo ve el paciente') }}</label>
            <button type="button" class="inline-flex h-9 items-center rounded-ctl border border-line-control px-3 text-[12.5px] font-normal text-ink-700 hover:bg-surface-subtle touch:h-11" data-cy="posture-sent-show" @click="showSent(c)">{{ t('Show', 'Ver') }}</button>
            <button type="button" class="inline-flex h-9 items-center px-1 text-[12.5px] font-normal text-ink-muted hover:text-danger-text touch:h-11" data-cy="posture-sent-delete" @click="unsending = c">{{ t('Delete', 'Eliminar') }}</button>
          </li>
        </ul>
      </section>

      <section v-if="chart && trendMetric" class="flex flex-col gap-3 rounded-card border border-line bg-surface p-3.5" data-pdf-block="image" data-pdf-span="12" data-cy="posture-evolution">
        <div class="flex flex-wrap items-center gap-2.5">
          <h4 class="flex-1 text-[14px] font-semibold text-ink-900">{{ t('Progress', 'Evolución') }}</h4>
          <div class="flex flex-wrap gap-1.5" role="group" :aria-label="t('Measurement', 'Medida')" data-pdf-skip>
            <button
              v-for="m in trendMetrics"
              :key="m.key"
              type="button"
              class="h-9 rounded-ctl border px-3 text-[13px] font-normal"
              :class="trendKey === m.key ? 'border-brand bg-brand-tint text-brand-text' : 'border-line-control bg-surface text-ink-700'"
              :aria-pressed="trendKey === m.key"
              :data-cy="`posture-trend-${m.key}`"
              @click="trendKey = m.key"
            >{{ t(m.short.en, m.short.es) }}</button>
          </div>
        </div>
        <div class="flex flex-wrap items-stretch gap-4">
          <div class="min-w-0 flex-[999_1_520px]">
            <p class="mb-1 text-[12.5px] text-ink-muted">{{ t(`${trendMetric.label.en} (${trendMetric.unit}), at each assessment`, `${trendMetric.label.es} (${trendMetric.unit}), en cada valoración`) }}</p>
            <svg
              :viewBox="`0 0 ${W} ${TH}`"
              class="block h-auto w-full"
              role="img"
              :aria-label="t(`${trendMetric.label.en}: from ${num(chart.first.value)} to ${num(chart.last.value)} ${trendMetric.unit}`, `${trendMetric.label.es}: de ${num(chart.first.value)} a ${num(chart.last.value)} ${trendMetric.unit}`)"
              data-cy="posture-trend"
              :data-metric="trendMetric.key"
            >
              <g v-for="g in chart.ticks" :key="g.value">
                <line x1="44" :x2="W - 24" :y1="g.y" :y2="g.y" class="stroke-line" stroke-width="1" />
                <text x="36" :y="g.y + 4" text-anchor="end" class="fill-ink-faint tabular-nums" font-size="11">{{ num(g.value) }}</text>
              </g>
              <path :d="chart.area" class="fill-brand" fill-opacity="0.07" />
              <line x1="44" :x2="W - 24" :y1="chart.idealY" :y2="chart.idealY" class="stroke-success-text" stroke-width="1.5" stroke-dasharray="6 5" />
              <text :x="W - 24" :y="chart.idealY - 7" text-anchor="end" class="fill-success-text" font-size="11.5" font-weight="600">{{ t(trendMetric.idealLabel.en, trendMetric.idealLabel.es) }}</text>
              <polyline :points="chart.line" fill="none" class="stroke-brand" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
              <g v-for="(p, i) in chart.points" :key="p.takenAt">
                <circle :cx="p.x" :cy="p.y" r="5.5" class="fill-surface stroke-brand" stroke-width="2.5" />
                <text :x="p.x" :y="p.y - 12" text-anchor="middle" class="tabular-nums" :class="i === chart.points.length - 1 ? 'fill-ink-900' : 'fill-ink-700'" font-size="12" font-weight="600">{{ num(p.value) }}</text>
                <text :x="p.x" :y="TH - 10" text-anchor="middle" class="fill-ink-muted" font-size="11.5">{{ shortDay(p.takenAt) }}</text>
              </g>
            </svg>
          </div>
          <aside class="flex flex-[1_1_220px] flex-col gap-2.5">
            <div
              v-if="chart.summary"
              class="rounded-ctl border p-3.5"
              :class="chart.summary.better === true ? 'border-success-border bg-success-bg' : chart.summary.better === false ? 'border-warning-border bg-warning-bg' : 'border-line bg-surface-subtle'"
              data-cy="posture-trend-summary"
              :data-better="chart.summary.better === null ? 'same' : String(chart.summary.better)"
            >
              <p class="text-[11px] font-medium uppercase tracking-[.05em] text-ink-700">{{ t(`Since ${shortDay(chart.first.takenAt)}`, `Desde el ${shortDay(chart.first.takenAt)}`) }}</p>
              <p class="mt-1 tabular-nums text-[24px] font-semibold text-ink-900">{{ chart.summary.delta > 0 ? '+' : chart.summary.delta < 0 ? '−' : '' }}{{ num(Math.abs(chart.summary.delta)) }}{{ unitOf(trendMetric.unit) }}</p>
              <p class="text-[13px] text-ink-700">
                <template v-if="chart.summary.better === true">{{ chart.summary.share !== null ? t(`Closer to aligned: ${chart.summary.share}% of the way.`, `Más cerca de lo alineado: ${chart.summary.share} % del camino.`) : t('Closer to aligned.', 'Más cerca de lo alineado.') }}</template>
                <template v-else-if="chart.summary.better === false">{{ t('Further from aligned than at the start.', 'Más lejos de lo alineado que al empezar.') }}</template>
                <template v-else>{{ t('About the same as at the start.', 'Más o menos igual que al empezar.') }}</template>
              </p>
            </div>
            <p class="rounded-ctl border border-line p-3 text-[12.5px] leading-relaxed text-ink-700">{{ t(trendMetric.help.en, trendMetric.help.es) }}</p>
            <p class="text-[12px] text-ink-muted">{{ t('The dashed green line is aligned. The closer to it, the better.', 'La línea verde discontinua es lo alineado. Más cerca de ella, mejor.') }}</p>
          </aside>
        </div>
      </section>
    </template>

    </template>

    <section v-if="xrays.length && mode === 'posture'" class="rounded-card border border-line bg-surface p-3.5" data-pdf-skip data-cy="posture-xrays">
      <div class="flex flex-wrap items-center gap-2">
        <h4 class="text-[13.5px] font-semibold text-ink-900">{{ t('X-rays', 'Radiografías') }}</h4>
        <span class="text-[12px] text-ink-muted">{{ t('Marked in Attachments · pick two', 'Marcadas en Adjuntos · elige dos') }}</span>
      </div>
      <div class="mt-2 flex flex-wrap gap-1.5">
        <button v-for="x in xrays" :key="x.id" type="button" class="h-8 rounded-ctl border px-3 text-[12.5px] font-normal" :class="xrayPick.includes(x.id) ? 'border-brand bg-brand-tint text-brand-text' : 'border-line-control bg-surface text-ink-700'" :aria-pressed="xrayPick.includes(x.id)" @click="toggleXray(x.id)">{{ day(x.created_at) }} · {{ x.file_name }}</button>
      </div>
      <div class="mt-2 grid gap-3" :class="xrayPair.length > 1 ? 'grid-cols-2' : 'grid-cols-1 max-w-[420px]'">
        <figure v-for="x in xrayPair" :key="x.id" class="m-0 flex flex-col gap-1">
          <img v-if="x.url" :src="x.url" :alt="x.file_name" class="w-full rounded-card bg-ink-900 object-contain" />
          <figcaption class="text-center text-[12px] text-ink-muted">{{ day(x.created_at) }}</figcaption>
        </figure>
      </div>
    </section>

    <UiConfirmDialog
      v-if="sending && pair.length === 2"
      :title="t('Send this comparison to the patient', 'Enviar esta comparativa al paciente')"
      :confirm-label="currentSent ? t('Save', 'Guardar') : t('Send', 'Enviar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="sendBusy"
      @confirm="send"
      @cancel="sending = false"
    >
      <div class="flex flex-col gap-2.5">
        <p class="text-[14px] text-ink-700">
          {{ t(`${day(pair[0]!.taken_at)} vs ${day(pair[1]!.taken_at)}. They will see both sets of photos, what changed and its PDF under Progress in their app, and get a notification.`, `${day(pair[0]!.taken_at)} frente a ${day(pair[1]!.taken_at)}. Verá las fotos de las dos, qué ha cambiado y su PDF en Progreso, en su app, y recibirá un aviso.`) }}
        </p>
        <label class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-700">
          {{ t('Your comment (optional)', 'Tu comentario (opcional)') }}
          <textarea v-model="sendNote" rows="4" maxlength="2000" class="rounded-ctl border border-line-control bg-surface px-3 py-2 text-[14px] font-normal text-ink-900 outline-none focus-visible:shadow-focus" :placeholder="t('What you want them to take from it', 'Lo que quieres que se lleve de ella')" data-cy="posture-comparison-note" />
        </label>
      </div>
    </UiConfirmDialog>

    <UiConfirmDialog
      v-if="unsending"
      tone="danger"
      :title="t('Delete this sent comparison?', '¿Eliminar esta comparativa enviada?')"
      :confirm-label="t('Delete', 'Eliminar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="unsend"
      @cancel="unsending = null"
    >
      <p class="text-[14px] text-ink-700">{{ t('The patient stops seeing it. The two assessments and their photos stay.', 'El paciente deja de verla. Las dos valoraciones y sus fotos se conservan.') }}</p>
    </UiConfirmDialog>

    <UiConfirmDialog
      v-if="removing"
      tone="danger"
      :title="t(`Delete the assessment of ${day(removing.taken_at)}?`, `¿Eliminar la valoración del ${day(removing.taken_at)}?`)"
      :confirm-label="t('Delete', 'Eliminar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="remove"
      @cancel="removing = null"
    >
      <p class="text-[14px] text-ink-700">{{ t('Its photos are deleted too, and any comparison sent to the patient that uses it.', 'Se borran también sus fotos y las comparativas enviadas al paciente que la usen.') }}</p>
    </UiConfirmDialog>
  </section>
</template>
