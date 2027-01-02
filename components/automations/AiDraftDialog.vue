<script setup lang="ts">
import { aiDraftServerMessage, aiDraftTimedOut } from '~/utils/aiDraftFailure'
import type { AiAutomationDraft } from '~/utils/aiAutomationDraft'
import { AI_AUTOMATION_MAX_DESCRIPTION } from '~/utils/aiAutomationDraft'
import { LABEL } from '~/utils/automationUi'

// The Automations page's "Create with AI": say what should happen and when,
// and the model drafts the automation (server/api/automations/draft-automation.post.ts).
// The draft opens in the builder unsaved and switched off; nothing is saved
// here.

const emit = defineEmits<{ cancel: [] }>()
const t = useT()
const { preference } = useLang()
const router = useRouter()
const handOver = useAiAutomationDraft()

const description = ref('')
const busy = ref(false)
const error = ref('')

const EXAMPLES = computed(() => [
  {
    label: t('Check-up reminder', 'Recordatorio de revisión'),
    text: t(
      'Three months after a completed visit, if they have nothing booked, send an email reminding them it is time for a check-up with a button to book. If they still have not booked a week later, send a second, shorter email.',
      'A los tres meses de una visita completada, si no tiene nada reservado, enviar un email recordándole que le toca revisión con un botón para reservar. Si una semana después sigue sin reservar, un segundo email más corto.',
    ),
  },
  {
    label: t('After the first visit', 'Tras la primera visita'),
    text: t(
      'When a patient completes their first visit, wait two hours and send an email thanking them, explaining what to expect in the next days and inviting them to book their next session.',
      'Cuando un paciente completa su primera visita, esperar dos horas y enviar un email dándole las gracias, explicando qué notará los próximos días e invitándole a reservar la siguiente sesión.',
    ),
  },
  {
    label: t('Missed appointment', 'Cita perdida'),
    text: t(
      'When someone does not attend, send an email the same day saying we missed them and offering to book another time, and notify their practitioner.',
      'Cuando alguien no acude a su cita, enviarle un email ese mismo día diciendo que le echamos de menos y ofreciendo reservar otra hora, y avisar a su profesional.',
    ),
  },
])

async function draft() {
  if (!description.value.trim() || busy.value) return
  busy.value = true
  error.value = ''
  try {
    const res = await $fetch<
      | { available: false }
      | { available: true; limit: 'hour' | 'day' }
      | { available: true; refused: true }
      | { available: true; empty: true }
      | { available: true; draft: AiAutomationDraft }
    >('/api/automations/draft-automation', { method: 'POST', body: { description: description.value, language: preference.value } })
    if (!res.available) error.value = t('Creating with AI is not available right now.', 'Crear con IA no está disponible ahora mismo.')
    else if ('limit' in res)
      error.value = res.limit === 'hour'
        ? t('Your clinic has drafted a lot of automations this hour. Try again in a while.', 'Tu clínica ha creado muchas automatizaciones en esta hora. Vuelve a intentarlo dentro de un rato.')
        : t("Your clinic has reached today's limit of AI drafts. Try again tomorrow.", 'Tu clínica ha llegado al límite de borradores con IA de hoy. Vuelve a intentarlo mañana.')
    else if ('refused' in res) error.value = t('The AI would not draft this automation. Try describing it differently.', 'La IA no ha querido crear esta automatización. Prueba a describirla de otra forma.')
    else if ('empty' in res) error.value = t('No automation came out of that. Say what should start it and what should happen.', 'No ha salido ninguna automatización. Di qué la inicia y qué debe pasar.')
    else {
      handOver.value = res.draft
      await router.push('/automations/new?from=ai')
    }
  } catch (err: unknown) {
    error.value = aiDraftTimedOut(err)
      ? t('That took too long to draft. Describe a simpler automation, or try again.', 'Ha tardado demasiado en crearse. Describe una automatización más sencilla, o vuelve a intentarlo.')
      : aiDraftServerMessage(err) ?? t('Could not draft the automation. Try again.', 'No se ha podido crear la automatización. Vuelve a intentarlo.')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UiModal :title="t('Create with AI', 'Crear con IA')" :busy="busy" keep-on-backdrop @close="emit('cancel')">
    <div class="flex flex-col gap-4" data-test="automation-ai-dialog">
      <p class="-mt-2 text-[14px] leading-normal text-ink-muted">{{ t('Describe when it starts and what should happen. I prepare the draft, paused, for you to check.', 'Describe cuándo empieza y qué debe pasar. Te preparo el borrador, pausado, para que lo revises.') }}</p>
      <label :class="LABEL">
        {{ t('What should it do?', '¿Qué debe hacer?') }}
        <UiTextarea
          v-model="description"
          data-autofocus
          rows="4"
          :maxlength="AI_AUTOMATION_MAX_DESCRIPTION"
          :disabled="busy"
          data-test="automation-ai-description"
          :placeholder="t('E.g. two days after a visit, ask happy patients for a Google review…', 'P. ej. dos días después de una visita, pedir una reseña en Google…')"
        />
      </label>
      <p class="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-ink-muted">
        {{ t('Examples:', 'Ejemplos:') }}
        <UiBtn v-for="ex in EXAMPLES" :key="ex.label" variant="link" tone="ink" :disabled="busy" class="touch:min-h-11" @click="description = ex.text">{{ ex.label }}</UiBtn>
      </p>
      <p v-if="busy" class="text-[13px] text-ink-muted" role="status">{{ t('This can take up to half a minute.', 'Puede tardar hasta medio minuto.') }}</p>
      <p v-if="error" class="text-[13px] text-danger-text" role="alert" data-test="automation-ai-error">{{ error }}</p>
    </div>
    <template #footer>
      <UiBtn variant="ghost" :disabled="busy" @click="emit('cancel')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" :loading="busy" :disabled="!description.trim()" data-cy="confirm-dialog-confirm" @click="draft">{{ busy ? t('Drafting…', 'Creando…') : t('Create the draft', 'Crear el borrador') }}</UiBtn>
    </template>
  </UiModal>
</template>
