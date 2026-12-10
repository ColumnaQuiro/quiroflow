<script setup lang="ts">
import { cleanSheet, type KnowledgeSheet, type SheetSection } from '~/utils/receptionistKnowledge'

// The right-hand column of the sheet (canvas EG4StKzRvWMjR34mVGNXQX, A):
// "Así lo contaría" -- a question a patient asks about the open section and
// the answer the receptionist writes from the sheet as it is on screen,
// saved or not, through the same test chat as "Pruébala" -- and under it
// what it already knows from Settings and so need not be written here.
//
// The answer is asked for once per section and question; an edit since only
// offers to ask again, so typing does not spend a model call per keystroke.
const props = defineProps<{
  sheet: KnowledgeSheet
  section: SheetSection
  personaName: string
  available: boolean
}>()

const t = useT()

const QUESTIONS: Record<SheetSection, [string, string][]> = {
  clinic: [['Who are you?', '¿Quiénes sois?'], ['Who will see me?', '¿Quién me va a atender?']],
  treat: [['Can you help with sciatica?', '¿Tratáis la ciática?'], ['What do you do exactly?', '¿Qué hacéis exactamente?'], ['Do you do massages?', '¿Hacéis masajes?']],
  firstVisit: [['What do you do in the first visit?', '¿Qué hacéis en la primera visita?'], ['How long is the first visit?', '¿Cuánto dura la primera visita?'], ['Do I need to bring anything?', '¿Tengo que llevar algo?']],
  followUp: [['How often will I need to come after?', '¿Cada cuánto hay que venir después?'], ['Do you have bonos?', '¿Tenéis bonos?']],
  payments: [['Can I pay by card?', '¿Se puede pagar con tarjeta?'], ['Do you work with insurers?', '¿Trabajáis con mutuas?']],
  gettingThere: [['Is there parking nearby?', '¿Hay sitio para aparcar cerca?'], ['How do I get there by public transport?', '¿Cómo llego en transporte público?']],
  kidsPregnancy: [['Do you see children?', '¿Atendéis a niños?'], ['I am pregnant, can I come?', 'Estoy embarazada, ¿puedo ir?']],
  other: [['What should I know before coming?', '¿Qué tengo que saber antes de ir?']],
  voice: [['Hi, who am I talking to?', 'Hola, ¿con quién hablo?']],
}

const questions = computed(() => {
  // "Otras preguntas" are asked as the clinic titled them.
  if (props.section === 'other' && props.sheet.other.cards.length) return props.sheet.other.cards.map((c) => (c.title.endsWith('?') ? c.title : `¿${c.title}?`))
  return QUESTIONS[props.section].map(([en, es]) => t(en, es))
})
const index = ref(0)
watch(() => props.section, () => { index.value = 0 })
const question = computed(() => questions.value[index.value % questions.value.length] ?? '')

const sheetKey = computed(() => JSON.stringify(cleanSheet(props.sheet)))
interface Answer { question: string; sheet: string; reply: string; outcome: 'reply' | 'refused' | 'no_reply' | 'handed_over' }
const answers = ref<Answer[]>([])
const asking = ref(false)
const unavailable = ref(!props.available)
const failed = ref(false)

const answer = computed(() => {
  const forQuestion = answers.value.filter((a) => a.question === question.value)
  return forQuestion.find((a) => a.sheet === sheetKey.value) ?? forQuestion[forQuestion.length - 1] ?? null
})
const stale = computed(() => Boolean(answer.value) && answer.value!.sheet !== sheetKey.value)

interface TestReply { available: boolean; reply: string; refused?: boolean; noReply?: boolean; handedOver?: string | null }

async function ask() {
  if (asking.value || unavailable.value || !question.value) return
  asking.value = true
  failed.value = false
  const q = question.value
  const sheet = sheetKey.value
  try {
    const result = await useStaffFetch<TestReply>('/api/growth/receptionist/test-chat', {
      method: 'POST',
      body: { messages: [{ role: 'user', content: q }], scenario: 'new', knowledgeSheet: JSON.parse(sheet) },
    })
    if (!result.available) {
      unavailable.value = true
      return
    }
    const outcome: Answer['outcome'] = result.refused ? 'refused' : result.noReply ? 'no_reply' : result.handedOver && !result.reply ? 'handed_over' : 'reply'
    answers.value = [...answers.value.filter((a) => !(a.question === q && a.sheet === sheet)), { question: q, sheet, reply: result.reply, outcome }]
  } catch {
    failed.value = true
  } finally {
    asking.value = false
  }
}

// Asked when a section or question comes up with no answer yet -- after a
// moment, so clicking down the list does not ask about every section passed.
let timer: ReturnType<typeof setTimeout> | null = null
watch(question, () => {
  if (timer) clearTimeout(timer)
  if (answer.value || !question.value) return
  timer = setTimeout(ask, 700)
}, { immediate: true })
onBeforeUnmount(() => { if (timer) clearTimeout(timer) })

