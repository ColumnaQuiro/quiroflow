<script setup lang="ts">
import { AUDIENCE_FIELDS, FIELD_GROUPS, newCondition, normalizeGroups, type AudienceCondition, type AudienceRules } from '~/utils/audienceRules'
import { say } from '~/utils/automationCatalog'
import { HINT, SECTION } from '~/utils/automationUi'

// "Patients who…" of a group send: conditions in three blocks, as the one SQL
// evaluator reads them (audience_rule_ids, utils/audienceRules.ts) --
//
//   all of these        every row, for the same patient
//   or also             each group enough on its own, added to the above
//   never               any row leaves the patient out, whatever else matches
//
// with "quedan N" beside each row of the first block when the count has it.

const props = withDefaults(
  defineProps<{
    modelValue: AudienceRules
    /** Left after each row of "all of these", from segment-preview. */
    counts?: number[] | null
    /** Fields not offered here. */
    hiddenFields?: string[]
    testPrefix?: string
    /** What no condition at all means here, in place of "every active patient". */
    emptyHint?: string
  }>(),
  { counts: null, hiddenFields: () => [], testPrefix: 'cond', emptyHint: undefined },
)
const emit = defineEmits<{ 'update:modelValue': [value: AudienceRules] }>()
const t = useT()

const all = computed(() => props.modelValue.all ?? [])
const anyOf = computed(() => props.modelValue.any_of ?? [])
const never = computed(() => props.modelValue.never ?? [])

const offered = computed(() =>
  FIELD_GROUPS.map((g) => ({ ...g, fields: AUDIENCE_FIELDS.filter((f) => f.group === g.key && !props.hiddenFields.includes(f.field)) })).filter((g) => g.fields.length),
)

function emitRules(patch: Partial<AudienceRules>) {
  // An "or also" group with nothing left goes, and with "all of these"
  // emptied the first group moves up to take its place: an empty main block
  // is everyone, which would swallow every group (normalizeGroups).
  emit('update:modelValue', normalizeGroups({ all: all.value, any_of: anyOf.value, never: never.value, ...patch }))
}
function replaced<T>(list: T[], i: number, value: T | null): T[] {
  const next = [...list]
  if (value === null) next.splice(i, 1)
  else next[i] = value
  return next
}

const setAll = (i: number, c: AudienceCondition | null) => emitRules({ all: replaced(all.value, i, c) })
const setNever = (i: number, c: AudienceCondition | null) => emitRules({ never: replaced(never.value, i, c) })
function setAny(g: number, i: number, c: AudienceCondition | null) {
  emitRules({ any_of: anyOf.value.map((group, gi) => (gi === g ? replaced(group, i, c) : group)) })
}

/** Which block an add-select is for, while a new group waits for its first row. */
const pendingGroup = ref(false)
// The four add-selects stay native: each goes back to its first line by hand
// once something is chosen, and UiSelect would keep showing what was picked.
function add(where: 'all' | 'never' | number | 'new-group', field: string, el: HTMLSelectElement) {
  el.value = ''
  const c = newCondition(field)
  if (!c) return
  if (where === 'all') emitRules({ all: [...all.value, c] })
  else if (where === 'never') emitRules({ never: [...never.value, c] })
  else if (where === 'new-group') {
    pendingGroup.value = false
    emitRules({ any_of: [...anyOf.value, [c]] })
  } else emitRules({ any_of: anyOf.value.map((group, gi) => (gi === where ? [...group, c] : group)) })
}
function removeGroup(g: number) {
  emitRules({ any_of: anyOf.value.filter((_, gi) => gi !== g) })
}

const countAt = (i: number) => props.counts?.[i] ?? null
</script>

