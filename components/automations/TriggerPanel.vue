<script setup lang="ts">
import { ENTRY_MODES, say, type FilterKey } from '~/utils/automationCatalog'
import { TRIGGER_SUBJECTS, defaultAtom, momentDef, momentsOf, type TimingUnit, type TriggerAtom, type TriggerSubject, type TriggerTiming } from '~/utils/automationTrigger'
import { atomSentence, timingText } from '~/utils/automationTriggerText'
import { CHECK, CHECK_ROW, DIVIDER, HINT, LINE, SECTION } from '~/utils/automationUi'
import { emptyAudienceRules, rulesAreEmpty, sanitizeAudienceRules, type AudienceRules } from '~/utils/audienceRules'

// The trigger, in the panel beside the canvas (AutomationsInspector): what
// starts the automation -- a subject, a moment of it and, where it makes
// sense, a timing (utils/automationTrigger.ts) -- said in one line with
// "Cambiar" beside it; then who it takes, and whether it may write to whoever
// does not accept commercial messages. A group of patients has a panel of its
// own (trigger/Group.vue): it starts from people, not from something
// happening.

/** The selects that change what starts it: open while there is nothing saved yet, or asked for. */
const changing = defineModel<boolean>('changing', { default: false })
const b = useBuilder()
const t = useT()

const rule = computed(() => b.draft.value.rule)
const atom = computed(() => rule.value.trigger)
const def = computed(() => momentDef(atom.value.subject, atom.value.moment))
const key = computed(() => `${atom.value.subject}.${atom.value.moment}`)
const isSegment = computed(() => atom.value.subject === 'group')

/** A birthday message starts out at nine; one from before the hour could be chosen keeps going in the morning. */
function fresh(subject: TriggerSubject, moment: string): TriggerAtom {
  const a = defaultAtom(subject, moment)
  return moment === 'birthday' && a.timing ? { ...a, timing: { ...a.timing, at: '09:00' } } : a
}
function chooseSubject(subject: string) {
  if (subject === 'group') return b.setTrigger(defaultAtom('group', 'scheduled'))
  const first = momentsOf(subject)[0]
  if (first) b.setTrigger(fresh(subject as TriggerSubject, first.moment))
}
function chooseMoment(moment: string) {
  b.setTrigger(fresh(atom.value.subject, moment))
}
function setAtom(patch: Partial<TriggerAtom>) {
  b.setTrigger({ ...atom.value, ...patch })
}
/** The moment's own setting; an empty choice is no key at all. */
function setOptions(patch: Record<string, unknown>) {
  const next: Record<string, unknown> = { ...atom.value.options, ...patch }
  for (const k of Object.keys(next)) if (next[k] === undefined || next[k] === '') delete next[k]
  setAtom({ options: next })
}
function setSendTo(referrer: boolean) {
  const { send_to: _, ...rest } = atom.value
  b.setTrigger(referrer ? { ...rest, send_to: 'referrer' } : rest)
}

// ---- timing
const units = computed<TimingUnit[]>(() => (def.value?.kind === 'event' ? ['minutes', 'hours', 'days'] : (def.value?.units ?? ['days'])))
const directions = computed(() => (def.value?.kind === 'event' ? ['after'] : (def.value?.directions ?? ['after'])))
const unitLabel = (u: TimingUnit) => (u === 'minutes' ? t('minutes', 'minutos') : u === 'hours' ? t('hours', 'horas') : t('days', 'días'))
function setTimed(on: boolean) {
  if (!on) return setAtom({ timing: null })
  setAtom({ timing: def.value?.kind === 'event' ? { amount: 2, unit: 'hours', direction: 'after' } : { amount: 7, unit: 'days', direction: 'after' } })
}
function setTiming(patch: Partial<TriggerTiming>) {
  const next: TriggerTiming = { ...(atom.value.timing ?? { amount: 1, unit: units.value[0] ?? 'days', direction: 'after' }), ...patch }
  if (next.unit !== 'days' || !next.at) delete next.at
  setAtom({ timing: next })
}
const timingHint = computed(() => {
  if (!atom.value.timing || !def.value) return ''
  if (def.value.kind === 'event') return t('. The conditions are asked again when the wait ends.', '. Las condiciones se vuelven a comprobar al acabar la espera.')
  if (key.value === 'appointment.start' && atom.value.timing.at) return t(', clinic time.', ', hora de la clínica.')
  return ''
})
const lockedLead = computed(() => b.isLead.value && !b.hasGrowth.value)

function setFilters(filters: Record<string, any>) {
  b.updateRule({ filters })
}

