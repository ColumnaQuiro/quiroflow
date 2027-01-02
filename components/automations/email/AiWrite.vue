<script setup lang="ts">
import { aiDraftServerMessage, aiDraftTimedOut } from '~/utils/aiDraftFailure'
import type { EmailDesign } from '~/utils/emailDesign'
import { AI_EMAIL_MAX_DESCRIPTION } from '~/utils/aiEmailDraft'
import { HINT, LABEL } from '~/utils/automationUi'

// "Write with AI", at the top of the email editor's Templates tab: say what
// the email is for, and the model writes it as this editor's blocks
// (server/api/automations/draft-email.post.ts). What comes back goes through
// the tab's own "replace what it says now?" question, like any template, and
// nothing is saved until the automation is.

const emit = defineEmits<{ drafted: [design: EmailDesign, subject: string] }>()
const t = useT()
const { preference } = useLang()
const b = useBuilder()
const { fields } = useMergeSamples()

const open = ref(false)
const description = ref('')
const busy = ref(false)
const error = ref('')

async function write() {
  if (!description.value.trim() || busy.value) return
  busy.value = true
  error.value = ''
  try {
    const res = await $fetch<
      | { available: false }
      | { available: true; limit: 'hour' | 'day' }
      | { available: true; refused: true }
      | { available: true; empty: true }
      | { available: true; draft: { subject: string; design: EmailDesign } }
    >('/api/automations/draft-email', {
      method: 'POST',
      body: {
        description: description.value,
        language: preference.value,
        trigger: b.draft.value.rule.trigger,
        marketing: !!b.draft.value.rule.is_marketing,
        leadFields: fields.value.filter((f) => f.group === 'lead').map((f) => ({ key: f.key, label: f.label })),
      },
    })
    if (!res.available) error.value = t('Writing with AI is not available right now.', 'Escribir con IA no está disponible ahora mismo.')
    else if ('limit' in res)
      error.value = res.limit === 'hour'
        ? t('Your clinic has written a lot of emails with AI this hour. Try again in a while.', 'Tu clínica ha escrito muchos emails con IA en esta hora. Vuelve a intentarlo dentro de un rato.')
        : t("Your clinic has reached today's limit of AI drafts. Try again tomorrow.", 'Tu clínica ha llegado al límite de borradores con IA de hoy. Vuelve a intentarlo mañana.')
    else if ('refused' in res) error.value = t('The AI would not write this email. Try describing it differently.', 'La IA no ha querido escribir este email. Prueba a describirlo de otra forma.')
    else if ('empty' in res) error.value = t('No email came out of that. Say who it is for and what it should tell them.', 'No ha salido ningún email. Di a quién va y qué tiene que contarle.')
    else emit('drafted', res.draft.design, res.draft.subject)
  } catch (err: unknown) {
    error.value = aiDraftTimedOut(err)
      ? t('That took too long to write. Ask for a shorter email, or try again.', 'Ha tardado demasiado en escribirse. Pide un email más corto, o vuelve a intentarlo.')
      : aiDraftServerMessage(err) ?? t('Could not write the email. Try again.', 'No se ha podido escribir el email. Vuelve a intentarlo.')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UiBtn v-if="!open" variant="link" tone="ink" size="lg" class="self-start touch:min-h-11" data-test="email-ai-open" @click="open = true">{{ t('Write with AI', 'Escribir con IA') }}</UiBtn>
  <div v-else class="flex flex-col gap-3 border-b border-line-divider pb-5" data-test="email-ai-write">
    <label :class="LABEL">
      {{ t('Write with AI', 'Escribir con IA') }}
      <UiTextarea
        v-model="description"
        rows="3"
        :maxlength="AI_EMAIL_MAX_DESCRIPTION"
        :disabled="busy"
        data-test="email-ai-description"
        :placeholder="t('E.g. thank them for their first visit and remind them to book the next one', 'P. ej. agradece su primera visita y recuérdale reservar la siguiente')"
      />
    </label>
    <UiBtn class="self-start" :disabled="busy || !description.trim()" data-test="email-ai-go" @click="write">
      {{ busy ? t('Writing…', 'Escribiendo…') : t('Write the email', 'Escribir el email') }}
    </UiBtn>
    <p v-if="busy" :class="HINT" role="status">{{ t('This can take up to half a minute.', 'Puede tardar hasta medio minuto.') }}</p>
    <p v-if="error" class="text-[13px] text-danger-text" role="alert" data-test="email-ai-error">{{ error }}</p>
    <p v-if="!busy && !error" :class="HINT">{{ t('Read it before you save: anything in [square brackets] is for you to fill in.', 'Léelo antes de guardar: lo que esté [entre corchetes] es para que lo completes.') }}</p>
  </div>
</template>
