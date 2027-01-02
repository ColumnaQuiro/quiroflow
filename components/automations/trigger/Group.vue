<script setup lang="ts">
import { weekdayName } from '~/utils/automationCatalog'
import { CHECK, CHECK_ROW, HINT, LABEL, SECTION } from '~/utils/automationUi'
import type { AudienceRef } from '~/utils/automationAudience'
import { segmentConditions, type AudienceRules } from '~/utils/audienceRules'

// A group of patients as the trigger: how many match today, who they are --
// conditions, everyone, a saved list or segment, or people chosen one by one
// -- and when it looks for them.

const b = useBuilder()
const t = useT()
const rule = computed(() => b.draft.value.rule)
const segment = computed(() => rule.value.segment ?? { filters: {}, schedule: { kind: 'weekly' as const, weekday: 1, time: '10:00' }, reentry_days: null })
function setSegment(patch: Record<string, any>) {
  b.updateRule({ segment: { ...segment.value, ...patch } })
}
function setSchedule(patch: Record<string, any>) {
  setSegment({ schedule: { ...segment.value.schedule, ...patch } })
}
const recurring = computed(() => segment.value.schedule?.kind !== 'once')
const TIMES = Array.from({ length: 28 }, (_, i) => `${String(7 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`)
const day = computed(() => (!recurring.value ? 'once' : segment.value.schedule?.kind === 'daily' ? 'daily' : String(segment.value.schedule?.weekday ?? 1)))
function setDay(value: string) {
  const time = segment.value.schedule?.time ?? '10:00'
  if (value === 'once') return setSchedule({ kind: 'once', starts_at: undefined })
  setSchedule(value === 'daily' ? { kind: 'daily', weekday: undefined, time, starts_at: undefined } : { kind: 'weekly', weekday: Number(value), time, starts_at: undefined })
}

// "Patients who…": the conditions (utils/audienceRules.ts). A rule from
// before them shows its filters converted, and the first edit writes the
// conditions in their place -- from then on `rules` is who it reaches and
// `filters` stays empty (segmentConditions reads one or the other).
const conditions = computed(() => segmentConditions(segment.value))
function setConditions(rules: AudienceRules) {
  setSegment({ rules, filters: {} })
}
// Archived patients never receive a send (the count and the enrolment leave
// them out before any condition), so "Estado" would only ever empty it.
const HIDDEN_FIELDS = ['status']

// Who it goes to. The mode is shown before anything is chosen in it, so it is
// held here and read back from the segment when it has something in it.
// Everyone is chosen, never assumed: an audience left empty still stops the
// switch-on (findProblems). What it held before is kept while the panel is
// open, so looking at the number for everyone does not cost the conditions.
type WhoMode = 'filters' | 'saved' | 'patients'
const choice = ref<WhoMode | null>(null)
const everyone = computed(() => segment.value.everyone === true)
const who = computed<WhoMode>(() => (segment.value.audience ? 'saved' : segment.value.patient_ids?.length ? 'patients' : (choice.value ?? 'filters')))
let narrowed: Record<string, any> | null = null
function setWho(mode: string) {
  if (mode === 'everyone') {
    if (everyone.value) return
    const { filters, rules, audience, exclude, patient_ids } = segment.value
    narrowed = { filters, rules, audience, exclude, patient_ids }
    return setSegment({ everyone: true, filters: {}, rules: null, audience: null, exclude: [], patient_ids: [] })
  }
  const kept = everyone.value ? { ...(narrowed ?? {}), everyone: false } : {}
  choice.value = mode as WhoMode
  // Each mode clears the others, so what the send names is exactly what is on screen.
  if (mode === 'filters') setSegment({ ...kept, audience: null, exclude: [], patient_ids: [] })
  if (mode === 'saved') setSegment({ ...kept, patient_ids: [] })
  if (mode === 'patients') setSegment({ ...kept, audience: null, exclude: [], filters: {}, rules: null })
}
// A send opened with people already chosen (from the Patients page) stays in
// that mode when the last of them is taken off, rather than turning into
// conditions with none in it.
watch(
  () => segment.value.patient_ids?.length ?? 0,
  (n) => {
    if (n > 0) choice.value = 'patients'
  },
  { immediate: true },
)
function setExclude(i: number, ref: AudienceRef | null) {
  const next = [...(segment.value.exclude ?? [])]
  if (ref) next[i] = ref
  else next.splice(i, 1)
  setSegment({ exclude: next.filter(Boolean) })
}

