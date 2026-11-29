<script setup lang="ts">
import { defaultConfig, isBroadcastRule } from '~/composables/useAutomationBuilder'
import { defaultAtom } from '~/utils/automationTrigger'
import { chainOf } from '~/utils/automationTree'
import { FIELD, HINT } from '~/utils/automationUi'

// Step 1 of the builder: what it is -- a one-off send or an automation, each
// with a line saying what that means -- its name, and the channel of its first
// message. The kind is chosen first because it decides what step 2 asks: a
// day and a time, or what starts it.
//
// A one-off send is a group checked once (isBroadcastRule); an automation is
// anything else. Changing kind changes the trigger, so step 2 starts from a
// sensible default rather than from the other kind's settings.

const emit = defineEmits<{ next: [] }>()
const b = useBuilder()
const t = useT()

const rule = computed(() => b.draft.value.rule)
const kind = computed<'send' | 'automation'>(() => (isBroadcastRule(rule.value) ? 'send' : 'automation'))

function chooseKind(next: 'send' | 'automation') {
  if (next === kind.value) return
  if (next === 'send') {
    if (rule.value.trigger.subject !== 'group') b.setTrigger(defaultAtom('group', 'scheduled'))
    const segment = b.draft.value.rule.segment ?? { filters: {} }
    // A send reaches who accepted marketing unless someone decides otherwise, as a new send does.
    b.updateRule({ segment: { ...segment, schedule: { kind: 'once' }, reentry_days: null }, entry_mode: 'once_ever', is_marketing: true, service_reason: null })
  } else {
    // A send turned into an automation keeps its group and looks for it every day.
    const segment = b.draft.value.rule.segment ?? { filters: {} }
    b.updateRule({ segment: { ...segment, schedule: { kind: 'daily', time: '10:00' } } })
  }
}

// The channel of the first message on the main path. It can be switched
// while that message is still empty; once written, it is changed on the canvas.
const MESSAGE_TYPES = ['whatsapp_template', 'email']
const firstMessage = computed(() => chainOf(b.draft.value.steps, null, null).find((s) => MESSAGE_TYPES.includes(s.action_type)) ?? null)
const pristine = computed(() => !firstMessage.value || JSON.stringify(firstMessage.value.config) === JSON.stringify(defaultConfig(firstMessage.value.action_type)))
function chooseChannel(type: string) {
  const step = firstMessage.value
  if (step?.action_type === type) return
  if (step) {
    if (!pristine.value) return
    step.action_type = type
    b.replaceStepConfig(step.id, defaultConfig(type))
    return
  }
  const first = chainOf(b.draft.value.steps, null, null)[0] ?? null
  b.addStep({ x: 0, y: 0, parentId: null, branch: null, index: 0, afterId: null, beforeId: first?.id ?? null }, type)
  b.selection.value = { kind: 'trigger' }
}

const CARD = 'flex w-full flex-col gap-2 rounded-card border bg-surface p-4 text-left transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11'
const cardClass = (on: boolean) => (on ? 'border-brand ring-2 ring-brand/20' : 'border-line-control hover:border-line-controlHover')
</script>

