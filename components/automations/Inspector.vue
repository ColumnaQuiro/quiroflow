<script setup lang="ts">
import { OUTLETS, stepDef } from '~/utils/automationCatalog'
import { atomSentence } from '~/utils/automationTriggerText'
import { stepEyebrow, stepHeadline, stepTitle } from '~/utils/automationDescribe'
import { subtreeIds } from '~/utils/automationTree'

// The selected step's panel: a drawer on the right, beside the canvas on a
// wide screen and over it on a tablet (the page decides which).

defineProps<{ sheet?: boolean }>()
const emit = defineEmits<{ close: []; people: []; settings: [] }>()
const b = useBuilder()
const t = useT()

const sel = computed(() => b.selection.value)
const step = computed(() => (sel.value?.kind === 'step' ? (b.stepsById.value.get(sel.value.id) ?? null) : null))

const eyebrow = computed(() => {
  if (sel.value?.kind === 'trigger') {
    const r = b.draft.value.rule
    return r.trigger.subject === 'group' ? t('Trigger · segment', 'Disparador · segmento') : t('Trigger', 'Disparador')
  }
  if (step.value) return stepEyebrow(t, step.value.action_type)
  if (sel.value?.kind === 'insert') {
    const p = sel.value.point
    const name = (id: string | null) => {
      if (!id) return p.parentId ? stepTitle(t, b.stepsById.value.get(p.parentId)!, b.lookup.value) : t('the trigger', 'el disparador')
      return stepTitle(t, b.stepsById.value.get(id)!, b.lookup.value)
    }
    return p.beforeId ? t(`Between "${name(p.afterId)}" and "${name(p.beforeId)}"`, `Entre «${name(p.afterId)}» y «${name(p.beforeId)}»`) : t(`After "${name(p.afterId)}"`, `Después de «${name(p.afterId)}»`)
  }
  return ''
})
const title = computed(() => {
  if (sel.value?.kind === 'trigger') {
    const r = b.draft.value.rule
    return r.trigger.subject === 'group' ? r.name : atomSentence(t, r.trigger, r.filters)
  }
  if (step.value) return stepHeadline(t, step.value, b.lookup.value)
  if (sel.value?.kind === 'insert') return t('Add a step', 'Añadir un paso')
  return ''
})

const stepProblems = computed(() => {
  if (sel.value?.kind === 'trigger') return b.problems.value.filter((p) => !p.stepId)
  if (step.value) return b.problems.value.filter((p) => p.stepId === step.value!.id)
  return []
})

// Removing a step that has paths under it takes them too; ask first.
const confirmRemove = ref(false)
const below = computed(() => (step.value ? subtreeIds(b.draft.value.steps, step.value.id).size - 1 : 0))
function remove(sure = false) {
  if (!step.value) return
  if (below.value > 0 && !sure) {
    confirmRemove.value = true
    return
  }
  confirmRemove.value = false
  b.removeStep(step.value.id)
}
watch(sel, () => (confirmRemove.value = false))

// What starts it, being changed: open from the start on one not saved yet.
// Gone to another step and back, it reads as a sentence again.
const changing = ref(b.isNew.value)
watch(sel, (now, before) => {
  if (before?.kind === 'trigger' && now?.kind !== 'trigger') changing.value = false
})

