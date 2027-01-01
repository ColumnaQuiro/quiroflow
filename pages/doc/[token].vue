<script setup lang="ts">
import type { DocField } from '~/utils/docFields'
import { clearHiddenDocAnswers, firstDocAnswerProblem, type DocAnswerProblem } from '~/utils/docVisibility'
import { answersOf, changedAnswers, type SavedAnswers } from '~/utils/docDraft'

definePageMeta({ layout: false })

// The patient's own language, as the rest of the form is shown in: their
// saved choice on this device, else what their browser asks for (useLang).
// Resolved before the first await, where the server still has the request.
const t = useT()
const { preference } = useLang()
const route = useRoute()
const token = route.params.token as string
const supabase = useSupabaseClient()

const phase = ref<'loading' | 'not_found' | 'fill' | 'done'>('loading')
const title = ref('')
const fields = ref<DocField[]>([])
const accountName = ref('')
const saving = ref(false)
const error = ref('')
// What the document itself is written in: the clinic's Spanish unless it was
// sent as a translation. The page declares that, not the interface language
// around it -- under lang="en" a Catalan phone's Chrome "translated from
// English" and left half the Spanish as it was. The buttons, which are in the
// interface language, say so on their own.
const docLanguage = ref('es')
useHead({ htmlAttrs: { lang: () => docLanguage.value } })

onMounted(async () => {
  // Tokens are uuids. Anything else (a link built from a template's example
  // suffix, `/doc/name=…&id=…`) cannot be a document, and asking the database
  // only comes back as a 22P02 error.
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token)) {
    phase.value = 'not_found'
    return
  }
  const { data, error: rpcError } = await supabase.rpc('get_public_patient_doc', { p_token: token })
  if (rpcError || !data) {
    phase.value = 'not_found'
    return
  }
  const parsed = data as unknown as { title: string; fields: DocField[]; completed_at: string | null; account_name: string; language?: string | null }
  title.value = parsed.title
  docLanguage.value = parsed.language || 'es'
  fields.value = Array.isArray(parsed.fields) ? parsed.fields : []
  accountName.value = parsed.account_name
  savedAnswers = answersOf(fields.value)
  phase.value = parsed.completed_at ? 'done' : 'fill'
  // "Seen", for the clinic. From here and not from the read above, which a
  // link preview could make; the patient needs nothing from its answer.
  if (phase.value === 'fill') supabase.rpc('mark_public_patient_doc_opened', { p_token: token }).then(() => {})
})

// Saved as it is written, so closing the page or a submit that did not go
// through loses nothing: the same link opens where they left it.
const DRAFT_DELAY_MS = 2500
const draft = ref<'idle' | 'saving' | 'saved' | 'failed'>('idle')
let savedAnswers: SavedAnswers = {}
let draftTimer: ReturnType<typeof setTimeout> | null = null
let draftSave: Promise<void> | null = null

function onFields(next: DocField[]) {
  fields.value = next
  error.value = ''
  scheduleDraft()
}
function scheduleDraft(delay = DRAFT_DELAY_MS) {
  if (draftTimer) clearTimeout(draftTimer)
  draftTimer = setTimeout(saveDraft, delay)
}
async function saveDraft() {
  if (draftTimer) clearTimeout(draftTimer)
  draftTimer = null
  if (phase.value !== 'fill' || saving.value) return
  // One at a time, so an older save cannot land after a newer one.
  if (draftSave) return scheduleDraft()
  const changed = changedAnswers(savedAnswers, fields.value)
  if (!changed.length) return
  const sent = answersOf(fields.value)
  draft.value = 'saving'
  draftSave = (async () => {
    const { error: rpcError } = await supabase.rpc('save_public_patient_doc_draft', { p_token: token, p_fields: changed as any })
    if (!rpcError) {
      savedAnswers = sent
      draft.value = 'saved'
    } else if (rpcError.message.includes('already been completed')) {
      // Sent from another tab or phone meanwhile.
      phase.value = 'done'
    } else if (rpcError.message.includes('has been cancelled')) {
      // Withdrawn by the clinic while it was open here.
      phase.value = 'not_found'
    } else {
      draft.value = 'failed'
      scheduleDraft(10_000)
    }
  })()
  await draftSave
  draftSave = null
}
// A phone going to another app may never come back to this page.
function onHidden() {
  if (document.visibilityState === 'hidden') saveDraft()
}
onMounted(() => document.addEventListener('visibilitychange', onHidden))
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onHidden)
  if (draftTimer) clearTimeout(draftTimer)
})

