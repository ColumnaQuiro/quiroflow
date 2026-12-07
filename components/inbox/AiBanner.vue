<script setup lang="ts">
import { RECEPTIONIST_TRIAL_REPLIES } from '../../utils/receptionistAllowance'
// Who is answering this conversation, and the one control that changes it.
// Sits directly under the thread header so it is read before the messages
// are -- for a lead's thread and a patient's alike, from one state shape.
//
// A lead's state is explicit (leads.ai_state: handling, paused by a person,
// needs_human, blocked). A patient's is read from what happened in the
// thread (utils/inboxAiState.ts): the receptionist wrote last (handling), or
// it handed the conversation over and no person has written since
// (needs_human) -- unless a person took it over (inbox_ai_pauses), which is
// "paused" for a patient as for a lead. Without that, a person replying
// keeps it quiet for an hour, and the banner says so.
//
// Shared shape with the staff app in mind (components/ is resolved there
// too), so no `~` imports.
export type InboxAiBannerState = 'handling' | 'paused' | 'needs_human' | 'blocked' | 'none'

const props = withDefaults(defineProps<{
  state: InboxAiBannerState | null
  kind: 'lead' | 'patient'
  /** Who took the thread off the AI, once someone has (leads). */
  takenOverBy?: string | null
  /** Why it was handed over: the receptionist's own note, when there is one. */
  reason?: string | null
  /**
   * The receptionist is not writing in this clinic right now: switched off,
   * or at its monthly limit. Said in the thread, because the only other sign
   * is drafts quietly not arriving.
   */
  quiet?: 'off' | 'limit' | 'trial' | null
  /**
   * Whether to offer the way to the settings that fix a blocked channel or a
   * quiet receptionist. Off in the staff app, which has neither page: a link
   * there opened nothing.
   */
  links?: boolean
  /**
   * One line under the thread's header -- an icon, the sentence, its action
   * as a link -- for the web Inbox («lujo y simplicidad»: notices are a line,
   * never a coloured box). The longer explanation is the sentence's tooltip.
   * The staff app keeps the banners.
   */
  line?: boolean
}>(), { links: true, line: false })
defineEmits<{ takeOver: []; handBack: []; markHandled: [] }>()

const t = useT()

const quietText = computed(() => {
  if (props.quiet === 'limit') return t('The receptionist has reached its monthly reply limit, so it is not drafting or answering until the 1st.', 'La recepcionista ha llegado a su límite mensual de respuestas, así que no redacta ni contesta hasta el día 1.')
  if (props.quiet === 'trial') return t(`The receptionist has used the free trial's ${RECEPTIONIST_TRIAL_REPLIES} replies. Add it under Subscription to keep it answering.`, `La recepcionista ha usado las ${RECEPTIONIST_TRIAL_REPLIES} respuestas de la prueba. Añádela en Suscripción para que siga respondiendo.`)
  if (props.quiet === 'off') return t('The receptionist is switched off, so nothing is drafted here.', 'La recepcionista está desactivada, así que aquí no se redacta nada.')
  return ''
})
const link = 'text-ink-900 underline decoration-line-controlHover underline-offset-[3px] hover:decoration-ink-900'
</script>

