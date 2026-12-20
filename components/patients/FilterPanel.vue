<script setup lang="ts">
import type { PatientFilterForm } from '~/utils/patientFilters'

// The patient list's filters, behind one funnel (canvas «Lista de pacientes ·
// lujo y simplicidad», B, 19-20 Dec 2026). The same icon as the calendar's
// FilterMenu, with no word beside it; with filters on it becomes a pill with
// how many. Everything the toolbar and the old «Más filtros» panel held is
// here, one row each, except Family and Marketing consent, which the owner
// took out on 20 Dec (a segment saved with them still applies them, and the
// chip under the toolbar still shows and removes them).
//
// Edits the page's form in place; the page reloads on any change.
const props = defineProps<{
  form: PatientFilterForm
  lists: { id: string; name: string }[]
  practitioners: { id: string; full_name: string }[]
  /** How many patients the filters leave, for the panel's first line. */
  matchCount: number | null
  /** Filters on, for the pill. */
  count: number
  /** Whether «Save as segment» is offered, and what it says. */
  saveLabel: string | null
}>()
const emit = defineEmits<{ clear: []; save: [] }>()
const t = useT()
const store = useAccountStore()
const supabase = useSupabaseClient()
const { preference: lang } = useLang()
const locale = computed(() => uiLocaleTag(lang.value))

const open = defineModel<boolean>('open', { default: false })
const root = ref<HTMLElement | null>(null)
function onDocPointer(e: PointerEvent) {
  if (open.value && root.value && !root.value.contains(e.target as Node)) open.value = false
}
onMounted(() => document.addEventListener('pointerdown', onDocPointer))
onBeforeUnmount(() => document.removeEventListener('pointerdown', onDocPointer))

// Read once the panel first opens: most visits never open it.
const knownTags = ref<{ tag: string; count: number }[]>([])
const patientTypes = usePatientTypes()
let read = false
watch(open, async (isOpen) => {
  if (!isOpen || read) return
  read = true
  patientTypes.load()
  const { data, error } = await supabase.rpc('patient_tags')
  if (error) throw error
  knownTags.value = (data ?? []).map((r) => ({ tag: r.tag, count: Number(r.patient_count) }))
}, { immediate: true })
// A tag in the filter that no patient carries any more still shows, so it can
// be taken off.
const tagOptions = computed(() => {
  const names = knownTags.value.map((k) => k.tag)
  return [...names, ...props.form.tags.filter((tag) => !names.includes(tag))]
})
function toggle<K extends 'tags' | 'types'>(key: K, value: string) {
  const current = props.form[key]
  props.form[key] = current.includes(value) ? current.filter((x) => x !== value) : [...current, value]
}
function toggleMissing(kind: 'email' | 'phone') {
  props.form.missingContact = props.form.missingContact === kind ? '' : kind
}

const currentClinicName = computed(() => store.currentClinic?.name ?? t('this clinic', 'esta clínica'))
const matchLine = computed(() => {
  const n = props.matchCount
  if (n === null) return ''
  return n === 1 ? t('1 patient matches', '1 paciente coincide') : t(`${n.toLocaleString(locale.value)} patients match`, `${n.toLocaleString(locale.value)} pacientes coinciden`)
})

const optClass = (on: boolean) =>
  [
    'h-8 rounded-ctl px-2.5 text-[13px] outline-none focus-visible:shadow-focus touch:h-11',
    on ? 'bg-chip-bg2 font-medium text-ink-900' : 'font-normal text-ink-500 hover:text-ink-900',
  ].join(' ')
const dateClass =
  'h-8 w-[136px] rounded-ctl border border-line-control bg-surface px-2.5 text-[13px] text-ink-700 outline-none focus:border-ink-500 focus-visible:shadow-focus touch:h-11'
const rowClass = 'grid grid-cols-1 gap-x-4 gap-y-1.5 border-b border-line-divider py-2.5 sm:grid-cols-[140px_1fr]'
const labelClass = 'pt-1.5 text-[13px] text-ink-muted'
</script>