// "Only those who have not been through here yet" is once_ever; "may come
// back after N days" lets them in again once their last run is that old.
const reentry = computed(() => (segment.value.reentry_days ? 'after' : 'once'))
function setReentry(kind: 'once' | 'after') {
  setSegment({ reentry_days: kind === 'once' ? null : segment.value.reentry_days || 90 })
  b.updateRule({ entry_mode: kind === 'once' ? 'once_ever' : 'one_at_a_time' })
}

// The count is the page's (composables/useSegmentPreview.ts), so the entry
// node and the header say the same number. Nobody chosen yet in "Specific
// patients" is nobody, not "no filters" (everyone).
const shared = useSharedSegmentPreview()
const preview = computed(() => shared?.preview.value ?? null)
const previewing = computed(() => shared?.previewing.value ?? false)
watch(
  () => !everyone.value && who.value === 'patients' && !segment.value.patient_ids?.length,
  (none) => {
    if (shared) shared.nobodyChosen.value = none
  },
  { immediate: true },
)

// For everyone, who the message gets to on the channels this automation
// sends by; without a message step yet, who enters.
const byEmail = computed(() => b.draft.value.steps.some((s) => s.action_type === 'email'))
const byWhatsApp = computed(() => b.draft.value.steps.some((s) => s.action_type === 'whatsapp_template'))
const reached = computed(() => {
  const p = preview.value
  if (!p || !everyone.value) return null
  if (byEmail.value && byWhatsApp.value) return p.reach.any
  return byEmail.value ? p.reach.email : byWhatsApp.value ? p.reach.whatsapp : p.count
})
const patients = (n: number) => (n === 1 ? t('1 patient', '1 paciente') : t(`${n} patients`, `${n} pacientes`))
const reachText = computed(() => {
  const p = preview.value
  if (!p || reached.value === null) return ''
  if (byEmail.value && byWhatsApp.value) return t(`${p.reach.email} by email · ${p.reach.whatsapp} by WhatsApp`, `${p.reach.email} por email · ${p.reach.whatsapp} por WhatsApp`)
  return patients(reached.value)
})
const notReached = computed(() => (preview.value && reached.value !== null ? preview.value.count - reached.value : 0))

// The dialogs (components/automations/AudienceTools.vue): every patient, the
// export, save as a segment and "use a saved segment".
const tools = ref<{ open: (tool: 'table' | 'export' | 'save' | 'load') => void } | null>(null)
// A patch from them: the mode on screen follows what it names -- the segment
// itself ("use it as it is"), or its conditions copied.
function applyAudience(patch: Record<string, any>) {
  if (patch.audience) choice.value = 'saved'
  else if (patch.filters || patch.rules) choice.value = 'filters'
  setSegment({ ...patch, everyone: false })
}
</script>

