<script setup lang="ts">
// Reception mode (canvas: AppIpadReception): the iPad in a patient's hands,
// showing their forms one after another and nothing else. Each one is read
// and saved through get/save_public_patient_doc with its public token -- the
// same two functions the link a patient gets by WhatsApp uses -- so what is
// signed here lands on the record exactly as a signed link does (answers
// only, the stored blocks kept, linked fields copied back to the record).
//
// The route is the only one reachable while the lock is on
// (middleware/reception.global.ts). Leaving is ReceptionExit's job.
import type { DocField } from '../../../utils/docFields'
import { clearHiddenDocAnswers, firstDocAnswerProblem } from '../../../utils/docVisibility'

definePageMeta({ layout: false })

const supabase = useSupabaseClient()
const t = useT()
const reception = useReceptionLock()
const lock = ref(reception.current())
if (!lock.value) navigateTo('/', { replace: true })

const index = ref(0)
const phase = ref<'loading' | 'fill' | 'failed' | 'done'>('loading')
const title = ref('')
const fields = ref<DocField[]>([])
const saving = ref(false)
const error = ref('')
const exitOpen = ref(false)
const topEl = ref<HTMLElement | null>(null)
const total = computed(() => lock.value?.tokens.length ?? 0)

async function loadCurrent() {
  error.value = ''
  const token = lock.value?.tokens[index.value]
  if (!token) {
    phase.value = 'done'
    return
  }
  phase.value = 'loading'
  const { data, error: e } = await supabase.rpc('get_public_patient_doc' as never, { p_token: token } as never)
  const doc = data as { title: string | null; fields: DocField[]; completed_at: string | null } | null
  // A read that failed is not a signed form. supabase-js returns a dropped
  // connection as { error }, and skipping on it walked the patient past
  // every unsigned form to "All done": staff took the iPad back believing
  // they were signed. Said, with a retry, and the form stays where it is.
  if (e) {
    phase.value = 'failed'
    return
  }
  // Already signed (from the link, or on another device), or a link that no
  // longer exists: on to the next.
  if (!doc || doc.completed_at) {
    index.value++
    return loadCurrent()
  }
  title.value = doc.title ?? ''
  fields.value = Array.isArray(doc.fields) ? doc.fields : []
  phase.value = 'fill'
  // The page scrolls inside the app's root box (app.vue), not the window, so
  // window.scrollTo did nothing and the next form opened halfway down.
  await nextTick()
  topEl.value?.scrollIntoView({ block: 'start' })
}
onMounted(loadCurrent)

async function submit() {
  // Only the questions showing: one behind an answer the patient did not
  // give ("If yes, …") is not asked for (utils/docVisibility.ts).
  const problem = firstDocAnswerProblem(fields.value)
  if (problem) {
    const label = problem.field.label
    error.value = problem.problem === 'missing'
      ? t(`Still missing: ${label}`, `Falta: ${label}`)
      : problem.problem === 'number'
        ? t(`Write a number in: ${label}`, `Escribe un número en: ${label}`)
        : problem.problem === 'email'
          ? t(`Check the email in: ${label}`, `Revisa el correo en: ${label}`)
          : t(`Check the phone number in: ${label}`, `Revisa el teléfono en: ${label}`)
    return
  }
  saving.value = true
  error.value = ''
  const { error: e } = await supabase.rpc('save_public_patient_doc' as never, { p_token: lock.value!.tokens[index.value], p_fields: clearHiddenDocAnswers(fields.value), p_complete: true } as never)
  saving.value = false
  if (e) {
    error.value = e.message
    return
  }
  index.value++
  await loadCurrent()
}

const initials = computed(() => nameInitials(lock.value?.clinicName ?? ''))
</script>

