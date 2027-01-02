<script setup lang="ts">
import { momentDef } from '~/utils/automationTrigger'
import {
  BALANCE_OPTIONS,
  BRANCH_FIELDS,
  LEAD_CHANNEL_OPTIONS,
  LEAD_STAGE_OPTIONS,
  CONSENT_CHANNEL_OPTIONS,
  VALUELESS_OPS,
  conditionFieldDef,
  say,
  type ConditionFieldDef,
} from '~/utils/automationCatalog'
import { HINT, LABEL, LINE, WARN } from '~/utils/automationUi'
import { formsSentBefore, stepsBefore } from '~/utils/automationTree'
import type { DocField } from '~/utils/docFields'
import { emptyAudienceRules, sanitizeAudienceRules, type AudienceRules } from '~/utils/audienceRules'

// If / else: each person goes down "Yes" if they meet all (or any) of the
// conditions, "No" otherwise -- asked at the moment they reach the step, not
// when they entered. The questions are the engine's own fact list
// (utils/automationConditions.ts).

const props = defineProps<{ stepId: string }>()
const b = useBuilder()
const t = useT()
const config = computed(() => b.stepsById.value.get(props.stepId)!.config)
const set = (patch: Record<string, any>) => b.updateStepConfig(props.stepId, patch)

type Cond = { field: string; op: string; value?: unknown; doc_template_id?: string; doc_field_id?: string; answer_key?: string; since_start?: boolean }

// ---- answers on a form
// Blocks a person answers; headings and text blocks ask nothing, and a
// signature or a drawing is not something to compare.
const ANSWER_TYPES = ['scale', 'rating', 'choice', 'short_text', 'long_text', 'checkbox', 'date']
const sentForms = computed(() => formsSentBefore(b.draft.value.steps, props.stepId))
// The forms this automation sends before this step, which is what the
// question is nearly always about; every form when it sends none, so a
// branch can still be built before the WhatsApp step is.
const formOptions = computed(() => {
  const sent = b.docTemplates.value.filter((d) => sentForms.value.includes(d.id))
  return sent.length ? sent : b.docTemplates.value
})
const questionsOf = (templateId?: string) => (b.docTemplates.value.find((d) => d.id === templateId)?.fields ?? []).filter((f) => ANSWER_TYPES.includes(f.type))
const questionOf = (c: Cond): DocField | undefined => questionsOf(c.doc_template_id).find((f) => f.id === c.doc_field_id)
const isNumeric = (q?: DocField) => q?.type === 'scale' || q?.type === 'rating'
// An answer is only there once the form is back, and a branch is asked the
// moment a person reaches it.
const waitsForForm = computed(() =>
  stepsBefore(b.draft.value.steps, props.stepId).some((s) => s.action_type === 'wait_until' && s.config?.event === 'doc.completed'),
)
const asksAboutAnswers = computed(() => conditions.value.some((c) => c.field === 'doc_answer'))

function answerCondition(templateId: string | undefined, op = 'gte'): Cond {
  const questions = questionsOf(templateId)
  // A score is what a branch most often asks about.
  const q = questions.find((f) => isNumeric(f)) ?? questions[0]
  return { field: 'doc_answer', op: isNumeric(q) ? op : 'is', doc_template_id: templateId, doc_field_id: q?.id }
}
function setForm(i: number, templateId: string) {
  update(i, answerCondition(templateId))
}
function setQuestion(i: number, fieldId: string) {
  const c = conditions.value[i]!
  const q = questionsOf(c.doc_template_id).find((f) => f.id === fieldId)
  const op = isNumeric(q) ? (['gte', 'lte', 'is'].includes(c.op) ? c.op : 'gte') : ['is', 'contains'].includes(c.op) ? c.op : 'is'
  update(i, { field: 'doc_answer', op, doc_template_id: c.doc_template_id, doc_field_id: fieldId })
}
function answerOps(c: Cond) {
  const ops = conditionFieldDef('doc_answer')!.ops
  return isNumeric(questionOf(c)) ? ops.filter((o) => o.op !== 'contains') : ops.filter((o) => o.op === 'is' || o.op === 'contains')
}
// ---- answers on the lead form they came in through
// The questions leads have already answered, as {{answer_…}} keys. Free
// text: "at least 7" reads a leading number, and an answer that is not one
// ("in two weeks") goes down "No".
const leadQuestionOptions = computed(() => b.leadQuestions.value)
const leadNumberOp = (op: string) => op === 'gte' || op === 'lte'
function setLeadQuestion(i: number, key: string) {
  update(i, { ...conditions.value[i]!, answer_key: key })
}
function setLeadOp(i: number, op: string) {
  const c = conditions.value[i]!
  // A number compared as text, or the other way round, would never match.
  const value = leadNumberOp(op) !== leadNumberOp(c.op) ? undefined : c.value
  update(i, { ...c, op, value })
}