// What a patient is told when the form cannot go yet: the first question
// still unanswered or answered in the wrong shape, brought into view.
// Required questions used to be marked with * and never checked here (only
// the reception iPad did), so a form came back with them empty.
function answerProblemMessage(problem: DocAnswerProblem): string {
  const label = problem.field.label.trim()
  switch (problem.problem) {
    case 'number':
      return t(`Write a number in «${label}».`, `Escribe un número en «${label}».`)
    case 'email':
      return t(`«${label}» needs an email address, like name@example.com.`, `«${label}» necesita un correo electrónico, como nombre@ejemplo.com.`)
    case 'phone':
      return t(`«${label}» needs a phone number.`, `«${label}» necesita un número de teléfono.`)
    default:
      return label ? t(`Please answer «${label}».`, `Responde a «${label}».`) : t('Please sign the form.', 'Firma el formulario.')
  }
}

async function submit() {
  error.value = ''
  const problem = firstDocAnswerProblem(fields.value)
  if (problem) {
    error.value = answerProblemMessage(problem)
    document.querySelector(`[data-doc-field="${problem.field.id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    return
  }
  saving.value = true
  if (draftTimer) clearTimeout(draftTimer)
  draftTimer = null
  if (draftSave) await draftSave
  const { error: rpcError } = await supabase.rpc('save_public_patient_doc', {
    p_token: token,
    p_fields: clearHiddenDocAnswers(fields.value) as any,
    p_complete: true,
  })
  saving.value = false
  if (rpcError?.message.includes('has been cancelled')) {
    phase.value = 'not_found'
    return
  }
  if (rpcError) {
    error.value = t('The form has not been sent. Check your connection and press Submit again.', 'El formulario no se ha enviado. Comprueba la conexión y pulsa Enviar otra vez.')
    scheduleDraft()
    return
  }
  phase.value = 'done'
}
</script>

<template>
  <div class="min-h-screen bg-surface-page px-4 py-10">
    <div class="mx-auto max-w-2xl">
      <div v-if="phase === 'loading'" class="mt-10 space-y-3 rounded-card border border-line bg-surface p-8">
        <UiSkeleton class="h-5 w-1/2 rounded-ctlSm" />
        <UiSkeleton class="h-3 w-full rounded-ctlSm" />
        <UiSkeleton class="h-3 w-full rounded-ctlSm" />
        <UiSkeleton class="h-3 w-2/3 rounded-ctlSm" />
      </div>

      <div v-else-if="phase === 'not_found'" class="rounded-card border border-line bg-surface p-10 text-center">
        <p class="text-ink-muted">{{ t('This link is no longer valid.', 'Este enlace ya no es válido.') }}</p>
      </div>

      <div v-else-if="phase === 'done'" class="mx-auto mt-10 rounded-card border border-line bg-surface p-8 text-center">
        <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-success-bg text-2xl text-success-text">✓</div>
        <h2 class="mt-4 text-lg font-semibold text-ink-900">{{ t('Thank you', 'Gracias') }}</h2>
        <p class="mt-2 text-sm text-ink-muted">{{ t('This document has been completed.', 'Este documento se ha completado.') }}</p>
      </div>

      <template v-else>
        <p class="text-center text-sm text-ink-muted">{{ accountName }}</p>
        <div class="mt-4 rounded-card border border-line bg-surface p-6">
          <h1 class="text-xl font-semibold text-ink-900">{{ title }}</h1>
          <div class="mt-4">
            <DocBlocks :fields="fields" mode="fill" @update:fields="onFields" />
          </div>
          <UiBtn type="button" variant="primary" class="mt-5 w-full" :lang="preference" :disabled="saving" @click="submit">
            {{ saving ? t('Submitting…', 'Enviando…') : t('Submit', 'Enviar') }}
          </UiBtn>
          <p class="mt-3 text-center text-[13px]" :class="draft === 'failed' ? 'text-danger-text' : 'text-ink-muted'" data-cy="doc-draft-state" :data-state="draft">
            {{
              draft === 'failed'
                ? t('Your latest answers are not saved yet. Check your connection.', 'Tus últimas respuestas aún no se han guardado. Comprueba la conexión.')
                : draft === 'idle'
                  ? t('Your answers are saved as you write. To send the form to the clinic, press Submit.', 'Tus respuestas se guardan mientras escribes. Para enviar el formulario a la clínica, pulsa Enviar.')
                  : t('Answers saved. The clinic receives the form when you press Submit.', 'Respuestas guardadas. La clínica recibe el formulario cuando pulsas Enviar.')
            }}
          </p>
        </div>
        <!-- Over the page, not beside the button: the page has just scrolled
             to the question it is about, and down there nobody saw why the
             form had not been sent. -->
        <div v-if="error" role="alert" class="sticky bottom-4 mt-4 rounded-card border border-danger-border bg-danger-bg p-4 text-sm font-medium text-danger-text" data-cy="doc-error">
          {{ t('Not sent yet.', 'Aún no se ha enviado.') }} {{ error }}
        </div>
      </template>
    </div>
  </div>
</template>