<template>
  <div class="flex flex-col gap-3" :data-test="`${testPrefix}-editor`">
    <!-- All of these -->
    <section class="flex flex-col gap-2" :aria-label="t('Patients who meet all of these', 'Pacientes que cumplen todo esto')">
      <span :class="SECTION">{{ t('Meet all of these', 'Cumplen todo esto') }}</span>
      <p v-if="!all.length && !anyOf.length" :class="HINT" :data-test="`${testPrefix}-empty`">{{ emptyHint ?? t('No conditions yet: every active patient. Add one to narrow it down.', 'Sin condiciones todavía: todos los pacientes activos. Añade una para acotar.') }}</p>
      <AutomationsConditionRow
        v-for="(c, i) in all"
        :key="`all-${i}`"
        :model-value="c"
        :count="countAt(i)"
        :hidden-fields="hiddenFields"
        :test-id="`${testPrefix}-all-${i}`"
        @update:model-value="setAll(i, $event)"
        @remove="setAll(i, null)"
      />
      <label class="flex items-center gap-2">
        <span class="sr-only">{{ t('Add a condition', 'Añadir una condición') }}</span>
        <select :class="UI_CONTROL_CLASS" value="" :data-test="`${testPrefix}-add-all`" @change="add('all', ($event.target as HTMLSelectElement).value, $event.target as HTMLSelectElement)">
          <option value="" disabled>+ {{ all.length ? t('And also…', 'Y además…') : t('Add a condition', 'Añadir una condición') }}</option>
          <optgroup v-for="g in offered" :key="g.key" :label="say(t, g.label)">
            <option v-for="f in g.fields" :key="f.field" :value="f.field" :title="say(t, f.hint)">{{ say(t, f.label) }}</option>
          </optgroup>
        </select>
      </label>
    </section>

    <!-- Or also -->
    <section
      v-for="(group, g) in anyOf"
      :key="`any-${g}`"
      class="flex flex-col gap-2 rounded-card border border-dashed border-line-control p-2.5"
      :data-test="`${testPrefix}-group-${g}`"
      :aria-label="t('Or also, patients who meet all of these', 'O también, pacientes que cumplen todo esto')"
    >
      <div class="flex items-center justify-between gap-2">
        <span :class="SECTION">{{ t('Or also, who meet all of these', 'O también, quienes cumplan todo esto') }}</span>
        <UiIconBtn icon="close" size="md" tone="danger" :label="t('Remove this group', 'Quitar este grupo')" :data-test="`${testPrefix}-remove-group-${g}`" @click="removeGroup(g)" />
      </div>
      <AutomationsConditionRow
        v-for="(c, i) in group"
        :key="`any-${g}-${i}`"
        :model-value="c"
        :hidden-fields="hiddenFields"
        :test-id="`${testPrefix}-any-${g}-${i}`"
        @update:model-value="setAny(g, i, $event)"
        @remove="setAny(g, i, null)"
      />
      <label class="flex items-center gap-2">
        <span class="sr-only">{{ t('Add a condition to this group', 'Añadir una condición a este grupo') }}</span>
        <select :class="UI_CONTROL_CLASS" value="" :data-test="`${testPrefix}-add-any-${g}`" @change="add(g, ($event.target as HTMLSelectElement).value, $event.target as HTMLSelectElement)">
          <option value="" disabled>+ {{ t('And also…', 'Y además…') }}</option>
          <optgroup v-for="og in offered" :key="og.key" :label="say(t, og.label)">
            <option v-for="f in og.fields" :key="f.field" :value="f.field" :title="say(t, f.hint)">{{ say(t, f.label) }}</option>
          </optgroup>
        </select>
      </label>
    </section>

    <div v-if="pendingGroup" class="flex flex-col gap-2 rounded-card border border-dashed border-line-control p-2.5" :data-test="`${testPrefix}-group-new`">
      <span :class="SECTION">{{ t('Or also, who meet all of these', 'O también, quienes cumplan todo esto') }}</span>
      <label class="flex items-center gap-2">
        <span class="sr-only">{{ t('First condition of the group', 'Primera condición del grupo') }}</span>
        <select :class="UI_CONTROL_CLASS" value="" :data-test="`${testPrefix}-add-new-group`" @change="add('new-group', ($event.target as HTMLSelectElement).value, $event.target as HTMLSelectElement)">
          <option value="" disabled>+ {{ t('Add a condition', 'Añadir una condición') }}</option>
          <optgroup v-for="og in offered" :key="og.key" :label="say(t, og.label)">
            <option v-for="f in og.fields" :key="f.field" :value="f.field" :title="say(t, f.hint)">{{ say(t, f.label) }}</option>
          </optgroup>
        </select>
      </label>
    </div>
    <UiBtn v-else-if="all.length" variant="link" size="sm" :data-test="`${testPrefix}-add-group`" @click="pendingGroup = true" class="self-start touch:min-h-11">
      + {{ t('Or also… (another group of patients)', 'O también… (otro grupo de pacientes)') }}
    </UiBtn>

    <!-- Never -->
    <section class="flex flex-col gap-2" :aria-label="t('Never patients who meet any of these', 'Nunca a quienes cumplan alguna de estas')">
      <span :class="SECTION">{{ t('Never to whoever meets any of these', 'Nunca a quienes cumplan alguna de estas') }}</span>
      <AutomationsConditionRow
        v-for="(c, i) in never"
        :key="`never-${i}`"
        :model-value="c"
        :hidden-fields="hiddenFields"
        :test-id="`${testPrefix}-never-${i}`"
        @update:model-value="setNever(i, $event)"
        @remove="setNever(i, null)"
      />
      <label class="flex items-center gap-2">
        <span class="sr-only">{{ t('Add an exclusion', 'Añadir una exclusión') }}</span>
        <select :class="UI_CONTROL_CLASS" value="" :data-test="`${testPrefix}-add-never`" @change="add('never', ($event.target as HTMLSelectElement).value, $event.target as HTMLSelectElement)">
          <option value="" disabled>+ {{ t('Leave out…', 'Excluir a…') }}</option>
          <optgroup v-for="g in offered" :key="g.key" :label="say(t, g.label)">
            <option v-for="f in g.fields" :key="f.field" :value="f.field" :title="say(t, f.hint)">{{ say(t, f.label) }}</option>
          </optgroup>
        </select>
      </label>
    </section>
  </div>
</template>