const conditions = computed<Cond[]>(() => (Array.isArray(config.value.conditions) ? config.value.conditions : []))
const fields = computed(() =>
  BRANCH_FIELDS.filter((f) => (f.subject === 'lead' ? b.isLead.value : f.subject === 'patient' ? !b.isLead.value : true)).filter(
    (f) => !f.appointment || (!!momentDef(b.draft.value.rule.trigger.subject, b.draft.value.rule.trigger.moment)?.appointmentContext && b.draft.value.rule.trigger.send_to !== 'referrer'),
  ),
)

function defaultFor(def: ConditionFieldDef): Cond {
  const op = def.ops[0]!.op
  if (def.value === 'doc_answer') return answerCondition(formOptions.value[0]?.id)
  if (def.value === 'doc_completed') return { field: def.field, op: 'is_true', doc_template_id: formOptions.value[0]?.id }
  if (def.value === 'lead_answer') return { field: def.field, op: 'gte', answer_key: leadQuestionOptions.value[0]?.key, value: 7 }
  if (def.value === 'balance') return { field: def.field, op: 'lt', value: 0 }
  if (def.value === 'patient_rules') return { field: def.field, op: 'is_true', value: emptyAudienceRules() }
  if (def.value === 'multi') return { field: def.field, op, value: [] }
  if (def.value === 'channel') return { field: def.field, op, value: 'whatsapp' }
  if (def.value === 'number') return { field: def.field, op, value: 1 }
  if (def.value === 'text') return { field: def.field, op, value: '' }
  return { field: def.field, op }
}
function update(i: number, next: Cond) {
  const list = [...conditions.value]
  list[i] = next
  set({ conditions: list })
}
function setField(i: number, field: string) {
  const def = conditionFieldDef(field)
  if (def) update(i, defaultFor(def))
}
function setOp(i: number, op: string) {
  const c = { ...conditions.value[i]!, op }
  if (VALUELESS_OPS.includes(op)) delete c.value
  update(i, c)
}
function add() {
  const def = fields.value[0]
  if (def) set({ conditions: [...conditions.value, defaultFor(def)] })
}
function remove(i: number) {
  set({ conditions: conditions.value.filter((_, j) => j !== i) })
}

function multiOptions(def: ConditionFieldDef) {
  if (def.options === 'appointment_types') return b.lookup.value.appointmentTypes.map((x) => ({ value: x.id, label: x.name }))
  if (def.options === 'practitioners') return b.lookup.value.practitioners.map((x) => ({ value: x.id, label: x.full_name }))
  if (def.options === 'patient_types') return (b.lookup.value.patientTypes ?? []).map((x) => ({ value: x.id, label: x.name }))
  if (def.options === 'lead_stages') return LEAD_STAGE_OPTIONS.map((x) => ({ value: x.value, label: say(t, x.label) }))
  if (def.options === 'lead_channels') return LEAD_CHANNEL_OPTIONS.map((x) => ({ value: x.value, label: say(t, x.label) }))
  return []
}
// "Cumple estas condiciones": the group-send editor, inside the row.
const rulesOf = (c: Cond): AudienceRules => sanitizeAudienceRules(c.value) ?? emptyAudienceRules()
function balanceValue(c: Cond) {
  return BALANCE_OPTIONS.find((o) => o.op === c.op && Number(c.value) === o.cents)?.value ?? 'owes'
}
function setBalance(i: number, value: string) {
  const o = BALANCE_OPTIONS.find((x) => x.value === value)!
  update(i, { field: 'balance_cents', op: o.op, value: o.cents })
}

// Google never says which patient left a review, so a question about it asks
// what the clinic knows instead. Said only where somebody is asking it.
const asksAboutReview = computed(() => /rese[ñn]a|review/i.test(String(config.value.title ?? '')))
</script>

