<script setup lang="ts">
import type { Json } from '~/types/database.types'
import { COUNTRIES_BY_NAME } from '~/utils/countries'
import { moveItem } from '~/utils/appointmentTypes'
import {
  PATIENT_ATTRIBUTE_COLUMNS,
  PATIENT_ATTRIBUTE_KINDS,
  patientAttributeKeyFromLabel,
  patientAttributeKindLabel,
  patientAttributeMergeToken,
  patientAttributeNewPatientKey,
  type PatientAttribute,
  type PatientAttributeKind,
  type PatientAttributeSection,
} from '~/utils/patientAttributes'

// Settings › Ficha del paciente › Campos: what a patient's record holds, and
// what the front desk is asked for when adding one. It used to be two pages,
// New Patient Fields and Custom Fields, which redirect here since canvas
// «Ajustes 6» (11 Dec 2026). Only the screen changed: the fields behave as
// they did.
//
// «Los de siempre» are QuiroFlow's own; only whether Add patient asks for
// them is chosen. «Los tuyos» are the clinic's (patient_attributes,
// 20261023053614_custom_patient_fields.sql), edited in a side panel and put
// in order by dragging. Each row has «Al dar de alta»: Oculto, Opcional or
// Obligatorio, saved as it changes into accounts.new_patient_field_config --
// { visible, required } per key, the shape AddPatientModal reads. The clinic's
// own fields sit there under "attribute:<id>" and start hidden.
//
// A field of the clinic's sits in one of two sections, as PracticeHub has
// them. Clinical fields are on the Clinical tab and read like visit notes, by
// roles with clinical access only; admin fields are in Datos del paciente for
// everyone who sees the patient. One with answers is archived rather than
// deleted: it leaves the record and the forms, its answers stay in the
// patient's export and for when it is restored, and its type is fixed once
// anyone has answered it.
//
// The default phone country is here too, beside the phone field it fills in:
// which country a number belongs to when typed without a prefix -- the "add
// a number" field, the new-patient forms, the public booking page and an
// import's fallback. Chosen at onboarding. Under clinic_config like the field
// config (20261121193000_settings_regroup_permissions.sql).

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()

type State = 'hidden' | 'optional' | 'required'
interface FieldConfig {
  visible: boolean
  required: boolean
}

// In the order the Add patient form shows them.
const BUILT_IN = computed<{ key: string; label: string; hint: string; canRequire: boolean }[]>(() => [
  { key: 'date_of_birth', label: t('Date of birth', 'Fecha de nacimiento'), hint: '', canRequire: true },
  { key: 'email', label: t('Email', 'Correo electrónico'), hint: t('For receipts and the patient app.', 'Para recibos y la app del paciente.'), canRequire: true },
  { key: 'phone', label: t('Phone number', 'Teléfono'), hint: t('For reminders and WhatsApp.', 'Para recordatorios y WhatsApp.'), canRequire: true },
  { key: 'gender', label: t('Sex', 'Sexo'), hint: '', canRequire: true },
  { key: 'referral_source', label: t('Origin', 'Origen'), hint: t('Its options are chosen in the Origin tab.', 'Las opciones se eligen en la pestaña Origen.'), canRequire: true },
  { key: 'occupation', label: t('Occupation', 'Ocupación'), hint: '', canRequire: true },
  // A select that always has a value, so "required" could never fail.
  { key: 'preferred_language', label: t('Preferred language', 'Idioma preferido'), hint: t('Always has a value, so it cannot be required.', 'Siempre tiene un valor, así que no puede ser obligatorio.'), canRequire: false },
  { key: 'address', label: t('Address', 'Dirección'), hint: t('Printed on facturas when there is one.', 'Se imprime en las facturas cuando la hay.'), canRequire: true },
  { key: 'notes', label: t('Patient note', 'Nota del paciente'), hint: '', canRequire: true },
])
const STATES = computed<{ value: State; label: string }[]>(() => [
  { value: 'hidden', label: t('Hidden', 'Oculto') },
  { value: 'optional', label: t('Optional', 'Opcional') },
  { value: 'required', label: t('Required', 'Obligatorio') },
])
const SECTIONS = computed<{ value: PatientAttributeSection; label: string }[]>(() => [
  { value: 'clinical', label: t('Clinical', 'Clínico') },
  { value: 'admin', label: t('Admin', 'Administrativo') },
])
const sectionLabel = (s: PatientAttributeSection) => SECTIONS.value.find((x) => x.value === s)?.label ?? s

