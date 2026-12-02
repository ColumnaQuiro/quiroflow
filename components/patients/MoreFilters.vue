<script setup lang="ts">
import type { PatientFilterForm } from '~/utils/patientFilters'

// The patient list's less frequent filters -- the ones a segment is usually
// made of (VIP and no booking, bono almost used up, new this month) -- in a
// panel under the toolbar, so the toolbar keeps the everyday five. Edits the
// page's form in place; the page reloads on any change.
const props = defineProps<{ form: PatientFilterForm; lists?: { id: string; name: string }[] }>()
const t = useT()
const store = useAccountStore()
const supabase = useSupabaseClient()

const knownTags = ref<{ tag: string; count: number }[]>([])
onMounted(async () => {
  const { data, error } = await supabase.rpc('patient_tags')
  if (error) throw error
  knownTags.value = (data ?? []).map((r) => ({ tag: r.tag, count: Number(r.patient_count) }))
})
// A tag in the filter that no patient carries any more still shows, so it can
// be taken off.
const tagOptions = computed(() => {
  const names = knownTags.value.map((k) => k.tag)
  return [...names, ...props.form.tags.filter((tag) => !names.includes(tag))]
})
function toggleTag(tag: string) {
  const tags = props.form.tags
  props.form.tags = tags.includes(tag) ? tags.filter((x) => x !== tag) : [...tags, tag]
}

// Patient types (Settings > Patient types): any of the ones picked.
const patientTypes = usePatientTypes()
onMounted(patientTypes.load)
function toggleType(id: string) {
  const ids = props.form.types
  props.form.types = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]
}

const currentClinicName = computed(() => store.currentClinic?.name ?? t('this clinic', 'esta clínica'))

const fieldClass = 'h-8 touch:h-11 rounded-ctl border border-line-control bg-surface px-2 text-[12.5px] text-ink-700 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand'
const labelClass = 'text-[11px] font-medium uppercase tracking-[.07em] text-ink-faint'
</script>

