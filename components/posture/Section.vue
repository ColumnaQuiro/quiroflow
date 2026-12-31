<script setup lang="ts">
import { alignmentIndex, postureBalance, postureCallouts, scaleRightShare, postureHeadline, postureMissing, POSTURE_VIEWS, type PostureView, type StoredViews, type ViewMetrics } from '../../utils/posture'
import { postureSuggestions } from '../../utils/postureSuggestions'
import { ghostPoints } from '../../utils/postureCompare'
import { remeasure, TREND_METRICS, trendSeries, trendSummary, type TrendKey } from '../../utils/postureTrend'
import type { UiMenuItemDef } from '../ui/Menu.vue'
import type { Figure } from './Figures.vue'

// "Postura" of the record's Valoraciones tab: the patient's posture assessments
// (posture_assessments), two of them compared -- chosen by date -- in any view
// with the same points and vertical drawn, the headline numbers then and now,
// every measure of the two (Compare.vue), how the head has moved over time,
// and the comparisons already sent to the patient's app. What is done with
// them is behind "···": the PDF of the comparison or of one of them, sending
// it with a comment (posture_comparisons), whether the patient sees each one,
// the date, deleting. A new one is taken on /patients/posture/<id>. The numbers
// are part of the "Informe de revisión" PDF (data-pdf-*), the photos are not.
// `can`: the staff app passes its own (usePractitionerContext). It has no
// web account store: usePermission() calls useAccountStore(), which the app
// does not even import, so calling it there threw in setup and the whole
// section silently never rendered on any patient. Only the web calls it.
//
// `mode`: the record draws the tabs itself (components/patients/ProgressTab.vue)
// and says which of the two is open; "···" and "Nueva valoración" then go to
// its line, `actionsTo`. While another of its tabs is open this stays mounted
// but hidden (`active` false), because the report on Dolor prints its figures.
// My Day's history panel passes none of that and gets the section's own tabs:
// Postura, Sentadilla (components/posture/Squat.vue, which shares the table,
// the capture screen and the photo drawing) and, when the clinic has range of
// motion on, Movilidad (components/rom/Progress.vue).
const props = withDefaults(
  defineProps<{ patientId: string; can?: (permission: string) => boolean; mode?: 'posture' | 'squat'; actionsTo?: HTMLElement | null; active?: boolean }>(),
  { can: undefined, mode: undefined, actionsTo: null, active: true },
)

const t = useT()
const supabase = useSupabaseClient()
const webPermission = props.can ? null : usePermission()
const can = (permission: string) => (props.can ? props.can(permission) : webPermission!.can(permission as never))
const { showToast } = useToast()
const ownMode = ref<'posture' | 'squat' | 'rom'>('posture')
const shown = computed(() => props.mode ?? ownMode.value)
const clinicType = useClinicType()
const modes = computed(() => [
  { value: 'posture' as const, label: t('Posture', 'Postura'), cy: 'posture-mode-posture' },
  { value: 'squat' as const, label: t('Squat', 'Sentadilla'), cy: 'posture-mode-squat' },
  ...(clinicType.on('rom') ? [{ value: 'rom' as const, label: t('Range of motion', 'Movilidad'), cy: 'posture-mode-rom' }] : []),
])
const ownActions = ref<HTMLElement | null>(null)
const actions = computed(() => (props.active ? (props.actionsTo ?? ownActions.value) : null))
// Taking one leaves the record; coming back opens it where it was taken.
const lastTab = useState<{ patientId: string; tab: string } | null>('progress-last-tab', () => null)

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
  toId.value = list.value[list.value.length - 1]?.id ?? ''
  fromId.value = list.value.length >= 2 ? list.value[0]!.id : ''
  loading.value = false
}
watch(() => props.patientId, load, { immediate: true })