const config = ref<Record<string, FieldConfig>>({})
const phoneCountry = ref('ES')
const attrs = ref<PatientAttribute[]>([])
const loading = ref(true)
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')

async function load() {
  const [{ data }, { data: rows }] = await Promise.all([
    supabase.from('accounts').select('new_patient_field_config, default_phone_country').eq('id', store.accountId!).maybeSingle(),
    supabase.from('patient_attributes').select(PATIENT_ATTRIBUTE_COLUMNS).order('position').order('created_at'),
  ])
  config.value = (data?.new_patient_field_config as unknown as Record<string, FieldConfig> | null) ?? {}
  phoneCountry.value = data?.default_phone_country || 'ES'
  attrs.value = (rows as PatientAttribute[] | null) ?? []
  loading.value = false
}
onMounted(load)

function failed(message: string) {
  saveState.value = 'error'
  showToast(message || t("Couldn't save. Try again.", 'No se ha podido guardar. Inténtalo de nuevo.'), 'error')
}

// --- Al dar de alta -------------------------------------------------------------
function stateOf(key: string): State {
  const c = config.value[key] ?? { visible: !key.startsWith('attribute:'), required: false }
  if (!c.visible) return 'hidden'
  return c.required ? 'required' : 'optional'
}
// The whole object is written each time, as the old Save did, so two quick
// changes never leave one of them out.
async function setState(key: string, state: State) {
  const before = config.value
  config.value = { ...config.value, [key]: { visible: state !== 'hidden', required: state === 'required' } }
  saveState.value = 'saving'
  const { error } = await supabase.from('accounts').update({ new_patient_field_config: config.value as unknown as Json }).eq('id', store.accountId!)
  if (error) {
    config.value = before
    return failed(error.message)
  }
  saveState.value = 'saved'
}

async function setPhoneCountry() {
  saveState.value = 'saving'
  const { error } = await supabase.from('accounts').update({ default_phone_country: phoneCountry.value }).eq('id', store.accountId!)
  if (error) {
    phoneCountry.value = store.defaultPhoneCountry
    return failed(error.message)
  }
  store.defaultPhoneCountry = phoneCountry.value
  saveState.value = 'saved'
}

// --- the clinic's own fields ------------------------------------------------------
// Clinical first, then admin, each in its own order.
const sectionRank = (s: PatientAttributeSection) => (s === 'clinical' ? 0 : 1)
const active = computed(() => attrs.value.filter((a) => !a.archived_at).sort((a, b) => sectionRank(a.section) - sectionRank(b.section) || a.position - b.position))
const archived = computed(() => attrs.value.filter((a) => a.archived_at))
const mergeField = (key: string) => '{' + '{' + patientAttributeMergeToken(key) + '}' + '}'
function kindSummary(a: PatientAttribute) {
  const kind = patientAttributeKindLabel(a.kind, t)
  return a.kind === 'choice' ? `${kind} · ${a.options.join(', ')}` : kind
}
function nextPosition(s: PatientAttributeSection) {
  return Math.max(-1, ...attrs.value.filter((a) => a.section === s).map((a) => a.position)) + 1
}

// Positions are rewritten for the whole section, so fields made before there
// was any order (all at 0) settle into the one on screen. A field moves only
// within its own section.
// Saves go one after another, so two quick moves cannot land out of order.
let positionSaves: Promise<unknown> = Promise.resolve()
async function reorder(from: number, to: number) {
  const list = active.value
  const moving = list[from]
  const target = list[to]
  if (!moving || !target || moving.section !== target.section) return
  const inSection = list.filter((a) => a.section === moving.section)
  const next = moveItem(inSection, inSection.indexOf(moving), inSection.indexOf(target))
  const changed = next.map((a, i) => ({ a, position: i })).filter(({ a, position }) => a.position !== position)
  for (const { a, position } of changed) a.position = position
  saveState.value = 'saving'
  const save = positionSaves.then(() => Promise.all(changed.map(({ a, position }) => supabase.from('patient_attributes').update({ position }).eq('id', a.id))))
  positionSaves = save.catch(() => undefined)
  const results = await save
  const error = results.find((r) => r.error)?.error
  if (error) {
    failed(error.message)
    await load()
    return
  }
  saveState.value = 'saved'
}
const drag = useDragReorder({
  onMove: reorder,
  canMove: (from, to) => active.value[from]?.section === active.value[to]?.section,
})