const canDuplicate = computed(() => step.value && !OUTLETS[step.value.action_type])
const statsShown = computed(() => (sel.value?.kind === 'trigger' ? !!b.stats.value.rule : !!step.value && !!b.stats.value.steps[step.value.id]))
const lockedLeadStep = computed(() => !!step.value && !!stepDef(step.value.action_type)?.leadOnly && !b.hasGrowth.value)
function pick(type: string) {
  if (sel.value?.kind === 'insert') b.addStep(sel.value.point, type)
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col" data-test="inspector">
    <div class="flex items-start justify-between gap-3 px-7 pb-1 pt-5">
      <div class="flex min-w-0 flex-col gap-0.5">
        <span class="truncate text-[13px] text-ink-muted">{{ eyebrow }}</span>
        <strong class="truncate text-[18px] font-semibold tracking-tightTitle text-ink-900" data-test="inspector-title">{{ title }}</strong>
      </div>
      <div class="-mr-2 flex shrink-0 items-center gap-1">
        <UiMenu v-if="sel?.kind === 'trigger'" :name="title">
          <UiMenuItem data-test="trigger-change-menu" @select="changing = !changing">{{ changing ? t('Done changing it', 'Terminar de cambiarlo') : t('Change what starts it', 'Cambiar lo que la inicia') }}</UiMenuItem>
        </UiMenu>
        <UiMenu v-else-if="step" :name="title" data-test="step-menu">
          <UiMenuItem v-if="canDuplicate && !lockedLeadStep" data-test="step-duplicate" @select="b.duplicateStep(step.id)">{{ t('Duplicate', 'Duplicar') }}</UiMenuItem>
          <UiMenuItem danger data-test="step-remove" @select="remove()">{{ t('Remove step', 'Eliminar paso') }}</UiMenuItem>
        </UiMenu>
      <!-- One way to close, the same in the side panel and the drawer: the
      ×, or Esc (pages/automations/[id].vue). -->
      <UiIconBtn
        icon="close"
        size="md"
        :label="t('Close (Esc)', 'Cerrar (Esc)')"
        :data-tip="t('Close (Esc)', 'Cerrar (Esc)')"
        :data-test="sheet ? 'inspector-done' : 'inspector-close'"
        @click="emit('close')"
      />
      </div>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto text-[14px] px-7 pb-8 pt-4">
      <ul v-if="stepProblems.length" class="mb-4 flex flex-col gap-1 text-[13px] leading-snug text-warning-text" data-test="inspector-problems">
        <li v-for="(p, i) in stepProblems" :key="i">{{ t(p.message[0], p.message[1]) }}</li>
      </ul>

      <div v-if="sel?.kind === 'trigger'" data-test="trigger-panel">
        <AutomationsTriggerPanel v-model:changing="changing" />
      </div>
      <template v-else-if="step">
        <AutomationsPanelsWhatsAppPanel v-if="step.action_type === 'whatsapp_template'" :key="step.id" :step-id="step.id" />
        <AutomationsPanelsEmailPanel v-else-if="step.action_type === 'email'" :key="`e-${step.id}`" :step-id="step.id" />
        <AutomationsPanelsWebhookPanel v-else-if="step.action_type === 'webhook'" :step-id="step.id" />
        <AutomationsPanelsDelayPanel v-else-if="step.action_type === 'delay'" :key="`d-${step.id}`" :step-id="step.id" @settings="emit('settings')" />
        <AutomationsPanelsWaitUntilPanel v-else-if="step.action_type === 'wait_until'" :key="`w-${step.id}`" :step-id="step.id" />
        <AutomationsPanelsBranchPanel v-else-if="step.action_type === 'branch'" :step-id="step.id" />
        <AutomationsPanelsTagPanel v-else-if="step.action_type === 'tag'" :step-id="step.id" />
        <AutomationsPanelsPatientTypePanel v-else-if="step.action_type === 'patient_type'" :step-id="step.id" />
        <AutomationsPanelsAssignExercisesPanel v-else-if="step.action_type === 'assign_exercises'" :step-id="step.id" />
        <AutomationsPanelsNotifyPanel v-else-if="step.action_type === 'notify'" :step-id="step.id" />
        <AutomationsPanelsLeadPanel v-else-if="step.action_type === 'lead_stage' || step.action_type === 'lead_assign'" :step-id="step.id" />
      </template>
      <template v-else-if="sel?.kind === 'insert'">
        <p class="text-[13px] leading-snug text-ink-500">
          {{ t('Choose what happens next. Lead steps need Growth and are only offered in lead automations.', 'Elige qué pasa a continuación. Los pasos de leads necesitan Growth y solo se ofrecen en automatizaciones de leads.') }}
        </p>
        <AutomationsAddStepMenu v-if="sheet" class="mt-3 w-full max-w-none" :is-lead="b.isLead.value" :has-growth="b.hasGrowth.value" @pick="pick" @close="emit('close')" />
      </template>
      <p v-else class="text-[13px] text-ink-muted">{{ t('Select a step on the canvas to edit it, or a "+" to add one.', 'Selecciona un paso del lienzo para editarlo, o un «+» para añadir uno.') }}</p>
    </div>

    <div v-if="statsShown" class="shrink-0 border-t border-line-divider px-7 py-3">
      <AutomationsStepStats :step="step" @people="emit('people')" />
    </div>

    <UiConfirmDialog
      v-if="confirmRemove"
      :title="t('Remove this step and its paths?', '¿Eliminar este paso y sus ramas?')"
      :confirm-label="t('Remove all', 'Eliminar todo')"
      :cancel-label="t('Cancel', 'Cancelar')"
      tone="danger"
      @confirm="remove(true)"
      @cancel="confirmRemove = false"
    >
      <p class="text-[14px] leading-relaxed text-ink-500">{{ t(`Also removes the ${below} step(s) in its paths.`, `También elimina los ${below} pasos de sus ramas.`) }}</p>
    </UiConfirmDialog>
  </div>
</template>
