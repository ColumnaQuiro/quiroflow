<script setup lang="ts">
// A reply the AI receptionist wrote, waiting on a person -- the same card
// whether it is a lead's draft (leads.ai_draft_body) or a patient's
// (inbox_reply_drafts), because it is the same promise: the model writes, a
// human decides, and nothing reaches anyone unread. The two used to be two
// cards with two vocabularies ("Approve and send" / "Send", inline edit /
// edit in the composer), and staff had to learn both.
//
// Shared with the staff app (mobile/ resolves components/ too), so no `~`
// imports here.
const props = defineProps<{
  draft: string
  /** When it was written, shown beside the label. */
  at?: string | null
  sending?: boolean
  /** Bigger controls, for a thumb. */
  size?: 'sm' | 'lg'
}>()
const emit = defineEmits<{ approve: [text: string]; discard: [] }>()

const t = useT()

// Editing happens in the card, not in the composer: they are two different
// messages, and sharing one box is how an edit silently becomes the thing
// you typed earlier. The draft's text IS the box -- a click puts the cursor
// where it lands. It used to be a paragraph behind an "Edit" button, so
// changing one word took three clicks.
const edited = ref(props.draft)
const box = ref<HTMLTextAreaElement>()
const changed = computed(() => edited.value !== props.draft)

// Another draft arrived (another conversation, or the tick rewrote it):
// whatever was being edited belonged to the last one.
watch(() => props.draft, (draft) => {
  edited.value = draft
})

// Grows with the text, as the message box does; long drafts scroll inside.
// The cap is a share of the window as well as 20rem: with the message box
// under it, a fixed 320px left a laptop's conversation no room at all.
watch(
  [edited, box],
  () => {
    const el = box.value
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`
  },
  { flush: 'post' },
)

function approve() {
  const text = edited.value.trim()
  if (!text || props.sending) return
  emit('approve', text)
}

const btnH = computed(() => (props.size === 'lg' ? 'h-10' : 'h-8 touch:h-10'))

function time(at: string) {
  return new Date(at).toLocaleString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short', ...clockHourOptions(), minute: '2-digit' })
}
</script>

<template>
  <div class="flex flex-col gap-2.5 rounded-ctl border border-brand-tintBorder bg-brand-tint p-3" data-test="ai-draft" data-cy="reply-draft">
    <div class="flex flex-wrap items-center gap-2">
      <span class="flex h-[18px] w-[18px] items-center justify-center rounded-[6px] bg-brand text-[11px] font-semibold text-brand-on">AI</span>
      <span class="text-[12px] font-normal text-brand-text">
        {{ t('Drafted by the receptionist · needs your approval', 'Redactado por la recepcionista · requiere tu aprobación') }}
      </span>
      <span v-if="at" class="text-[11px] text-ink-muted">{{ time(at) }}</span>
    </div>

    <textarea
      ref="box"
      v-model="edited"
      rows="1"
      class="block max-h-[min(20rem,25dvh)] w-full resize-none overflow-y-auto rounded-ctl border border-brand-tintBorder bg-surface px-3 py-2.5 leading-[1.5] text-ink-900 [overflow-wrap:anywhere] hover:border-brand/40 focus:border-brand focus:shadow-focus focus:outline-none"
      :class="size === 'lg' ? 'text-[15px]' : 'text-[13px]'"
      :aria-label="t('Draft reply, editable', 'Borrador de la respuesta, editable')"
      :disabled="sending"
      data-test="ai-draft-textarea"
      data-cy="reply-draft-text"
    />

    <div class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        class="flex items-center rounded-ctl bg-brand px-3 text-[13px] font-normal text-brand-on hover:bg-brand-hover disabled:opacity-50"
        :class="btnH"
        :disabled="sending || !edited.trim()"
        data-test="ai-draft-approve"
        @click="approve"
      >{{ sending ? t('Sending…', 'Enviando…') : t('Approve and send', 'Aprobar y enviar') }}</button>
      <button
        type="button"
        class="flex items-center px-2 text-[13px] text-ink-muted hover:text-danger-text disabled:opacity-50"
        :class="btnH"
        :disabled="sending"
        data-test="ai-draft-discard"
        @click="emit('discard')"
      >{{ t('Discard', 'Descartar') }}</button>
      <span v-if="changed" class="ml-auto flex items-center gap-2 text-[11px] text-ink-muted" data-test="ai-draft-edited">
        {{ t('Edited', 'Editado') }}
        <button type="button" class="text-[12px] text-brand-text underline underline-offset-2 hover:text-brand-hover" data-test="ai-draft-undo" @click="edited = draft">{{ t('Undo changes', 'Deshacer cambios') }}</button>
      </span>
      <span v-else class="ml-auto text-[11px] text-ink-muted">
        {{ t('Nothing sends without your approval', 'No se envía nada sin tu aprobación') }}
      </span>
    </div>
  </div>
</template>