// Who the patient must be: conditions kept as filters.rules, asked for the
// one patient by the same evaluator a group send counts with
// (ruleFiltersMatch). The old filters that say only who the patient is are
// added here now rather than as filters; a rule that already has one keeps it.
const PATIENT_CONDITION_FILTERS: FilterKey[] = ['tag_contains', 'balance', 'membership', 'audience', 'patient_types', 'age', 'contact', 'marketing_consent', 'care_plan_state', 'care_plan_overdue', 'bono_active']
const HIDDEN_FIELDS = ['status']
const eventRules = computed<AudienceRules>(() => sanitizeAudienceRules(rule.value.filters?.rules) ?? emptyAudienceRules())
function setEventRules(rules: AudienceRules) {
  const { rules: _old, ...rest } = rule.value.filters ?? {}
  setFilters(rulesAreEmpty(rules) ? rest : { ...rest, rules })
}
// What the event itself must be (this visit's type, its practitioner, the
// reminder left unanswered…) is added from the same list, above the rest.
const eventFilters = ref<{ offered: { key: FilterKey; label: readonly [string, string] }[]; used: readonly unknown[]; add: (key: string) => void } | null>(null)
const extraGroups = computed(() => [
  {
    label: def.value?.appointmentContext ? t('About the appointment', 'De la cita') : t('About what happened', 'De lo que ha pasado'),
    options: (eventFilters.value?.offered ?? []).map((f) => ({ value: `filter:${f.key}`, label: say(t, f.label) })),
  },
])
const hasEventFilter = computed(() => (eventFilters.value?.used.length ?? 0) > 0)
const pickExtra = (value: string) => eventFilters.value?.add(value.replace(/^filter:/, ''))
const emptyHint = computed(() =>
  key.value === 'appointment.completed'
    ? t('No conditions: everyone with a completed appointment enters.', 'Sin condiciones: entra todo el que tenga una cita completada.')
    : t('No conditions: everyone it happens to enters.', 'Sin condiciones: entra todo a quien le pase.'),
)
const more = computed(() => {
  const referrer = key.value === 'appointment.completed'
  return referrer ? t('If they are already inside · send it to whoever referred them', 'Si ya está dentro · enviarla a quien le refirió') : t('If they are already inside', 'Si ya está dentro')
})
</script>