<template>
  <div class="min-h-0 flex-1 overflow-y-auto p-4 pb-24 sm:p-6" data-test="setup-type">
    <div class="mx-auto flex max-w-[760px] flex-col gap-5">
      <section class="flex flex-col gap-5 rounded-card border border-line bg-surface p-5 shadow-card sm:p-6">
        <div class="flex flex-col gap-1">
          <span class="text-[11px] font-[640] uppercase tracking-[.07em] text-ink-muted2">{{ t('Step 1 of 4', 'Paso 1 de 4') }}</span>
          <h2 class="text-[20px] font-semibold tracking-tightTitle text-ink-900">{{ t('What do you want to create?', '¿Qué quieres crear?') }}</h2>
          <p :class="HINT">{{ t('Choose the kind first: what the next steps ask depends on it.', 'Elige primero el tipo: de él depende lo que te preguntamos en los pasos siguientes.') }}</p>
        </div>

        <div class="grid gap-3 sm:grid-cols-2" role="radiogroup" :aria-label="t('Kind', 'Tipo')">
          <button type="button" role="radio" :aria-checked="kind === 'send'" :class="[CARD, cardClass(kind === 'send')]" data-test="setup-kind-send" @click="chooseKind('send')">
            <span class="text-[15px] font-semibold text-ink-900">{{ t('One-off send', 'Envío puntual') }}</span>
            <span class="text-[13px] leading-snug text-ink-700">{{ t('One message, once, to a group of patients. It goes out now or on the day and at the time you choose.', 'Un mensaje, una sola vez, a un grupo de pacientes. Sale ahora o el día y la hora que elijas.') }}</span>
            <span :class="HINT">{{ t('E.g. Christmas opening hours, a workshop, a seasonal offer.', 'Ej.: horario de Navidad, un taller, una oferta de temporada.') }}</span>
            <UiPill class="self-start">{{ t('Whoever joins the group later does not get it', 'Quien entre en el grupo después no lo recibe') }}</UiPill>
          </button>
          <button type="button" role="radio" :aria-checked="kind === 'automation'" :class="[CARD, cardClass(kind === 'automation')]" data-test="setup-kind-automation" @click="chooseKind('automation')">
            <span class="text-[15px] font-semibold text-ink-900">{{ t('Automation', 'Automatización') }}</span>
            <span class="text-[13px] leading-snug text-ink-700">{{ t('Runs by itself, with no end date. Every patient who meets the conditions, or to whom something happens (a completed visit, their birthday), gets the message at the right moment.', 'Funciona sola y sin fecha de fin. Cada paciente que cumpla las condiciones, o al que le pase algo (completar una cita, su cumpleaños), recibe el mensaje en su momento.') }}</span>
            <span :class="HINT">{{ t('E.g. win back whoever has not come in for 3 months, birthday wishes, asking for a review.', 'Ej.: recuperar a quien lleva 3 meses sin venir, felicitar el cumpleaños, pedir una reseña.') }}</span>
            <UiPill tone="brand" class="self-start">{{ t('Keeps sending to whoever joins later', 'Sigue enviando a quien entre más adelante') }}</UiPill>
          </button>
        </div>

        <div class="h-px bg-line-divider" />

        <label class="flex flex-col gap-1.5 text-[13px] font-semibold text-ink-900">
          {{ t('Name', 'Nombre') }}
          <input :class="FIELD" :value="rule.name" data-test="setup-name" @input="b.updateRule({ name: ($event.target as HTMLInputElement).value })" />
          <span :class="HINT" class="font-normal">{{ t('Only your team sees it. Patients never do.', 'Solo lo ve tu equipo. El paciente no lo ve nunca.') }}</span>
        </label>

        <div class="flex flex-col gap-2">
          <span class="text-[13px] font-semibold text-ink-900">{{ t('Channel of the first message', 'Canal del primer mensaje') }}</span>
          <div class="grid gap-2.5 sm:grid-cols-2" role="radiogroup" :aria-label="t('Channel', 'Canal')">
            <button
              v-for="c in [
                { type: 'whatsapp_template', label: 'WhatsApp', hint: t('A template approved by Meta', 'Una plantilla aprobada por Meta') },
                { type: 'email', label: 'Email', hint: t('Subject and a designed body', 'Asunto y cuerpo con diseño') },
              ]"
              :key="c.type"
              type="button"
              role="radio"
              :aria-checked="firstMessage?.action_type === c.type"
              :disabled="!pristine && firstMessage?.action_type !== c.type"
              :class="[CARD, cardClass(firstMessage?.action_type === c.type), 'disabled:cursor-not-allowed disabled:opacity-50']"
              :data-test="`setup-channel-${c.type}`"
              @click="chooseChannel(c.type)"
            >
              <span class="text-[14px] font-semibold text-ink-900">{{ c.label }}</span>
              <span :class="HINT">{{ c.hint }}</span>
            </button>
          </div>
          <p v-if="!pristine" :class="HINT">{{ t('The first message is already written: change it, or add more, on the flow.', 'El primer mensaje ya está escrito: cámbialo, o añade más, en el flujo.') }}</p>
          <p v-else :class="HINT">{{ t('More messages, waits and branches ("if they did not book…") are added on the flow, in step 3.', 'Más mensajes, esperas y ramas («si no reservó…») se añaden en el flujo, en el paso 3.') }}</p>
        </div>
      </section>

      <div class="flex justify-end">
        <UiBtn variant="primary" data-test="setup-next" @click="emit('next')">{{ t('Next: when', 'Siguiente: cuándo') }}</UiBtn>
      </div>
    </div>
  </div>
</template>