function another() {
  index.value = (index.value + 1) % Math.max(1, questions.value.length)
}

const KNOWN = computed(() => [
  { label: t('Address and how to get here', 'Dirección y cómo llegar'), where: t('Settings › Clinic', 'Ajustes › Clínica'), to: '/settings/clinics', test: 'clinic' },
  { label: t("Each practitioner's hours", 'Horario de cada profesional'), where: t('Settings', 'Ajustes'), to: '/settings/team', test: 'hours' },
  { label: t('Prices of types and bonos', 'Precios de tipos y bonos'), where: t('Appointment types', 'Tipos de cita'), to: '/settings/appointment-types', test: 'prices' },
])
</script>

<template>
  <aside class="flex min-w-0 flex-col" data-test="knowledge-preview">
    <div class="mb-3 text-[13px] text-ink-muted">{{ t('How it would say it', 'Así lo contaría') }}</div>
    <div class="flex flex-col gap-3 border-l border-line pl-5">
      <div class="max-w-[85%] self-end rounded-[14px] bg-line-divider px-3.5 py-2.5 text-[14px] text-ink-900" data-test="knowledge-preview-question">{{ question }}</div>

      <p v-if="unavailable" class="text-[13px] text-ink-muted">
        {{ t('The test model is not set up here, so it cannot answer yet.', 'Aquí no está configurado el modelo de prueba, así que todavía no puede contestar.') }}
      </p>
      <div v-else-if="asking" class="rounded-[14px] border border-line px-3.5 py-3 text-[14px] text-ink-muted" aria-live="polite">
        {{ personaName }} {{ t('is typing…', 'está escribiendo…') }}
      </div>
      <template v-else-if="answer">
        <div class="whitespace-pre-line rounded-[14px] border border-line px-3.5 py-3 text-[14px] leading-[1.5] text-ink-900" :class="stale ? 'opacity-60' : ''" data-test="knowledge-preview-answer">
          <template v-if="answer.outcome === 'reply'">{{ answer.reply }}</template>
          <span v-else-if="answer.outcome === 'handed_over'" class="text-ink-muted">{{ t('It would pass this one to a person.', 'Esta se la pasaría a una persona.') }}</span>
          <span v-else class="text-ink-muted">{{ t('It would not answer this.', 'No contestaría a esto.') }}</span>
        </div>
        <button v-if="stale" type="button" class="self-start text-[13px] text-ink-900 hover:underline" data-test="knowledge-preview-again" @click="ask">
          {{ t('You changed the sheet: ask again', 'Has cambiado la ficha: preguntar otra vez') }}
        </button>
      </template>
      <button v-else-if="failed" type="button" class="self-start text-[13px] text-ink-900 hover:underline" @click="ask">
        {{ t('It did not answer. Try again', 'No ha contestado. Volver a intentarlo') }}
      </button>

      <p class="text-[13px] text-ink-muted">
        {{ t(`What is not on the sheet, ${personaName} does not make up: it says a colleague will confirm it.`, `Lo que no esté en la ficha, ${personaName} no lo inventa: dice «te lo confirma mi compañera».`) }}
      </p>
      <button v-if="questions.length > 1" type="button" class="self-start text-[13px] text-ink-900 hover:underline" data-test="knowledge-preview-another" @click="another">
        {{ t('Try another question', 'Probar otra pregunta') }}
      </button>
    </div>

    <section class="mt-7 rounded-[12px] border border-line px-4 pb-1.5 pt-3.5" data-test="knowledge-from-settings">
      <div class="text-[14px] font-medium text-ink-900">{{ t('Already known from Settings', 'Ya lo sabe por Ajustes') }}</div>
      <div class="mt-0.5 text-[13px] text-ink-muted">
        {{ t(`No need to write it on the sheet. If it changes there, ${personaName} says it straight away.`, `No hace falta escribirlo en la ficha. Si cambia allí, ${personaName} lo dice al momento.`) }}
      </div>
      <div class="mt-2 flex flex-col">
        <NuxtLink
          v-for="k in KNOWN"
          :key="k.test"
          :to="k.to"
          class="flex min-h-[44px] items-center gap-2.5 border-t border-line-divider text-[14px] text-ink-900"
          :data-test="`knowledge-from-settings-${k.test}`"
        >
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l3 3 6-7" /></svg>
          <span class="flex-1">{{ k.label }}</span>
          <span class="text-[13px] text-ink-muted">{{ k.where }}</span>
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="text-ink-muted"><path d="M6 3.5l4.5 4.5L6 12.5" /></svg>
        </NuxtLink>
      </div>
    </section>
  </aside>
</template>
