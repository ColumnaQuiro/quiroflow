<script setup lang="ts">
import type { DraftStep } from '~/utils/automationTree'

// The grey line at the foot of a panel: what this step (or the whole
// automation, on the trigger) has done in the last 30 days, in words.

const props = defineProps<{ step: DraftStep | null }>()
const emit = defineEmits<{ people: [] }>()
const b = useBuilder()
const t = useT()
const totals = computed(() => b.stats.value.rule)
const s = computed(() => (props.step ? b.stats.value.steps[props.step.id] : undefined))
const last30 = computed(() => t('Last 30 days', 'Últimos 30 días'))

const people = (n: number) => t(n === 1 ? `${n} person` : `${n} people`, n === 1 ? `${n} persona` : `${n} personas`)
const patients = (n: number) => t(n === 1 ? `${n} patient` : `${n} patients`, n === 1 ? `${n} paciente` : `${n} pacientes`)
/** The steps that do one thing to each person. */
const done = computed(() => {
  const step = props.step
  const st = s.value
  if (!step || !st) return ''
  const n = st.applied
  const remove = step.config.mode === 'remove'
  switch (step.action_type) {
    case 'branch':
      return t(`${st.yes} by Yes · ${st.no} by No`, `${st.yes} por Sí · ${st.no} por No`)
    case 'tag':
      return remove ? t(`taken off ${people(n)}`, `quitada a ${people(n)}`) : t(`added to ${people(n)}`, `añadida a ${people(n)}`)
    case 'patient_type':
      return remove ? t(`taken off ${patients(n)}`, `quitado a ${patients(n)}`) : t(`given to ${patients(n)}`, `puesto a ${patients(n)}`)
    case 'assign_exercises':
      return t(`assigned to ${patients(n)}`, `asignado a ${patients(n)}`)
    case 'notify':
      return step.config.create_task === false ? t(`${n} notices`, `${n} avisos`) : t(`${n} tasks`, `${n} tareas`)
    case 'lead_stage':
      return t(`${n} leads moved`, `${n} leads movidos`)
    case 'lead_assign':
      return t(`${n} leads assigned`, `${n} leads asignados`)
    case 'webhook':
      return n && !st.failed ? t(`${n} sent, all received`, `${n} avisos, todos recibidos`) : t(`${n} sent`, `${n} avisos`)
    default:
      return ''
  }
})
const isMessage = computed(() => props.step?.action_type === 'whatsapp_template' || props.step?.action_type === 'email')
const isWait = computed(() => props.step?.action_type === 'delay' || props.step?.action_type === 'wait_until')
// A message's own counts say what the provider refused. One that never got as
// far as a message (no template, no number) only shows as the step's failure.
const messagesFailed = computed(() => (props.step?.action_type === 'whatsapp_template' ? (s.value?.whatsapp.failed ?? 0) : 0))
const failed = computed(() => (s.value && s.value.failed > 0 && !messagesFailed.value ? t(`${s.value.failed} failed`, `${s.value.failed} con fallo`) : ''))
const has = (type: string) => b.draft.value.steps.some((x) => x.action_type === type)
</script>

<template>
  <p class="text-[13px] leading-relaxed text-ink-muted" data-test="panel-stats">
    <template v-if="step && s">
      <template v-if="isWait">
        {{ t('Now', 'Ahora') }}: {{ t(`${people(s.here)} waiting here`, `${people(s.here)} esperando aquí`) }}
        <template v-if="step.action_type === 'wait_until'"> · {{ last30.toLowerCase() }}: {{ t(`${s.met} by the first path, ${s.timedOut} by the second`, `${s.met} por la primera salida, ${s.timedOut} por la segunda`) }}</template>
      </template>
      <template v-else-if="isMessage">
        {{ last30 }}:
        <AutomationsMessageStats v-if="step.action_type === 'whatsapp_template'" brief channel="whatsapp" :stats="s.whatsapp" :hidden="!b.canReadWhatsApp.value" test-id="step-whatsapp-stats" />
        <AutomationsMessageStats v-else brief channel="email" :stats="s.email" test-id="step-email-stats" />
      </template>
      <template v-else>{{ last30 }}: {{ done }}</template>
      <span v-if="failed" class="text-danger-text"> · {{ failed }}</span>
    </template>
    <template v-else-if="!step && totals">
      <span data-test="rule-totals">{{ last30 }}: <span data-test="rule-entered" class="tabular-nums">{{ totals.entered }}</span> {{ t('entered', 'entraron') }} · {{ t(`${totals.inside} inside now`, `${totals.inside} dentro ahora`) }}</span>
    </template>
    <template v-if="(!step && totals) || (isWait && s && s.here > 0)"> · <UiBtn variant="link" tone="ink" inline data-test="panel-people" @click="emit('people')">{{ t('See people', 'Ver personas') }}</UiBtn></template>
    <template v-if="!step && totals">
      <span v-if="totals.whatsapp.sent + totals.whatsapp.failed + totals.whatsapp.recorded > 0 || has('whatsapp_template')" class="block"><AutomationsMessageStats channel="whatsapp" :stats="totals.whatsapp" :hidden="!b.canReadWhatsApp.value" test-id="rule-whatsapp-stats" /></span>
      <span v-if="totals.email.sent + totals.email.recorded > 0 || has('email')" class="block"><AutomationsMessageStats channel="email" :stats="totals.email" test-id="rule-email-stats" /></span>
    </template>
  </p>
</template>
