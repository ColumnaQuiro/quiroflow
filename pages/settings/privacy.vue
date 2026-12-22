<script setup lang="ts">
// Ajustes › Privacidad (owners only): how long clinical records are kept,
// the ones past that period -- kept on with a reason, or anonymised -- and
// consents about to expire (20261017182107_record_retention.sql). Nothing is
// deleted by itself: every anonymisation is an owner typing ANONIMIZAR, and
// the database re-checks the period and the owner before it does anything.
//
// «Lujo y simplicidad», canvas «Ajustes 10 · Datos, seguridad y
// desarrolladores» (18 Dec 2026): rows on hairlines, the period saved as it
// changes, «Conservar» and «Anonimizar» only once a record is chosen, and the
// records kept on listed by themselves under «Se conservan».

interface Row {
  patient_id: string
  first_name: string
  last_name: string
  last_activity: string
  notes: number
  files: number
  facturas: number
  kept_until: string | null
  kept_reason: string | null
}
interface Kept { id: string; name: string; until: string; reason: string | null }
interface Expiring { docId: string; patientId: string; name: string; title: string; signedAt: string; expiresAt: string }

const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()
const authedFetch = useAuthedFetch()
const { showToast } = useToast()

const years = ref(5)
const savedYears = ref(5)
const rows = ref<Row[]>([])
const keptRows = ref<Kept[]>([])
const expiring = ref<Expiring[]>([])
const loading = ref(true)
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')
const today = useClinicToday()

async function load() {
  if (!store.accountId) return
  const [{ data: account }, review] = await Promise.all([
    supabase.from('accounts').select('clinical_retention_years').eq('id', store.accountId).maybeSingle(),
    supabase.rpc('retention_review', { p_account_id: store.accountId }),
    loadKept(),
    loadExpiring(),
  ])
  years.value = savedYears.value = account?.clinical_retention_years ?? 5
  if (review.error) showToast(review.error.message, 'error')
  rows.value = (review.data as Row[] | null) ?? []
  selected.value = selected.value.filter((id) => due.value.some((r) => r.patient_id === id))
  loading.value = false
}
watch(() => store.accountId, load, { immediate: true })

// Every record kept on, read straight from the patients (an owner reads them
// all under RLS), not from retention_review: that lists only what is past
// the period NOW, so a record kept on and then brought inside a longer period
// would drop out of sight while still marked as kept.
async function loadKept() {
  const { data, error } = await supabase
    .from('patients')
    .select('id, first_name, last_name, retention_kept_until, retention_kept_reason')
    .eq('account_id', store.accountId!)
    .is('anonymized_at', null)
    .gte('retention_kept_until', today.value)
    .order('retention_kept_until')
  if (error) return showToast(error.message, 'error')
  keptRows.value = (data ?? []).map((p) => ({ id: p.id, name: fullNameOf(p), until: p.retention_kept_until!, reason: p.retention_kept_reason }))
}

// The latest signed copy of each template with a validity, per patient,
// expiring in the next 30 days or expired in the last 90.
async function loadExpiring() {
  const { data: templates } = await supabase.from('doc_templates').select('id, title, valid_months').not('valid_months', 'is', null)
  const valid = new Map(((templates as { id: string; title: string; valid_months: number }[] | null) ?? []).map((x) => [x.id, x]))
  if (!valid.size) return (expiring.value = [])
  const { data: docs } = await supabase
    .from('patient_docs')
    .select('id, patient_id, template_id, completed_at, patients(first_name, last_name, anonymized_at)')
    .in('template_id', [...valid.keys()])
    .not('completed_at', 'is', null)
    .order('completed_at', { ascending: false })
  const latest = new Map<string, Expiring>()
  const soon = new Date(Date.now() + 30 * 86400_000).toISOString()
  const since = new Date(Date.now() - 90 * 86400_000).toISOString()
  for (const d of (docs as unknown as { id: string; patient_id: string; template_id: string; completed_at: string; patients: { first_name: string | null; last_name: string | null; anonymized_at: string | null } | null }[] | null) ?? []) {
    const key = `${d.patient_id}:${d.template_id}`
    if (latest.has(key) || d.patients?.anonymized_at) continue
    const tpl = valid.get(d.template_id)!
    const exp = new Date(d.completed_at)
    exp.setMonth(exp.getMonth() + tpl.valid_months)
    latest.set(key, { docId: d.id, patientId: d.patient_id, name: fullNameOf(d.patients), title: tpl.title, signedAt: d.completed_at, expiresAt: exp.toISOString() })
  }
  expiring.value = [...latest.values()].filter((e) => e.expiresAt <= soon && e.expiresAt >= since).sort((a, b) => a.expiresAt.localeCompare(b.expiresAt))
}