<template>
  <div class="flex flex-col gap-5">
    <div v-if="lockedLead" class="flex flex-col gap-2 border-b border-line-divider pb-5" data-test="no-growth">
      <strong class="text-[14.5px] font-semibold text-ink-900">{{ t('Lead automations are part of Growth.', 'Las automatizaciones de leads son de Growth.') }}</strong>
      <span :class="HINT">{{ t('This automation is paused and kept exactly as it is. It works again as soon as Growth is on.', 'Esta automatización está pausada y guardada tal cual. Vuelve a funcionar al activar Growth.') }}</span>
      <UiBtn variant="primary" to="/growth" class="self-start">{{ t('See Growth', 'Ver Growth') }}</UiBtn>
    </div>

    <div v-if="!isSegment || changing" class="flex flex-col gap-2">
      <span :class="SECTION">{{ t('Starts', 'Empieza') }}</span>
      <div v-if="!changing" class="flex items-baseline justify-between gap-4">
        <span :class="LINE" data-test="trigger-summary">{{ atomSentence(t, atom, rule.filters) }}</span>
        <UiBtn variant="link" tone="ink" data-test="trigger-change" @click="changing = true">{{ t('Change', 'Cambiar') }}</UiBtn>
      </div>
      <template v-else>
        <div class="grid grid-cols-2 gap-2">
          <UiSelect class="w-full min-w-0" :model-value="atom.subject" :aria-label="t('When…', 'Cuando…')" data-test="trigger-subject" @update:model-value="chooseSubject(String($event))">
            <option v-for="s in TRIGGER_SUBJECTS" :key="s.subject" :value="s.subject" :disabled="s.growth && !b.hasGrowth.value && atom.subject !== s.subject">{{ say(t, s.label) }}{{ s.growth ? ' · Growth' : '' }}</option>
            <option value="group">{{ t('A group of patients', 'Un grupo de pacientes') }}</option>
          </UiSelect>
          <UiSelect v-if="!isSegment" class="w-full min-w-0" :model-value="atom.moment" :aria-label="t('What happens', 'Qué ocurre')" data-test="trigger-moment" @update:model-value="chooseMoment(String($event))">
            <option v-for="m in momentsOf(atom.subject)" :key="m.moment" :value="m.moment">{{ say(t, m.label) }}</option>
          </UiSelect>
        </div>
        <p v-if="def && !isSegment" :class="HINT">{{ say(t, def.hint) }}</p>

        <!-- When, relative to the moment -->
        <div v-if="def && !isSegment" class="flex flex-col gap-2" data-test="trigger-timing">
          <AutomationsInlineRadios
            v-if="def.kind !== 'date'"
            untitled
            :model-value="atom.timing ? 'later' : 'now'"
            :label="t('When it starts', 'Cuándo empieza')"
            :options="[
              { value: 'now', label: t('As it happens', 'En el momento'), test: 'trigger-timing-now' },
              { value: 'later', label: def.kind === 'event' ? t('Some time later', 'Un tiempo después') : t('Counting from its date', 'Contando desde su fecha'), test: 'trigger-timing-later' },
            ]"
            @update:model-value="setTimed($event === 'later')"
          />
          <div v-if="atom.timing" class="flex flex-wrap items-center gap-2 text-[14.5px] text-ink-900">
            <AutomationsDraftInput type="number" min="0" class="w-20" :model-value="atom.timing.amount" :aria-label="t('How long', 'Cuánto')" data-test="trigger-amount" @update:model-value="setTiming({ amount: Math.max(0, Math.round(Number($event) || 0)) })" />
            <UiSelect class="w-28 min-w-0" :model-value="atom.timing.unit" :aria-label="t('Unit', 'Unidad')" data-test="trigger-unit" @update:model-value="setTiming({ unit: String($event) as TimingUnit })">
              <option v-for="u in units" :key="u" :value="u">{{ unitLabel(u) }}</option>
            </UiSelect>
            <UiSelect v-if="directions.length > 1" class="w-28 min-w-0" :model-value="atom.timing.direction" :aria-label="t('Before or after', 'Antes o después')" data-test="trigger-direction" @update:model-value="setTiming({ direction: $event === 'before' ? 'before' : 'after' })">
              <option value="before">{{ t('before', 'antes') }}</option>
              <option value="after">{{ t('after', 'después') }}</option>
            </UiSelect>
            <span v-else>{{ t('after', 'después') }}</span>
          </div>
          <label v-if="atom.timing && def.allowsAt && atom.timing.unit === 'days' && key !== 'patient.birthday'" :class="[CHECK_ROW, 'flex-wrap !items-center']">
            <input type="checkbox" :class="[CHECK, '!mt-0']" :checked="!!atom.timing.at" data-test="trigger-at-on" @change="setTiming({ at: ($event.target as HTMLInputElement).checked ? '09:00' : null })" />
            {{ t('At a time of day', 'A una hora del día') }}
            <UiTimeInput v-if="atom.timing.at" step="300" class="w-28" :model-value="atom.timing.at" data-test="trigger-at" @update:model-value="setTiming({ at: $event || '09:00' })" />
          </label>
          <p v-if="atom.timing" :class="HINT" data-test="trigger-timing-text">{{ timingText(t, atom, rule.filters) }}{{ timingHint }}</p>
        </div>
      </template>
    </div>

    <AutomationsTriggerGroup v-if="isSegment" />
    <template v-else>
      <AutomationsTriggerMomentOptions :atom="atom" @options="setOptions" @at="setTiming({ at: $event })" />
      <p v-if="key === 'lead.stage_changed'" :class="HINT">{{ t('Each lead enters once. They leave when moved to "Patient" or "Lost".', 'Cada lead entra una vez. Sale al pasar a «Paciente» o «Perdido».') }}</p>

      <template v-if="!b.isLead.value">
        <div :class="DIVIDER" aria-hidden="true" />
        <AutomationsConditionEditor
          :model-value="eventRules"
          :hidden-fields="HIDDEN_FIELDS"
          :empty-hint="emptyHint"
          :extra-groups="extraGroups"
          :has-before="hasEventFilter"
          test-prefix="trigger-cond"
          @update:model-value="setEventRules"
          @pick-extra="pickExtra"
        >
          <template #before>
            <AutomationsFilterEditor
              ref="eventFilters"
              rows-only
              :model-value="rule.filters"
              mode="trigger"
              :appointment-context="def?.appointmentContext ?? false"
              :atom="atom"
              :hidden-keys="PATIENT_CONDITION_FILTERS"
              test-prefix="trigger-filter"
              @update:model-value="setFilters"
            />
          </template>
        </AutomationsConditionEditor>
        <div :class="DIVIDER" aria-hidden="true" />
        <AutomationsServiceSwitch />
        <AutomationsMoreOptions test-id="trigger-more" :summary="more" :open="atom.send_to === 'referrer'">
          <div class="flex flex-col gap-3" role="radiogroup" :aria-label="t('If they are already inside', 'Si ya está dentro')">
            <span :class="SECTION">{{ t('If they are already inside', 'Si ya está dentro') }}</span>
            <label v-for="m in ENTRY_MODES" :key="m.value" :class="CHECK_ROW">
              <input type="radio" name="entry" :class="CHECK" :checked="rule.entry_mode === m.value" :data-test="`entry-${m.value}`" @change="b.updateRule({ entry_mode: m.value })" />
              {{ say(t, m.label) }}
            </label>
          </div>
          <label v-if="key === 'appointment.completed'" :class="CHECK_ROW">
            <input type="checkbox" :class="CHECK" :checked="atom.send_to === 'referrer'" data-test="trigger-send-to-referrer" @change="setSendTo(($event.target as HTMLInputElement).checked)" />
            <span>
              {{ t('Send it to whoever referred them', 'Enviarla a quien le refirió') }}
              <span :class="['block', HINT]">{{ t('To thank a referrer once the person they sent has come in. The conditions still look at the referred patient.', 'Para dar las gracias a quien refirió cuando ha venido la persona que envió. Las condiciones siguen mirando al paciente referido.') }}</span>
            </span>
          </label>
        </AutomationsMoreOptions>
      </template>
    </template>
  </div>
</template>
