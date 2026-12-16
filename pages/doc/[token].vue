<script setup lang="ts">
import type { DocField } from '~/utils/docFields'
import { clearHiddenDocAnswers, firstDocAnswerProblem, type DocAnswerProblem } from '~/utils/docVisibility'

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
  phase.value = parsed.completed_at ? 'done' : 'fill'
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
  const { error: rpcError } = await supabase.rpc('save_public_patient_doc', {
    p_token: token,
    p_fields: clearHiddenDocAnswers(fields.value) as any,
    p_complete: true,
  })
  saving.value = false
  if (rpcError) {
    error.value = rpcError.message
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
        <div class="mt-4 rounded-card border border-line bg-surface p-6 shadow-card">
          <h1 class="text-xl font-semibold text-ink-900">{{ title }}</h1>
          <div class="mt-4">
            <DocBlocks :fields="fields" mode="fill" @update:fields="fields = $event" />
          </div>
          <p v-if="error" class="mt-3 text-sm text-danger-text">{{ error }}</p>
          <UiBtn type="button" variant="primary" class="mt-5 w-full" :lang="preference" :disabled="saving" @click="submit">
            {{ saving ? t('Submitting…', 'Enviando…') : t('Submit', 'Enviar') }}
          </UiBtn>
        </div>
      </template>
    </div>
  </div>
</template>
