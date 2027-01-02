<script setup lang="ts">
import { LEAD_STAGE_OPTIONS, LEAD_STOP_STAGES, say } from '~/utils/automationCatalog'
import type { TriggerAtom } from '~/utils/automationTrigger'
import { CHECK, CHECK_ROW, HINT, LABEL, SEGMENT_WRAP, segmentBtn } from '~/utils/automationUi'
import type { AudienceRef } from '~/utils/automationAudience'

// The moment's own setting, when it has one: which tag, which form, how many
// sessions left, at what hour of the birthday, where the lead came from.

const props = defineProps<{ atom: TriggerAtom }>()
const emit = defineEmits<{ options: [patch: Record<string, unknown>]; at: [value: string] }>()
const b = useBuilder()
const t = useT()
const key = computed(() => `${props.atom.subject}.${props.atom.moment}`)
const setOptions = (patch: Record<string, unknown>) => emit('options', patch)

// "Reaches a date on their record": the clinic's own date fields
// (Settings > Patient fields).
const supabase = useSupabaseClient()
const dateFields = ref<{ id: string; label: string }[]>([])
watch(
  key,
  async (k) => {
    if (k !== 'patient.date_field' || dateFields.value.length) return
    const { data } = await supabase.from('patient_attributes').select('id, label').eq('kind', 'date').is('archived_at', null).order('position')
    dateFields.value = (data ?? []) as { id: string; label: string }[]
  },
  { immediate: true },
)
const HOURS = Array.from({ length: 28 }, (_, i) => `${String(7 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`)
const hours = computed(() => (props.atom.timing?.at && !HOURS.includes(props.atom.timing.at) ? [...HOURS, props.atom.timing.at].sort() : HOURS))
</script>

