<script setup lang="ts">
// "Enviar": the one dialog every screen opens to send something to a patient.
// The ways they can be reached are its rows, with their own ticked; under them
// the message exactly as they will read it; and the link, to paste anywhere
// else. It says nothing about channels the clinic does not have.
//
// The screen gives it the words (`messages`, one per channel, or `v-model:text`
// when they are typed here) and the send. A channel whose message is made of
// something else -- an approved WhatsApp template -- draws it in the
// `whatsapp` slot.
//
// Shared by web and the staff app, so no store of either in here.
import type { SendPurpose } from '../../composables/useSendRoutes'
import { sendBlockerText, sendChannelName, type SendChannel, type SendRoutes } from '../../utils/sendRoutes'

type Need = Parameters<ReturnType<typeof usePermission>['can']>[0]

const props = withDefaults(
  defineProps<{
    /** Null while the screen is still finding out who it goes to. */
    patientId: string | null
    title: string
    /** The channels this can go on: a PDF is no text message. */
    only?: SendChannel[]
    /** The permission each channel asks for, where it is not the usual one (SEND_NEEDS); null for none. */
    needs?: Partial<Record<SendChannel, Need | null>>
    /** What they will read, per channel. Null while it is being written; left out when there is nothing to show (a PDF). */
    messages?: Partial<Record<SendChannel, string>> | null
    /** Typed here instead: v-model:text, and v-model:subject for the email. */
    editable?: boolean
    /** To copy instead of sending. */
    link?: string | null
    /** Why a channel cannot take this message, beyond the patient: no template chosen for it. */
    blocked?: Partial<Record<SendChannel, string>>
    /** The `whatsapp` slot's own say on whether it is ready. */
    ready?: boolean
    purpose?: SendPurpose
    /** `to` is where it goes, as the row shows it. */
    send: (channel: SendChannel, to: string | null) => Promise<unknown>
    cy?: string
  }>(),
  { only: () => ['sms', 'whatsapp', 'email'], needs: undefined, messages: undefined, editable: false, link: null, blocked: undefined, ready: true, purpose: 'person', cy: 'send-dialog' },
)
const emit = defineEmits<{ close: []; sent: [SendChannel]; copied: [] }>()
const text = defineModel<string>('text', { default: '' })
const subject = defineModel<string>('subject', { default: '' })
const channel = defineModel<SendChannel | null>('channel', { default: null })
const slots = defineSlots<{ before?: () => unknown; whatsapp?: () => unknown; after?: () => unknown; error?: (p: { channel: SendChannel | null }) => unknown }>()

const t = useT()
const { can } = usePermission()
const { showToast } = useToast()

const { answer, failed, load } = useSendRoutes(() => props.patientId, props.purpose)
const sendable = computed<SendRoutes | null>(() => {
  if (!answer.value) return null
  return sendableRoutes(answer.value, props.only, (c) => props.needs?.[c] === null || can(props.needs?.[c] ?? SEND_NEEDS[c]))
})
const works = (c: SendChannel) => !!sendable.value?.routes.some((r) => r.channel === c && !r.blocker) && !props.blocked?.[c]
const options = computed(() =>
  (sendable.value?.routes ?? [])
    .map((r) => ({
      value: r.channel,
      label: sendChannelName(r.channel, t),
      end: r.to ?? undefined,
      disabled: !works(r.channel),
      note: r.blocker ? sendBlockerText(r.blocker, t) : props.blocked?.[r.channel],
      cy: `send-channel-${r.channel}`,
    }))
    .sort((a, b) => Number(a.disabled) - Number(b.disabled)),
)
const nowhere = computed(() => !!sendable.value && options.value.every((o) => o.disabled))
// Theirs, until somebody chooses; and never one that stopped working.
watch(
  [sendable, () => props.blocked],
  () => {
    if (channel.value && works(channel.value)) return
    channel.value = (options.value.find((o) => !o.disabled)?.value as SendChannel | undefined) ?? null
  },
  { immediate: true },
)

const ownSlot = computed(() => channel.value === 'whatsapp' && !!slots.whatsapp)
const message = computed(() => (channel.value ? (props.messages?.[channel.value] ?? null) : null))
const canSend = computed(() => {
  if (!channel.value || busy.value) return false
  if (ownSlot.value) return props.ready
  if (props.editable) return !!text.value.trim()
  return props.messages === undefined || !!message.value
})