<template>
  <div class="flex flex-col gap-6">
    <label :class="LABEL">
      {{ t('Question, as shown in the flow', 'Pregunta, tal como se ve en el flujo') }}
      <UiInput class="w-full min-w-0" :model-value="config.title ?? ''" :placeholder="t('Has a future appointment?', '¿Tiene una cita futura?')" data-test="branch-title" @update:model-value="set({ title: String($event) })" />
    </label>

    <div class="flex flex-col gap-1.5">
      <div class="flex flex-wrap items-center gap-x-2.5 gap-y-1" :class="LINE">
        {{ t('Goes by Yes if they meet', 'Va por Sí si cumple') }}
        <UiSelect class="w-auto" :model-value="config.match === 'any' ? 'any' : 'all'" :aria-label="t('How many of the conditions', 'Cuántas condiciones')" data-test="branch-match" @update:model-value="set({ match: String($event) })">
          <option value="all">{{ t('all', 'todas') }}</option>
          <option value="any">{{ t('any', 'alguna') }}</option>
        </UiSelect>
        {{ config.match === 'any' ? t('of these.', 'de estas.') : t('the conditions.', 'las condiciones.') }}
      </div>
      <p :class="HINT">{{ t('If not, they go by No.', 'Si no, va por No.') }}</p>
    </div>

    <div class="flex flex-col gap-3">
      <div v-for="(c, i) in conditions" :key="i" class="flex items-start gap-1" :data-test="`condition-${i}`">
        <div class="flex min-w-0 flex-1 flex-wrap gap-2">
          <UiSelect class="min-w-[180px] flex-1" :model-value="c.field" :aria-label="t('Question', 'Pregunta')" data-test="condition-field" @update:model-value="setField(i, String($event))">
            <option v-for="f in fields" :key="f.field" :value="f.field">{{ say(t, f.label) }}</option>
          </UiSelect>
          <template v-if="c.field === 'doc_answer'">
            <UiSelect class="w-full min-w-0" :model-value="c.doc_template_id ?? ''" :aria-label="t('Form', 'Formulario')" data-test="condition-doc" @update:model-value="setForm(i, String($event))">
              <option value="" disabled>{{ t('Choose a form…', 'Elige un formulario…') }}</option>
              <option v-for="d in formOptions" :key="d.id" :value="d.id">{{ d.title }}</option>
            </UiSelect>
            <UiSelect class="w-full min-w-0" :model-value="c.doc_field_id ?? ''" :aria-label="t('Question on the form', 'Pregunta del formulario')" data-test="condition-doc-field" @update:model-value="setQuestion(i, String($event))">
              <option value="" disabled>{{ t('Choose a question…', 'Elige una pregunta…') }}</option>
              <option v-for="q in questionsOf(c.doc_template_id)" :key="q.id" :value="q.id">{{ q.label }}</option>
            </UiSelect>
            <div class="contents">
              <UiSelect class="w-auto min-w-0 flex-auto" :model-value="c.op" :aria-label="t('Comparison', 'Comparación')" data-test="condition-op" @update:model-value="update(i, { ...c, op: String($event) })">
                <option v-for="o in answerOps(c)" :key="o.op" :value="o.op">{{ say(t, o.label) }}</option>
              </UiSelect>
              <AutomationsDraftInput
                v-if="isNumeric(questionOf(c))"
                type="number"
                :min="questionOf(c)!.type === 'rating' ? 1 : 0"
                :max="questionOf(c)!.type === 'rating' ? 5 : 10"
                class="w-20"
                :model-value="c.value as number"
                data-test="condition-value"
                @update:model-value="update(i, { ...c, value: $event === '' ? undefined : Number($event) })"
              />
              <UiSelect
                v-else-if="questionOf(c)?.type === 'choice' && questionOf(c)!.options?.length"
                class="min-w-[120px] flex-1"
                :model-value="(c.value as string) ?? ''"
                data-test="condition-value"
                @update:model-value="update(i, { ...c, value: String($event) })"
              >
                <option value="" disabled>{{ t('Choose…', 'Elige…') }}</option>
                <option v-for="o in questionOf(c)!.options" :key="o" :value="o">{{ o }}</option>
              </UiSelect>
              <UiInput v-else class="min-w-[120px] flex-1" :model-value="(c.value as string) ?? ''" data-test="condition-value" @update:model-value="update(i, { ...c, value: String($event) })" />
            </div>
            <p v-if="questionOf(c)?.type === 'scale'" :class="[HINT, 'basis-full']">{{ t('The scale goes from 0 to 10.', 'La escala va de 0 a 10.') }}</p>
            <p v-else-if="questionOf(c)?.type === 'rating'" :class="[HINT, 'basis-full']">{{ t('Stars, from 1 to 5.', 'Estrellas, de 1 a 5.') }}</p>
          </template>
          <template v-else-if="c.field === 'doc_completed'">
            <div class="contents">
              <UiSelect class="w-auto min-w-0 flex-auto" :model-value="c.op" :aria-label="t('Comparison', 'Comparación')" data-test="condition-op" @update:model-value="update(i, { ...c, op: String($event) })">
                <option v-for="o in conditionFieldDef('doc_completed')!.ops" :key="o.op" :value="o.op">{{ say(t, o.label) }}</option>
              </UiSelect>
              <UiSelect class="min-w-[120px] flex-1" :model-value="c.doc_template_id ?? ''" :aria-label="t('Form', 'Formulario')" data-test="condition-doc" @update:model-value="update(i, { ...c, doc_template_id: String($event) })">
                <option value="" disabled>{{ t('Choose a form…', 'Elige un formulario…') }}</option>
                <option v-for="d in formOptions" :key="d.id" :value="d.id">{{ d.title }}</option>
              </UiSelect>
            </div>
            <UiSelect
              class="w-full min-w-0"
              :model-value="c.since_start ? 'since_start' : 'ever'"
              :aria-label="t('When it was filled in', 'Cuándo lo rellenó')"
              data-test="condition-doc-since"
              @update:model-value="update(i, { ...c, since_start: $event === 'since_start' ? true : undefined })"
            >
              <option value="ever">{{ t('At any time', 'En cualquier momento') }}</option>
              <option value="since_start">{{ t('Since this automation started', 'Desde que empezó esta automatización') }}</option>
            </UiSelect>
            <p :class="[HINT, 'basis-full']">
              {{
                c.since_start
                  ? t('For a form you ask for again and again, like a progress review. One filled in before does not count.', 'Para un formulario que se repite, como una revisión. Uno rellenado antes no cuenta.')
                  : t('If they have filled it in once, it counts, even for an earlier visit.', 'Si lo ha rellenado una vez, cuenta, aunque fuera para una cita anterior.')
              }}
            </p>
          </template>
          <template v-else-if="c.field === 'lead_answer'">
            <UiSelect class="w-full min-w-0" :model-value="c.answer_key ?? ''" :aria-label="t('Question on the lead form', 'Pregunta del formulario')" data-test="condition-lead-question" @update:model-value="setLeadQuestion(i, String($event))">
              <option value="" disabled>{{ t('Choose a question…', 'Elige una pregunta…') }}</option>
              <option v-for="q in leadQuestionOptions" :key="q.key" :value="q.key">{{ q.question }}</option>
            </UiSelect>
            <div class="contents">
              <UiSelect class="w-auto min-w-0 flex-auto" :model-value="c.op" :aria-label="t('Comparison', 'Comparación')" data-test="condition-op" @update:model-value="setLeadOp(i, String($event))">
                <option v-for="o in conditionFieldDef('lead_answer')!.ops" :key="o.op" :value="o.op">{{ say(t, o.label) }}</option>
              </UiSelect>
              <AutomationsDraftInput
                v-if="leadNumberOp(c.op)"
                type="number"
                class="w-20"
                :model-value="c.value as number"
                data-test="condition-value"
                @update:model-value="update(i, { ...c, value: $event === '' ? undefined : Number($event) })"
              />
              <UiInput v-else class="min-w-[120px] flex-1" :model-value="(c.value as string) ?? ''" data-test="condition-value" @update:model-value="update(i, { ...c, value: String($event) })" />
            </div>
            <p v-if="!leadQuestionOptions.length" :class="[HINT, 'basis-full']">{{ t('The questions appear once a lead has come in through a form.', 'Las preguntas aparecen cuando ha entrado algún lead por un formulario.') }}</p>
            <p v-else-if="leadNumberOp(c.op)" :class="[HINT, 'basis-full']">{{ t('Answers are free text: one that does not start with a number goes down "No".', 'Las respuestas son texto libre: si no empieza por un número, va por «No».') }}</p>
          </template>
          <template v-else-if="c.field === 'patient_rules'">
            <UiSelect class="w-auto min-w-0" :model-value="c.op" :aria-label="t('Comparison', 'Comparación')" data-test="condition-op" @update:model-value="update(i, { ...c, op: String($event) })">
              <option value="is_true">{{ t('Meets them', 'Las cumple') }}</option>
              <option value="is_false">{{ t('Does not meet them', 'No las cumple') }}</option>
            </UiSelect>
            <AutomationsConditionEditor
              :model-value="rulesOf(c)"
              :hidden-fields="['status']"
              :empty-hint="t('No conditions yet: anyone meets them.', 'Sin condiciones todavía: cualquiera las cumple.')"
              class="basis-full"
              :test-prefix="`branch-cond-${i}`"
              @update:model-value="update(i, { ...c, value: $event })"
            />
          </template>
          <template v-else-if="conditionFieldDef(c.field)">
            <UiSelect v-if="conditionFieldDef(c.field)!.value === 'balance'" class="min-w-[130px] flex-1" :model-value="balanceValue(c)" @update:model-value="setBalance(i, String($event))">
              <option v-for="o in BALANCE_OPTIONS" :key="o.value" :value="o.value">{{ say(t, o.label) }}</option>
            </UiSelect>
            <div v-else class="contents">
              <UiSelect class="w-auto min-w-0 flex-auto" :model-value="c.op" :aria-label="t('Comparison', 'Comparación')" data-test="condition-op" @update:model-value="setOp(i, String($event))">
                <option v-for="o in conditionFieldDef(c.field)!.ops" :key="o.op" :value="o.op">{{ say(t, o.label) }}</option>
              </UiSelect>
              <template v-if="!VALUELESS_OPS.includes(c.op)">
                <AutomationsMultiPick
                  v-if="conditionFieldDef(c.field)!.value === 'multi'"
                  class="min-w-[120px] flex-1"
                  :model-value="Array.isArray(c.value) ? (c.value as string[]) : []"
                  :options="multiOptions(conditionFieldDef(c.field)!)"
                  :placeholder="t('Choose…', 'Elige…')"
                  @update:model-value="update(i, { ...c, value: $event })"
                />
                <UiSelect v-else-if="conditionFieldDef(c.field)!.value === 'channel'" class="min-w-[120px] flex-1" :model-value="c.value as string" @update:model-value="update(i, { ...c, value: String($event) })">
                  <option v-for="o in CONSENT_CHANNEL_OPTIONS" :key="o.value" :value="o.value">{{ say(t, o.label) }}</option>
                </UiSelect>
                <AutomationsDraftInput
                  v-else-if="conditionFieldDef(c.field)!.value === 'number'"
                  type="number"
                  min="0"
                  class="w-20"
                  :model-value="c.value as number"
                  @update:model-value="update(i, { ...c, value: Number($event) })"
                />
                <UiInput v-else class="min-w-[120px] flex-1" :model-value="(c.value as string) ?? ''" data-test="condition-value" @update:model-value="update(i, { ...c, value: String($event) })" />
              </template>
            </div>
          </template>
        </div>
        <UiIconBtn icon="close" size="md" tone="danger" :label="t('Remove condition', 'Quitar condición')" @click="remove(i)" />
      </div>
      <UiBtn variant="link" tone="ink" inline class="self-start no-underline touch:min-h-11" data-test="condition-add" @click="add">+ {{ t('Add condition', 'Añadir condición') }}</UiBtn>
    </div>

    <p v-if="asksAboutAnswers && !waitsForForm" :class="WARN" data-test="branch-needs-wait">
      {{ t('Answers only exist once the form is completed. Put a "Wait until they complete the form" step before this one, or everyone who has not answered yet goes down "No".', 'Las respuestas solo existen cuando el formulario se ha completado. Pon antes un paso «Esperar hasta que complete el formulario», o todo el que aún no haya respondido irá por «No».') }}
    </p>
    <p v-if="asksAboutReview" :class="HINT" data-test="branch-review-note">{{ t('Google does not say who left each review, so this looks at what the clinic knows: the tag reception adds, or whether they answered the request.', 'Google no dice quién dejó cada reseña, así que se mira lo que sabe la clínica: la etiqueta que pone recepción o si ya contestó a la petición.') }}</p>
    <p class="flex items-start gap-2" :class="HINT">
      <svg class="mt-0.5 h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
      {{ t('Checked when the person reaches this step, not when they entered.', 'Se comprueba cuando la persona llega a este paso, no cuando entró.') }}
    </p>
  </div>
</template>
