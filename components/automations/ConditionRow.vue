<script setup lang="ts">
import { AUDIENCE_FIELDS, FIELD_GROUPS, audienceFieldDef, defaultConditionValue, newCondition, type AudienceCondition, type FieldDef } from '~/utils/audienceRules'
import { say } from '~/utils/automationCatalog'
import { asAudienceRefs, type AudienceRef } from '~/utils/automationAudience'
import { HINT } from '~/utils/automationUi'

// One condition of a group send: field, how, value -- "Última visita · hace
// más de · 90 días". The field picker is grouped as the catalog groups it
// (utils/audienceRules.ts), and the value control follows from what the
// operator asks for, so every row reads as one sentence.

const props = defineProps<{
  modelValue: AudienceCondition
  /** How many are left after this row, when the editor knows ("quedan N"). */
  count?: number | null
  /** Fields not offered here. */
  hiddenFields?: string[]
  testId: string
}>()
const emit = defineEmits<{ 'update:modelValue': [value: AudienceCondition]; remove: [] }>()
const t = useT()
const b = useBuilder()

const def = computed<FieldDef | undefined>(() => audienceFieldDef(props.modelValue.field))
const op = computed(() => def.value?.ops.find((o) => o.op === props.modelValue.op) ?? def.value?.ops[0])
const groups = computed(() =>
  FIELD_GROUPS.map((g) => ({ ...g, fields: AUDIENCE_FIELDS.filter((f) => f.group === g.key && (f.field === props.modelValue.field || !props.hiddenFields?.includes(f.field))) })).filter((g) => g.fields.length),
)

function set(patch: Partial<AudienceCondition>) {
  const next: AudienceCondition = { ...props.modelValue, ...patch }
  if (next.value === undefined) delete next.value
  if (!next.types?.length) delete next.types
  emit('update:modelValue', next)
}
function setField(field: string) {
  const c = newCondition(field)
  if (c) emit('update:modelValue', c)
}
function setOp(opName: string) {
  const nextOp = def.value?.ops.find((o) => o.op === opName)
  if (!nextOp) return
  // The value stays when the new operator asks for the same kind ("más de 90
  // días" to "menos de 90 días"); otherwise it starts again.
  const keep = op.value?.value === nextOp.value
  set({ op: opName, value: keep ? props.modelValue.value : defaultConditionValue(nextOp.value, def.value) })
}

const asNumber = (raw: string, min = 0) => Math.max(min, Math.round(Number(raw) || 0))
const numberValue = computed(() => (typeof props.modelValue.value === 'number' ? props.modelValue.value : 0))
/** What one box holds: a number, a date or a text, by the operator. */
type BoxValue = string | number | undefined
const boxValue = computed(() => props.modelValue.value as BoxValue)
const pairValue = computed<[BoxValue, BoxValue]>(() => (Array.isArray(props.modelValue.value) && props.modelValue.value.length === 2 ? [props.modelValue.value[0], props.modelValue.value[1]] : ['', '']))
function setPair(i: 0 | 1, v: BoxValue) {
  const next = [...pairValue.value]
  next[i] = v
  set({ value: next })
}
const idsValue = computed<string[]>(() => (Array.isArray(props.modelValue.value) ? (props.modelValue.value as string[]) : []))
const countDays = computed(() => {
  const v = (props.modelValue.value ?? {}) as { count?: number; days?: number }
  return { count: v.count ?? 1, days: v.days ?? 30 }
})
const tagsText = computed(() => idsValue.value.join(', '))
function setTags(raw: string) {
  set({ value: raw.split(',').map((x) => x.trim()).filter(Boolean) })
}

// The lists an `ids` value chooses from. Archived appointment types are not
// offered for a new choice, but one already chosen stays listed and marked --
// dropping it would untick it on the next save and widen the condition.
function optionsFor(source: FieldDef['options'] | undefined, chosen: string[]) {
  const l = b.lookup.value
  switch (source) {
    case 'appointment_types':
      return (l.appointmentTypes as { id: string; name: string; archived_at?: string | null }[])
        .filter((x) => !x.archived_at || chosen.includes(x.id))
        .map((x) => ({ value: x.id, label: x.archived_at ? `${x.name} (${t('archived', 'archivado')})` : x.name, muted: !!x.archived_at }))
    case 'practitioners':
      return l.practitioners.map((p) => ({ value: p.id, label: p.full_name }))
    case 'clinics':
      return l.clinics.map((c) => ({ value: c.id, label: c.name }))
    case 'patient_types':
      return (l.patientTypes ?? []).map((x) => ({ value: x.id, label: x.name }))
    case 'memberships':
      return l.memberships.map((x) => ({ value: x.id, label: x.name }))
    default:
      return []
  }
}
const idOptions = computed(() => optionsFor(def.value?.options, idsValue.value))
const typeOptions = computed(() => optionsFor('appointment_types', props.modelValue.types ?? []))
const statusOptions = computed(() => (def.value?.choices ?? []).map((c) => ({ value: c.value, label: say(t, c.label) })))