<template>
  <div ref="root" class="relative" @keydown.esc="open = false">
    <button
      v-if="count > 0"
      type="button"
      data-cy="filters-toggle"
      :aria-expanded="open"
      aria-haspopup="dialog"
      :aria-label="t(`Filter patients: ${count} on`, `Filtrar pacientes: ${count} puestos`)"
      :data-tip="t('Filter patients', 'Filtrar pacientes')"
      class="flex h-[34px] items-center gap-1.5 rounded-pill pl-2.5 pr-3 text-[13px] tabular-nums text-ink-900 outline-none focus-visible:shadow-focus touch:h-11"
      :class="open ? 'bg-line-divider' : 'bg-chip-bg2 hover:bg-line-divider'"
      @click="open = !open"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16l-6 7.5V19l-4 2v-8.5z" /></svg>
      {{ count }}
    </button>
    <button
      v-else
      type="button"
      data-cy="filters-toggle"
      :aria-expanded="open"
      aria-haspopup="dialog"
      :aria-label="t('Filter patients', 'Filtrar pacientes')"
      :data-tip="t('Filter patients', 'Filtrar pacientes')"
      class="flex h-[34px] w-[34px] items-center justify-center rounded-ctl text-ink-700 outline-none hover:bg-surface-subtle focus-visible:shadow-focus touch:h-11 touch:w-11"
      :class="open ? 'bg-surface-subtle' : ''"
      @click="open = !open"
    >
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16l-6 7.5V19l-4 2v-8.5z" /></svg>
    </button>

    <section
      v-if="open"
      role="dialog"
      :aria-label="t('Filter patients', 'Filtrar pacientes')"
      data-cy="filters-panel"
      class="absolute left-0 top-[calc(100%+6px)] z-40 flex max-h-[min(720px,calc(100vh-180px))] w-[620px] max-w-[calc(100vw-2rem)] flex-col rounded-card border border-line bg-surface text-[13px] text-ink-800 shadow-popover max-sm:-left-2"
    >
      <p class="shrink-0 border-b border-line-divider px-5 py-3 text-right text-[12.5px] tabular-nums text-ink-muted" aria-live="polite">{{ matchLine }}</p>

      <div class="min-h-0 flex-1 overflow-y-auto px-5">
        <div :class="rowClass">
          <span :class="labelClass">{{ t('Status', 'Estado') }}</span>
          <div>
            <div class="flex flex-wrap gap-1" role="group" :aria-label="t('Status', 'Estado')">
              <button v-for="o in [{ v: 'any', l: t('Everyone', 'Todos') }, { v: 'active', l: t('Active', 'Activos') }, { v: 'inactive', l: t('Inactive', 'Inactivos') }] as const" :key="o.v" type="button" :data-cy="`filter-status-${o.v}`" :aria-pressed="form.status === o.v" :class="optClass(form.status === o.v)" @click="form.status = o.v">{{ o.l }}</button>
            </div>
            <p class="px-2.5 pt-1 text-[12px] text-ink-muted">{{ t('You set active or inactive yourself, on the record or by selecting several.', 'Activo o inactivo lo marcas tú, en la ficha o seleccionando varios.') }}</p>
          </div>
        </div>

        <div :class="rowClass">
          <span :class="labelClass">{{ t('Practitioner', 'Profesional') }}</span>
          <div class="flex"><PatientsFilterSelect v-model="form.practitioner" :label="t('Practitioner', 'Profesional')" :options="[{ value: '', label: t('Any practitioner', 'Cualquier profesional') }, ...practitioners.map((m) => ({ value: m.id, label: m.full_name }))]" /></div>
        </div>

        <div v-if="store.clinics.length > 1" :class="rowClass">
          <span :class="labelClass">{{ t('Clinic', 'Clínica') }}</span>
          <div class="flex">
            <PatientsFilterSelect v-model="form.clinic" :label="t('Clinic', 'Clínica')" :options="[
              { value: '', label: `${currentClinicName} ${t('(selected)', '(seleccionada)')}` },
              { value: 'all', label: t('All clinics', 'Todas las clínicas') },
              ...store.clinics.filter((c) => c.id !== store.currentClinicId).map((c) => ({ value: c.id, label: c.name })),
            ]" />
          </div>
        </div>

        <div :class="rowClass">
          <span :class="labelClass">{{ t('Balance', 'Saldo') }}</span>
          <div class="flex flex-wrap gap-1" role="group" :aria-label="t('Balance', 'Saldo')">
            <button v-for="o in [{ v: '', l: t('Any', 'Cualquiera') }, { v: 'owing', l: t('Owing', 'Con deuda') }, { v: 'credit', l: t('In credit', 'A favor') }] as const" :key="o.v" type="button" :data-cy="`filter-balance-${o.v || 'any'}`" :aria-pressed="form.balance === o.v" :class="optClass(form.balance === o.v)" @click="form.balance = o.v">{{ o.l }}</button>
          </div>
        </div>

        <div :class="rowClass">
          <span :class="labelClass">{{ t('Care plan', 'Plan de cuidados') }}</span>
          <div class="flex flex-wrap gap-1" role="group" :aria-label="t('Care plan', 'Plan de cuidados')">
            <button v-for="o in [{ v: '', l: t('Any', 'Cualquiera') }, { v: 'on', l: t('On a plan', 'Con plan') }] as const" :key="o.v" type="button" :aria-pressed="form.carePlan === o.v" :class="optClass(form.carePlan === o.v)" @click="form.carePlan = o.v">{{ o.l }}</button>
          </div>
        </div>

        <div :class="rowClass">
          <span :class="labelClass">{{ t('Contact', 'Contacto') }}</span>
          <div class="flex flex-wrap gap-1" role="group" :aria-label="t('Contact', 'Contacto')">
            <button type="button" data-cy="filter-missing-email" :aria-pressed="form.missingContact === 'email'" :class="optClass(form.missingContact === 'email')" @click="toggleMissing('email')">{{ t('Missing email', 'Sin correo') }}</button>
            <button type="button" data-cy="filter-missing-phone" :aria-pressed="form.missingContact === 'phone'" :class="optClass(form.missingContact === 'phone')" @click="toggleMissing('phone')">{{ t('Missing phone', 'Sin teléfono') }}</button>
            <button type="button" data-cy="filter-do-not-contact" :aria-pressed="form.doNotContact" :class="optClass(form.doNotContact)" @click="form.doNotContact = !form.doNotContact">{{ t('Do not contact', 'No contactar') }}</button>
            <button type="button" data-cy="filter-minors" :aria-pressed="form.minors" :class="optClass(form.minors)" @click="form.minors = !form.minors">{{ t('Minors', 'Menores') }}</button>
          </div>
        </div>

        <div :class="rowClass">
          <span :class="labelClass">{{ t('Tags', 'Etiquetas') }}</span>
          <div>
            <div class="flex flex-wrap gap-1" role="group" :aria-label="t('Tags', 'Etiquetas')">
              <button v-for="tag in tagOptions" :key="tag" type="button" data-cy="tag-option" :aria-pressed="form.tags.includes(tag)" :class="optClass(form.tags.includes(tag))" @click="toggle('tags', tag)">{{ tag }}</button>
              <span v-if="tagOptions.length === 0" class="px-2.5 pt-1.5 text-[12.5px] text-ink-faint">{{ t('No patient has a tag yet.', 'Ningún paciente tiene etiquetas todavía.') }}</span>
            </div>
            <p v-if="form.tags.length > 1" class="px-2.5 pt-1 text-[12px] text-ink-muted">{{ t('Has every tag picked', 'Tiene todas las elegidas') }}</p>
          </div>
        </div>

        <div v-if="patientTypes.types.value.length" :class="rowClass">
          <span :class="labelClass">{{ t('Patient type', 'Tipo de paciente') }}</span>
          <div class="flex flex-wrap gap-1" role="group" :aria-label="t('Patient type', 'Tipo de paciente')">
            <button v-for="ty in patientTypes.types.value" :key="ty.id" type="button" data-cy="type-option" :aria-pressed="form.types.includes(ty.id)" class="flex items-center gap-1.5" :class="optClass(form.types.includes(ty.id))" @click="toggle('types', ty.id)">
              <span class="h-2 w-2 rounded-full" :style="{ background: PATIENT_TYPE_DOT[ty.color] }" aria-hidden="true" />{{ ty.name }}
            </button>
          </div>
        </div>

        <div :class="rowClass">
          <span :class="labelClass">{{ t('Last visit', 'Última visita') }}</span>
          <div class="flex flex-wrap items-center gap-1.5">
            <input v-model="form.lastVisitFrom" type="date" data-cy="last-visit-from" :aria-label="t('Last visit from', 'Última visita desde')" :class="dateClass" />
            <span class="text-[12px] text-ink-faint">–</span>
            <input v-model="form.lastVisitTo" type="date" data-cy="last-visit-to" :aria-label="t('Last visit to', 'Última visita hasta')" :class="dateClass" />
          </div>
        </div>

        <div :class="rowClass">
          <span :class="labelClass">{{ t('Patient since', 'Paciente desde') }}</span>
          <div class="flex flex-wrap items-center gap-1.5">
            <input v-model="form.createdFrom" type="date" data-cy="created-from" :aria-label="t('Created from', 'Alta desde')" :class="dateClass" />
            <span class="text-[12px] text-ink-faint">–</span>
            <input v-model="form.createdTo" type="date" data-cy="created-to" :aria-label="t('Created to', 'Alta hasta')" :class="dateClass" />
          </div>
        </div>

        <div :class="rowClass">
          <span :class="labelClass">{{ t('Next appointment', 'Próxima cita') }}</span>
          <div class="flex flex-wrap gap-1" role="group" :aria-label="t('Next appointment', 'Próxima cita')">
            <button v-for="o in [{ v: '', l: t('Any', 'Cualquiera') }, { v: 'yes', l: t('Has one', 'Con cita') }, { v: 'no', l: t('None', 'Sin cita') }] as const" :key="o.v" type="button" :data-cy="`filter-future-${o.v || 'any'}`" :aria-pressed="form.futureAppointment === o.v" :class="optClass(form.futureAppointment === o.v)" @click="form.futureAppointment = o.v">{{ o.l }}</button>
          </div>
        </div>

        <div :class="rowClass">
          <span :class="labelClass">{{ t('Bono', 'Bono') }}</span>
          <div class="flex flex-wrap items-center gap-1" role="group" :aria-label="t('Bono', 'Bono')">
            <button v-for="o in [{ v: '', l: t('Any', 'Cualquiera') }, { v: 'active', l: t('Has a live bono', 'Con bono vivo') }, { v: 'none', l: t('No bono', 'Sin bono') }] as const" :key="o.v" type="button" :data-cy="`filter-bono-${o.v || 'any'}`" :aria-pressed="form.bono === o.v" :class="optClass(form.bono === o.v)" @click="form.bono = o.v">{{ o.l }}</button>
            <label v-if="form.bono === 'active'" class="ml-1.5 flex items-center gap-1.5 text-[13px] text-ink-muted">
              {{ t('left ≤', 'quedan ≤') }}
              <input
                v-model="form.bonoSessionsMax"
                type="number"
                min="0"
                inputmode="numeric"
                data-cy="bono-sessions-max"
                :aria-label="t('At most this many sessions left', 'Como mucho estas sesiones restantes')"
                class="h-8 w-16 rounded-ctl border border-line-control bg-surface px-2 text-[13px] text-ink-700 outline-none focus:border-ink-500 focus-visible:shadow-focus touch:h-11"
              />
            </label>
            <button type="button" data-cy="family-bono" :aria-pressed="form.familyBono" :class="optClass(form.familyBono)" @click="form.familyBono = !form.familyBono">{{ t('Shares a bono', 'Comparte bono') }}</button>
          </div>
        </div>

        <div :class="rowClass">
          <span :class="labelClass">{{ t('Patient app', 'App del paciente') }}</span>
          <div class="flex flex-wrap gap-1" role="group" :aria-label="t('Patient app', 'App del paciente')">
            <button v-for="o in [{ v: '', l: t('Any', 'Cualquiera') }, { v: 'yes', l: t('Uses it', 'La usa') }, { v: 'no', l: t('Does not', 'No la usa') }] as const" :key="o.v" type="button" :aria-pressed="form.app === o.v" :class="optClass(form.app === o.v)" @click="form.app = o.v">{{ o.l }}</button>
          </div>
        </div>

        <div v-if="lists.length" :class="rowClass">
          <span :class="labelClass">{{ t('Lists', 'Listas') }}</span>
          <div class="flex flex-wrap items-center gap-1.5">
            <PatientsFilterSelect v-model="form.list" :label="t('On the list', 'En la lista')" :options="[
              { value: '', label: t('On the list…', 'En la lista…') },
              ...lists.map((l) => ({ value: l.id, label: `${t('On', 'En')} ${l.name}` })),
            ]" />
            <PatientsFilterSelect v-model="form.notList" :label="t('Not on the list', 'No en la lista')" :options="[
              { value: '', label: t('Not on the list…', 'No en la lista…') },
              ...lists.filter((l) => l.id !== form.list).map((l) => ({ value: l.id, label: `${t('Not on', 'No en')} ${l.name}` })),
            ]" />
          </div>
        </div>

        <div :class="rowClass" class="border-b-0">
          <span :class="labelClass">{{ t('Birthday', 'Cumpleaños') }}</span>
          <div class="flex">
            <button type="button" data-cy="birthday-this-month" :aria-pressed="form.birthdayThisMonth" :class="optClass(form.birthdayThisMonth)" @click="form.birthdayThisMonth = !form.birthdayThisMonth">{{ t('This month', 'Este mes') }}</button>
          </div>
        </div>
      </div>

      <div class="flex shrink-0 items-center justify-between border-t border-line-divider px-5 py-2.5">
        <button type="button" data-cy="filters-clear" class="rounded-ctlSm py-1 text-[13px] text-ink-muted outline-none hover:text-ink-900 focus-visible:shadow-focus" @click="emit('clear')">{{ t('Clear all', 'Quitar todo') }}</button>
        <button
          v-if="saveLabel"
          type="button"
          data-cy="filters-save-segment"
          class="inline-flex items-center gap-1.5 rounded-ctlSm py-1 text-[13px] text-ink-900 outline-none hover:underline focus-visible:shadow-focus"
          @click="open = false; emit('save')"
        >
          <svg viewBox="0 0 12 12" aria-hidden="true" class="h-3 w-3"><path d="M6 2v8M2 6h8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" /></svg>
          {{ saveLabel }}
        </button>
      </div>
    </section>
  </div>
</template>