const busy = ref(false)
const error = ref('')
watch(channel, () => (error.value = ''))
async function submit() {
  const chosen = channel.value
  if (!chosen || !canSend.value) return
  busy.value = true
  error.value = ''
  try {
    await props.send(chosen, sendable.value?.routes.find((r) => r.channel === chosen)?.to ?? null)
    emit('sent', chosen)
  } catch (err: any) {
    error.value = err?.sendMessage ?? withServerDetail(t('The message was not sent.', 'El mensaje no se ha enviado.'), err, t('Detail:', 'Detalle:'))
  } finally {
    busy.value = false
  }
}
async function copy() {
  if (!props.link) return
  try {
    await navigator.clipboard.writeText(props.link)
    showToast(t('Link copied', 'Enlace copiado'))
    emit('copied')
  } catch {
    error.value = t('The link could not be copied. Try again.', 'No se pudo copiar el enlace. Inténtalo de nuevo.')
  }
}
const fieldId = useId()
</script>

<template>
  <UiModal :title="title" size="md" :busy="busy" :keep-on-backdrop="editable && !!text.trim()" :cy="cy" @close="emit('close')">
    <div class="flex flex-col gap-5">
      <slot name="before" />

      <div aria-live="polite">
        <p v-if="failed" class="text-[13px] text-danger-text" data-cy="send-routes-failed">
          {{ t('How to reach them could not be read.', 'No se ha podido leer cómo escribirle.') }}
          <UiBtn variant="link" tone="inherit" @click="load">{{ t('Try again', 'Reintentar') }}</UiBtn>
        </p>
        <UiSkeleton v-else-if="!sendable" class="h-[84px] w-full rounded-ctl" data-cy="send-loading" />
        <template v-else>
          <UiRadioRows
            :model-value="channel ?? undefined"
            :options="options"
            :label="t('How to send it', 'Cómo enviarlo')"
            :disabled="busy"
            data-cy="send-channels"
            @update:model-value="channel = ($event as SendChannel) ?? null"
          />
          <p v-if="nowhere" class="mt-3 text-[13px] leading-relaxed text-ink-700" data-cy="send-nowhere">
            {{ link ? t('It cannot be sent from here. You can copy the link.', 'No se puede enviar desde aquí. Puedes copiar el enlace.') : t('There is no way to write to them from here.', 'No hay forma de escribirle desde aquí.') }}
          </p>
        </template>
      </div>

      <div v-if="channel">
        <slot v-if="ownSlot" name="whatsapp" />
        <div v-else-if="editable" class="flex flex-col gap-3">
          <div v-if="channel === 'email'">
            <label :for="`${fieldId}-subject`" class="block pb-1.5 text-[13px] text-ink-muted">{{ t('Subject', 'Asunto') }}</label>
            <UiInput :id="`${fieldId}-subject`" v-model="subject" type="text" class="w-full" data-cy="send-subject" />
          </div>
          <div>
            <label :for="`${fieldId}-text`" class="block pb-1.5 text-[13px] text-ink-muted">{{ t('Message', 'Mensaje') }}</label>
            <UiTextarea :id="`${fieldId}-text`" v-model="text" rows="5" :maxlength="channel === 'sms' ? 1000 : undefined" class="w-full" data-cy="send-text" />
          </div>
        </div>
        <template v-else-if="messages !== undefined">
          <p class="pb-1.5 text-[13px] text-ink-muted">{{ t('Message', 'Mensaje') }}</p>
          <p v-if="message" class="whitespace-pre-line rounded-ctl border border-line px-3 py-2.5 text-[13px] leading-relaxed text-ink-900 [overflow-wrap:anywhere]" data-cy="send-message">{{ message }}</p>
          <UiSkeleton v-else class="h-[96px] w-full rounded-ctl" />
        </template>
      </div>

      <slot name="after" />
      <div v-if="error" role="alert" class="text-[13px] text-danger-text" data-cy="send-error">
        {{ error }}
        <slot name="error" :channel="channel" />
      </div>
    </div>

    <template #footer>
      <UiBtn v-if="link" :variant="nowhere ? 'primary' : 'link'" :tone="nowhere ? undefined : 'ink'" :class="nowhere ? 'order-last' : 'mr-auto underline'" :disabled="busy" data-cy="send-copy" @click="copy">{{ t('Copy link', 'Copiar enlace') }}</UiBtn>
      <UiBtn :disabled="busy" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn v-if="!nowhere" variant="primary" :loading="busy" :disabled="!canSend" data-cy="send-submit" @click="submit">{{ t('Send', 'Enviar') }}</UiBtn>
    </template>
  </UiModal>
</template>