<template>
  <div class="flex flex-col gap-5">
    <div class="flex flex-col gap-1" data-test="segment-count">
      <div class="flex items-baseline gap-2.5">
        <strong class="tabular-nums text-[24px] font-semibold leading-none text-ink-900">{{ previewing && !preview ? '…' : (preview?.count ?? '—') }}</strong>
        <span class="flex min-w-0 flex-1 items-center gap-1 text-[14.5px] text-ink-muted">
          {{ preview?.count === 1 ? t('patient matches today', 'paciente lo cumple hoy') : t('patients match today', 'pacientes lo cumplen hoy') }}
          <UiInfoTip :text="t('Minors and patients marked &quot;do not contact&quot; never enter.', 'Menores y pacientes con «no contactar» nunca entran.')" />
        </span>
        <UiBtn variant="link" tone="ink" data-test="segment-see-list" :disabled="!preview" @click="tools?.open('table')">{{ t('See patients', 'Ver pacientes') }}</UiBtn>
      </div>
      <p v-if="preview?.chosen && preview.chosen > preview.count" :class="HINT" data-test="segment-count-left-out">
        {{ t(`${preview.chosen - preview.count} of the ${preview.chosen} chosen cannot receive it: no consent for this kind of message, archived, a minor or not to be contacted.`, `${preview.chosen - preview.count} de los ${preview.chosen} elegidos no pueden recibirlo: sin consentimiento para este tipo de mensaje, archivados, menores o «no contactar».`) }}
      </p>
      <p v-if="preview && preview.alreadyIn > 0" :class="HINT">{{ t(`${preview.alreadyIn} of them have already been through, so they will not enter again.`, `${preview.alreadyIn} ya han pasado por aquí, así que no volverán a entrar.`) }}</p>
    </div>
    <AutomationsAudienceTools ref="tools" bare :segment="segment" :is-marketing="rule.is_marketing" :count="preview?.count ?? null" :channels="flowChannels(b.draft.value.steps)" @update="applyAudience" />

    <div class="flex flex-col gap-2">
      <!-- ui-primitives-ok: the title of the list, which is also the choice of what the list is -->
      <select
        class="-my-1 h-8 max-w-full cursor-pointer self-start rounded-ctlSm border-0 bg-transparent p-0 text-[13px] text-ink-muted [field-sizing:content] hover:text-ink-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-ink-900 touch:h-11"
        :value="everyone ? 'everyone' : who"
        :aria-label="t('Who', 'Quiénes')"
        data-test="segment-who"
        @change="setWho(($event.target as HTMLSelectElement).value)"
      >
        <option value="filters">{{ t('Meet all of these', 'Cumplen todo esto') }}</option>
        <option value="everyone">{{ t('Everyone', 'Todos') }}</option>
        <option value="saved">{{ t('A list or segment', 'Una lista o un segmento') }}</option>
        <option value="patients">{{ t('Specific patients', 'Pacientes concretos') }}</option>
      </select>

      <template v-if="everyone">
        <p class="text-[14.5px] text-ink-900">
          {{ rule.is_marketing ? t('Every active patient who accepts commercial messages.', 'Todos los pacientes activos que aceptan mensajes comerciales.') : t('Every active patient.', 'Todos los pacientes activos.') }}
        </p>
        <p v-if="reachText" :class="HINT">{{ t('It reaches', 'Llega a') }} <span data-test="segment-everyone-count">{{ reachText }}</span>.</p>
        <p v-if="notReached > 0" :class="HINT" data-test="segment-not-reached">
          {{ t(`${notReached} of them will not get the message: no contact details for it, or they did not accept marketing that way.`, `A ${notReached} no les llegará el mensaje: no tienen ese dato de contacto o no aceptan publicidad por ahí.`) }}
        </p>
      </template>
      <AutomationsPatientPicker v-else-if="who === 'patients'" :model-value="segment.patient_ids ?? []" @update:model-value="setSegment({ patient_ids: $event })" />
      <div v-else-if="who === 'saved'" class="flex flex-col gap-4">
        <AutomationsAudiencePicker :model-value="segment.audience ?? null" test-id="segment-audience" @update:model-value="setSegment({ audience: $event })" />
        <div :class="LABEL">
          {{ t('Never to whoever is in', 'Nunca a quienes estén en') }}
          <AutomationsAudiencePicker
            v-for="(ex, i) in [...(segment.exclude ?? []), null]"
            :key="ex ? `${ex.kind}:${ex.id}` : `new-${(segment.exclude ?? []).length}`"
            :model-value="ex"
            :placeholder="ex ? undefined : t('Nobody left out', 'Sin excluir a nadie')"
            :test-id="`segment-exclude-${i}`"
            @update:model-value="setExclude(i, $event)"
          />
        </div>
      </div>
      <!-- A filter with no condition yet (none a group can be given today) keeps the old editor rather than being dropped. -->
      <AutomationsFilterEditor
        v-else-if="conditions.unconverted.length"
        :model-value="segment.filters ?? {}"
        mode="segment"
        :appointment-context="false"
        test-prefix="segment-filter"
        @update:model-value="setSegment({ filters: $event })"
      />
      <AutomationsConditionEditor
        v-else
        untitled
        sentences
        :model-value="conditions.rules"
        :counts="preview?.cumulativeRules ?? null"
        :hidden-fields="HIDDEN_FIELDS"
        test-prefix="cond"
        @update:model-value="setConditions"
      >
        <template #beside-add>
          <UiBtn variant="link" tone="muted" data-test="segment-load" class="touch:min-h-11" @click="tools?.open('load')">{{ t('Use a saved segment', 'Usar un segmento guardado') }}</UiBtn>
        </template>
      </AutomationsConditionEditor>
    </div>

    <div class="flex flex-col gap-2">
      <span :class="SECTION">{{ t('Checked', 'Se revisa') }}</span>
      <div class="flex gap-2">
        <UiSelect class="min-w-0 flex-1" :model-value="day" :aria-label="t('How often', 'Con qué frecuencia')" data-test="segment-day" @update:model-value="setDay(String($event))">
          <option value="once">{{ t('Only once', 'Una sola vez') }}</option>
          <option value="daily">{{ t('Every day', 'Cada día') }}</option>
          <option v-for="d in 7" :key="d" :value="String(d)">{{ t(`Every ${weekdayName(t, d)}`, `Cada ${weekdayName(t, d)}`) }}</option>
        </UiSelect>
        <UiSelect v-if="recurring" class="w-[140px]" :model-value="segment.schedule?.time ?? '10:00'" :aria-label="t('At', 'A las')" data-test="segment-time" @update:model-value="setSchedule({ time: String($event) })">
          <option v-for="tm in TIMES" :key="tm" :value="tm">{{ t(`at ${clockLabel(tm)}`, `a las ${clockLabel(tm)}`) }}</option>
        </UiSelect>
      </div>
      <p v-if="recurring" :class="HINT">{{ t('Whoever starts to match enters. Whoever already did when it is switched on, too.', 'Entra quien empiece a cumplirlo. Quien ya lo cumplía al activarla, también.') }}</p>
      <AutomationsOnceSchedule v-else />
    </div>

    <AutomationsServiceSwitch />

    <AutomationsMoreOptions
      test-id="segment-more"
      :open="!!segment.daily_limit || reentry === 'after'"
      :summary="recurring ? t('At most per day · receive it again · save as segment', 'Máximo al día · volver a recibirlo · guardar como segmento') : t('At most per day · save as segment', 'Máximo al día · guardar como segmento')"
    >
      <label :class="LABEL">
        <span class="flex items-center gap-1">
          {{ t('At most, per day', 'Como mucho, al día') }}
          <UiInfoTip :text="t('Patients who enter each day, the most recently seen first; the rest wait for the next day. Keeps a long list from going out in one morning and the Inbox answerable.', 'Pacientes que entran cada día, primero los vistos más recientemente; el resto espera al día siguiente. Evita que una lista larga salga en una mañana y que la Bandeja se desborde.')" />
        </span>
        <AutomationsDraftInput
          type="number"
          min="1"
          class="w-[140px]"
          :model-value="segment.daily_limit ?? ''"
          :placeholder="t('no limit', 'sin límite')"
          data-test="segment-daily-limit"
          @update:model-value="setSegment({ daily_limit: Number($event) >= 1 ? Math.round(Number($event)) : null })"
        />
      </label>
      <div v-if="recurring" class="flex flex-col gap-3" role="radiogroup" :aria-label="t('Can they receive it more than once?', '¿Puede recibirlo más de una vez?')">
        <span :class="SECTION">{{ t('Can they receive it more than once?', '¿Puede recibirlo más de una vez?') }}</span>
        <label :class="CHECK_ROW">
          <input type="radio" name="reentry" :class="CHECK" :checked="reentry === 'once'" data-test="segment-reentry-once" @change="setReentry('once')" />
          {{ t('Only once, ever', 'Solo una vez en la vida') }}
        </label>
        <label :class="[CHECK_ROW, 'flex-wrap !items-center']">
          <input type="radio" name="reentry" :class="[CHECK, '!mt-0']" :checked="reentry === 'after'" data-test="segment-reentry-after" @change="setReentry('after')" />
          {{ t('Again, but not before', 'Otra vez, pero no antes de') }}
          <AutomationsDraftInput
            type="number"
            min="1"
            class="w-20"
            :model-value="segment.reentry_days ?? 90"
            :aria-label="t('days', 'días')"
            :disabled="reentry !== 'after'"
            @update:model-value="setSegment({ reentry_days: Math.max(1, Math.round(Number($event) || 90)) })"
          />
          {{ t('days', 'días') }}
        </label>
      </div>
      <UiBtn v-if="!everyone && who === 'filters'" variant="link" tone="ink" class="self-start" data-test="audience-save" @click="tools?.open('save')">{{ t('Save these conditions as a segment', 'Guardar estas condiciones como segmento') }}</UiBtn>
    </AutomationsMoreOptions>
  </div>
</template>