// Saved as it changes. Read back: an update a policy refuses is not an error,
// it changes nothing.
async function saveYears() {
  if (!store.accountId) return
  const n = Math.round(Number(years.value))
  if (n === savedYears.value) return
  if (!(n >= 5 && n <= 50)) {
    saveState.value = 'error'
    years.value = savedYears.value
    return showToast(t('Between 5 and 50 years.', 'Entre 5 y 50 años.'), 'error')
  }
  saveState.value = 'saving'
  const { data, error } = await supabase.from('accounts').update({ clinical_retention_years: n }).eq('id', store.accountId).select('id')
  if (error || !data?.length) {
    saveState.value = 'error'
    return showToast(error?.message ?? t('This change was not saved.', 'No se ha guardado el cambio.'), 'error')
  }
  saveState.value = 'saved'
  // A new period changes which records are past it.
  await load()
}

const due = computed(() => rows.value.filter((r) => !r.kept_until || r.kept_until < today.value))
const selected = ref<string[]>([])
const allSelected = computed(() => due.value.length > 0 && selected.value.length === due.value.length)
function toggleAll() {
  selected.value = allSelected.value ? [] : due.value.map((r) => r.patient_id)
}

// "Conservar": for these, N more years, with a reason.
const keeping = ref<string[] | null>(null)
const keepYears = ref(2)
const keepReason = ref('')
async function keep() {
  if (!keeping.value || !keepReason.value.trim()) return
  // N years from today at the clinic; 29 Feb rolls over to 1 Mar, as it did.
  const [y, m, d] = today.value.split('-').map(Number)
  const until = new Date(Date.UTC(y! + keepYears.value, m! - 1, d!)).toISOString().slice(0, 10)
  for (const id of keeping.value) {
    const { error } = await supabase.rpc('keep_patient_record', { p_patient_id: id, p_until: until, p_reason: keepReason.value.trim() })
    if (error) return showToast(error.message, 'error')
  }
  keeping.value = null
  keepReason.value = ''
  selected.value = []
  await load()
}
async function unkeep(id: string) {
  const { error } = await supabase.rpc('keep_patient_record', { p_patient_id: id, p_until: null as unknown as string, p_reason: null as unknown as string })
  if (error) return showToast(error.message, 'error')
  await load()
}

const anonymizing = ref(false)
const busy = ref(false)
const selectedRows = computed(() => due.value.filter((r) => selected.value.includes(r.patient_id)))
const selectedFacturas = computed(() => selectedRows.value.reduce((n, r) => n + Number(r.facturas), 0))
function anonymizeOne(id: string) {
  selected.value = [id]
  anonymizing.value = true
}
async function anonymize() {
  busy.value = true
  try {
    const r = await authedFetch<{ done: string[]; refused: { id: string; reason: string }[] }>('/api/patients/anonymize', { method: 'POST', body: { patientIds: selected.value } })
    showToast(t(`${r.done.length} anonymised.`, `${r.done.length} anonimizadas.`), 'success')
    if (r.refused.length) showToast(r.refused[0]!.reason, 'error')
  } catch (e: any) {
    showToast(e?.data?.statusMessage ?? t("Couldn't anonymise them.", 'No se han podido anonimizar.'), 'error')
  } finally {
    busy.value = false
    anonymizing.value = false
    selected.value = []
    await load()
  }
}