// --- archived ------------------------------------------------------------------------
const showArchived = ref(false)
const archivedUses = ref<Record<string, number>>({})
async function toggleArchived() {
  showArchived.value = !showArchived.value
  if (!showArchived.value) return
  const counts = await Promise.all(archived.value.map((a) => supabase.from('patient_attribute_values').select('id', { count: 'exact', head: true }).eq('attribute_id', a.id)))
  archivedUses.value = Object.fromEntries(archived.value.map((a, i) => [a.id, counts[i]?.count ?? 1]))
}
async function setArchived(a: PatientAttribute, archive: boolean) {
  saveState.value = 'saving'
  const { error } = await supabase
    .from('patient_attributes')
    .update({ archived_at: archive ? new Date().toISOString() : null, position: archive ? a.position : nextPosition(a.section) })
    .eq('id', a.id)
  if (error) return failed(error.message)
  saveState.value = 'saved'
  if (archive && draft.value?.id === a.id) draft.value = null
  await load()
}
const deleting = ref<PatientAttribute | null>(null)
async function confirmDelete() {
  const a = deleting.value
  if (!a) return
  const { error } = await supabase.from('patient_attributes').delete().eq('id', a.id)
  deleting.value = null
  if (error) {
    // The values' foreign key: someone has answered it since the count, or
    // has an answer this role cannot see (a clinical field).
    showToast(t('It has answers, so it can only be archived.', 'Tiene respuestas, así que solo se puede archivar.'), 'error')
    return
  }
  if (draft.value?.id === a.id) draft.value = null
  await load()
}

// --- one field, in the side panel ---------------------------------------------------
interface Draft {
  id: string | null
  label: string
  section: PatientAttributeSection
  kind: PatientAttributeKind
  options: string[]
  onAdd: State
}
const draft = ref<Draft | null>(null)
const draftUses = ref<number | null>(null)
const formError = ref('')
const creating = ref(false)
const current = computed(() => (draft.value?.id ? (attrs.value.find((a) => a.id === draft.value!.id) ?? null) : null))
// Unknown counts as answered: the type stays put until the count says otherwise.
const kindLocked = computed(() => !!draft.value?.id && (draftUses.value ?? 1) > 0)

function openNew() {
  formError.value = ''
  draftUses.value = 0
  draft.value = { id: null, label: '', section: 'clinical', kind: 'text', options: [], onAdd: 'hidden' }
}
async function openField(a: PatientAttribute) {
  formError.value = ''
  draftUses.value = null
  draft.value = { id: a.id, label: a.label, section: a.section, kind: a.kind, options: [...a.options], onAdd: stateOf(patientAttributeNewPatientKey(a.id)) }
  const { count } = await supabase.from('patient_attribute_values').select('id', { count: 'exact', head: true }).eq('attribute_id', a.id)
  if (draft.value?.id === a.id) draftUses.value = count ?? 1
}
function closePanel() {
  draft.value = null
}

const cleanOptions = (d: Draft) => [...new Set(d.options.map((o) => o.trim()).filter(Boolean))]
function problem(d: Draft): string {
  const label = d.label.trim()
  if (!label) return t('Give the field a name.', 'Ponle un nombre al campo.')
  if (attrs.value.some((a) => a.id !== d.id && a.section === d.section && a.label.toLowerCase() === label.toLowerCase())) return t('There is already a field with that name.', 'Ya hay un campo con ese nombre.')
  if (d.kind === 'choice' && cleanOptions(d).length < 2) return t('A single choice needs at least two options.', 'Una selección única necesita al menos dos opciones.')
  return ''
}

// An existing field saves as it changes; a new one waits for «Crear campo».
async function saveDraft() {
  const d = draft.value
  if (!d?.id) return
  formError.value = problem(d)
  if (formError.value) return
  const before = attrs.value.find((a) => a.id === d.id)
  if (!before) return
  const options = d.kind === 'choice' ? cleanOptions(d) : []
  const patch = {
    label: d.label.trim(),
    section: d.section,
    kind: d.kind,
    options,
    // Moving it to the other section puts it at the end of that one.
    position: before.section !== d.section ? nextPosition(d.section) : before.position,
  }
  if (patch.label === before.label && patch.section === before.section && patch.kind === before.kind && patch.options.join('\n') === before.options.join('\n')) return
  saveState.value = 'saving'
  const { error } = await supabase.from('patient_attributes').update(patch).eq('id', d.id)
  if (error) {
    formError.value = error.message
    return failed(error.message)
  }
  Object.assign(before, patch)
  saveState.value = 'saved'
}