<template>
  <div v-if="lock" ref="topEl" class="flex min-h-full flex-col bg-surface" style="padding-bottom: env(safe-area-inset-bottom)" data-cy="reception">
    <!-- No top inset here: app.vue's root box already pads for the status bar. -->
    <header class="flex shrink-0 items-center justify-between gap-3 border-b border-line px-5 py-3 md:px-10">
      <div class="flex min-w-0 items-center gap-2.5">
        <span class="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-ctl bg-brand text-[12px] font-semibold text-brand-on">{{ initials }}</span>
        <span class="truncate text-[15px] font-normal text-ink-900">{{ lock.clinicName }}</span>
      </div>
      <button type="button" class="flex h-9 items-center gap-1.5 rounded-ctl px-2 text-[12.5px] text-ink-muted" data-cy="reception-exit" @click="exitOpen = true">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 018 0v3" /></svg>
        {{ t('Reception mode', 'Modo recepción') }}
      </button>
    </header>

    <main class="mx-auto flex w-full max-w-[720px] flex-1 flex-col px-5 py-6 md:px-10 md:py-8">
      <template v-if="phase === 'loading'">
        <UiSkeleton class="h-4 w-40 rounded-ctlSm" />
        <UiSkeleton class="mt-3 h-7 w-2/3 rounded-ctlSm" />
        <UiSkeleton class="mt-6 h-40 w-full rounded-card" />
      </template>

      <template v-else-if="phase === 'fill'">
        <p class="text-[13px] text-ink-muted" data-cy="reception-step">
          {{ t(`Step ${index + 1} of ${total} · Hello, ${lock.firstName}`, `Paso ${index + 1} de ${total} · Hola, ${lock.firstName}`) }}
        </p>
        <h1 class="mt-1 text-[24px] font-semibold leading-tight text-ink-900" data-cy="reception-title">{{ title }}</h1>
        <div class="reception-doc mt-5">
          <DocBlocks :fields="fields" mode="fill" @update:fields="fields = $event" />
        </div>
        <p v-if="error" role="alert" class="mt-4 text-[13.5px] text-danger-text" data-cy="reception-error">{{ error }}</p>
        <AppButton variant="primary" size="lg" class="mt-6 md:self-end" :disabled="saving" data-cy="reception-submit" @click="submit">
          {{ saving ? t('Saving…', 'Guardando…') : index + 1 < total ? t('Sign and continue', 'Firmar y continuar') : t('Sign and finish', 'Firmar y terminar') }}
        </AppButton>
      </template>

      <div v-else-if="phase === 'failed'" class="m-auto flex max-w-[420px] flex-col items-center text-center" data-cy="reception-failed">
        <h1 class="text-[22px] font-semibold text-ink-900">{{ t('The form did not load', 'No se ha podido cargar el formulario') }}</h1>
        <p class="mt-2 text-[15px] leading-relaxed text-ink-muted">{{ t('Check the connection and try again.', 'Revisa la conexión e inténtalo de nuevo.') }}</p>
        <AppButton variant="primary" size="lg" class="mt-6" data-cy="reception-retry" @click="loadCurrent">{{ t('Try again', 'Reintentar') }}</AppButton>
      </div>

      <div v-else class="m-auto flex max-w-[420px] flex-col items-center text-center" data-cy="reception-done">
        <span class="flex h-14 w-14 items-center justify-center rounded-full bg-success-bg text-success-text">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
        </span>
        <h1 class="mt-4 text-[24px] font-semibold text-ink-900">{{ t(`Thank you, ${lock.firstName}`, `Gracias, ${lock.firstName}`) }}</h1>
        <p class="mt-2 text-[15px] leading-relaxed text-ink-muted">{{ t('All done. Please hand the device back to reception.', 'Ya está todo. Devuélvelo a recepción, por favor.') }}</p>
        <AppButton class="mt-8" @click="exitOpen = true">{{ t('Reception: take it back', 'Recepción: recoger el dispositivo') }}</AppButton>
      </div>
    </main>

    <ReceptionExit v-if="exitOpen" :staff-email="lock.staffEmail" :patient-id="lock.patientId" @close="exitOpen = false" />
  </div>
</template>

<style scoped>
/* A patient signing with a finger: bigger type and targets than the web's
   desk-side form, without forking DocBlocks. */
.reception-doc :deep(label) {
  font-size: 15px;
}
.reception-doc :deep(input:not([type='checkbox']):not([type='radio'])),
.reception-doc :deep(textarea),
.reception-doc :deep(select) {
  font-size: 16px;
  min-height: 44px;
}
.reception-doc :deep(input[type='checkbox']),
.reception-doc :deep(input[type='radio']) {
  width: 22px;
  height: 22px;
}
</style>
