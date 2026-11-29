<script setup lang="ts">
import { isBroadcastRule } from '~/composables/useAutomationBuilder'
import { defaultAtom, momentsOf, TRIGGER_SUBJECTS, type TriggerSubject } from '~/utils/automationTrigger'
import { HINT } from '~/utils/automationUi'

// Step 2 of the builder: when it goes.
//
// A one-off send: now or on a day and at a time, spread over several days if
// the list is long (AutomationsTriggerPanel, section "when").
//
// An automation: what starts it -- a patient meeting some conditions (a group
// looked for every day: the conditions themselves are its entry node, step 3,
// and can start from a saved segment) or something happening to them (the
// triggers: a completed visit, a birthday, an unpaid invoice) -- then whether
// they can get it more than once, the days and hours it may send in, and what
// takes them out of it.

const emit = defineEmits<{ back: []; next: [] }>()
const b = useBuilder()
const t = useT()

const rule = computed(() => b.draft.value.rule)
const send = computed(() => isBroadcastRule(rule.value))
const startsBy = computed<'conditions' | 'event'>(() => (rule.value.trigger.subject === 'group' ? 'conditions' : 'event'))

function chooseStart(next: 'conditions' | 'event') {
  if (next === startsBy.value) return
  if (next === 'conditions') {
    b.setTrigger(defaultAtom('group', 'scheduled'))
    const segment = b.draft.value.rule.segment ?? { filters: {} }
    b.updateRule({ segment: { ...segment, schedule: { kind: 'daily', time: '10:00' } } })
  } else {
    // The first subject that is not for Growth only, at its first moment.
    const subject = (TRIGGER_SUBJECTS.find((s) => !s.growth) ?? TRIGGER_SUBJECTS[0]!).subject as TriggerSubject
    const first = momentsOf(subject)[0]
    if (first) b.setTrigger(defaultAtom(subject, first.moment))
  }
}

const CARD = 'flex w-full gap-3 rounded-card border bg-surface p-4 text-left transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11'
const cardClass = (on: boolean) => (on ? 'border-brand ring-2 ring-brand/20' : 'border-line-control hover:border-line-controlHover')
const SECTION_CARD = 'flex flex-col gap-1 rounded-card border border-line bg-surface p-5 shadow-card sm:p-6'
</script>

<template>
  <div class="min-h-0 flex-1 overflow-y-auto p-4 pb-24 sm:p-6" data-test="setup-when">
    <div class="mx-auto flex max-w-[760px] flex-col gap-5">
      <section :class="SECTION_CARD" class="gap-4">
        <div class="flex flex-col gap-1">
          <span class="text-[11px] font-[640] uppercase tracking-[.07em] text-ink-muted2">{{ send ? t('Step 2 of 4 · One-off send', 'Paso 2 de 4 · Envío puntual') : t('Step 2 of 4 · Automation', 'Paso 2 de 4 · Automatización') }}</span>
          <h2 class="text-[20px] font-semibold tracking-tightTitle text-ink-900">{{ send ? t('When does it go out?', '¿Cuándo sale?') : t('What starts it?', '¿Qué la pone en marcha?') }}</h2>
          <p :class="HINT">
            {{ send
              ? t('It goes out once. It reaches whoever meets the conditions at that moment, not whoever joins later.', 'Sale una sola vez. Lo reciben quienes cumplan las condiciones en ese momento, no los que entren después.')
              : t('An automation has no date. Choose what makes a patient receive it.', 'Una automatización no tiene fecha. Elige qué hace que un paciente la reciba.') }}
          </p>
        </div>

        <div v-if="!send" class="flex flex-col gap-2.5" role="radiogroup" :aria-label="t('What starts it', 'Qué la pone en marcha')">
          <button type="button" role="radio" :aria-checked="startsBy === 'conditions'" :class="[CARD, cardClass(startsBy === 'conditions')]" data-test="setup-start-conditions" @click="chooseStart('conditions')">
            <span class="flex flex-col gap-1">
              <span class="text-[14.5px] font-semibold text-ink-900">{{ t('The patient meets some conditions', 'El paciente cumple unas condiciones') }}</span>
              <span class="text-[13px] leading-snug text-ink-700">{{ t('They get it when they enter the group you define in step 3, e.g. "has not come in for 90 days". The group is dynamic: it is looked at again on schedule, and whoever enters gets it.', 'Le llega cuando entra en el grupo que defines en el paso 3, por ejemplo «lleva 90 días sin venir». El grupo es dinámico: se revisa según el horario y quien entra, lo recibe.') }}</span>
              <span :class="HINT">{{ t('You can start from a saved segment.', 'Puedes partir de un segmento guardado.') }}</span>
            </span>
          </button>
          <button type="button" role="radio" :aria-checked="startsBy === 'event'" :class="[CARD, cardClass(startsBy === 'event')]" data-test="setup-start-event" @click="chooseStart('event')">
            <span class="flex flex-col gap-1">
              <span class="text-[14.5px] font-semibold text-ink-900">{{ t('Something happens', 'Pasa algo concreto') }}</span>
              <span class="text-[13px] leading-snug text-ink-700">{{ t('At the moment it happens: a completed visit, their birthday, an unpaid invoice, a form filled in, a new lead…', 'En el momento en que ocurre: una cita completada, su cumpleaños, una factura sin pagar, un formulario rellenado, un lead nuevo…') }}</span>
              <span :class="HINT">{{ t('In step 3 you can narrow it down (e.g. first visits only).', 'En el paso 3 puedes acotarlo (por ejemplo, solo primeras visitas).') }}</span>
            </span>
          </button>
        </div>

        <AutomationsTriggerPanel section="when" hide-group />
      </section>

      <section :class="SECTION_CARD">
        <h3 class="text-[15px] font-semibold tracking-tightTitle text-ink-900">{{ t('Days and hours it may send in', 'Días y horas en que puede salir') }}</h3>
        <p class="mb-1 text-[13px] text-ink-500">{{ t('Messages never go out at night.', 'Los mensajes nunca salen de noche.') }}</p>
        <AutomationsQuietHours />
      </section>

      <section v-if="!send" :class="SECTION_CARD">
        <h3 class="text-[15px] font-semibold tracking-tightTitle text-ink-900">{{ t('Stops getting messages if…', 'Deja de recibir mensajes si…') }}</h3>
        <p class="mb-1 text-[13px] text-ink-500">{{ t('With several steps, they leave as soon as any of these happens.', 'Si tiene varios pasos, sale en cuanto pase cualquiera de estas cosas.') }}</p>
        <AutomationsExitOn />
      </section>

      <div class="flex justify-between gap-2">
        <UiBtn data-test="setup-back" @click="emit('back')">{{ t('Back', 'Atrás') }}</UiBtn>
        <UiBtn variant="primary" data-test="setup-next" @click="emit('next')">{{ t('Next: the flow', 'Siguiente: el flujo') }}</UiBtn>
      </div>
    </div>
  </div>
</template>