async function createField() {
  const d = draft.value
  if (!d || d.id || creating.value) return
  formError.value = problem(d)
  if (formError.value) return
  const label = d.label.trim()
  creating.value = true
  const { data, error } = await supabase
    .from('patient_attributes')
    .insert({
      account_id: store.accountId!,
      label,
      key: patientAttributeKeyFromLabel(label, attrs.value.map((a) => a.key)),
      section: d.section,
      kind: d.kind,
      options: d.kind === 'choice' ? cleanOptions(d) : [],
      position: nextPosition(d.section),
    })
    .select(PATIENT_ATTRIBUTE_COLUMNS)
    .single()
  creating.value = false
  if (error || !data) {
    formError.value = error?.message ?? t('Not saved.', 'No se ha guardado.')
    return
  }
  const row = data as unknown as PatientAttribute
  attrs.value = [...attrs.value, row]
  if (d.onAdd !== 'hidden') await setState(patientAttributeNewPatientKey(row.id), d.onAdd)
  // It stays open as the field it now is: its variable can be copied from here.
  draft.value = { ...d, id: row.id, label: row.label, options: [...row.options] }
  draftUses.value = 0
  saveState.value = 'saved'
}

function setKind() {
  const d = draft.value
  if (!d) return
  // A choice starts with two empty options to fill in; it is saved once both are.
  if (d.kind === 'choice') while (d.options.length < 2) d.options.push('')
  saveDraft()
}
function setDraftOnAdd() {
  const d = draft.value
  if (d?.id) setState(patientAttributeNewPatientKey(d.id), d.onAdd)
}
function addOption() {
  draft.value?.options.push('')
  nextTick(() => {
    const inputs = document.querySelectorAll<HTMLInputElement>('[data-cy="attr-option"]')
    inputs[inputs.length - 1]?.focus()
  })
}
function removeOption(i: number) {
  draft.value?.options.splice(i, 1)
  saveDraft()
}
const optionDrag = useDragReorder({
  onMove: (from, to) => {
    if (!draft.value) return
    draft.value.options = moveItem(draft.value.options, from, to)
    saveDraft()
  },
})

function copyToken() {
  if (!current.value) return
  navigator.clipboard?.writeText(mergeField(current.value.key))
  showToast(t('Variable copied', 'Variable copiada'))
}

const moreItems = computed(() => {
  const a = current.value
  if (!a) return []
  const items: { label: string; action: () => void; danger?: boolean; cy: string }[] = [{ label: t('Archive field', 'Archivar campo'), action: () => setArchived(a, true), cy: 'attr-archive' }]
  // Only one nobody has answered: deleting it loses nothing.
  if (draftUses.value === 0) items.push({ label: t('Delete field', 'Eliminar campo'), action: () => (deleting.value = a), danger: true, cy: 'attr-delete' })
  return items
})

const input = 'h-9 touch:h-11 w-full min-w-0 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 focus:border-ink-500 focus:outline-none disabled:bg-surface-subtle disabled:text-ink-muted'
const h2 = 'flex items-center gap-1 text-[16px] font-medium text-ink-900'
const h3 = 'flex flex-1 items-center gap-1 text-[15px] font-medium text-ink-900'
const fieldRow = 'flex min-h-[52px] flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line-row py-2 text-[14px]'
const fieldLabel = 'flex w-[150px] shrink-0 items-center gap-1 text-ink-500'
const iconBtn = 'flex h-[34px] w-[34px] touch:h-11 touch:w-11 shrink-0 items-center justify-center rounded-ctl bg-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-40'
const ghostBtn = 'inline-flex h-[34px] items-center gap-1.5 rounded-ctl px-2.5 text-[14px] text-ink-500 hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-40 touch:h-11'
const builtInGrid = 'grid grid-cols-[minmax(0,1fr)_150px] items-center gap-x-4 sm:grid-cols-[minmax(0,1fr)_150px_34px]'
const ownGrid = 'grid grid-cols-[28px_minmax(0,1fr)_150px_34px] items-center gap-x-3 sm:grid-cols-[28px_minmax(0,1fr)_120px_150px_34px] sm:gap-x-4'
</script>

