<script setup lang="ts">
import { DEFAULT_QUIET_HOURS, quietHoursText } from '~/utils/automationCatalog'
import { isVisitWait } from '~/utils/automationTiming'
import { momentDef } from '~/utils/automationTrigger'
import { HINT, LABEL, NOTE, SEGMENT_WRAP, segmentBtn } from '~/utils/automationUi'

// Wait before the next step: for a while ("2 days"), or until some time
// before the visit the automation is about ("1 day before the appointment").
// Since the automation engine, this waits for patients as it always did for
// leads.

const props = defineProps<{ stepId: string }>()
const b = useBuilder()
const t = useT()
const config = computed(() => b.stepsById.value.get(props.stepId)!.config)
const quiet = computed(() => b.draft.value.rule.quiet_hours)

const untilVisit = computed(() => isVisitWait(config.value))
// Only a trigger about an appointment has a visit to count back from.
const hasVisit = computed(() => {
  const trigger = b.draft.value.rule.trigger
  return !!momentDef(trigger.subject, trigger.moment)?.appointmentContext && trigger.send_to !== 'referrer'
})

function setMode(visit: boolean) {
  if (visit === untilVisit.value) return
  if (visit) b.replaceStepConfig(props.stepId, { before_visit_minutes: 1440, if_passed: 'skip' })
  else b.replaceStepConfig(props.stepId, { delay_minutes: 1440 })
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <div v-if="hasVisit || untilVisit" :class="SEGMENT_WRAP" role="group" :aria-label="t('How long to wait', 'Cuánto esperar')">
      <button type="button" :class="segmentBtn(!untilVisit)" :aria-pressed="!untilVisit" data-test="delay-mode-for" @click="setMode(false)">{{ t('For a while', 'Un tiempo') }}</button>
      <button type="button" :class="segmentBtn(untilVisit)" :aria-pressed="untilVisit" data-test="delay-mode-visit" @click="setMode(true)">{{ t('Until before the visit', 'Hasta antes de la cita') }}</button>
    </div>

    <template v-if="untilVisit">
      <div :class="LABEL">
        {{ t('Wait until', 'Esperar hasta') }}
        <AutomationsDurationInput
          :model-value="Number(config.before_visit_minutes) || 1440"
          :label="t('How long before the visit', 'Cuánto antes de la cita')"
          :suffix="t('before', 'antes')"
          test-id="delay-before-visit"
          @update:model-value="b.updateStepConfig(stepId, { before_visit_minutes: $event })"
        />
      </div>
      <p :class="HINT">
        {{ t('Counted back from the start of the appointment the automation is about. If the visit moves, the wait moves with it; if it is cancelled, the automation stops.', 'Se cuenta hacia atrás desde la hora de la cita de la automatización. Si la cita cambia de hora, la espera cambia con ella; si se cancela, la automatización se para.') }}
      </p>
      <fieldset class="flex flex-col gap-2">
        <legend :class="[LABEL, 'mb-1']">{{ t('If that moment has already passed', 'Si ese momento ya ha pasado') }}</legend>
        <label class="flex items-start gap-2.5 text-[13px] text-ink-700 touch:min-h-11">
          <input type="radio" class="mt-0.5 h-4 w-4 accent-brand" :name="`if-passed-${stepId}`" :checked="config.if_passed !== 'continue'" data-test="delay-if-passed-skip" @change="b.updateStepConfig(stepId, { if_passed: 'skip' })" />
          <span>
            {{ t('Skip to the next wait', 'Saltar hasta la siguiente espera') }}
            <span class="block text-[12px] text-ink-muted">{{ t('Booked for tomorrow, they do not get the "one week before" message.', 'Quien reserva para mañana no recibe el mensaje de «una semana antes».') }}</span>
          </span>
        </label>
        <label class="flex items-start gap-2.5 text-[13px] text-ink-700 touch:min-h-11">
          <input type="radio" class="mt-0.5 h-4 w-4 accent-brand" :name="`if-passed-${stepId}`" :checked="config.if_passed === 'continue'" data-test="delay-if-passed-continue" @change="b.updateStepConfig(stepId, { if_passed: 'continue' })" />
          <span>{{ t('Carry on straight away', 'Seguir enseguida') }}</span>
        </label>
      </fieldset>
      <p :class="NOTE">{{ t('Once the visit has started, the messages after this wait are never sent.', 'Una vez empezada la cita, los mensajes de después de esta espera no se envían.') }}</p>
    </template>

    <div v-else :class="LABEL">
      {{ t('Wait for', 'Esperar') }}
      <AutomationsDurationInput :model-value="Number(config.delay_minutes) || 1440" :label="t('Wait for', 'Esperar')" test-id="delay-config" @update:model-value="b.updateStepConfig(stepId, { delay_minutes: $event })" />
    </div>
    <p :class="HINT">
      {{ t('Steps are checked every 15 minutes, so a wait shorter than that happens at the next check. Anything that must arrive seconds apart should be steps with no wait between them.', 'Los pasos se comprueban cada 15 minutos, así que una espera menor ocurre en la siguiente comprobación. Lo que deba llegar con segundos de diferencia deben ser pasos seguidos sin espera.') }}
    </p>
    <label class="flex items-start gap-2.5 text-[13px] text-ink-700 touch:min-h-11">
      <input
        type="checkbox"
        class="mt-0.5 h-4 w-4 accent-brand"
        :checked="!!quiet"
        data-test="delay-quiet-hours"
        @change="b.updateRule({ quiet_hours: ($event.target as HTMLInputElement).checked ? { ...DEFAULT_QUIET_HOURS } : null })"
      />
      <span>
        {{ quiet ? quietHoursText(t, quiet) : quietHoursText(t, DEFAULT_QUIET_HOURS) }} · {{ t('only continue in these hours (clinic time)', 'solo continuar en este horario (hora de la sede)') }}
        <span class="block text-[12px] text-ink-muted">{{ t('If the wait ends at night, the next message goes out when the window opens. Applies to the whole automation (Settings).', 'Si la espera acaba de noche, el siguiente mensaje sale cuando abre el horario. Se aplica a toda la automatización (Ajustes).') }}</span>
      </span>
    </label>
  </div>
</template>
