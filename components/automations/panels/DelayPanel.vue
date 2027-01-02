<script setup lang="ts">
import { quietHoursText } from '~/utils/automationCatalog'
import { isVisitWait } from '~/utils/automationTiming'
import { momentDef } from '~/utils/automationTrigger'
import { CHECK, CHECK_ROW, DIVIDER, HINT, LINE, SECTION } from '~/utils/automationUi'

// Wait before the next step: for a while ("2 days"), or until some time
// before the visit the automation is about ("1 day before the appointment").
// Since the automation engine, this waits for patients as it always did for
// leads.

const props = defineProps<{ stepId: string }>()
const emit = defineEmits<{ settings: [] }>()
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
  <div class="flex flex-col gap-6">
    <div class="flex flex-col gap-3.5" role="radiogroup" :aria-label="t('How long', 'Cuánto')">
      <span :class="[SECTION, 'flex items-center gap-1']">
        {{ t('How long', 'Cuánto') }}
        <UiInfoTip :text="t('Steps are checked every 15 minutes, so a shorter wait ends at the next check. For messages that must arrive seconds apart, put no wait between them.', 'Los pasos se revisan cada 15 minutos, así que una espera más corta acaba en la siguiente revisión. Para que dos mensajes lleguen seguidos, no pongas espera entre ellos.')" />
      </span>

      <div class="flex flex-col gap-2.5">
        <label v-if="hasVisit || untilVisit" :class="CHECK_ROW">
          <input type="radio" :name="`delay-mode-${stepId}`" :class="CHECK" :checked="!untilVisit" data-test="delay-mode-for" @change="setMode(false)" />
          {{ t('For a while', 'Un tiempo') }}
        </label>
        <div v-if="!untilVisit" :class="hasVisit ? 'pl-7' : ''">
          <AutomationsDurationInput :model-value="Number(config.delay_minutes) || 1440" :label="t('Wait for', 'Esperar')" test-id="delay-config" @update:model-value="b.updateStepConfig(stepId, { delay_minutes: $event })" />
        </div>
      </div>

      <div v-if="hasVisit || untilVisit" class="flex flex-col gap-2.5">
        <div class="flex items-center gap-1">
          <label :class="CHECK_ROW">
            <input type="radio" :name="`delay-mode-${stepId}`" :class="CHECK" :checked="untilVisit" data-test="delay-mode-visit" @change="setMode(true)" />
            {{ t('Until a while before their visit', 'Hasta un rato antes de su cita') }}
          </label>
          <UiInfoTip :text="t('Counted back from the start of the visit. If it moves, the wait moves with it; if it is cancelled, the automation stops. Once the visit has started, the messages after this wait are not sent.', 'Se cuenta hacia atrás desde la hora de la cita. Si la cita cambia, la espera cambia con ella; si se cancela, la automatización se para. Una vez empezada la cita, los mensajes de después de esta espera no se envían.')" />
        </div>
        <div v-if="untilVisit" class="flex flex-col gap-4 pl-7">
          <AutomationsDurationInput
            :model-value="Number(config.before_visit_minutes) || 1440"
            :label="t('How long before the visit', 'Cuánto antes de la cita')"
            :suffix="t('before', 'antes')"
            test-id="delay-before-visit"
            @update:model-value="b.updateStepConfig(stepId, { before_visit_minutes: $event })"
          />
          <div class="flex flex-col gap-2.5" role="radiogroup" :aria-label="t('If that moment has already passed', 'Si ese momento ya ha pasado')">
            <span :class="SECTION">{{ t('If that moment has already passed', 'Si ese momento ya ha pasado') }}</span>
            <label :class="CHECK_ROW">
              <input type="radio" :class="CHECK" :name="`if-passed-${stepId}`" :checked="config.if_passed !== 'continue'" data-test="delay-if-passed-skip" @change="b.updateStepConfig(stepId, { if_passed: 'skip' })" />
              <span class="flex flex-col gap-0.5">
                {{ t('Skip to the next wait', 'Saltar hasta la siguiente espera') }}
                <span :class="HINT">{{ t('Booked for tomorrow, they do not get the "one week before" message.', 'Quien reserva para mañana no recibe el mensaje de «una semana antes».') }}</span>
              </span>
            </label>
            <label :class="CHECK_ROW">
              <input type="radio" :class="CHECK" :name="`if-passed-${stepId}`" :checked="config.if_passed === 'continue'" data-test="delay-if-passed-continue" @change="b.updateStepConfig(stepId, { if_passed: 'continue' })" />
              {{ t('Carry on straight away', 'Seguir enseguida') }}
            </label>
          </div>
        </div>
      </div>
    </div>

    <div :class="DIVIDER" />

    <div class="flex flex-col gap-1.5" data-test="delay-quiet-hours">
      <span :class="SECTION">{{ t('Hours', 'Horario') }}</span>
      <div class="flex items-start justify-between gap-4">
        <span :class="LINE">{{ quiet ? quietHoursText(t, quiet) : t('Carries on at any time', 'Sigue a cualquier hora') }}</span>
        <UiBtn variant="link" tone="ink" inline class="shrink-0" data-test="delay-hours-settings" @click="emit('settings')">{{ t('Change in Settings', 'Cambiar en Ajustes') }}</UiBtn>
      </div>
      <p v-if="quiet" :class="HINT">{{ t('If the wait ends at night, the next message goes out when the hours open. Applies to the whole automation.', 'Si la espera acaba de noche, el siguiente mensaje sale cuando se abre el horario. Vale para toda la automatización.') }}</p>
    </div>
  </div>
</template>
