<script setup lang="ts">
// The in-app review (Settings › App de pacientes › Reseñas; canvas «Ajustes
// 7», board «Reseña en la app»). After the clinic's Nth completed visit the
// app asks for stars, once. At the clinic's threshold or above it offers the
// clinic's review page (Google); below it, what could be better goes to the
// clinic as a message -- it reaches Mensajes and stays on their ficha -- and
// no further.
//
// Remembered per person on this phone: answered, or closed without an
// answer, in which case it asks again after the next visit, three times at
// most. Only for the person's own account, never while acting for family.
const props = defineProps<{ patientId: string; clinicName: string | null }>()

const t = useT()
const family = useFamily()
const authedFetch = useAuthedFetch()
const { review } = usePatientAppExtras()

interface Asked { done: boolean; asks: number; atVisits: number }
const key = computed(() => `qf_review_${props.patientId}`)
function readAsked(): Asked {
  try {
    const raw = JSON.parse(localStorage.getItem(key.value) ?? 'null')
    if (raw && typeof raw === 'object') return { done: raw.done === true, asks: Number(raw.asks) || 0, atVisits: Number(raw.atVisits) || 0 }
  } catch {
    // Unreadable: asked as if never.
  }
  return { done: false, asks: 0, atVisits: 0 }
}
function writeAsked(a: Asked) {
  try {
    localStorage.setItem(key.value, JSON.stringify(a))
  } catch {
    // Private mode: it may ask again, which is harmless.
  }
}

const MAX_ASKS = 3
const open = ref(false)
const stage = ref<'ask' | 'thanks' | 'improve' | 'sent'>('ask')
const stars = ref(0)
const comment = ref('')
const sending = ref(false)
const sendError = ref('')

watch(
  () => [review.value, family.actingForOther.value, props.patientId] as const,
  ([r, actingForOther, id]) => {
    if (open.value || !id || actingForOther || !r.enabled || !r.url) return
    if (r.completedVisits < r.afterVisit) return
    const asked = readAsked()
    if (asked.done || asked.asks >= MAX_ASKS || (asked.asks > 0 && r.completedVisits <= asked.atVisits)) return
    writeAsked({ done: false, asks: asked.asks + 1, atVisits: r.completedVisits })
    stage.value = 'ask'
    stars.value = 0
    open.value = true
  },
  { immediate: true },
)

function finish() {
  writeAsked({ ...readAsked(), done: true })
  open.value = false
}

function rate(n: number) {
  stars.value = n
  stage.value = n >= review.value.minStars ? 'thanks' : 'improve'
  // An answer is an answer: it is not asked again, whatever comes next.
  writeAsked({ ...readAsked(), done: true })
}

async function sendComment() {
  if (!comment.value.trim() || sending.value) return
  sending.value = true
  sendError.value = ''
  try {
    const text = `${'★'.repeat(stars.value)}${'☆'.repeat(5 - stars.value)} ${comment.value.trim()}`
    await authedFetch('/api/patient-messages/send', { method: 'POST', body: { patientId: props.patientId, text } })
    stage.value = 'sent'
  } catch {
    sendError.value = t("It wasn't sent. Check your connection and try again.", 'No se ha enviado. Revisa tu conexión e inténtalo de nuevo.')
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <div v-if="open" class="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" role="dialog" aria-modal="true" :aria-label="t('How was your visit?', '¿Qué tal tu visita?')" data-cy="patient-review-prompt">
    <div class="w-full max-w-md rounded-t-card bg-surface px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-5 shadow-popover sm:rounded-card">
      <template v-if="stage === 'ask'">
        <p class="text-[17px] font-semibold text-ink-900">
          {{ clinicName ? t(`How was your visit to ${clinicName}?`, `¿Qué tal tu visita en ${clinicName}?`) : t('How was your visit?', '¿Qué tal tu visita?') }}
        </p>
        <div class="mt-4 flex justify-center gap-2" role="group" :aria-label="t('Stars', 'Estrellas')">
          <button
            v-for="n in 5"
            :key="n"
            type="button"
            class="flex h-12 w-12 items-center justify-center text-[30px] leading-none text-warning-accent"
            :aria-label="t(`${n} of 5 stars`, `${n} de 5 estrellas`)"
            :data-cy="`patient-review-star-${n}`"
            @click="rate(n)"
          >
            ☆
          </button>
        </div>
        <button type="button" class="mt-3 h-11 w-full text-[14px] text-ink-muted" data-cy="patient-review-later" @click="open = false">{{ t('Not now', 'Ahora no') }}</button>
      </template>

      <template v-else-if="stage === 'thanks'">
        <p class="text-[17px] font-semibold text-ink-900">{{ t('Thank you! Would you help us with a review?', '¡Gracias! ¿Nos ayudas con una reseña?') }}</p>
        <p class="mt-1 text-[14px] text-ink-muted">{{ t('It is how other people like you find us.', 'Así nos encuentran otras personas como tú.') }}</p>
        <a :href="review.url ?? undefined" target="_blank" rel="noopener" class="mt-4 flex h-11 items-center justify-center rounded-ctl bg-brand text-[14px] font-normal text-brand-on" data-cy="patient-review-google" @click="finish">
          {{ t('Leave a review on Google', 'Dejar reseña en Google') }}
        </a>
        <button type="button" class="mt-2 h-11 w-full text-[14px] text-ink-muted" @click="finish">{{ t('Not now', 'Ahora no') }}</button>
      </template>

      <template v-else-if="stage === 'improve'">
        <p class="text-[17px] font-semibold text-ink-900">{{ t('Thank you. What could we do better?', 'Gracias. ¿Qué podríamos mejorar?') }}</p>
        <textarea v-model="comment" rows="4" maxlength="1000" class="mt-3 w-full resize-none rounded-ctl border border-line-control bg-surface px-3 py-2 text-[15px] text-ink-900 focus:border-brand focus:outline-none" :placeholder="t('Tell us…', 'Cuéntanos…')" data-cy="patient-review-comment" />
        <p v-if="sendError" role="alert" class="mt-1 text-[13px] text-danger-text">{{ sendError }}</p>
        <button type="button" class="mt-3 flex h-11 w-full items-center justify-center rounded-ctl bg-brand text-[14px] font-normal text-brand-on disabled:opacity-60" :disabled="sending || !comment.trim()" data-cy="patient-review-send" @click="sendComment">
          {{ sending ? t('Sending…', 'Enviando…') : t('Send to the clinic', 'Enviar a la clínica') }}
        </button>
        <p class="mt-2 text-center text-[12.5px] text-ink-muted">{{ t('Only the clinic reads it.', 'Solo lo lee la clínica.') }}</p>
        <button type="button" class="mt-1 h-11 w-full text-[14px] text-ink-muted" @click="finish">{{ t('Not now', 'Ahora no') }}</button>
      </template>

      <template v-else>
        <p class="text-[17px] font-semibold text-ink-900">{{ t('Thank you for telling us.', 'Gracias por contárnoslo.') }}</p>
        <button type="button" class="mt-4 flex h-11 w-full items-center justify-center rounded-ctl border border-line-control text-[14px] text-ink-900" @click="finish">{{ t('Close', 'Cerrar') }}</button>
      </template>
    </div>
  </div>
</template>
