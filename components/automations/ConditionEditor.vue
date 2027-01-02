<script setup lang="ts">
import { AUDIENCE_FIELDS, FIELD_GROUPS, newCondition, normalizeGroups, type AudienceCondition, type AudienceRules } from '~/utils/audienceRules'
import { say } from '~/utils/automationCatalog'
import { HINT, SECTION } from '~/utils/automationUi'
import type { AddPickGroup } from './AddPick.vue'

// "Patients who…" of a group send, and "only whoever meets this" of an event:
// conditions in three blocks, as the one SQL evaluator reads them
// (audience_rule_ids, utils/audienceRules.ts) --
//
//   all of these        every row, for the same patient
//   or also             each group enough on its own, added to the above
//   never               any row leaves the patient out, whatever else matches
//
// with "quedan N" beside each row of the first block when the count has it.
//
// `sentences` shows each condition as a line that opens to be edited, one at
// a time: what a group is made of reads at a glance. Without it every row is
// its fields, flat.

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
    sentences?: boolean
    /** More things to add, above the patient's conditions: an event's own filters. */
    extraGroups?: AddPickGroup[]
    /** The slot `before` holds conditions already, so "none yet" is not said. */
    hasBefore?: boolean
    /** No title over the first block: the caller draws it. */
    untitled?: boolean
  }>(),
  { counts: null, hiddenFields: () => [], testPrefix: 'cond', emptyHint: undefined, sentences: false, extraGroups: () => [], hasBefore: false, untitled: false },
)
const emit = defineEmits<{ 'update:modelValue': [value: AudienceRules]; 'pick-extra': [value: string] }>()
const t = useT()

const all = computed(() => props.modelValue.all ?? [])
const anyOf = computed(() => props.modelValue.any_of ?? [])
const never = computed(() => props.modelValue.never ?? [])

const offered = computed<AddPickGroup[]>(() =>
  FIELD_GROUPS.map((g) => ({
    label: say(t, g.label),
    options: AUDIENCE_FIELDS.filter((f) => f.group === g.key && !props.hiddenFields.includes(f.field)).map((f) => ({ value: f.field, label: say(t, f.label), hint: say(t, f.hint) })),
  })).filter((g) => g.options.length),
)
const offeredAll = computed(() => [...props.extraGroups.filter((g) => g.options.length), ...offered.value])

// The one row open for editing, in `sentences`: the last one added, or the
// one tapped.
const openRow = ref<string | null>(null)
const toggle = (key: string) => (openRow.value = openRow.value === key ? null : key)

function emitRules(patch: Partial<AudienceRules>) {
  // An "or also" group with nothing left goes, and with "all of these"
  // emptied the first group moves up to take its place: an empty main block
  // is everyone, which would swallow every group (normalizeGroups).
  emit('update:modelValue', normalizeGroups({ all: all.value, any_of: anyOf.value, never: never.value, ...patch }))
}
function replaced<T>(list: T[], i: number, value: T | null): T[] {
  const next = [...list]
  if (value === null) {
    next.splice(i, 1)
    openRow.value = null
  } else next[i] = value
  return next
}

const setAll = (i: number, c: AudienceCondition | null) => emitRules({ all: replaced(all.value, i, c) })
const setNever = (i: number, c: AudienceCondition | null) => emitRules({ never: replaced(never.value, i, c) })
function setAny(g: number, i: number, c: AudienceCondition | null) {
  emitRules({ any_of: anyOf.value.map((group, gi) => (gi === g ? replaced(group, i, c) : group)) })
}

/** Which block an add-select is for, while a new group waits for its first row. */
const pendingGroup = ref(false)
function add(where: 'all' | 'never' | number | 'new-group', field: string) {
  const c = newCondition(field)
  if (!c) {
    if (where === 'all') emit('pick-extra', field)
    return
  }
  if (where === 'all') {
    openRow.value = `all-${all.value.length}`
    emitRules({ all: [...all.value, c] })
  } else if (where === 'never') {
    openRow.value = `never-${never.value.length}`
    emitRules({ never: [...never.value, c] })
  } else if (where === 'new-group') {
    pendingGroup.value = false
    openRow.value = `any-${anyOf.value.length}-0`
    emitRules({ any_of: [...anyOf.value, [c]] })
  } else {
    openRow.value = `any-${where}-${anyOf.value[where]?.length ?? 0}`
    emitRules({ any_of: anyOf.value.map((group, gi) => (gi === where ? [...group, c] : group)) })
  }
}
function removeGroup(g: number) {
  emitRules({ any_of: anyOf.value.filter((_, gi) => gi !== g) })
}

const countAt = (i: number) => props.counts?.[i] ?? null
const rowsClass = computed(() => (props.sentences ? 'flex flex-col border-t border-line-divider' : 'flex flex-col gap-2'))
</script>