<template>
  <template v-if="line">
    <div
      v-if="(state && state !== 'none') || quiet || kind === 'patient'"
      class="flex shrink-0 items-center gap-2 border-b border-line-row px-4 py-2 text-[12.5px] text-ink-500 sm:px-6"
      :data-test="state && state !== 'none' ? 'ai-banner' : quiet ? 'ai-quiet' : 'ai-banner'"
      :data-state="state && state !== 'none' ? state : quiet ? undefined : 'none'"
      :data-why="(!state || state === 'none') && quiet ? quiet : undefined"
    >
      <!-- The ink (!) where a person has something to do; the
      receptionist's spark where it is only saying who answers. -->
      <svg v-if="state === 'needs_human' || state === 'blocked' || ((!state || state === 'none') && quiet)" width="15" height="15" viewBox="0 0 16 16" class="shrink-0 text-ink-900" aria-hidden="true"><circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" stroke-width="1.4" /><path d="M8 4.8v3.6M8 10.9v.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
      <svg v-else width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" class="shrink-0 text-ink-faint" aria-hidden="true"><path d="M8 2l1.4 3.6L13 7l-3.6 1.4L8 12l-1.4-3.6L3 7l3.6-1.4z" /></svg>
      <span v-if="state === 'handling'" class="min-w-0 flex-1 truncate" :title="kind === 'lead' ? t('It will qualify the enquiry and offer appointment times, and hand over if it hits one of your escalation rules.', 'Cualificará la consulta y ofrecerá horarios, y cederá el control si se cumple una de tus reglas de escalado.') : t('It answered last. If you reply, it stays quiet in this conversation for an hour, and hands over if it hits one of your escalation rules.', 'Respondió la última. Si contestas tú, se calla en esta conversación durante una hora, y cede el control si se cumple una de tus reglas de escalado.')">
        {{ t('The AI receptionist answers in this conversation', 'La recepcionista IA contesta en esta conversación') }}
      </span>
      <span v-else-if="state === 'paused'" class="min-w-0 flex-1 truncate">
        <template v-if="takenOverBy">{{ t(`AI paused: ${takenOverBy} took over. It won't reply until someone hands it back.`, `IA en pausa: ${takenOverBy} ha tomado el control. No responderá hasta que alguien se la devuelva.`) }}</template>
        <template v-else>{{ t("AI paused: a person took over. It won't reply until someone hands it back.", 'IA en pausa: una persona ha tomado el control. No responderá hasta que alguien se la devuelva.') }}</template>
      </span>
      <span v-else-if="state === 'needs_human'" class="min-w-0 flex-1 text-ink-900">
        {{ t('The receptionist handed this to a person', 'La recepcionista ha pasado esta conversación a una persona') }}<span class="text-ink-500"> · <span data-test="ai-banner-reason"><template v-if="reason">{{ reason }}</template><template v-else>{{ t('It stopped answering here and is waiting for one of you.', 'Ha dejado de responder aquí y espera a alguien del equipo.') }}</template></span></span>
      </span>
      <span v-else-if="state === 'blocked'" class="min-w-0 flex-1 text-ink-900">{{ t('Nothing can be sent until the channel is reconnected.', 'No se puede enviar nada hasta reconectar el canal.') }}</span>
      <span v-else-if="quiet" class="min-w-0 flex-1">{{ quietText }}</span>
      <span v-else class="min-w-0 flex-1 truncate">{{ t('The receptionist answers here when they write.', 'La recepcionista responde aquí cuando escriban.') }}</span>

      <span class="flex shrink-0 items-center gap-3">
        <button v-if="state === 'handling' || ((!state || state === 'none') && !quiet && kind === 'patient') || (state === 'needs_human' && kind === 'patient')" type="button" :class="link" data-test="take-over" @click="$emit('takeOver')">
          {{ t('Take over', 'Tomar el control') }}
        </button>
        <button v-if="state === 'paused' || (state === 'needs_human' && kind === 'lead')" type="button" :class="link" data-test="hand-back" @click="$emit('handBack')">
          {{ t('Hand back to AI', 'Devolver a la IA') }}
        </button>
        <button v-if="state === 'needs_human'" type="button" :class="link" data-test="mark-handled" @click="$emit('markHandled')">
          {{ t("I've handled it", 'Ya lo he atendido') }}
        </button>
        <NuxtLink v-if="state === 'blocked' && links" to="/settings/whatsapp" :class="link">{{ t('Reconnect number', 'Reconectar número') }}</NuxtLink>
        <NuxtLink v-else-if="(!state || state === 'none') && quiet && links" to="/growth/receptionist" :class="link">{{ t('Receptionist settings', 'Ajustes de la recepcionista') }}</NuxtLink>
      </span>
    </div>
  </template>
  <template v-else>
  <div
    v-if="state === 'handling'"
    class="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-brand-tintBorder bg-brand-tint px-4 py-2.5"
    data-test="ai-banner"
    data-state="handling"
  >
    <div class="flex min-w-0 items-start gap-2.5">
      <span class="mt-px flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[6px] bg-brand text-[11px] font-semibold text-brand-on">AI</span>
      <div class="flex min-w-0 flex-col">
        <span class="text-[12.5px] font-normal text-brand-text">{{ t('AI is handling this conversation', 'La IA está gestionando esta conversación') }}</span>
        <span class="text-[11.5px] text-ink-muted">
          <template v-if="kind === 'lead'">{{ t('It will qualify the enquiry and offer appointment times, and hand over if it hits one of your escalation rules.', 'Cualificará la consulta y ofrecerá horarios, y cederá el control si se cumple una de tus reglas de escalado.') }}</template>
          <template v-else>{{ t('It answered last. If you reply, it stays quiet in this conversation for an hour, and hands over if it hits one of your escalation rules.', 'Respondió la última. Si contestas tú, se calla en esta conversación durante una hora, y cede el control si se cumple una de tus reglas de escalado.') }}</template>
        </span>
      </div>
    </div>
    <UiBtn variant="primary" size="sm" data-test="take-over" @click="$emit('takeOver')">
      {{ t('Take over', 'Tomar el control') }}
    </UiBtn>
  </div>

  <div
    v-else-if="state === 'paused'"
    class="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line bg-surface-subtle px-4 py-2.5"
    data-test="ai-banner"
    data-state="paused"
  >
    <div class="flex min-w-0 items-center gap-2.5">
      <span class="h-1.5 w-1.5 shrink-0 rounded-full bg-warning-accent" />
      <!-- Named, not just "a colleague". Two people answering the same
      escalated thread is the failure this control exists to prevent, and the
      second one needs to see who already has it. -->
      <span class="text-[12px] text-ink-muted">
        <template v-if="takenOverBy">{{ t(`AI paused: ${takenOverBy} took over. It won't reply until someone hands it back.`, `IA en pausa: ${takenOverBy} ha tomado el control. No responderá hasta que alguien se la devuelva.`) }}</template>
        <template v-else>{{ t("AI paused: a person took over. It won't reply until someone hands it back.", 'IA en pausa: una persona ha tomado el control. No responderá hasta que alguien se la devuelva.') }}</template>
      </span>
    </div>
    <button type="button" class="shrink-0 text-[11.5px] font-normal text-brand-text hover:underline" data-test="hand-back" @click="$emit('handBack')">
      {{ t('Hand back to AI', 'Devolver a la IA') }}
    </button>
  </div>

  <!-- Handed over: why, and what to do once it is dealt with. It used to say
  only that the AI had stopped, with no reason and no way out, so a lead
  handed over stayed "Needs human" for ever. -->
  <div
    v-else-if="state === 'needs_human'"
    class="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-warning-border bg-warning-bg px-4 py-2.5"
    data-test="ai-banner"
    data-state="needs_human"
  >
    <div class="flex min-w-0 items-start gap-2.5">
      <span class="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-warning-accent" />
      <div class="flex min-w-0 flex-col">
        <span class="text-[12.5px] font-normal text-warning-text">{{ t('The receptionist handed this to a person', 'La recepcionista ha pasado esta conversación a una persona') }}</span>
        <span class="text-[11.5px] text-warning-text" data-test="ai-banner-reason">
          <template v-if="reason">{{ reason }}</template>
          <template v-else>{{ t('It stopped answering here and is waiting for one of you.', 'Ha dejado de responder aquí y espera a alguien del equipo.') }}</template>
        </span>
      </div>
    </div>
    <div class="flex shrink-0 items-center gap-3">
      <button v-if="kind === 'lead'" type="button" class="text-[11.5px] font-normal text-warning-text hover:underline" data-test="hand-back" @click="$emit('handBack')">
        {{ t('Hand back to AI', 'Devolver a la IA') }}
      </button>
      <!-- A patient's handover lifts once somebody writes; taking it over
      keeps the receptionist out after that too. -->
      <button v-else type="button" class="text-[11.5px] font-normal text-warning-text hover:underline" data-test="take-over" @click="$emit('takeOver')">
        {{ t('Take over', 'Tomar el control') }}
      </button>
      <UiBtn variant="secondary" size="sm" data-test="mark-handled" @click="$emit('markHandled')">
        {{ t("I've handled it", 'Ya lo he atendido') }}
      </UiBtn>
    </div>
  </div>

  <div
    v-else-if="state === 'blocked'"
    class="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-danger-border bg-danger-bg px-4 py-2.5"
    data-test="ai-banner"
    data-state="blocked"
  >
    <div class="flex min-w-0 items-center gap-2.5">
      <span class="h-1.5 w-1.5 shrink-0 rounded-full bg-danger-text" />
      <span class="text-[12px] text-danger-text">{{ t('Nothing can be sent until the channel is reconnected.', 'No se puede enviar nada hasta reconectar el canal.') }}</span>
    </div>
    <NuxtLink v-if="links" to="/settings/whatsapp" class="shrink-0 text-[11.5px] font-normal text-danger-text hover:underline">
      {{ t('Reconnect number', 'Reconectar número') }} →
    </NuxtLink>
  </div>

  <!-- Nothing to say about this thread, but something about the receptionist
  itself that explains why no draft is coming. -->
  <div
    v-else-if="quiet"
    class="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line bg-surface-subtle px-4 py-2"
    data-test="ai-quiet"
    :data-why="quiet"
  >
    <span class="text-[11.5px] text-ink-muted">{{ quietText }}</span>
    <NuxtLink v-if="links" to="/growth/receptionist" class="shrink-0 text-[11.5px] font-normal text-brand-text hover:underline">{{ t('Receptionist settings', 'Ajustes de la recepcionista') }} →</NuxtLink>
  </div>

  <!-- A patient's conversation the receptionist has not written in lately:
  it will answer here when they write. The way to keep it out before it
  does, for a conversation a person is dealing with by hand. -->
  <div
    v-else-if="kind === 'patient' && (state === 'none' || state === null)"
    class="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-1.5"
    data-test="ai-banner"
    data-state="none"
  >
    <span class="text-[11.5px] text-ink-muted">{{ t('The receptionist answers here when they write.', 'La recepcionista responde aquí cuando escriban.') }}</span>
    <button type="button" class="shrink-0 text-[11.5px] font-normal text-brand-text hover:underline" data-test="take-over" @click="$emit('takeOver')">
      {{ t('Take over', 'Tomar el control') }}
    </button>
  </div>
  </template>
</template>
