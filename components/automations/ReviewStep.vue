<script setup lang="ts">
import { isBroadcastRule } from '~/composables/useAutomationBuilder'
import { SERVICE_REASONS, say } from '~/utils/automationCatalog'
import { audienceConditionsText, filtersText, stepTitle, triggerDetail } from '~/utils/automationDescribe'
import { segmentConditions } from '~/utils/audienceRules'
import { atomTitle } from '~/utils/automationTriggerText'
import { HINT } from '~/utils/automationUi'

// Step 4 of the builder: everything on one page before switching it on --
// what it is, when, who (with today's count) and the flow -- each with a way
// back to change it; what is still missing, each tied to where to fix it; and
// the buttons. Switching on itself goes through the page's own path
// (toggleEnabled: the count and pacing dialog for a group, "also whoever
// already meets it" for an event), so nothing about activating is decided
// twice.

const emit = defineEmits<{ activate: []; sendTest: []; goto: [stepId: string | null] }>()
const b = useBuilder()
const t = useT()
const stage = useBuilderStage()
const audience = useSharedSegmentPreview()

const rule = computed(() => b.draft.value.rule)
const send = computed(() => isBroadcastRule(rule.value))
const group = computed(() => rule.value.trigger.subject === 'group')

const channels = computed(() => {
  const types = new Set(b.draft.value.steps.map((s) => s.action_type))
  const out: string[] = []
  if (types.has('whatsapp_template')) out.push('WhatsApp')
  if (types.has('email')) out.push('Email')
  return out
})
const kindText = computed(() => {
  const k = send.value ? t('One-off send', 'Envío puntual') : t('Automation', 'Automatización')
  return channels.value.length ? `${k} · ${channels.value.join(t(' and ', ' y '))}` : k
})
const whenText = computed(() => {
  if (!group.value) return atomTitle(t, rule.value.trigger, rule.value.filters)
  return triggerDetail(t, rule.value, b.lookup.value) || atomTitle(t, rule.value.trigger, rule.value.filters)
})
const whoText = computed(() => {
  if (group.value) {
    const seg = rule.value.segment
    if (seg?.patient_ids?.length) return t(`${seg.patient_ids.length} patients chosen one by one`, `${seg.patient_ids.length} pacientes elegidos uno a uno`)
    if (seg?.audience) return t('The members of a saved list or segment', 'Los miembros de una lista o un segmento guardados')
    return audienceConditionsText(t, segmentConditions(seg).rules, b.lookup.value) || t('Every active patient', 'Todos los pacientes activos')
  }
  return filtersText(t, rule.value.filters, b.lookup.value) || t('Everyone it happens to', 'Todos a quienes les pase')
})
const preferencesText = computed(() => {
  if (rule.value.is_marketing) return t('Only to whoever accepted commercial messages', 'Solo a quien aceptó mensajes comerciales')
  const reason = SERVICE_REASONS.find((r) => r.value === rule.value.service_reason)
  return reason ? t(`Also to whoever did not accept marketing: ${say(t, reason.label).toLowerCase()}`, `También a quien no aceptó comerciales: ${say(t, reason.label).toLowerCase()}`) : t('Also to whoever did not accept marketing (service message)', 'También a quien no aceptó comerciales (aviso de servicio)')
})
const flowText = computed(() => {
  const steps = b.draft.value.steps
  if (!steps.length) return t('No steps yet', 'Aún no hay pasos')
  return steps
    .slice()
    .sort((a, c) => (a.parent_id === c.parent_id ? a.position - c.position : 0))
    .slice(0, 6)
    .map((s) => stepTitle(t, s, b.lookup.value))
    .join(' · ') + (steps.length > 6 ? ` · ${t(`and ${steps.length - 6} more`, `y ${steps.length - 6} más`)}` : '')
})

const problems = computed(() => b.problems.value)
const leftOut = computed(() => {
  const p = audience?.preview.value
  return p?.chosen && p.chosen > p.count ? p.chosen - p.count : 0
})

function go(to: 'type' | 'when' | 'flow') {
  if (stage) stage.value = to
  if (to === 'flow') b.selection.value = { kind: 'trigger' }
}

const ROW = 'grid grid-cols-[110px_minmax(0,1fr)_auto] items-start gap-3 border-t border-line-divider py-3.5 first:border-t-0 sm:grid-cols-[140px_minmax(0,1fr)_auto]'
</script>