<template>
  <section
    :aria-label="t('More filters', 'Más filtros')"
    data-cy="more-filters"
    class="mt-2.5 grid gap-x-6 gap-y-4 rounded-card border border-line bg-surface p-4 shadow-card sm:grid-cols-2 xl:grid-cols-3"
  >
    <fieldset class="flex flex-col gap-1.5 sm:col-span-2 xl:col-span-3">
      <legend :class="labelClass" class="mb-1.5">{{ t('Tags (all of)', 'Etiquetas (todas)') }}</legend>
      <div class="flex flex-wrap gap-1.5">
        <button
          v-for="tag in tagOptions"
          :key="tag"
          type="button"
          data-cy="tag-option"
          :aria-pressed="form.tags.includes(tag)"
          class="h-7 touch:h-11 rounded-pill border px-2.5 text-[12px] font-normal outline-none focus-visible:shadow-focus"
          :class="form.tags.includes(tag) ? 'border-brand-tintBorder bg-brand-tint text-brand-text' : 'border-line-control bg-surface text-ink-500 hover:border-line-controlHover'"
          @click="toggleTag(tag)"
        >
          {{ tag }}
        </button>
        <span v-if="tagOptions.length === 0" class="text-[12.5px] text-ink-faint">{{ t('No patient has a tag yet.', 'Ningún paciente tiene etiquetas todavía.') }}</span>
      </div>
    </fieldset>

    <fieldset v-if="patientTypes.types.value.length" class="flex flex-col gap-1.5 sm:col-span-2 xl:col-span-3">
      <legend :class="labelClass" class="mb-1.5">{{ t('Patient type (any of)', 'Tipo de paciente (cualquiera)') }}</legend>
      <div class="flex flex-wrap gap-1.5">
        <button
          v-for="ty in patientTypes.types.value"
          :key="ty.id"
          type="button"
          data-cy="type-option"
          :aria-pressed="form.types.includes(ty.id)"
          class="flex h-7 items-center gap-1.5 rounded-pill border px-2.5 text-[12px] font-normal outline-none focus-visible:shadow-focus touch:h-11"
          :class="form.types.includes(ty.id) ? 'border-brand-tintBorder bg-brand-tint text-brand-text' : 'border-line-control bg-surface text-ink-500 hover:border-line-controlHover'"
          @click="toggleType(ty.id)"
        >
          <span class="h-2 w-2 rounded-full" :style="{ background: PATIENT_TYPE_DOT[ty.color] }" aria-hidden="true" />{{ ty.name }}
        </button>
      </div>
    </fieldset>

    <fieldset class="flex flex-col gap-1.5">
      <legend :class="labelClass" class="mb-1.5">{{ t('Last visit', 'Última visita') }}</legend>
      <div class="flex items-center gap-1.5">
        <input v-model="form.lastVisitFrom" type="date" data-cy="last-visit-from" :aria-label="t('Last visit from', 'Última visita desde')" :class="fieldClass" />
        <span class="text-[12px] text-ink-faint">–</span>
        <input v-model="form.lastVisitTo" type="date" data-cy="last-visit-to" :aria-label="t('Last visit to', 'Última visita hasta')" :class="fieldClass" />
      </div>
    </fieldset>

    <fieldset class="flex flex-col gap-1.5">
      <legend :class="labelClass" class="mb-1.5">{{ t('Patient since', 'Paciente desde') }}</legend>
      <div class="flex items-center gap-1.5">
        <input v-model="form.createdFrom" type="date" data-cy="created-from" :aria-label="t('Created from', 'Alta desde')" :class="fieldClass" />
        <span class="text-[12px] text-ink-faint">–</span>
        <input v-model="form.createdTo" type="date" data-cy="created-to" :aria-label="t('Created to', 'Alta hasta')" :class="fieldClass" />
      </div>
    </fieldset>

    <div class="flex flex-col items-start gap-1.5">
      <span :class="labelClass">{{ t('Next appointment', 'Próxima cita') }}</span>
      <PatientsFilterSelect v-model="form.futureAppointment" :label="t('Next appointment', 'Próxima cita')" :options="[
        { value: '', label: t('Any', 'Cualquiera') },
        { value: 'yes', label: t('Has a future appointment', 'Con cita futura') },
        { value: 'no', label: t('No future appointment', 'Sin cita futura') },
      ]" />
    </div>

    <div class="flex flex-col items-start gap-1.5">
      <span :class="labelClass">{{ t('Bono', 'Bono') }}</span>
      <div class="flex flex-wrap items-center gap-1.5">
        <PatientsFilterSelect v-model="form.bono" :label="t('Bono', 'Bono')" :options="[
          { value: '', label: t('Any', 'Cualquiera') },
          { value: 'active', label: t('Has a live bono', 'Con bono activo') },
          { value: 'none', label: t('No live bono', 'Sin bono activo') },
        ]" />
        <label v-if="form.bono === 'active'" class="flex items-center gap-1.5 text-[12.5px] text-ink-600">
          {{ t('sessions left ≤', 'sesiones restantes ≤') }}
          <input
            v-model="form.bonoSessionsMax"
            type="number"
            min="0"
            inputmode="numeric"
            data-cy="bono-sessions-max"
            :aria-label="t('At most this many sessions left', 'Como mucho estas sesiones restantes')"
            :class="fieldClass"
            class="w-16"
          />
        </label>
      </div>
    </div>

    <div class="flex flex-col items-start gap-1.5">
      <span :class="labelClass">{{ t('Patient app', 'App del paciente') }}</span>
      <PatientsFilterSelect v-model="form.app" :label="t('Patient app', 'App del paciente')" :options="[
        { value: '', label: t('Any', 'Cualquiera') },
        { value: 'yes', label: t('Uses the app', 'Usa la app') },
        { value: 'no', label: t('Does not use the app', 'No usa la app') },
      ]" />
    </div>

    <div v-if="store.clinics.length > 1" class="flex flex-col items-start gap-1.5">
      <span :class="labelClass">{{ t('Clinic', 'Clínica') }}</span>
      <PatientsFilterSelect v-model="form.clinic" :label="t('Clinic', 'Clínica')" :options="[
        { value: '', label: `${currentClinicName} ${t('(selected)', '(seleccionada)')}` },
        { value: 'all', label: t('All clinics', 'Todas las clínicas') },
        ...store.clinics.filter((c) => c.id !== store.currentClinicId).map((c) => ({ value: c.id, label: c.name })),
      ]" />
    </div>

    <!-- Lists, family and consent (20261105143740): what a segment for a
    campaign is usually made of. -->
    <div v-if="lists?.length" class="flex flex-col items-start gap-1.5">
      <span :class="labelClass">{{ t('Lists', 'Listas') }}</span>
      <div class="flex flex-wrap items-center gap-1.5">
        <PatientsFilterSelect v-model="form.list" :label="t('On the list', 'En la lista')" :options="[
          { value: '', label: t('On any list or none', 'En cualquier lista o ninguna') },
          ...lists.map((l) => ({ value: l.id, label: `${t('On', 'En')} ${l.name}` })),
        ]" />
        <PatientsFilterSelect v-model="form.notList" :label="t('Not on the list', 'No en la lista')" :options="[
          { value: '', label: t('Not on…', 'No en…') },
          ...lists.filter((l) => l.id !== form.list).map((l) => ({ value: l.id, label: `${t('Not on', 'No en')} ${l.name}` })),
        ]" />
      </div>
    </div>

    <div class="flex flex-col items-start gap-1.5">
      <span :class="labelClass">{{ t('Family', 'Familia') }}</span>
      <div class="flex flex-wrap items-center gap-1.5">
        <PatientsFilterSelect v-model="form.family" :label="t('Family', 'Familia')" :options="[
          { value: '', label: t('Any', 'Cualquiera') },
          { value: 'linked', label: t('Has family linked', 'Con familia vinculada') },
          { value: 'none', label: t('No family linked', 'Sin familia vinculada') },
          { value: 'child', label: t('Has a child linked', 'Con hijos vinculados') },
          { value: 'parent', label: t('Has a parent linked', 'Con padre/madre vinculado') },
          { value: 'partner', label: t('Has a partner linked', 'Con pareja vinculada') },
          { value: 'sibling', label: t('Has a sibling linked', 'Con hermanos vinculados') },
        ]" />
        <label class="flex items-center gap-2 text-[13px] text-ink-700">
          <input v-model="form.familyBono" type="checkbox" data-cy="family-bono" class="h-4 w-4 accent-brand" />
          {{ t('Shares a bono', 'Comparte bono') }}
        </label>
      </div>
    </div>

    <div class="flex flex-col items-start gap-1.5">
      <span :class="labelClass">{{ t('Marketing consent', 'Consentimiento de publicidad') }}</span>
      <PatientsFilterSelect v-model="form.marketing" :label="t('Marketing consent', 'Consentimiento de publicidad')" :options="[
        { value: '', label: t('Any', 'Cualquiera') },
        { value: 'any', label: t('Accepts marketing', 'Acepta publicidad') },
        { value: 'email', label: t('By email', 'Por correo') },
        { value: 'whatsapp', label: t('By WhatsApp', 'Por WhatsApp') },
        { value: 'none', label: t('No consent', 'Sin consentimiento') },
      ]" />
    </div>

    <label class="flex items-center gap-2 self-end text-[13px] text-ink-700">
      <input v-model="form.birthdayThisMonth" type="checkbox" data-cy="birthday-this-month" class="h-4 w-4 accent-brand" />
      {{ t('Birthday this month', 'Cumple este mes') }}
    </label>
  </section>
</template>