<template>
  <div class="flex flex-col gap-5" :data-test="`${testPrefix}-editor`">
    <!-- All of these -->
    <section class="flex flex-col gap-2" :aria-label="t('Patients who meet all of these', 'Pacientes que cumplen todo esto')">
      <span v-if="!untitled" :class="SECTION">{{ sentences ? t('Meet all of these', 'Cumplen todo esto') : t('Only whoever meets this', 'Solo a quien cumpla esto') }}</span>
      <p v-if="!all.length && !anyOf.length && !hasBefore" :class="HINT" :data-test="`${testPrefix}-empty`">{{ emptyHint ?? t('No conditions yet: every active patient.', 'Sin condiciones todavía: todos los pacientes activos.') }}</p>
      <slot name="before" />
      <div v-if="all.length" :class="rowsClass">
        <AutomationsConditionRow
          v-for="(c, i) in all"
          :key="`all-${i}`"
          :model-value="c"
          :count="countAt(i)"
          :hidden-fields="hiddenFields"
          :sentence="sentences"
          :open="openRow === `all-${i}`"
          :test-id="`${testPrefix}-all-${i}`"
          @toggle="toggle(`all-${i}`)"
          @update:model-value="setAll(i, $event)"
          @remove="setAll(i, null)"
        />
      </div>
      <div class="flex flex-wrap items-center gap-x-5">
        <AutomationsAddPick :text="t('Add a condition', 'Añadir condición')" :label="t('Add a condition', 'Añadir condición')" :groups="offeredAll" :data-test="`${testPrefix}-add-all`" @pick="add('all', $event)" />
        <slot name="beside-add" />
      </div>
    </section>

    <!-- Or also -->
    <section
      v-for="(group, g) in anyOf"
      :key="`any-${g}`"
      class="flex flex-col gap-2"
      :data-test="`${testPrefix}-group-${g}`"
      :aria-label="t('Or also, patients who meet all of these', 'O también, pacientes que cumplen todo esto')"
    >
      <div class="flex items-center justify-between gap-2">
        <span :class="SECTION">{{ t('Or also, who meet all of these', 'O también, quienes cumplan todo esto') }}</span>
        <UiIconBtn icon="close" size="md" tone="danger" :label="t('Remove this group', 'Quitar este grupo')" :data-test="`${testPrefix}-remove-group-${g}`" @click="removeGroup(g)" />
      </div>
      <div :class="rowsClass">
        <AutomationsConditionRow
          v-for="(c, i) in group"
          :key="`any-${g}-${i}`"
          :model-value="c"
          :hidden-fields="hiddenFields"
          :sentence="sentences"
          :open="openRow === `any-${g}-${i}`"
          :test-id="`${testPrefix}-any-${g}-${i}`"
          @toggle="toggle(`any-${g}-${i}`)"
          @update:model-value="setAny(g, i, $event)"
          @remove="setAny(g, i, null)"
        />
      </div>
      <AutomationsAddPick :text="t('Add a condition', 'Añadir condición')" :label="t('Add a condition to this group', 'Añadir una condición a este grupo')" :groups="offered" :data-test="`${testPrefix}-add-any-${g}`" @pick="add(g, $event)" />
    </section>

    <div v-if="pendingGroup" class="flex flex-col gap-2" :data-test="`${testPrefix}-group-new`">
      <span :class="SECTION">{{ t('Or also, who meet all of these', 'O también, quienes cumplan todo esto') }}</span>
      <AutomationsAddPick :text="t('Add a condition', 'Añadir condición')" :label="t('First condition of the group', 'Primera condición del grupo')" :groups="offered" :data-test="`${testPrefix}-add-new-group`" @pick="add('new-group', $event)" />
    </div>
    <UiBtn v-else-if="all.length" variant="link" tone="muted" :data-test="`${testPrefix}-add-group`" class="-mt-3 self-start touch:min-h-11" @click="pendingGroup = true">
      {{ t('Or also another group of patients', 'O también otro grupo de pacientes') }}
    </UiBtn>

    <!-- Never -->
    <section class="flex flex-col gap-2" :aria-label="t('Never patients who meet any of these', 'Nunca a quienes cumplan alguna de estas')">
      <span :class="SECTION">{{ t('Never to', 'Nunca a') }}</span>
      <div v-if="never.length" :class="rowsClass">
        <AutomationsConditionRow
          v-for="(c, i) in never"
          :key="`never-${i}`"
          :model-value="c"
          :hidden-fields="hiddenFields"
          :sentence="sentences"
          :open="openRow === `never-${i}`"
          :test-id="`${testPrefix}-never-${i}`"
          @toggle="toggle(`never-${i}`)"
          @update:model-value="setNever(i, $event)"
          @remove="setNever(i, null)"
        />
      </div>
      <AutomationsAddPick :text="t('Leave out…', 'Excluir a…')" :label="t('Add an exclusion', 'Añadir una exclusión')" :groups="offered" :data-test="`${testPrefix}-add-never`" @pick="add('never', $event)" />
    </section>
  </div>
</template>