const fromId = ref('')
const toId = ref('')
const pair = computed(() => list.value.filter((a) => a.id === fromId.value || a.id === toId.value))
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
const kpis = computed<Figure[]>(() => {
  if (!first.value || !last.value) return []
  const thenAt = pair.value[0]!.taken_at
  const all: { key: string; label: string; unit: string; now: number | null; then: number | null; higherBetter?: boolean }[] = [
    { key: 'alignment', label: t('Alignment index', 'Índice de alineación'), unit: '/100', now: indexNow.value, then: indexThen.value, higherBetter: true },
    { key: 'weight', label: t('Effective head weight', 'Peso efectivo de la cabeza'), unit: 'kg', now: last.value.headWeight, then: first.value.headWeight },
    { key: 'forward', label: t('Head ahead of shoulder', 'Cabeza por delante del hombro'), unit: 'cm', now: last.value.headForward, then: first.value.headForward },
    { key: 'shoulders', label: t('Shoulder tilt', 'Inclinación de hombros'), unit: '°', now: last.value.shoulderTilt, then: first.value.shoulderTilt },
    { key: 'pelvis', label: t('Pelvic tilt', 'Inclinación de pelvis'), unit: '°', now: last.value.hipTilt, then: first.value.hipTilt },
  ]
  return all.filter((k) => k.now !== null).map((k) => {
    const d = delta(k.then, k.now)
    const signed = d === null ? '' : `${d > 0 ? '+' : d < 0 ? '−' : ''}${num(Math.abs(d))}`
    return {
      key: k.key,
      cy: `posture-kpi-${k.key}`,
      label: k.label,
      value: num(k.now),
      unit: k.unit === 'kg' || k.unit === 'cm' ? ` ${k.unit}` : k.unit,
      note: d === null ? '' : t(`${signed} since ${shortDay(thenAt)}`, `${signed} desde el ${shortDay(thenAt)}`),
      tone: kpiTone(k),
      pdfNote: d === null ? day(newest.value!.taken_at) : `${day(thenAt)}: ${num(k.then)} ${k.unit} · ${signed}`,
    }
  })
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
function kpiTone(k: { now: number | null; then: number | null; higherBetter?: boolean }): Figure['tone'] {
  const d = delta(k.then, k.now)
  if (d === null || Math.abs(d) < 0.05) return null
  const better = k.higherBetter ? k.now! > k.then! : Math.abs(k.now!) < Math.abs(k.then!)
  return better ? 'better' : 'worse'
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
// the dashed line is aligned for all of them. Measured again from each one's
// points, so an older assessment has the knees too.
const measured = computed(() => list.value.map((a) => ({ takenAt: a.taken_at, metrics: remeasure({ takenAt: a.taken_at, heightCm: Number(a.height_cm), views: a.views, metrics: a.metrics }) })))
// Only the numbers measured at least twice: one point is not a trend.
const trendMetrics = computed(() => TREND_METRICS.filter((m) => trendSeries(measured.value, m.key).length > 1))
const trendKey = ref<TrendKey>('headWeight')
watch(trendMetrics, (ms) => {
  if (ms.length && !ms.some((m) => m.key === trendKey.value)) trendKey.value = ms[0]!.key
}, { immediate: true })
const trendMetric = computed(() => trendMetrics.value.find((m) => m.key === trendKey.value) ?? null)
const chart = computed(() => {
  const m = trendMetric.value
  if (!m) return null
  const series = trendSeries(measured.value, m.key)
  return {
    points: series.map((p) => ({ key: p.takenAt, value: p.value, text: num(p.value), date: shortDay(p.takenAt) })),
    summary: trendSummary(series, m.ideal),
    first: series[0]!,
    last: series[series.length - 1]!,
  }
})
const sinceFirst = computed(() => {
  const c = chart.value
  if (!c?.summary) return ''
  const signed = `${c.summary.delta > 0 ? '+' : c.summary.delta < 0 ? '−' : ''}${num(Math.abs(c.summary.delta))}${unitOf(trendMetric.value!.unit)}`
  return t(`${signed} since ${shortDay(c.first.takenAt)}`, `${signed} desde el ${shortDay(c.first.takenAt)}`)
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
  fromId.value = c.before_assessment_id
  toId.value = c.after_assessment_id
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

// What is done with the ones shown. The one on the right is the one acted on;
// the earlier can be shown to the patient or deleted from here too, and
// choosing it on the right gives it the rest.
const redating = ref<Assessment | null>(null)
const nameOf = (a: Assessment) => (list.value.some((x) => x.id !== a.id && day(x.taken_at) === day(a.taken_at)) ? `${day(a.taken_at)}, ${new Date(a.taken_at).toLocaleTimeString(regionalLocale(t('en-GB', 'es-ES')), { hour: '2-digit', minute: '2-digit' })}` : day(a.taken_at))
const menu = computed<UiMenuItemDef[]>(() => {
  const a = newest.value
  if (!a) return []
  const b = pair.value.length === 2 ? pair.value[0]! : null
  const share = (x: Assessment, cy: string): UiMenuItemDef => ({
    label: x.shared_with_patient ? t(`Hide ${nameOf(x)} from the patient`, `Ocultar al paciente la del ${nameOf(x)}`) : t(`Show ${nameOf(x)} to the patient`, `Mostrar al paciente la del ${nameOf(x)}`),
    action: () => void setShared(x, !x.shared_with_patient),
    cy,
  })
  const erase = (x: Assessment, cy: string): UiMenuItemDef => ({ label: t(`Delete the one of ${nameOf(x)}`, `Borrar la del ${nameOf(x)}`), action: () => (removing.value = x), danger: true, cy })
  const items: UiMenuItemDef[] = []
  if (b) {
    items.push({ label: comparing.value ? t('Preparing…', 'Preparando…') : t('Comparison report (PDF)', 'Informe comparativo (PDF)'), action: openComparison, disabled: comparing.value, cy: 'posture-comparison-report' })
    if (can('visit_notes_access')) items.push({ label: currentSent.value ? t('Edit what was sent', 'Editar lo enviado') : t('Send to the patient', 'Enviar al paciente'), action: startSend, cy: 'posture-comparison-send' })
  }
  items.push({ label: reporting.value === a.id ? t('Preparing the report…', 'Preparando el informe…') : t(`Report of ${nameOf(a)} (PDF)`, `Informe del ${nameOf(a)} (PDF)`), action: () => openReport(a), disabled: reporting.value === a.id, divider: !!b, cy: 'posture-report' })
  if (can('visit_notes_edit')) {
    items.push(share(a, 'posture-share'))
    if (b) items.push(share(b, 'posture-share-earlier'))
    items.push({ label: t('Change the date', 'Cambiar la fecha'), note: nameOf(a), action: () => (redating.value = a), cy: 'posture-change-date' })
  }
  if (can('visit_notes_delete')) {
    items.push({ ...erase(a, 'posture-delete'), divider: true })
    if (b) items.push(erase(b, 'posture-delete-earlier'))
  }
  return items
})
// A sent comparison says which of its two came first, so a date cannot jump
// over the other one's.
function refuseDate(takenAtNew: string): string | null {
  const id = redating.value?.id
  const swaps = sent.value.some((c) => (c.before_assessment_id === id && takenAtNew >= (takenAt(c.after_assessment_id) ?? '9')) || (c.after_assessment_id === id && takenAtNew <= (takenAt(c.before_assessment_id) ?? '')))
  return swaps ? t('It is in a comparison sent to the patient, and its two dates would swap. Delete that one first.', 'Está en una comparativa enviada al paciente y sus dos fechas se cruzarían. Elimina antes esa comparativa.') : null
}
const metaOf = (a: Assessment) =>
  [a.team_members?.full_name, Object.keys(a.views).length === 1 ? t('1 photo', '1 foto') : t(`${Object.keys(a.views).length} photos`, `${Object.keys(a.views).length} fotos`), viewsNote(a), a.shared_with_patient ? t('Patient can see it', 'Lo ve el paciente') : null].filter(Boolean).join(' · ')
const viewName = (v: PostureView) => (v === 'front' ? t('Front', 'Frente') : v === 'back' ? t('Back', 'Espalda') : v === 'right' ? t('Right side', 'Lado derecho') : t('Left side', 'Lado izquierdo'))

const day = (iso: string) => new Date(iso).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short', year: 'numeric' })
const num = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n.toLocaleString(t('en-GB', 'es-ES')))
</script>

<template>
  <section class="flex flex-col gap-8" data-cy="posture-section" :data-ready="loading ? undefined : 'true'">
    <div v-if="!props.mode" class="flex min-h-9 flex-wrap items-center justify-between gap-3" data-pdf-skip>
      <PostureTextTabs v-model="ownMode" large :label="t('Assessment', 'Valoración')" :options="modes" />
      <div ref="ownActions" class="ml-auto flex items-center gap-2 max-sm:flex-row-reverse" />
    </div>
    <Teleport v-if="actions && shown === 'posture'" :to="actions">
      <UiMenu v-if="menu.length" :label="t('More actions of the assessment', 'Más acciones de la valoración')" :items="menu" cy="posture-menu" />
      <UiBtn v-if="can('visit_notes_access')" variant="primary" :to="`/patients/posture/${patientId}`" data-cy="posture-new" @click="lastTab = { patientId, tab: 'posture' }">{{ t('New assessment', 'Nueva valoración') }}</UiBtn>
    </Teleport>

    <PostureSquat v-if="shown === 'squat'" :patient-id="patientId" :can="can" :actions-to="actions" />
    <RomProgress v-else-if="shown === 'rom'" :patient-id="patientId" />

    <template v-else>
      <!-- The report waits for this (utils/reportPdf). -->
      <div v-if="loading" class="h-40 w-full animate-pulse rounded-card bg-surface-subtle" aria-busy="true" />
      <p v-else-if="!list.length" class="py-6 text-[13.5px] text-ink-muted" data-cy="posture-empty">
        {{ t('No posture assessments yet: three photos, the points placed for you, and the measurements at once.', 'Aún no hay valoraciones de postura: tres fotos, los puntos se colocan solos y las medidas salen al momento.') }}
      </p>

      <template v-else>
        <div class="flex flex-col gap-3">
          <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2" data-pdf-skip>
            <h3 class="flex items-center text-[15px] font-medium text-ink-900">
              {{ pair.length === 2 ? pair.map((a) => shortDay(a.taken_at)).join(t(' vs ', ' frente a ')) : day(newest!.taken_at) }}
              <UiInfoTip :text="t('Estimates from photos, to document and explain', 'Estimaciones a partir de fotos, para documentar y explicar')" />
            </h3>
            <PostureDatePair v-if="list.length > 1" v-model:from="fromId" v-model:to="toId" optional class="w-full sm:w-auto" :items="list.map((a) => ({ id: a.id, at: a.taken_at }))" cy="posture" />
          </div>
          <PostureFigures v-if="kpis.length" :items="kpis" />
          <p v-if="newestMissing.length" class="text-[12.5px] text-ink-muted" data-cy="posture-kpi-missing">
            {{ newestMissing.includes('frontal')
              ? t('This assessment has no front or back photo: no shoulder or pelvis tilt, and no alignment index.', 'Esta valoración no tiene foto de frente ni de espalda: sin inclinación de hombros ni de pelvis, ni índice de alineación.')
              : t('This assessment has no side photo: no head weight, no head-forward measurement, and no alignment index.', 'Esta valoración no tiene foto de lado: sin peso de la cabeza, cabeza adelantada ni índice de alineación.') }}
          </p>
          <p v-if="currentSent" class="text-[12.5px] text-ink-muted" data-pdf-skip data-cy="posture-comparison-sent-note">
            {{ currentSent.shared_with_patient ? t(`Sent to the patient on ${day(currentSent.updated_at)}`, `Enviada al paciente el ${day(currentSent.updated_at)}`) : t('Saved, but the patient cannot see it now', 'Guardada, pero el paciente no la ve ahora') }}<template v-if="currentSent.note"> · {{ currentSent.note }}</template>
          </p>
        </div>

        <div class="flex flex-col gap-3" data-pdf-skip>
          <div class="flex flex-wrap items-center justify-between gap-x-5 gap-y-1">
            <PostureTextTabs v-model="view" :label="t('View', 'Vista')" :options="views.map((v) => ({ value: v, label: viewName(v), cy: `posture-compare-${v}` }))" />
            <div class="flex flex-wrap items-center gap-x-4 text-[13px] text-ink-700">
              <label class="flex items-center gap-1.5 touch:min-h-11"><input v-model="showValues" type="checkbox" class="accent-ink-900" data-cy="posture-values" />{{ t('Values on the photo', 'Valores en la foto') }}</label>
              <label v-if="compared && views.length" class="flex items-center gap-1.5 touch:min-h-11" :title="t('The earlier posture, dashed, over the later photo', 'La postura anterior, discontinua, sobre la foto posterior')"><input v-model="showGhost" type="checkbox" class="accent-ink-900" data-cy="posture-ghost-toggle" />{{ t('Earlier on top', 'Anterior encima') }}</label>
            </div>
          </div>
          <div class="grid gap-3" :class="pair.length > 1 ? 'grid-cols-2' : 'grid-cols-1 max-w-[360px]'">
            <figure v-for="(a, i) in pair" :key="a.id" class="m-0 flex min-w-0 flex-col gap-1.5" data-cy="posture-compare-photo">
              <PostureOverlay v-if="a.views[view] && urls[a.views[view]!.photo]" :src="urls[a.views[view]!.photo]!" :width="a.views[view]!.width" :height="a.views[view]!.height" :view="view" :points="a.views[view]!.points" :tilt="a.views[view]!.tilt ?? null" :callouts="calloutsOf(a)" :labels="false" :ghost="i === 1 ? ghost : null" />
              <figcaption class="text-[12.5px] text-ink-muted" data-cy="posture-row"><span class="text-ink-900">{{ day(a.taken_at) }}</span><br />{{ metaOf(a) }}</figcaption>
            </figure>
          </div>
        </div>

        <PostureCompare v-if="compared" data-pdf-skip :before="compared[0]!" :after="compared[1]!" :before-at="pair[0]!.taken_at" :after-at="pair[1]!.taken_at" />

        <section v-if="balance && (balance.rightShare !== null || balance.forwardCm !== null || can('visit_notes_edit'))" class="flex flex-col gap-3" data-pdf-skip data-cy="posture-balance-card">
          <h4 class="border-b border-line-divider pb-3 text-[15px] font-medium text-ink-900">{{ t(`Where the weight falls · ${day(newest!.taken_at)}`, `Dónde cae el peso · ${day(newest!.taken_at)}`) }}</h4>
          <PostureBalance :right-share="balance.rightShare" :forward-cm="balance.forwardCm" from="ankle" :scale="balance.scale" :estimate="balance.estimate">
            <template v-if="can('visit_notes_edit')">
              <form v-if="scaleEditing" class="mt-2 flex flex-wrap items-end gap-2" data-cy="posture-scale-form" @submit.prevent="saveScale()">
                <label class="flex flex-col gap-1 text-[12px] font-normal text-ink-700">
                  {{ t('Left foot', 'Pie izquierdo') }}
                  <span class="flex items-center gap-1.5"><UiInput v-model.number="scaleLeft" type="number" inputmode="decimal" min="0" max="300" step="0.1" class="w-[84px] tabular-nums" data-cy="posture-scale-left" /><span class="font-normal text-ink-muted">kg</span></span>
                </label>
                <label class="flex flex-col gap-1 text-[12px] font-normal text-ink-700">
                  {{ t('Right foot', 'Pie derecho') }}
                  <span class="flex items-center gap-1.5"><UiInput v-model.number="scaleRight" type="number" inputmode="decimal" min="0" max="300" step="0.1" class="w-[84px] tabular-nums" data-cy="posture-scale-right" /><span class="font-normal text-ink-muted">kg</span></span>
                </label>
                <UiBtn type="submit" :loading="scaleSaving" :disabled="!scaleValid" data-cy="posture-scale-save">{{ t('Save', 'Guardar') }}</UiBtn>
                <UiBtn v-if="balance.scale" :disabled="scaleSaving" data-cy="posture-scale-clear" @click="saveScale(true)">{{ t('Remove', 'Quitar') }}</UiBtn>
                <UiBtn variant="link" tone="muted" class="h-9 px-2 touch:h-11" @click="scaleEditing = false">{{ t('Cancel', 'Cancelar') }}</UiBtn>
              </form>
              <UiBtn v-else variant="link" size="sm" class="mt-1 self-start" data-cy="posture-scale-edit" @click="editScale">{{ balance.scale ? t('Edit scale readings', 'Editar pesos de báscula') : t('Add scale readings (one under each foot)', 'Añadir pesos de báscula (una bajo cada pie)') }}</UiBtn>
            </template>
          </PostureBalance>
        </section>

        <PostureSuggestions :patient-id="patientId" :suggestions="suggestions" />

        <section v-if="chart && trendMetric" class="flex flex-col gap-3" data-pdf-block="image" data-pdf-span="12" data-cy="posture-evolution">
          <div class="flex flex-wrap items-center justify-between gap-x-5 gap-y-1 border-b border-line-divider pb-3">
            <h4 class="text-[15px] font-medium text-ink-900">{{ t('Progress', 'Evolución') }}</h4>
            <PostureTextTabs v-model="trendKey" data-pdf-skip :label="t('Measurement', 'Medida')" :options="trendMetrics.map((m) => ({ value: m.key, label: t(m.short.en, m.short.es), cy: `posture-trend-${m.key}` }))" />
          </div>
          <p class="text-[12.5px] text-ink-muted">{{ t(`${trendMetric.label.en} (${trendMetric.unit}), at each assessment`, `${trendMetric.label.es} (${trendMetric.unit}), en cada valoración`) }}</p>
          <PostureLineTrend
            :points="chart.points"
            :ideal="trendMetric.ideal"
            :ideal-label="t(trendMetric.idealLabel.en, trendMetric.idealLabel.es)"
            :aria-label="t(`${trendMetric.label.en}: from ${num(chart.first.value)} to ${num(chart.last.value)} ${trendMetric.unit}`, `${trendMetric.label.es}: de ${num(chart.first.value)} a ${num(chart.last.value)} ${trendMetric.unit}`)"
            data-cy="posture-trend"
            :data-metric="trendMetric.key"
          />
          <p v-if="chart.summary" class="text-[13.5px] text-ink-700" data-cy="posture-trend-summary" :data-better="chart.summary.better === null ? 'same' : String(chart.summary.better)">
            <span class="tabular-nums" :class="chart.summary.better === true ? 'text-success-text' : chart.summary.better === false ? 'text-danger-text' : 'text-ink-900'">{{ sinceFirst }}</span>.
            <template v-if="chart.summary.better === true">{{ chart.summary.share !== null ? t(`Closer to aligned: ${chart.summary.share}% of the way.`, `Más cerca de lo alineado: ${chart.summary.share} % del camino.`) : t('Closer to aligned.', 'Más cerca de lo alineado.') }}</template>
            <template v-else-if="chart.summary.better === false">{{ t('Further from aligned than at the start.', 'Más lejos de lo alineado que al empezar.') }}</template>
            <template v-else>{{ t('About the same as at the start.', 'Más o menos igual que al empezar.') }}</template>
          </p>
          <p class="text-[12.5px] leading-relaxed text-ink-muted">{{ t(trendMetric.help.en, trendMetric.help.es) }}</p>
        </section>

        <section v-if="sent.length" class="flex flex-col" data-pdf-skip data-cy="posture-sent">
          <h4 class="flex items-center border-b border-line-divider pb-3 text-[15px] font-medium text-ink-900">
            {{ t('Comparisons sent to the patient', 'Comparativas enviadas al paciente') }}
            <UiInfoTip :text="t('They see them under Progress in their app, with your comment', 'Las ve en Progreso, en su app, con tu comentario')" />
          </h4>
          <ul class="flex flex-col divide-y divide-line-divider border-b border-line-divider">
            <li v-for="c in sent" :key="c.id" class="flex flex-wrap items-start gap-x-3 gap-y-1 py-2.5" data-cy="posture-sent-row">
              <div class="min-w-0 flex-[1_1_260px]">
                <p class="text-[13.5px] font-normal text-ink-900">{{ [takenAt(c.before_assessment_id), takenAt(c.after_assessment_id)].map((d) => (d ? day(d) : '—')).join(t(' vs ', ' frente a ')) }}</p>
                <p class="text-[12px] text-ink-muted">{{ [c.team_members?.full_name, t(`sent ${day(c.updated_at)}`, `enviada el ${day(c.updated_at)}`)].filter(Boolean).join(' · ') }}</p>
                <p v-if="c.note" class="mt-0.5 whitespace-pre-line text-[13px] text-ink-700">{{ c.note }}</p>
              </div>
              <label class="flex h-9 items-center gap-1.5 text-[12.5px] text-ink-700 touch:h-11"><input type="checkbox" :checked="c.shared_with_patient" :disabled="!can('visit_notes_access')" data-cy="posture-sent-share" @change="setSentShared(c, ($event.target as HTMLInputElement).checked)" />{{ t('Patient can see it', 'Lo ve el paciente') }}</label>
              <UiBtn data-cy="posture-sent-show" @click="showSent(c)">{{ t('Show', 'Ver') }}</UiBtn>
              <UiBtn variant="link" tone="muted" size="sm" class="h-9 px-1 touch:h-11" data-cy="posture-sent-delete" @click="unsending = c">{{ t('Delete', 'Eliminar') }}</UiBtn>
            </li>
          </ul>
        </section>
      </template>

      <section v-if="xrays.length" class="flex flex-col gap-3" data-pdf-skip data-cy="posture-xrays">
        <h4 class="flex items-center border-b border-line-divider pb-3 text-[15px] font-medium text-ink-900">
          {{ t('X-rays', 'Radiografías') }}
          <UiInfoTip :text="t('Marked in Attachments · pick two', 'Marcadas en Adjuntos · elige dos')" />
        </h4>
        <div class="flex flex-wrap gap-x-5 gap-y-1 text-[13.5px]">
          <button v-for="x in xrays" :key="x.id" type="button" class="rounded-ctl py-1 text-left outline-none focus-visible:shadow-focus touch:min-h-11" :class="xrayPick.includes(x.id) ? 'font-medium text-ink-900' : 'text-ink-muted hover:text-ink-900'" :aria-pressed="xrayPick.includes(x.id)" @click="toggleXray(x.id)">{{ day(x.created_at) }} · {{ x.file_name }}</button>
        </div>
        <div class="grid gap-3" :class="xrayPair.length > 1 ? 'grid-cols-2' : 'grid-cols-1 max-w-[420px]'">
          <figure v-for="x in xrayPair" :key="x.id" class="m-0 flex flex-col gap-1.5">
            <img v-if="x.url" :src="x.url" :alt="x.file_name" class="w-full rounded-card bg-ink-900 object-contain" />
            <figcaption class="text-[12.5px] text-ink-muted">{{ day(x.created_at) }}</figcaption>
          </figure>
        </div>
      </section>
    </template>

    <PostureChangeDate v-if="redating" :assessment="redating" :refuse="refuseDate" @done="redating = null; load()" @cancel="redating = null" />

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
          <UiTextarea v-model="sendNote" rows="4" maxlength="2000" :placeholder="t('What you want them to take from it', 'Lo que quieres que se lleve de ella')" data-cy="posture-comparison-note" />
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