const audiences = computed<AudienceRef[]>(() => asAudienceRefs(props.modelValue.value))
function setAudience(i: number, ref: AudienceRef | null) {
  const next = [...audiences.value]
  if (ref) next[i] = ref
  else next.splice(i, 1)
  set({ value: next })
}

const fieldLabel = computed(() => (def.value ? say(t, def.value.label) : props.modelValue.field))
</script>

<template>
  <div class="flex items-start gap-2" :data-test="testId">
    <div class="flex min-w-0 flex-1 flex-col gap-1.5 rounded-ctl border border-line bg-surface-subtle p-2.5">
      <div class="flex items-center gap-2">
        <UiSelect class="min-w-0 flex-1" :model-value="modelValue.field" :aria-label="t('Condition', 'Condición')" data-test="cond-field" @update:model-value="setField(String($event))">
          <optgroup v-for="g in groups" :key="g.key" :label="say(t, g.label)">
            <option v-for="f in g.fields" :key="f.field" :value="f.field" :title="say(t, f.hint)">{{ say(t, f.label) }}</option>
          </optgroup>
        </UiSelect>
        <span v-if="count !== null && count !== undefined" class="shrink-0 rounded-full bg-brand-tint px-2 py-0.5 tabular-nums text-[11.5px] font-normal text-brand-text" data-test="cond-left" :title="t('Patients left after this condition', 'Pacientes que quedan tras esta condición')">
          {{ t(`${count} left`, `quedan ${count}`) }}
        </span>
      </div>

      <!-- A value drops under a long operator rather than shrink beside it. -->
      <div v-if="def && op" class="flex flex-wrap items-center gap-2 text-[13px] text-ink-700">
        <UiSelect v-if="def.ops.length > 1" class="w-auto min-w-0 flex-auto" :model-value="op.op" :aria-label="t(`How: ${fieldLabel}`, `Cómo: ${fieldLabel}`)" data-test="cond-op" @update:model-value="setOp(String($event))">
          <option v-for="o in def.ops" :key="o.op" :value="o.op">{{ say(t, o.label) }}</option>
        </UiSelect>
        <span v-else-if="op.label[1]">{{ say(t, op.label) }}</span>

        <template v-if="op.value === 'days'">
          <AutomationsDraftInput type="number" min="0" class="w-20" :model-value="numberValue" :aria-label="t(`Days: ${fieldLabel}`, `Días: ${fieldLabel}`)" data-test="cond-value" @update:model-value="set({ value: asNumber($event) })" />
          <span>{{ t('days', 'días') }}</span>
        </template>
        <AutomationsDraftInput v-else-if="op.value === 'number'" type="number" min="0" class="w-20" :model-value="numberValue" :aria-label="fieldLabel" data-test="cond-value" @update:model-value="set({ value: Number($event) || 0 })" />
        <template v-else-if="op.value === 'number_range'">
          <AutomationsDraftInput type="number" min="0" class="w-20" :model-value="pairValue[0]" :aria-label="t(`From: ${fieldLabel}`, `Desde: ${fieldLabel}`)" data-test="cond-value" @update:model-value="setPair(0, Number($event) || 0)" />
          <span>{{ t('and', 'y') }}</span>
          <AutomationsDraftInput type="number" min="0" class="w-20" :model-value="pairValue[1]" :aria-label="t(`To: ${fieldLabel}`, `Hasta: ${fieldLabel}`)" data-test="cond-value-to" @update:model-value="setPair(1, Number($event) || 0)" />
        </template>
        <UiInput v-else-if="op.value === 'date'" type="date" :model-value="boxValue" :aria-label="fieldLabel" data-test="cond-value" @change="set({ value: ($event.target as HTMLInputElement).value })" />
        <template v-else-if="op.value === 'date_range'">
          <UiInput type="date" :model-value="pairValue[0]" :aria-label="t(`From: ${fieldLabel}`, `Desde: ${fieldLabel}`)" data-test="cond-value" @change="setPair(0, ($event.target as HTMLInputElement).value)" />
          <span>{{ t('and', 'y') }}</span>
          <UiInput type="date" :model-value="pairValue[1]" :aria-label="t(`To: ${fieldLabel}`, `Hasta: ${fieldLabel}`)" data-test="cond-value-to" @change="setPair(1, ($event.target as HTMLInputElement).value)" />
        </template>
        <template v-else-if="op.value === 'count_days'">
          <AutomationsDraftInput type="number" min="1" class="w-20" :model-value="countDays.count" :aria-label="t(`How many: ${fieldLabel}`, `Cuántas: ${fieldLabel}`)" data-test="cond-value" @update:model-value="set({ value: { ...countDays, count: asNumber($event, 1) } })" />
          <span>{{ t('in the last', 'en los últimos') }}</span>
          <AutomationsDraftInput type="number" min="1" class="w-20" :model-value="countDays.days" :aria-label="t(`Days: ${fieldLabel}`, `Días: ${fieldLabel}`)" data-test="cond-value-to" @update:model-value="set({ value: { ...countDays, days: asNumber($event, 1) } })" />
          <span>{{ t('days', 'días') }}</span>
        </template>
        <UiInput v-else-if="op.value === 'text'" type="text" class="min-w-[120px] flex-1" :model-value="boxValue" :placeholder="t('e.g. vip', 'p. ej. vip')" :aria-label="fieldLabel" data-test="cond-value" @update:model-value="set({ value: String($event) })" />
        <UiInput v-else-if="op.value === 'tags'" type="text" class="min-w-[120px] flex-1" :model-value="tagsText" :placeholder="t('VIP, Family', 'VIP, Familia')" :aria-label="fieldLabel" data-test="cond-value" @change="setTags(($event.target as HTMLInputElement).value)" />
        <AutomationsMultiPick
          v-else-if="op.value === 'enum' && def.field === 'status'"
          class="min-w-[120px] flex-1"
          :model-value="idsValue"
          :options="statusOptions"
          :placeholder="t('Choose', 'Elige')"
          test-id="cond-value"
          @update:model-value="set({ value: $event })"
        />
        <UiSelect v-else-if="op.value === 'enum'" class="min-w-0 w-auto" :model-value="modelValue.value" :aria-label="fieldLabel" data-test="cond-value" @update:model-value="set({ value: String($event) })">
          <option v-for="c in def.choices ?? []" :key="c.value" :value="c.value">{{ say(t, c.label) }}</option>
        </UiSelect>
        <AutomationsMultiPick
          v-else-if="op.value === 'ids'"
          class="min-w-[120px] flex-1"
          :model-value="idsValue"
          :options="idOptions"
          :placeholder="def.field === 'membership' ? t('Any membership', 'Cualquier membresía') : t('Choose', 'Elige')"
          test-id="cond-value"
          @update:model-value="set({ value: $event })"
        />
      </div>

      <div v-if="op?.value === 'audiences'" class="flex flex-col gap-1.5">
        <AutomationsAudiencePicker
          v-for="(ref, i) in [...audiences, null]"
          :key="ref ? `${ref.kind}:${ref.id}` : `new-${audiences.length}`"
          :model-value="ref"
          :placeholder="ref ? undefined : t('Choose a list or segment', 'Elige una lista o un segmento')"
          :test-id="`cond-audience-${i}`"
          @update:model-value="setAudience(i, $event)"
        />
      </div>

      <div v-if="def?.byType" class="flex flex-wrap items-center gap-2 text-[12.5px] text-ink-700">
        <span>{{ t('Counting only', 'Contando solo') }}</span>
        <AutomationsMultiPick
          class="min-w-[120px] flex-1"
          :model-value="modelValue.types ?? []"
          :options="typeOptions"
          :placeholder="t('every appointment type', 'todos los tipos de cita')"
          test-id="cond-types"
          @update:model-value="set({ types: $event.length ? $event : undefined })"
        />
      </div>

      <p v-if="def" :class="HINT">{{ say(t, def.hint) }}</p>
    </div>
    <UiIconBtn icon="close" size="md" tone="danger" :label="t(`Remove condition: ${fieldLabel}`, `Quitar condición: ${fieldLabel}`)" data-test="cond-remove" @click="emit('remove')" />
  </div>
</template>
