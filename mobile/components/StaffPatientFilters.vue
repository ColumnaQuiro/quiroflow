<script setup lang="ts">
// The patients list's filters, in a sheet: the web's own (components/
// patients/FilterPanel.vue), on the same form and answered by the same
// patients_matching, so they combine the way they do there. Active / Inactive
// / Everyone and the search stay on the list. Edits the form in place; the
// list behind reads again on every change, and the button says how many it
// finds.
import type { PatientFilterForm } from '../../utils/patientFilters'

const props = defineProps<{
  form: PatientFilterForm
  clinics: { id: string; name: string }[]
  /** Patients found, null while reading. `capped`: the list stops there. */
  found: number | null
  capped: boolean
  count: number
}>()
const emit = defineEmits<{ clear: []; close: [] }>()
const supabase = useSupabaseClient()
const t = useT()

const { practitioners, read } = useTeamDirectory()
const patientTypes = usePatientTypes()
const { lists, load: loadLists } = usePatientLists()
const knownTags = ref<string[]>([])
// Each on its own: one that cannot be read leaves its row out, not the sheet.
const failed = ref(false)
onMounted(async () => {
  const reads = await Promise.allSettled([
    read('practitioners').then((r) => {
      if (r.error) throw r.error
    }),
    patientTypes.load(),
    loadLists(),
    supabase.rpc('patient_tags').then(({ data, error }) => {
      if (error) throw error
      knownTags.value = (data ?? []).map((r) => r.tag)
    }),
  ])
  failed.value = reads.some((r) => r.status === 'rejected')
})
// A tag in the filter that no patient carries any more still shows, so it can
// be taken off.
const tags = computed(() => [...knownTags.value, ...props.form.tags.filter((x) => !knownTags.value.includes(x))])

function toggle(key: 'tags' | 'types', value: string) {
  const current = props.form[key]
  props.form[key] = current.includes(value) ? current.filter((x) => x !== value) : [...current, value]
}

// A row of answers, one at most: tapping the one that is on takes it off.
type Single = 'balance' | 'carePlan' | 'missingContact' | 'futureAppointment' | 'bono' | 'app'
const rows = computed<{ key: Single; label: string; options: { value: string; label: string }[] }[]>(() => [
  { key: 'futureAppointment', label: t('Next appointment', 'Próxima cita'), options: [{ value: 'yes', label: t('Has one', 'Con cita') }, { value: 'no', label: t('None', 'Sin cita') }] },
  { key: 'bono', label: t('Bono', 'Bono'), options: [{ value: 'active', label: t('Has a live bono', 'Con bono vivo') }, { value: 'none', label: t('No bono', 'Sin bono') }] },
  { key: 'balance', label: t('Balance', 'Saldo'), options: [{ value: 'owing', label: t('Owing', 'Con deuda') }, { value: 'credit', label: t('In credit', 'A favor') }] },
  { key: 'carePlan', label: t('Care plan', 'Plan de cuidados'), options: [{ value: 'on', label: t('On a plan', 'Con plan') }] },
  { key: 'missingContact', label: t('Contact', 'Contacto'), options: [{ value: 'email', label: t('Missing email', 'Sin correo') }, { value: 'phone', label: t('Missing phone', 'Sin teléfono') }] },
  { key: 'app', label: t('Patient app', 'App del paciente'), options: [{ value: 'yes', label: t('Uses it', 'La usa') }, { value: 'no', label: t('Does not', 'No la usa') }] },
])
function setSingle(key: Single, value: string) {
  const form = props.form as Record<Single, string>
  form[key] = form[key] === value ? '' : value
}
type Flag = 'doNotContact' | 'minors' | 'birthdayThisMonth' | 'familyBono'
const flags = computed<{ key: Flag; label: string }[]>(() => [
  { key: 'minors', label: t('Minors', 'Menores') },
  { key: 'doNotContact', label: t('Do not contact', 'No contactar') },
  { key: 'birthdayThisMonth', label: t('Birthday this month', 'Cumple este mes') },
  { key: 'familyBono', label: t('Shares a bono', 'Comparte bono') },
])

const chip = (on: boolean) => ['flex min-h-11 items-center gap-2 rounded-[10px] px-3.5 text-[15px]', on ? 'bg-chip-bg2 font-medium text-ink-900' : 'text-ink-700 active:bg-surface-subtle']
const labelClass = 'block text-[13px] text-ink-muted'
const doneLabel = computed(() => {
  const n = props.found
  if (n === null) return t('View patients', 'Ver pacientes')
  if (props.capped) return t(`View patients (${n}+)`, `Ver pacientes (${n}+)`)
  return n === 1 ? t('View 1 patient', 'Ver 1 paciente') : t(`View ${n} patients`, `Ver ${n} pacientes`)
})
</script>