<template>
  <div class="flex h-full flex-col">
    <PageHeader :title="t('Fields', 'Campos')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[780px] flex-1 flex-col gap-10" data-cy="fields-settings" :data-ready="loading ? undefined : 'true'">
          <header class="flex items-center gap-3">
            <div class="flex flex-1 items-center gap-1">
              <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Fields', 'Campos') }}</h2>
              <SettingsHelpIcon
                :text="t(
                  'What each patient’s record holds, and what the front desk is asked for when adding one. Everything can be filled in later on the record.',
                  'Lo que tiene la ficha de cada paciente, y lo que se pide en recepción al darlo de alta. Todo se puede completar después en la ficha.',
                )"
              />
            </div>
            <UiBtn variant="primary" data-cy="attr-add" :disabled="loading" @click="openNew">{{ t('New field', 'Nuevo campo') }}</UiBtn>
          </header>

          <!-- Los de siempre -->
          <section aria-labelledby="h-built-in">
            <h3 id="h-built-in" :class="[h2, 'pb-3']">
              {{ t('The standard ones', 'Los de siempre') }}
              <SettingsHelpIcon :text="t('They come with QuiroFlow. Only whether Add patient asks for them is chosen.', 'Vienen con QuiroFlow. Solo se elige si se piden al dar de alta.')" />
            </h3>
            <div :class="builtInGrid" class="pb-2.5 text-[13px] text-ink-500">
              <span>{{ t('Field', 'Campo') }}</span>
              <span>{{ t('When adding', 'Al dar de alta') }}</span>
            </div>
            <div v-for="name in [t('First name', 'Nombre'), t('Last name', 'Apellidos')]" :key="name" :class="builtInGrid" class="min-h-[52px] border-t border-line-row py-1.5" data-cy="field-row-locked">
              <span class="text-[14.5px] text-ink-900">{{ name }}</span>
              <span class="col-span-2 inline-flex items-center gap-1.5 text-[13px] text-ink-500">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>
                {{ t('Always required', 'Siempre obligatorio') }}
              </span>
            </div>
            <template v-if="loading">
              <div v-for="i in 4" :key="i" class="flex min-h-[52px] items-center gap-4 border-t border-line-row" aria-hidden="true">
                <UiSkeleton class="h-4 w-36 rounded-ctlSm" />
                <UiSkeleton class="ml-auto h-8 w-[150px] rounded-ctl sm:mr-[50px]" />
              </div>
            </template>
            <div v-for="f in loading ? [] : BUILT_IN" :key="f.key" :class="builtInGrid" class="min-h-[52px] border-t border-line-row py-1.5" data-cy="field-row" :data-field="f.key">
              <span :id="`field-${f.key}`" class="flex min-w-0 items-center gap-1 text-[14.5px] text-ink-900">
                {{ f.label }}
                <SettingsHelpIcon v-if="f.hint" :text="f.hint" />
              </span>
              <select :value="stateOf(f.key)" :aria-label="t(`${f.label} when adding`, `${f.label} al dar de alta`)" :class="input" data-cy="field-on-add" @change="setState(f.key, ($event.target as HTMLSelectElement).value as State)">
                <option v-for="s in STATES" :key="s.value" :value="s.value" :disabled="s.value === 'required' && !f.canRequire">{{ s.label }}</option>
              </select>
            </div>
            <div class="border-t border-line-row" />
          </section>

          <!-- Los tuyos -->
          <section aria-labelledby="h-own">
            <h3 id="h-own" :class="[h2, 'pb-3']">
              {{ t('Your own', 'Los tuyos') }}
              <SettingsHelpIcon :text="t('Your clinic’s own fields. Clinical ones are only seen by roles with clinical access, like visit notes.', 'Campos propios de tu clínica. Los clínicos solo los ven los roles con acceso clínico, como las notas de visita.')" />
            </h3>
            <div :class="ownGrid" class="pb-2.5 text-[13px] text-ink-500">
              <span />
              <span>{{ t('Field', 'Campo') }}</span>
              <span class="max-sm:hidden">{{ t('Section', 'Sección') }}</span>
              <span>{{ t('When adding', 'Al dar de alta') }}</span>
              <span />
            </div>
            <template v-if="loading">
              <div v-for="i in 2" :key="i" class="flex min-h-[56px] items-center border-t border-line-row" aria-hidden="true">
                <UiSkeleton class="ml-11 h-4 w-40 rounded-ctlSm" />
              </div>
            </template>
            <p v-else-if="active.length === 0" class="border-t border-line-row py-4 text-[13.5px] text-ink-muted" data-cy="attr-empty">
              {{ t('No fields of your own yet.', 'Aún no tienes campos propios.') }}
            </p>
            <ol :aria-label="t('Your own fields, in order', 'Tus campos, en orden')">
              <li
                v-for="(a, i) in active"
                :key="a.id"
                data-cy="attr-row"
                :data-key="a.key"
                :data-section="a.section"
                class="relative min-h-[58px] border-t border-line-row py-1.5"
                :class="[ownGrid, drag.dragIndex.value === i ? 'opacity-40' : '']"
                v-bind="drag.rowBindings(a.id, i)"
              >
                <span v-if="drag.dropLine(i)" class="pointer-events-none absolute inset-x-0 h-0.5 bg-ink-900" :class="drag.dropLine(i) === 'below' ? '-bottom-px' : '-top-px'" aria-hidden="true" />
                <button
                  type="button"
                  data-cy="attr-drag-handle"
                  class="flex h-[34px] w-7 cursor-grab items-center justify-center rounded-ctl text-ink-faint active:cursor-grabbing hover:text-ink-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-900"
                  :title="t('Drag to reorder', 'Arrastra para cambiar el orden')"
                  :aria-label="t(`Move ${a.label} (↑ ↓)`, `Mover ${a.label} (↑ ↓)`)"
                  v-bind="drag.handleBindings(a.id, i, active.length)"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" /><circle cx="9" cy="12" r="1.6" /><circle cx="15" cy="12" r="1.6" /><circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" /></svg>
                </button>
                <button type="button" class="flex min-w-0 flex-col items-start gap-0.5 text-left" data-cy="attr-open" draggable="false" @click="openField(a)">
                  <span class="max-w-full truncate text-[14.5px] text-ink-900" data-cy="attr-label">{{ a.label }}</span>
                  <span class="max-w-full truncate text-[12.5px] text-ink-500" data-cy="attr-summary">{{ kindSummary(a) }}<span class="sm:hidden"> · {{ sectionLabel(a.section) }}</span></span>
                </button>
                <span class="text-[14px] text-ink-700 max-sm:hidden" data-cy="attr-section">{{ sectionLabel(a.section) }}</span>
                <select
                  :value="stateOf(patientAttributeNewPatientKey(a.id))"
                  :aria-label="t(`${a.label} when adding`, `${a.label} al dar de alta`)"
                  :class="input"
                  data-cy="field-on-add"
                  @change="setState(patientAttributeNewPatientKey(a.id), ($event.target as HTMLSelectElement).value as State)"
                >
                  <option v-for="s in STATES" :key="s.value" :value="s.value">{{ s.label }}</option>
                </select>
                <button type="button" :class="iconBtn" data-cy="attr-edit" :aria-label="t(`Edit ${a.label}`, `Editar ${a.label}`)" :title="t('Edit', 'Editar')" @click="openField(a)">
                  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3.5L10.5 8 6 12.5" /></svg>
                </button>
              </li>
            </ol>

            <template v-if="!loading && archived.length > 0">
              <div class="border-t border-line-row pt-2">
                <button type="button" :class="ghostBtn" class="-ml-2.5" :aria-expanded="showArchived" data-cy="attr-archived-toggle" @click="toggleArchived">
                  {{ t(`Archived · ${archived.length}`, `Archivados · ${archived.length}`) }}
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" :class="showArchived ? 'rotate-180' : ''"><path d="M4 6l4 4 4-4" /></svg>
                </button>
              </div>
              <template v-if="showArchived">
                <div v-for="a in archived" :key="a.id" :class="ownGrid" class="min-h-[52px] border-t border-line-row py-1.5" data-cy="attr-archived-row" :data-key="a.key">
                  <span />
                  <span class="flex min-w-0 flex-col gap-0.5">
                    <span class="truncate text-[14.5px] text-ink-500">{{ a.label }}</span>
                    <span class="truncate text-[12.5px] text-ink-500">{{ patientAttributeKindLabel(a.kind, t) }}</span>
                  </span>
                  <span class="text-[14px] text-ink-500 max-sm:hidden">{{ sectionLabel(a.section) }}</span>
                  <span class="flex justify-end">
                    <button type="button" :class="iconBtn" data-cy="attr-restore" :aria-label="t(`Restore ${a.label}`, `Restaurar ${a.label}`)" :title="t('Restore', 'Restaurar')" @click="setArchived(a, false)">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5" /></svg>
                    </button>
                  </span>
                  <span class="flex justify-end">
                    <button v-if="archivedUses[a.id] === 0" type="button" :class="iconBtn" data-cy="attr-archived-delete" :aria-label="t(`Delete ${a.label}`, `Eliminar ${a.label}`)" :title="t('Delete', 'Eliminar')" @click="deleting = a">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                    </button>
                  </span>
                </div>
              </template>
            </template>
            <div class="border-t border-line-row" />
          </section>

          <!-- Teléfonos -->
          <section aria-labelledby="h-phones" data-cy="phone-country-settings">
            <h3 id="h-phones" :class="[h2, 'pb-3']">{{ t('Phone numbers', 'Teléfonos') }}</h3>
            <div class="flex min-h-[56px] flex-wrap items-center gap-x-4 gap-y-2 border-t border-line-row py-2">
              <label for="phone-country" class="flex min-w-[180px] flex-1 items-center gap-1 text-[14.5px] text-ink-900">
                {{ t('Default country', 'País por defecto') }}
                <SettingsHelpIcon :text="t('For a number typed without a prefix: at the desk, for a new patient, on the booking page, or in an import.', 'Para un número escrito sin prefijo: en recepción, para un paciente nuevo, en la página de reservas o en una importación.')" />
              </label>
              <UiSkeleton v-if="loading" class="h-9 w-full rounded-ctl sm:w-[280px]" />
              <select v-else id="phone-country" v-model="phoneCountry" data-cy="default-phone-country" :class="[input, 'sm:!w-[280px]']" @change="setPhoneCountry">
                <option v-for="c in COUNTRIES_BY_NAME" :key="c.code" :value="c.code">{{ c.flag }} {{ c.dial }} {{ c.name }}</option>
              </select>
            </div>
            <div class="border-t border-line-row" />
          </section>
        </div>
      </div>
    </div>

    <!-- One field of the clinic's: an existing one saves as it changes. -->
    <SettingsSidePanel v-if="draft" :title="draft.id ? (current?.label ?? draft.label) : t('New field', 'Nuevo campo')" cy="attr-form" @close="closePanel">
      <template v-if="current" #actions>
        <SettingsRowMenu :name="current.label" cy="attr-more" :items="moreItems" />
      </template>

      <section aria-labelledby="h-field">
        <div class="flex items-center pb-2"><h3 id="h-field" :class="h3">{{ t('Field', 'Campo') }}</h3></div>
        <div :class="fieldRow">
          <label for="attr-label" :class="fieldLabel">{{ t('Name', 'Nombre') }}</label>
          <input
            id="attr-label"
            v-model="draft.label"
            data-cy="attr-form-label"
            type="text"
            maxlength="80"
            :placeholder="t('e.g. Sport they play', 'ej. Deporte que practica')"
            :class="[input, 'flex-1']"
            @change="saveDraft"
            @keydown.enter.prevent="draft.id ? saveDraft() : createField()"
          />
        </div>
        <div :class="fieldRow">
          <label for="attr-section" :class="fieldLabel">
            {{ t('Section', 'Sección') }}
            <SettingsHelpIcon :text="t('Clinical: on the Clinical tab, only for roles with clinical access. Admin: in the patient’s details, for everyone.', 'Clínico: en la pestaña Clínico, solo para roles con acceso clínico. Administrativo: en los datos del paciente, para todos.')" />
          </label>
          <select id="attr-section" v-model="draft.section" data-cy="attr-form-section" :class="[input, 'flex-1']" @change="saveDraft">
            <option v-for="s in SECTIONS" :key="s.value" :value="s.value">{{ s.label }}</option>
          </select>
        </div>
        <div :class="fieldRow">
          <label for="attr-kind" :class="fieldLabel">
            {{ t('Type', 'Tipo') }}
            <SettingsHelpIcon v-if="kindLocked" :text="t('Patients have answers in it, so its type stays.', 'Hay pacientes con respuestas, así que el tipo no cambia.')" />
          </label>
          <select id="attr-kind" v-model="draft.kind" :disabled="kindLocked" data-cy="attr-form-kind" :class="[input, 'flex-1']" @change="setKind">
            <option v-for="k in PATIENT_ATTRIBUTE_KINDS" :key="k" :value="k">{{ patientAttributeKindLabel(k, t) }}</option>
          </select>
        </div>
        <div :class="fieldRow">
          <label for="attr-on-add" :class="fieldLabel">
            {{ t('When adding', 'Al dar de alta') }}
            <SettingsHelpIcon v-if="draft.section === 'clinical'" :text="t('A clinical field is only asked for when the person adding the patient has clinical access.', 'Un campo clínico solo se pide si quien da de alta tiene acceso clínico.')" />
          </label>
          <select id="attr-on-add" v-model="draft.onAdd" data-cy="attr-form-on-add" :class="[input, 'flex-1']" @change="setDraftOnAdd">
            <option v-for="s in STATES" :key="s.value" :value="s.value">{{ s.label }}</option>
          </select>
        </div>
        <div v-if="current" :class="fieldRow">
          <span :class="fieldLabel">
            {{ t('In messages', 'En mensajes') }}
            <SettingsHelpIcon :text="t('To use it in message and document templates.', 'Para usarlo en plantillas de mensajes y documentos.')" />
          </span>
          <span class="flex min-w-0 flex-1 items-center gap-1">
            <code class="truncate font-mono text-[13px] text-ink-500" data-cy="attr-merge-token">{{ mergeField(current.key) }}</code>
            <button type="button" :class="iconBtn" data-cy="attr-copy-token" :aria-label="t('Copy the variable', 'Copiar la variable')" :title="t('Copy the variable', 'Copiar la variable')" @click="copyToken">
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 5.5V3.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2" /></svg>
            </button>
          </span>
        </div>
        <div class="border-t border-line-row" />
      </section>

      <section v-if="draft.kind === 'choice'" aria-labelledby="h-options">
        <div class="flex items-center pb-2">
          <h3 id="h-options" :class="h3">
            {{ t('Options', 'Opciones') }}
            <SettingsHelpIcon v-if="draft.id" :text="t('Rewording an option leaves answers already given as they were.', 'Cambiar una opción no modifica las respuestas ya dadas.')" />
          </h3>
        </div>
        <ol :aria-label="t('Options, in order', 'Opciones, en orden')">
          <li
            v-for="(_o, i) in draft.options"
            :key="i"
            class="relative flex min-h-[52px] items-center gap-2 border-t border-line-row py-1.5"
            :class="optionDrag.dragIndex.value === i ? 'opacity-40' : ''"
            v-bind="optionDrag.rowBindings(`option-${i}`, i)"
          >
            <span v-if="optionDrag.dropLine(i)" class="pointer-events-none absolute inset-x-0 h-0.5 bg-ink-900" :class="optionDrag.dropLine(i) === 'below' ? '-bottom-px' : '-top-px'" aria-hidden="true" />
            <button
              type="button"
              class="flex h-[34px] w-7 shrink-0 cursor-grab items-center justify-center rounded-ctl text-ink-faint active:cursor-grabbing hover:text-ink-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-900"
              :title="t('Drag to reorder', 'Arrastra para cambiar el orden')"
              :aria-label="t(`Move option ${i + 1} (↑ ↓)`, `Mover la opción ${i + 1} (↑ ↓)`)"
              v-bind="optionDrag.handleBindings(`option-${i}`, i, draft.options.length)"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" /><circle cx="9" cy="12" r="1.6" /><circle cx="15" cy="12" r="1.6" /><circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" /></svg>
            </button>
            <input v-model="draft.options[i]" type="text" maxlength="80" :aria-label="t('Option', 'Opción')" :class="[input, 'flex-1']" data-cy="attr-option" @change="saveDraft" @keydown.enter.prevent="addOption" />
            <button type="button" :class="iconBtn" data-cy="attr-option-remove" :aria-label="t(`Remove option ${i + 1}`, `Quitar la opción ${i + 1}`)" :title="t('Remove', 'Quitar')" @click="removeOption(i)">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
            </button>
          </li>
        </ol>
        <div class="border-t border-line-row pt-1.5">
          <button type="button" :class="ghostBtn" class="-ml-2.5" data-cy="attr-option-add" @click="addOption">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
            {{ t('Add option', 'Añadir opción') }}
          </button>
        </div>
      </section>

      <p v-if="formError" role="alert" class="text-[13px] text-danger-text" data-cy="attr-form-error">{{ formError }}</p>
      <div v-if="!draft.id" class="flex items-center gap-2">
        <UiBtn type="button" variant="primary" data-cy="attr-form-save" :disabled="creating" @click="createField">{{ creating ? t('Creating…', 'Creando…') : t('Create field', 'Crear campo') }}</UiBtn>
        <UiBtn type="button" @click="closePanel">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      </div>
      <SettingsSaveState :state="saveState" />
    </SettingsSidePanel>

    <SettingsSaveState v-if="!draft" :state="saveState" />

    <UiConfirmDialog
      v-if="deleting"
      tone="danger"
      :title="t(`Delete “${deleting.label}”?`, `¿Eliminar «${deleting.label}»?`)"
      :confirm-label="t('Delete field', 'Eliminar campo')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="confirmDelete"
      @cancel="deleting = null"
    >
      <p class="text-[14px] leading-snug text-ink-700">{{ t('No patient has an answer in it, so nothing is lost.', 'Ningún paciente tiene respuesta en él, así que no se pierde nada.') }}</p>
    </UiConfirmDialog>
  </div>
</template>