const day = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short', year: 'numeric' })
/** «14 notas · 3 archivos», leaving out what is none. */
function holds(r: Row) {
  const notes = Number(r.notes)
  const files = Number(r.files)
  const parts = [
    notes ? (notes === 1 ? t('1 note', '1 nota') : t(`${notes} notes`, `${notes} notas`)) : null,
    files ? (files === 1 ? t('1 file', '1 archivo') : t(`${files} files`, `${files} archivos`)) : null,
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : t('No notes or files', 'Sin notas ni archivos')
}
function facturasWord(n: number) {
  n = Number(n)
  if (!n) return t('No facturas', 'Sin facturas')
  return n === 1 ? t('1 factura', '1 factura') : t(`${n} facturas`, `${n} facturas`)
}
const isPast = (iso: string) => iso < new Date().toISOString()

const row = 'flex min-h-[56px] flex-wrap items-center gap-x-4 gap-y-2 border-t border-line-row py-2'
const labelCol = 'flex w-[220px] shrink-0 items-center gap-1 text-[14.5px] text-ink-900 max-sm:w-full'
const hint = 'text-[14px] text-ink-500'
const group = 'flex items-center gap-1 pb-2 text-[13px] text-ink-500'
const inputClass = 'h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 placeholder:text-ink-faint2 focus:border-ink-900 focus:outline-none focus:ring-1 focus:ring-ink-900'
const iconBtn = 'inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-ctl text-ink-500 hover:bg-surface-subtle hover:text-ink-900 touch:h-11 touch:w-11'
const ghostBtn = 'inline-flex h-[34px] items-center rounded-ctl px-2.5 text-[14px] text-ink-500 hover:bg-surface-subtle hover:text-ink-900 touch:h-11'

// Modal dialogs on this screen: focus stays inside while open, Escape closes,
// focus returns to what opened it (useFocusTrap, following each v-if).
const keepTitleId = useId()
const keepPanel = ref<HTMLElement | null>(null)
useFocusTrap(keepPanel, () => (keeping.value = null), () => !!keeping.value)
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Privacy', 'Privacidad')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[900px] flex-1 flex-col gap-9" data-cy="privacy" :data-ready="loading ? undefined : 'true'">
          <header class="flex items-center gap-1">
            <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Privacy', 'Privacidad') }}</h2>
            <UiInfoTip :text="t('Only owners see it.', 'Solo la ven los propietarios.')" />
          </header>

          <!-- The period, and where the data is -->
          <section :aria-label="t('Retention period', 'Plazo de conservación')" class="border-b border-line-row">
            <div :class="row">
              <span :class="labelCol">
                <label for="retention-years">{{ t('Retention period', 'Plazo de conservación') }}</label>
                <UiInfoTip :text="t('Spanish law (Ley 41/2002) asks for at least 5 years from discharge; some regions ask for more. Check yours.', 'La ley estatal (41/2002) pide al menos 5 años desde el alta; algunas comunidades piden más. Consulta la tuya.')" />
              </span>
              <span class="flex min-w-0 flex-1 flex-wrap items-center gap-2.5" :class="hint">
                <input id="retention-years" v-model="years" type="number" min="5" max="50" :class="[inputClass, 'w-16 text-right tabular-nums']" data-cy="retention-years" @change="saveYears" />
                {{ t('years since the last visit, note, file or payment', 'años desde la última visita, nota, archivo o pago') }}
              </span>
            </div>
            <div :class="row">
              <span :class="labelCol">
                {{ t('Where the data is', 'Dónde están los datos') }}
                <UiInfoTip :text="t('Where it is kept, how it is protected and which providers process it.', 'Dónde se guardan, cómo se protegen y qué proveedores los tratan.')" />
              </span>
              <div class="flex min-w-0 flex-1 items-center gap-2.5">
                <span :class="hint">{{ t('Security & data protection', 'Seguridad y protección de datos') }}</span>
                <span class="flex-1" />
                <NuxtLink
                  to="/legal/security"
                  target="_blank"
                  :class="iconBtn"
                  :aria-label="t('Open Security & data protection', 'Abrir Seguridad y protección de datos')"
                  :title="t('Open Security & data protection', 'Abrir Seguridad y protección de datos')"
                  data-cy="privacy-security-link"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6" /><path d="M20 4l-9 9" /><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" /></svg>
                </NuxtLink>
              </div>
            </div>
          </section>

          <!-- Records past their period -->
          <section aria-labelledby="h-retention-due" data-cy="retention-due">
            <div class="flex items-center justify-between gap-3">
              <h3 id="h-retention-due" :class="group">
                {{ t(`Records past their period · ${due.length}`, `Historias fuera de plazo · ${due.length}`) }}
                <UiInfoTip :text="t('Once past the period they can be anonymised: notes, files, photos, documents, messages and contact details are deleted. Visits and facturas stay: tax law and VeriFactu need them kept separately.', 'Pasado el plazo, se pueden anonimizar: se borran notas, archivos, fotos, documentos, mensajes y datos de contacto. Las visitas y las facturas se quedan: Hacienda y VeriFactu las piden aparte.')" />
              </h3>
              <button v-if="due.length" type="button" :class="ghostBtn" class="-mt-2" data-cy="retention-select-all" @click="toggleAll">{{ allSelected ? t('Choose none', 'No elegir ninguna') : t('Choose all', 'Elegir todas') }}</button>
            </div>
            <div class="border-b border-line-row">
              <template v-if="loading">
                <div v-for="i in 2" :key="i" :class="row" aria-hidden="true"><UiSkeleton class="h-4 w-48 rounded-ctlSm" /><UiSkeleton class="ml-auto h-4 w-20 rounded-ctlSm" /></div>
              </template>
              <p v-else-if="!due.length" :class="[row, hint]">{{ t('None. Nothing is past its period.', 'Ninguna. Nada ha pasado el plazo.') }}</p>
              <div v-for="r in loading ? [] : due" :key="r.patient_id" :class="row" class="!flex-nowrap max-sm:!flex-wrap" data-cy="retention-row" :data-id="r.patient_id">
                <input v-model="selected" type="checkbox" :value="r.patient_id" :aria-label="fullNameOf(r)" class="h-4 w-4 shrink-0 accent-ink-900" data-cy="retention-select" />
                <NuxtLink :to="`/patients/${r.patient_id}`" class="w-[190px] shrink-0 truncate text-[14.5px] text-ink-900 hover:underline max-sm:w-auto"><span class="pii">{{ fullNameOf(r) }}</span></NuxtLink>
                <span class="w-[160px] shrink-0" :class="hint">{{ t(`Last ${day(r.last_activity)}`, `Última vez ${day(r.last_activity)}`) }}</span>
                <span class="min-w-0 flex-1 truncate" :class="hint">{{ holds(r) }}</span>
                <span class="w-[100px] shrink-0" :class="hint">{{ facturasWord(r.facturas) }}</span>
                <UiMenu
                  :label="t('Keep or anonymise', 'Conservar o anonimizar')"
                  cy="retention-row-menu"
                  :items="[
                    { label: t('Keep', 'Conservar'), action: () => (keeping = [r.patient_id]), cy: 'retention-keep-one' },
                    { label: t('Anonymise', 'Anonimizar'), action: () => anonymizeOne(r.patient_id), danger: true, cy: 'retention-anonymize-one' },
                  ]"
                />
              </div>
            </div>
            <div v-if="selected.length" class="flex flex-wrap items-center gap-2 pt-3" data-cy="retention-selection">
              <span class="flex-1" :class="hint">{{ selected.length === 1 ? t('1 chosen', '1 elegida') : t(`${selected.length} chosen`, `${selected.length} elegidas`) }}</span>
              <UiBtn size="sm" data-cy="retention-keep" @click="keeping = [...selected]">{{ t('Keep', 'Conservar') }}</UiBtn>
              <UiBtn variant="danger" size="sm" data-cy="retention-anonymize" @click="anonymizing = true">{{ t('Anonymise', 'Anonimizar') }}</UiBtn>
            </div>
          </section>

          <!-- Kept on, with a reason -->
          <section aria-labelledby="h-retention-kept" data-cy="retention-kept">
            <h3 id="h-retention-kept" :class="group">{{ t('Being kept', 'Se conservan') }}</h3>
            <div class="border-b border-line-row">
              <p v-if="!loading && !keptRows.length" :class="[row, hint]">{{ t('None.', 'Ninguna.') }}</p>
              <div v-for="k in keptRows" :key="k.id" :class="row" data-cy="retention-kept-row" :data-id="k.id">
                <NuxtLink :to="`/patients/${k.id}`" :class="labelCol" class="truncate hover:underline">{{ k.name }}</NuxtLink>
                <div class="flex min-w-0 flex-1 items-center gap-2.5">
                  <span class="min-w-0 break-words" :class="hint">{{ t(`Until ${day(k.until)}`, `Hasta el ${day(k.until)}`) }}<template v-if="k.reason"> · {{ k.reason }}</template></span>
                  <span class="flex-1" />
                  <button type="button" :class="iconBtn" :aria-label="t('Stop keeping', 'Dejar de conservar')" :title="t('Stop keeping', 'Dejar de conservar')" data-cy="retention-unkeep" @click="unkeep(k.id)">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
                  </button>
                </div>
              </div>
            </div>
          </section>

          <!-- Consents about to expire -->
          <section aria-labelledby="h-consents" data-cy="consents-expiring">
            <h3 id="h-consents" :class="group">
              {{ t('Consents about to expire', 'Consentimientos que caducan') }}
              <UiInfoTip :text="t('Within 30 days, by the validity set on each template in Settings › Docs.', 'En los próximos 30 días, según la validez de cada plantilla en Ajustes › Documentos.')" />
            </h3>
            <div class="border-b border-line-row">
              <template v-if="loading">
                <div v-for="i in 2" :key="i" :class="row" aria-hidden="true"><UiSkeleton class="h-4 w-48 rounded-ctlSm" /><UiSkeleton class="ml-auto h-4 w-20 rounded-ctlSm" /></div>
              </template>
              <p v-else-if="!expiring.length" :class="[row, hint]">{{ t('None.', 'Ninguno.') }}</p>
              <div v-for="e in loading ? [] : expiring" :key="e.docId" :class="row" data-cy="consent-expiring">
                <span :class="labelCol" class="truncate">{{ e.name }}</span>
                <div class="flex min-w-0 flex-1 items-center gap-2.5">
                  <span class="min-w-0 break-words" :class="isPast(e.expiresAt) ? 'text-[14px] text-danger-text' : hint" :title="t(`Signed ${day(e.signedAt)}`, `Firmado el ${day(e.signedAt)}`)">
                    {{ e.title }} · {{ isPast(e.expiresAt) ? t(`expired ${day(e.expiresAt)}`, `caducó el ${day(e.expiresAt)}`) : t(`expires ${day(e.expiresAt)}`, `caduca el ${day(e.expiresAt)}`) }}
                  </span>
                  <span class="flex-1" />
                  <NuxtLink
                    :to="`/patients/${e.patientId}?tab=docs`"
                    :class="iconBtn"
                    :aria-label="t('Open their documents to renew it', 'Abrir sus documentos para renovarlo')"
                    :title="t('Open their documents to renew it', 'Abrir sus documentos para renovarlo')"
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6" /><path d="M20 4l-9 9" /><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" /></svg>
                  </NuxtLink>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
    <SettingsSaveState :state="saveState" />

    <div v-if="keeping" class="fixed inset-0 z-30 flex items-center justify-center bg-scrim/40 p-4">
      <form ref="keepPanel" role="dialog" aria-modal="true" :aria-labelledby="keepTitleId" class="flex w-full max-w-[440px] flex-col gap-3 rounded-card bg-surface p-5 shadow-popover" data-cy="retention-keep-form" @submit.prevent="keep">
        <h2 :id="keepTitleId" class="text-[17px] font-semibold text-ink-900">{{ keeping.length === 1 ? t('Keep it longer', 'Conservarla más tiempo') : t(`Keep ${keeping.length} longer`, `Conservar ${keeping.length} más tiempo`) }}</h2>
        <label class="flex flex-col gap-1 text-[13px] font-normal text-ink-700">
          {{ t('For', 'Durante') }}
          <select v-model.number="keepYears" :class="inputClass">
            <option v-for="n in [1, 2, 3, 5, 10]" :key="n" :value="n">{{ n === 1 ? t('1 year', '1 año') : t(`${n} years`, `${n} años`) }}</option>
          </select>
        </label>
        <label class="flex flex-col gap-1 text-[13px] font-normal text-ink-700">
          {{ t('Why', 'Motivo') }}
          <input v-model="keepReason" type="text" :placeholder="t('e.g. treatment likely to resume', 'p. ej. tratamiento previsible')" :class="inputClass" data-cy="retention-keep-reason" />
        </label>
        <div class="flex justify-end gap-2">
          <UiBtn type="button" @click="keeping = null">{{ t('Cancel', 'Cancelar') }}</UiBtn>
          <UiBtn type="submit" variant="primary" :disabled="!keepReason.trim()" data-cy="retention-keep-save">{{ t('Keep', 'Conservar') }}</UiBtn>
        </div>
      </form>
    </div>

    <UiConfirmDialog
      v-if="anonymizing"
      tone="danger"
      confirm-word="ANONIMIZAR"
      :busy="busy"
      :title="selected.length === 1 ? t('Anonymise 1 record', 'Anonimizar 1 historia') : t(`Anonymise ${selected.length} records`, `Anonimizar ${selected.length} historias`)"
      :confirm-label="t('Anonymise', 'Anonimizar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="anonymize"
      @cancel="anonymizing = false"
    >
      <p class="text-[14px] leading-snug text-ink-700">{{ t('Their clinical notes, files, photos, documents, messages and contact details are deleted for good, and the Activity log keeps who did what but no longer what the record said. The name becomes “Paciente anonimizado”.', 'Se borran para siempre sus notas clínicas, archivos, fotos, documentos, mensajes y datos de contacto, y el registro de actividad conserva quién hizo qué pero ya no lo que decía la historia. El nombre pasa a «Paciente anonimizado».') }}</p>
      <p class="text-[14px] leading-snug text-ink-700">{{ t(`Their visits and their ${selectedFacturas} facturas, invoices and payments stay as they are: tax law and VeriFactu need them kept separately.`, `Sus visitas y sus ${selectedFacturas} facturas, recibos y pagos se quedan como están: Hacienda y VeriFactu los piden aparte.`) }}</p>
    </UiConfirmDialog>
  </div>
</template>