<template>
  <div class="flex flex-col gap-4 empty:hidden">
    <label v-if="key === 'patient.birthday'" :class="LABEL">
      {{ t('At what time', 'A qué hora') }}
      <UiSelect class="w-[140px]" :model-value="atom.timing?.at ?? ''" data-test="trigger-birthday-at" @update:model-value="emit('at', String($event))">
        <option v-if="!atom.timing?.at" value="" disabled>{{ t('In the morning', 'Por la mañana') }}</option>
        <option v-for="h in hours" :key="h" :value="h">{{ clockLabel(h) }}</option>
      </UiSelect>
      <span :class="HINT">{{ t('On the clinic\'s clock.', 'A la hora de la clínica.') }}</span>
    </label>
    <AutomationsTriggerLeadSources v-if="key === 'lead.created'" :atom="atom" @options="setOptions" />
  <label v-if="key === 'patient.tag_added' || key === 'patient.tag_removed'" :class="LABEL">
    {{ t('Which tag', 'Qué etiqueta') }}
    <UiInput class="w-full min-w-0" :model-value="String(atom.options.trigger_tag ?? '')" :placeholder="t('Any tag', 'Cualquier etiqueta')" data-test="trigger-tag" @update:model-value="setOptions({ trigger_tag: String($event) })" />
    <span :class="HINT">{{ t('Capitals do not matter. Left empty, any tag starts it.', 'Da igual mayúsculas o minúsculas. Si se deja vacía, la inicia cualquier etiqueta.') }}</span>
  </label>
  <label v-if="key === 'patient.type_added' || key === 'patient.type_removed'" :class="LABEL">
    {{ t('Which type', 'Qué tipo') }}
    <UiSelect
      class="w-full min-w-0"
      :model-value="atom.options.trigger_type_id ?? ''"
      data-test="trigger-patient-type"
      @update:model-value="
        setOptions({
          trigger_type_id: String($event) || undefined,
          trigger_type_name: (b.lookup.value.patientTypes ?? []).find((x) => x.id === String($event))?.name || undefined,
        })
      "
    >
      <option value="">{{ t('Any type', 'Cualquier tipo') }}</option>
      <option v-for="ty in b.lookup.value.patientTypes ?? []" :key="ty.id" :value="ty.id">{{ ty.name }}</option>
    </UiSelect>
    <span :class="HINT">{{ t('Patient types are set up in Settings > Patient types.', 'Los tipos de paciente se crean en Ajustes › Tipos de paciente.') }}</span>
  </label>
  <div v-if="key === 'rating.answered'" :class="LABEL">
    {{ t('With a score of', 'Con una nota de') }}
    <span :class="SEGMENT_WRAP" role="group" :aria-label="t('Score', 'Nota')">
      <button v-for="o in [{ v: '', l: t('Any', 'Cualquiera') }, { v: 'high', l: '4-5' }, { v: 'low', l: '1-3' }]" :key="o.v" type="button" :class="segmentBtn((atom.options.trigger_score ?? '') === o.v)" :aria-pressed="(atom.options.trigger_score ?? '') === o.v" :data-test="`trigger-score-${o.v || 'any'}`" @click="setOptions({ trigger_score: o.v || undefined })">{{ o.l }}</button>
    </span>
  </div>
  <div v-if="key === 'form.completed' || key === 'form.sent'" :class="LABEL">
    {{ t('Which forms', 'Qué formularios') }}
    <AutomationsMultiPick
      :model-value="(atom.options.trigger_doc_template_ids as string[] | undefined) ?? []"
      :options="b.docTemplates.value.map((d) => ({ value: d.id, label: d.title }))"
      :placeholder="t('Any form', 'Cualquier formulario')"
      test-id="trigger-doc-templates"
      @update:model-value="setOptions({ trigger_doc_template_ids: $event.length ? $event : undefined })"
    />
    <span :class="HINT">{{ t('Forms from before it is switched on, or more than two days ago, do not start it.', 'Los formularios de antes de activarla, o de hace más de dos días, no la inician.') }}</span>
  </div>
  <label v-if="key === 'lead.stage_changed'" :class="LABEL">
    {{ t('Moved to', 'Movido a') }}
    <UiSelect class="w-full min-w-0" :model-value="atom.options.trigger_lead_stage ?? ''" data-test="trigger-lead-stage" @update:model-value="setOptions({ trigger_lead_stage: String($event) || undefined })">
      <option value="">{{ t('Any stage', 'Cualquier etapa') }}</option>
      <option v-for="o in LEAD_STAGE_OPTIONS.filter((x) => !LEAD_STOP_STAGES.includes(x.value))" :key="o.value" :value="o.value">{{ say(t, o.label) }}</option>
    </UiSelect>
    <span :class="HINT">{{ t('Each lead enters once. Not offered: Patient and Lost, because automations stop for a lead in either. A booking moving the lead to "Booked" by itself does not count; for that, use "Wait until they book" in a New lead automation.', 'Cada lead entra una vez. No se ofrecen Paciente ni Perdido, porque las automatizaciones se detienen para un lead en cualquiera de las dos. Que una reserva lo pase sola a «Con cita» no cuenta; para eso, usa «Esperar hasta que reserve» en una automatización de Lead nuevo.') }}</span>
  </label>
  <label v-if="key === 'patient.date_field'" :class="LABEL">
    {{ t('Which date', 'Qué fecha') }}
    <UiSelect class="w-full min-w-0" :model-value="atom.options.trigger_date ?? ''" data-test="trigger-date-field" @update:model-value="setOptions({ trigger_date: String($event) || undefined })">
      <option value="" disabled>{{ dateFields.length ? t('Choose a date field', 'Elige un campo de fecha') : t('No date fields yet (Settings > Patient fields)', 'Aún no hay campos de fecha (Ajustes › Campos del paciente)') }}</option>
      <option v-for="f in dateFields" :key="f.id" :value="`field:${f.id}`">{{ f.label }}</option>
    </UiSelect>
  </label>
  <template v-if="key === 'patient.entered_audience'">
    <div :class="LABEL">
      {{ t('The list or segment', 'La lista o el segmento') }}
      <AutomationsAudiencePicker :model-value="(atom.options.trigger_audience as AudienceRef | undefined) ?? null" test-id="trigger-audience" @update:model-value="setOptions({ trigger_audience: $event ?? undefined })" />
    </div>
    <label :class="CHECK_ROW">
      <input type="checkbox" :class="CHECK" :checked="atom.options.include_current === true" data-test="trigger-include-current" @change="setOptions({ include_current: ($event.target as HTMLInputElement).checked || undefined })" />
      <span>
        {{ t('Also the people already in it, when it is switched on', 'También quienes ya están, al activarla') }}
        <span :class="['block', HINT]">{{ t('Otherwise only those who enter from then on. Paused and switched back on, it carries on from that moment: whoever entered meanwhile is not enrolled late.', 'Si no, solo los que entren desde entonces. Si se pausa y se vuelve a activar, sigue desde ese momento: quienes entraron mientras tanto no se inscriben tarde.') }}</span>
      </span>
    </label>
  </template>
  <template v-if="key === 'care_plan.milestone'">
    <div :class="LABEL">
      {{ t('When', 'Cuándo') }}
      <span :class="SEGMENT_WRAP" role="group" :aria-label="t('Milestone', 'Hito')">
        <button v-for="o in [{ v: '', l: t('Re-exam is next', 'Toca revisión') }, { v: 'finished', l: t('Plan finished', 'Plan terminado') }, { v: 'visit', l: t('Visit number', 'Visita número') }]" :key="o.v" type="button" :class="segmentBtn((atom.options.trigger_milestone ?? '') === o.v)" :aria-pressed="(atom.options.trigger_milestone ?? '') === o.v" :data-test="`trigger-milestone-${o.v || 'reexam'}`" @click="setOptions({ trigger_milestone: o.v || undefined })">{{ o.l }}</button>
      </span>
      <span :class="HINT">{{ (atom.options.trigger_milestone ?? '') === '' ? t('After the visit before one the plan marks as a re-exam, so it can be booked in time.', 'Tras la visita anterior a una que el plan marca como revisión, para que dé tiempo a reservarla.') : atom.options.trigger_milestone === 'finished' ? t("After the plan's last visit.", 'Tras la última visita del plan.') : t('After that visit of the plan, counting as the plan does: no cancelled or missed ones.', 'Tras esa visita del plan, contando como el plan: sin las canceladas ni las de no asistió.') }}</span>
    </div>
    <label v-if="atom.options.trigger_milestone === 'visit'" :class="LABEL">
      {{ t('Visit number', 'Visita número') }}
      <AutomationsDraftInput type="number" min="1" class="w-20" :model-value="Number(atom.options.trigger_visit_number ?? 6)" data-test="trigger-visit-number" @update:model-value="setOptions({ trigger_visit_number: Math.max(1, Math.round(Number($event) || 1)) })" />
    </label>
  </template>
  <div v-if="key === 'bono.running_low'" :class="LABEL">
    {{ t('Sessions left', 'Sesiones restantes') }}
    <span :class="SEGMENT_WRAP" role="group" :aria-label="t('Sessions left', 'Sesiones restantes')">
      <button v-for="n in [0, 1, 2, 3]" :key="n" type="button" :class="segmentBtn((atom.options.trigger_sessions_left ?? 1) === n)" :aria-pressed="(atom.options.trigger_sessions_left ?? 1) === n" :data-test="`trigger-sessions-left-${n}`" @click="setOptions({ trigger_sessions_left: n })">{{ n === 0 ? t('Used up', 'Agotado') : n }}</button>
    </span>
    <span :class="HINT">{{ t('Once per bono. Sessions brought in by an import do not count.', 'Una vez por bono. Las sesiones traídas por una importación no cuentan.') }}</span>
  </div>
  </div>
</template>