<template>
  <div class="min-h-0 flex-1 overflow-y-auto p-4 pb-24 sm:p-6" data-test="setup-review">
    <div class="mx-auto flex max-w-[760px] flex-col gap-5">
      <section class="flex flex-col rounded-card border border-line bg-surface p-5 shadow-card sm:p-6">
        <span class="text-[11px] font-[640] uppercase tracking-[.07em] text-ink-muted2">{{ t('Step 4 of 4', 'Paso 4 de 4') }}</span>
        <h2 class="mb-2 text-[20px] font-semibold tracking-tightTitle text-ink-900">{{ b.draft.value.enabled ? t('It is on', 'Está activa') : t('Check it before switching it on', 'Revisa antes de activarla') }}</h2>
        <div :class="ROW" data-test="review-kind">
          <span class="text-[13px] font-semibold text-ink-900">{{ t('Kind and channel', 'Tipo y canal') }}</span>
          <span class="text-[13px] text-ink-700">{{ kindText }}</span>
          <button type="button" class="text-[12.5px] font-semibold text-brand-text hover:underline" @click="go('type')">{{ t('Change', 'Cambiar') }}</button>
        </div>
        <div :class="ROW" data-test="review-when">
          <span class="text-[13px] font-semibold text-ink-900">{{ t('When', 'Cuándo') }}</span>
          <span class="text-[13px] text-ink-700">{{ whenText }}</span>
          <button type="button" class="text-[12.5px] font-semibold text-brand-text hover:underline" @click="go('when')">{{ t('Change', 'Cambiar') }}</button>
        </div>
        <div :class="ROW" data-test="review-who">
          <span class="text-[13px] font-semibold text-ink-900">{{ t('Who', 'A quién') }}</span>
          <span class="text-[13px] text-ink-700">
            <template v-if="group && audience?.preview.value"><strong class="font-mono text-ink-900" data-test="review-count">{{ audience.preview.value.count }}</strong> {{ t('patients today', 'pacientes hoy') }}: </template>{{ whoText }}.
            <span class="mt-0.5 block text-ink-muted">{{ preferencesText }}.</span>
          </span>
          <button type="button" class="text-[12.5px] font-semibold text-brand-text hover:underline" @click="go('flow')">{{ t('Change', 'Cambiar') }}</button>
        </div>
        <div :class="ROW" data-test="review-flow">
          <span class="text-[13px] font-semibold text-ink-900">{{ t('Flow', 'Flujo') }}</span>
          <span class="text-[13px] text-ink-700">{{ flowText }}</span>
          <button type="button" class="text-[12.5px] font-semibold text-brand-text hover:underline" @click="go('flow')">{{ t('Change', 'Cambiar') }}</button>
        </div>
      </section>

      <section class="flex flex-col gap-2 rounded-card border border-line bg-surface p-5 shadow-card sm:p-6" data-test="review-checks">
        <h3 class="text-[15px] font-semibold tracking-tightTitle text-ink-900">{{ t('Checks', 'Comprobaciones') }}</h3>
        <p v-if="!problems.length" class="rounded-ctl bg-success-bg px-3 py-2 text-[13px] text-success-text" data-test="review-ready">{{ t('Nothing is missing: it can be switched on.', 'No falta nada: se puede activar.') }}</p>
        <ul v-else class="flex flex-col gap-1.5">
          <li v-for="(p, i) in problems" :key="i" class="flex items-start justify-between gap-3 rounded-ctl bg-warning-bg px-3 py-2 text-[13px] text-warning-text" data-test="review-problem">
            <span>{{ t(p.message[0], p.message[1]) }}</span>
            <button type="button" class="shrink-0 font-semibold underline" @click="emit('goto', p.stepId ?? null)">{{ t('Fix it', 'Arreglarlo') }}</button>
          </li>
        </ul>
        <p v-if="leftOut" class="rounded-ctl bg-surface-subtle px-3 py-2 text-[13px] text-ink-700">{{ t(`${leftOut} of the patients chosen cannot receive it: no consent for this kind of message, archived, a minor or not to be contacted.`, `${leftOut} de los pacientes elegidos no pueden recibirlo: sin consentimiento para este tipo de mensaje, archivados, menores o «no contactar».`) }}</p>
        <p v-if="!rule.is_marketing && !rule.service_reason" class="rounded-ctl bg-warning-bg px-3 py-2 text-[13px] text-warning-text">{{ t('It also reaches whoever did not accept marketing, and nobody has said why: choose the reason on the first step of the flow.', 'También llega a quien no aceptó comerciales y nadie ha dicho por qué: elige el motivo en el primer paso del flujo.') }}</p>
      </section>

      <div class="flex flex-wrap items-center justify-between gap-2">
        <UiBtn @click="go('flow')">{{ t('Back', 'Atrás') }}</UiBtn>
        <div class="flex flex-wrap gap-2">
          <UiBtn data-test="review-send-test" @click="emit('sendTest')">{{ t('Send a test to me', 'Enviarme una prueba') }}</UiBtn>
          <UiBtn variant="primary" :disabled="!b.draft.value.enabled && problems.length > 0" data-test="review-activate" @click="emit('activate')">
            {{ b.draft.value.enabled ? t('Pause', 'Pausar') : send ? t('Schedule the send…', 'Programar el envío…') : t('Switch on…', 'Activar…') }}
          </UiBtn>
        </div>
      </div>
      <p :class="HINT" class="text-right">{{ t('Switching on shows who it reaches and lets you try it in test mode first: it records who would get it without sending anything.', 'Al activarla verás a quién llega y podrás probarla antes en modo prueba: anota a quién le llegaría sin enviar nada.') }}</p>
    </div>
  </div>
</template>