<template>
  <RecordSheet tall :width="520" :title="t('Filter patients', 'Filtrar pacientes')" cy="patients-filters" @close="emit('close')">
    <p v-if="failed" role="alert" class="text-[13px] text-danger-text">{{ t('Some filters could not be loaded. Close this and open it again.', 'No se han podido cargar algunos filtros. Cierra y vuelve a abrir.') }}</p>
    <label v-if="practitioners.length" :class="labelClass">
      {{ t('Practitioner', 'Profesional') }}
      <UiSelect v-model="form.practitioner" class="mt-1 w-full" data-cy="filter-practitioner">
        <option value="">{{ t('Any practitioner', 'Cualquier profesional') }}</option>
        <option v-for="m in practitioners" :key="m.id" :value="m.id">{{ m.full_name }}</option>
      </UiSelect>
    </label>
    <label v-if="clinics.length > 1" :class="labelClass">
      {{ t('Clinic', 'Clínica') }}
      <UiSelect v-model="form.clinic" class="mt-1 w-full" data-cy="filter-clinic">
        <option value="">{{ t('All clinics', 'Todas las clínicas') }}</option>
        <option v-for="c in clinics" :key="c.id" :value="c.id">{{ c.name }}</option>
      </UiSelect>
    </label>
    <div v-if="patientTypes.types.value.length" role="group" :aria-label="t('Patient type', 'Tipo de paciente')">
      <p :class="labelClass">{{ t('Patient type', 'Tipo de paciente') }}</p>
      <div class="-mx-1 flex flex-wrap gap-1 pt-1">
        <button v-for="ty in patientTypes.types.value" :key="ty.id" type="button" :aria-pressed="form.types.includes(ty.id)" :class="chip(form.types.includes(ty.id))" data-cy="type-option" @click="toggle('types', ty.id)">
          <span class="h-2 w-2 shrink-0 rounded-full" :style="{ background: PATIENT_TYPE_DOT[ty.color] }" aria-hidden="true" />{{ ty.name }}
        </button>
      </div>
    </div>
    <div v-if="tags.length" role="group" :aria-label="t('Tags', 'Etiquetas')">
      <p :class="labelClass">{{ t('Tags', 'Etiquetas') }}<template v-if="form.tags.length > 1"> · {{ t('Has every tag picked', 'Tiene todas las elegidas') }}</template></p>
      <div class="-mx-1 flex flex-wrap gap-1 pt-1">
        <button v-for="tag in tags" :key="tag" type="button" :aria-pressed="form.tags.includes(tag)" :class="chip(form.tags.includes(tag))" data-cy="tag-option" @click="toggle('tags', tag)">{{ tag }}</button>
      </div>
    </div>
    <div v-for="r in rows" :key="r.key" role="group" :aria-label="r.label">
      <p :class="labelClass">{{ r.label }}</p>
      <div class="-mx-1 flex flex-wrap gap-1 pt-1">
        <button v-for="o in r.options" :key="o.value" type="button" :aria-pressed="form[r.key] === o.value" :class="chip(form[r.key] === o.value)" :data-cy="`filter-${r.key}-${o.value}`" @click="setSingle(r.key, o.value)">{{ o.label }}</button>
      </div>
      <label v-if="r.key === 'bono' && form.bono === 'active'" class="flex items-center gap-2 pt-1 text-[14px] text-ink-700">
        {{ t('left ≤', 'quedan ≤') }}
        <UiInput v-model="form.bonoSessionsMax" type="number" min="0" inputmode="numeric" class="w-20" :aria-label="t('At most this many sessions left', 'Como mucho estas sesiones restantes')" data-cy="bono-sessions-max" />
      </label>
    </div>
    <div role="group" :aria-label="t('Also', 'Además')">
      <p :class="labelClass">{{ t('Also', 'Además') }}</p>
      <div class="-mx-1 flex flex-wrap gap-1 pt-1">
        <button v-for="f in flags" :key="f.key" type="button" :aria-pressed="form[f.key]" :class="chip(form[f.key])" :data-cy="`filter-${f.key}`" @click="form[f.key] = !form[f.key]">{{ f.label }}</button>
      </div>
    </div>
    <div>
      <p :class="labelClass">{{ t('Last visit', 'Última visita') }}</p>
      <div class="grid grid-cols-2 gap-2 pt-1">
        <UiInput v-model="form.lastVisitFrom" type="date" class="w-full min-w-0" :aria-label="t('Last visit from', 'Última visita desde')" data-cy="last-visit-from" />
        <UiInput v-model="form.lastVisitTo" type="date" class="w-full min-w-0" :aria-label="t('Last visit to', 'Última visita hasta')" data-cy="last-visit-to" />
      </div>
    </div>
    <div>
      <p :class="labelClass">{{ t('Patient since', 'Paciente desde') }}</p>
      <div class="grid grid-cols-2 gap-2 pt-1">
        <UiInput v-model="form.createdFrom" type="date" class="w-full min-w-0" :aria-label="t('Created from', 'Alta desde')" data-cy="created-from" />
        <UiInput v-model="form.createdTo" type="date" class="w-full min-w-0" :aria-label="t('Created to', 'Alta hasta')" data-cy="created-to" />
      </div>
    </div>
    <template v-if="lists.length">
      <label :class="labelClass">
        {{ t('On the list', 'En la lista') }}
        <UiSelect v-model="form.list" class="mt-1 w-full" data-cy="filter-list">
          <option value="">{{ t('Any', 'Cualquiera') }}</option>
          <option v-for="l in lists" :key="l.id" :value="l.id">{{ l.name }}</option>
        </UiSelect>
      </label>
      <label :class="labelClass">
        {{ t('Not on the list', 'No en la lista') }}
        <UiSelect v-model="form.notList" class="mt-1 w-full" data-cy="filter-not-list">
          <option value="">{{ t('Any', 'Cualquiera') }}</option>
          <option v-for="l in lists.filter((x) => x.id !== form.list)" :key="l.id" :value="l.id">{{ l.name }}</option>
        </UiSelect>
      </label>
    </template>
    <template #footer>
      <div class="grid gap-2" :class="count ? 'grid-cols-[auto_1fr]' : ''">
        <AppButton v-if="count" variant="quiet" data-cy="filters-clear" @click="emit('clear')">{{ t('Clear all', 'Quitar todo') }}</AppButton>
        <AppButton variant="primary" data-cy="filters-done" @click="emit('close')">{{ doneLabel }}</AppButton>
      </div>
    </template>
  </RecordSheet>
</template>
