<script setup lang="ts">
import type { ReceptionistType } from '~/composables/useGrowthReceptionist'
import {
  KNOWLEDGE_FACT_SECTIONS,
  KNOWLEDGE_SECTION_NAMES,
  cleanSheet,
  emptySheet,
  sourcedCards,
  type FactSection,
  type KnowledgeSheet,
} from '~/utils/receptionistKnowledge'
import {
  INTERVIEW_QUESTIONS,
  applyQuickReply,
  knowledgeSectionFilled,
  interviewStorageKey,
  nextInterviewQuestion,
  type InterviewQuestion,
  type LearnedSource,
} from '~/utils/receptionistKnowledgeInterview'
import { formatMoney } from '~/utils/money'

// "Preparar a Alba" (canvas EG4StKzRvWMjR34mVGNXQX, option C): what a clinic
// sees the first time it opens "Lo que sabe" with nothing in it. The
// receptionist reads the clinic's website, if it has one, then asks what is
// still missing one thing at a time, with quick answers and "Skip"; the right
// column shows what it has learnt and where from. Finishing opens the sheet
// (A) with all of it as an unsaved draft: nothing reaches a patient until it
// is saved there.
//
// Which question comes next is the sheet's call (utils/
// receptionistKnowledgeInterview.ts); a model only reads the website and
// places a written answer. The interview is kept in this browser, so it can
// be left and taken up later.
const props = defineProps<{
  personaName: string
  offeredTypes: ReceptionistType[]
  /** What the sheet already holds, when the interview is opened over one. */
  start?: KnowledgeSheet | null
}>()
const emit = defineEmits<{ done: [KnowledgeSheet] }>()

const t = useT()
const store = useAccountStore()
const { showToast } = useToast()
const name = computed(() => props.personaName || 'Alba')

interface ChatLine { from: 'alba' | 'you'; text: string }
interface State {
  sheet: KnowledgeSheet
  chat: ChatLine[]
  /** Questions answered or skipped: not asked again, whatever the sheet says. */
  done: string[]
  skipped: string[]
  sources: Partial<Record<FactSection, 'web' | 'answered'>>
  website: string
  webNote: string | null
}

const storageKey = computed(() => interviewStorageKey(store.accountId))
function fresh(): State {
  return { sheet: cleanSheet(props.start ?? emptySheet()), chat: [], done: [], skipped: [], sources: {}, website: '', webNote: null }
}
function restore(): State {
  if (!import.meta.client) return fresh()
  try {
    const raw = localStorage.getItem(storageKey.value)
    if (!raw) return fresh()
    const s = JSON.parse(raw) as Partial<State>
    return { ...fresh(), ...s, sheet: cleanSheet(s.sheet) }
  } catch {
    return fresh()
  }
}
const state = ref<State>(fresh())
onMounted(() => { state.value = restore() })
watch(state, (s) => {
  try { localStorage.setItem(storageKey.value, JSON.stringify(s)) } catch { /* private mode: it just does not keep */ }
}, { deep: true })

const question = computed(() => nextInterviewQuestion(state.value.sheet, [...state.value.done, ...state.value.skipped]))
const asking = computed(() => (question.value ? t(question.value.ask(state.value.sheet).en, question.value.ask(state.value.sheet).es) : ''))
const busy = ref(false)
const answer = ref('')
const chatEnd = ref<HTMLElement | null>(null)

async function scrollDown() {
  await nextTick()
  chatEnd.value?.scrollIntoView({ block: 'nearest' })
}

// The question and its words are taken before the answer changes the sheet,
// which changes which question is next.
function record(q: InterviewQuestion, asked: string, text: string, sections: FactSection[]) {
  state.value.chat.push({ from: 'alba', text: asked }, { from: 'you', text })
  state.value.done.push(q.key)
  for (const s of sections) state.value.sources[s] = 'answered'
  scrollDown()
}

function quick(index: number) {
  const q = question.value
  if (!q || busy.value) return
  const label = q.quick[index]!.label
  const asked = asking.value
  state.value.sheet = applyQuickReply(state.value.sheet, q.key, index)
  record(q, asked, t(label.en, label.es), [q.section])
}

function skip() {
  const q = question.value
  if (!q || busy.value) return
  state.value.chat.push({ from: 'alba', text: asking.value }, { from: 'you', text: t('Skip', 'Saltar') })
  state.value.skipped.push(q.key)
  scrollDown()
}

async function send() {
  const q = question.value
  const text = answer.value.trim()
  if (!q || !text || busy.value) return
  busy.value = true
  const asked = asking.value
  try {
    const result = await useStaffFetch<{ sheet: KnowledgeSheet; sections: FactSection[] }>('/api/growth/receptionist/knowledge/answer', {
      method: 'POST',
      body: { questionKey: q.key, question: asked, answer: text, sheet: state.value.sheet },
    })
    state.value.sheet = cleanSheet(result.sheet)
    record(q, asked, text, result.sections.length ? result.sections : [q.section])
    answer.value = ''
  } catch (e) {
    showToast(serverMessage(e) ?? t('It did not answer. Try again.', 'No ha contestado. Vuelve a intentarlo.'), 'error')
  } finally {
    busy.value = false
  }
}

// ---------------------------------------------------------------------------
// The website.

const reading = ref(false)
async function readWebsite() {
  const url = state.value.website.trim()
  if (!url || reading.value) return
  reading.value = true
  try {
    const result = await useStaffFetch<{ available: boolean; outcome?: string; sheet?: KnowledgeSheet; sections?: FactSection[]; limit?: unknown }>('/api/growth/receptionist/knowledge/read-website', {
      method: 'POST',
      body: { url, sheet: state.value.sheet },
    })
    if (!result.available) {
      state.value.webNote = t('The website cannot be read here yet. We will go through the questions.', 'Aquí todavía no se puede leer la web. Vamos con las preguntas.')
      return
    }
    if (result.limit) {
      state.value.webNote = t('Too many readings for now. Try again later.', 'Demasiadas lecturas por ahora. Prueba más tarde.')
      return
    }
    if (result.outcome !== 'filled' || !result.sheet) {
      state.value.webNote = t('That website could not be read.', 'No se ha podido leer esa web.')
      return
    }
    state.value.sheet = cleanSheet(result.sheet)
    const sections = result.sections ?? []
    for (const s of sections) if (!state.value.sources[s]) state.value.sources[s] = 'web'
    state.value.webNote = sections.length
      ? t(`Read: something for ${sections.length} ${sections.length === 1 ? 'section' : 'sections'}`, `Leída: hay datos para ${sections.length} ${sections.length === 1 ? 'apartado' : 'apartados'}`)
      : t('Read: nothing it can use', 'Leída: nada que le sirva')
    const found = sections.map((s) => t(KNOWLEDGE_SECTION_NAMES[s].en, KNOWLEDGE_SECTION_NAMES[s].es).toLowerCase())
    state.value.chat.push({
      from: 'alba',
      text: found.length
        ? t(`I have read your website and noted ${found.join(', ')}. I will only ask what it does not say.`, `He leído vuestra web y he apuntado ${found.join(', ')}. Solo te pregunto lo que no dice.`)
        : t('I have read your website, but it does not say what patients ask me. Let us go through it.', 'He leído vuestra web, pero no dice lo que me preguntan los pacientes. Vamos por partes.'),
    })
    scrollDown()
  } catch (e) {
    state.value.webNote = serverMessage(e) ?? t('That website could not be read.', 'No se ha podido leer esa web.')
  } finally {
    reading.value = false
  }
}

// ---------------------------------------------------------------------------
// "Lo que va aprendiendo".

const SOURCE_LABEL = computed<Record<LearnedSource, string>>(() => ({
  web: t('from the website', 'de la web'),
  answered: t('answered', 'contestado'),
  asking: t('asking', 'preguntando'),
  skipped: t('skipped', 'saltado'),
  pending: t('to ask', 'pendiente'),
}))

function sourceOf(section: FactSection): LearnedSource {
  if (question.value?.section === section) return 'asking'
  const known = state.value.sources[section]
  if (known) return known
  if (knowledgeSectionFilled(state.value.sheet, section) > 0) return 'answered'
  if (INTERVIEW_QUESTIONS.some((q) => q.section === section && state.value.skipped.includes(q.key))) return 'skipped'
  return 'pending'
}

const learned = computed(() => {
  const cards = sourcedCards(state.value.sheet)
  const days = state.value.sheet.firstVisit.days
  const rows: { key: string; name: string; source: string; text: string; known: boolean }[] = KNOWLEDGE_FACT_SECTIONS.filter((s): s is Exclude<FactSection, 'other'> => s !== 'other').map((s) => {
    const card = cards.find((c) => c.id === s)
    const lines = card?.lines ?? []
    // The card's sentences, shortened: without their labels ("Lo que
    // tratamos: ..."), and the number of days said as such.
    const text = lines.map((l, i) => {
      const source = card!.sources[i]
      if (source && 'field' in source && source.field === 'days') return days === 2 ? t('Two days.', 'Dos días.') : t('One day.', 'Un día.')
      return l.replace(/^[^:]{1,40}: /, '')
    }).join(' ')
    return { key: s, name: t(KNOWLEDGE_SECTION_NAMES[s].en, KNOWLEDGE_SECTION_NAMES[s].es), source: SOURCE_LABEL.value[sourceOf(s)], text: text.length > 140 ? `${text.slice(0, 139)}…` : text, known: lines.length > 0 }
  })
  const priced = props.offeredTypes.filter((ty) => ty.priceCents != null).slice(0, 3)
  rows.push({
    key: 'prices',
    name: t('Prices', 'Precios'),
    source: t('from Appointment types', 'de Tipos de cita'),
    text: priced.map((ty) => `${ty.name} ${formatMoney(ty.priceCents!)}`).join(', ') || t('No priced types yet.', 'Aún no hay tipos con precio.'),
    known: true,
  })
  rows.push({ key: 'settings', name: t('Hours and address', 'Horario y dirección'), source: t('from Settings', 'de Ajustes'), text: t('Already known.', 'Ya los conoce.'), known: true })
  return rows
})
const knownCount = computed(() => learned.value.filter((r) => r.known).length)

function finish() {
  // Kept in this browser until the sheet is saved (ReceptionistKnowledgeSheet
  // clears it then): a reload before saving comes back to here, not to nothing.
  emit('done', cleanSheet(state.value.sheet))
}
</script>

<template>
  <div class="text-[14px] text-ink-900" data-test="knowledge-interview">
    <div class="flex flex-wrap items-baseline justify-between gap-3">
      <h2 class="text-[20px] font-semibold">{{ t(`Getting ${name} ready`, `Preparar a ${name}`) }}</h2>
      <span class="text-[13px] text-ink-muted">{{ t('About 5 minutes · you can leave it and carry on later', 'Unos 5 minutos · puedes dejarlo y seguir luego') }}</span>
    </div>

    <form class="mt-5 flex flex-wrap items-center gap-4 border-y border-line py-3.5" @submit.prevent="readWebsite">
      <label for="knowledge-website">{{ t(`Do you have a website? ${name} reads it and fills in what it can.`, `¿Tenéis web? ${name} la lee y rellena lo que pueda.`) }}</label>
      <input
        id="knowledge-website"
        v-model="state.website"
        type="text"
        inputmode="url"
        autocomplete="url"
        placeholder="www.tuclinica.es"
        class="min-w-0 flex-[1_1_240px] border-0 border-b border-line bg-transparent px-0 py-1 text-ink-900 placeholder:text-ink-faint focus:border-ink-900 focus:outline-none"
        data-test="knowledge-website"
      >
      <button type="submit" class="font-medium text-ink-900 hover:underline disabled:opacity-50" :disabled="reading || !state.website.trim()" data-test="knowledge-read-website">
        {{ reading ? t('Reading…', 'Leyendo…') : t('Read the website', 'Leer la web') }}
      </button>
      <span v-if="state.webNote" class="text-[13px] text-ink-muted" data-test="knowledge-website-note">{{ state.webNote }}</span>
    </form>

    <div class="mt-7 grid gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div class="flex min-w-0 flex-col gap-3.5" aria-live="polite">
        <div class="max-w-[78%] rounded-[14px] border border-line px-3.5 py-3">
          {{ t(`Hi, I am ${name}. I will ask you a few things so I know what to tell patients. Answer as you would to a new receptionist.`, `Hola, soy ${name}. Te pregunto unas cosas para saber qué contar a los pacientes. Contesta como se lo dirías a una recepcionista nueva.`) }}
        </div>
        <div
          v-for="(line, i) in state.chat"
          :key="i"
          class="max-w-[78%] whitespace-pre-line rounded-[14px] px-3.5 py-3"
          :class="line.from === 'you' ? 'self-end bg-line-divider' : 'border border-line'"
          :data-test="`interview-${line.from}`"
        >{{ line.text }}</div>

        <template v-if="question">
          <div class="max-w-[78%] rounded-[14px] border border-line px-3.5 py-3" data-test="interview-question">{{ asking }}</div>
          <div class="flex flex-wrap gap-[18px] text-[13px]">
            <button v-for="(q, i) in question.quick" :key="i" type="button" class="text-ink-900 hover:underline disabled:opacity-50" :disabled="busy" :data-test="`interview-quick-${i}`" @click="quick(i)">{{ t(q.label.en, q.label.es) }}</button>
            <button type="button" class="text-ink-muted hover:text-ink-900 hover:underline disabled:opacity-50" :disabled="busy" data-test="interview-skip" @click="skip">{{ t('Skip', 'Saltar') }}</button>
          </div>
          <form class="mt-2 flex items-center gap-3 rounded-[12px] border border-line py-2 pl-3.5 pr-2" @submit.prevent="send">
            <input
              v-model="answer"
              type="text"
              maxlength="2000"
              :disabled="busy"
              :placeholder="t('Write the answer as you would tell a new receptionist', 'Escribe la respuesta como se la dirías a una recepcionista nueva')"
              :aria-label="asking"
              class="min-w-0 flex-1 bg-transparent py-1.5 text-ink-900 placeholder:text-ink-faint focus:outline-none"
              data-test="interview-answer"
            >
            <UiBtn variant="primary" :disabled="busy || !answer.trim()" data-test="interview-send" @click="send">{{ busy ? t('Reading…', 'Leyendo…') : t('Send', 'Enviar') }}</UiBtn>
          </form>
        </template>
        <template v-else>
          <div class="max-w-[78%] rounded-[14px] border border-line px-3.5 py-3" data-test="interview-finished">
            {{ t('That is all. Go over the sheet and save it: until then I use none of it with patients.', 'Ya está. Repasa la ficha y guárdala: hasta entonces no uso nada de esto con pacientes.') }}
          </div>
          <UiBtn variant="primary" class="self-start" data-test="interview-finish" @click="finish">{{ t('Go over the sheet', 'Repasar la ficha') }}</UiBtn>
        </template>
        <div ref="chatEnd" />
      </div>

      <aside class="min-w-0">
        <div class="flex items-baseline justify-between text-[13px] text-ink-muted">
          <span>{{ t('What it is learning', 'Lo que va aprendiendo') }}</span>
          <span data-test="interview-count">{{ t(`${knownCount} of ${learned.length}`, `${knownCount} de ${learned.length}`) }}</span>
        </div>
        <div class="mt-2.5 flex flex-col">
          <div v-for="row in learned" :key="row.key" class="border-b border-line-divider py-2.5" :data-test="`interview-learned-${row.key}`">
            <div class="flex justify-between gap-2.5"><span class="font-medium">{{ row.name }}</span><span class="shrink-0 text-[13px] text-ink-muted">{{ row.source }}</span></div>
            <div class="text-ink-muted">{{ row.text || '—' }}</div>
          </div>
        </div>
        <p class="mt-5 text-[13px] text-ink-muted">
          {{ t('When you finish, the sheet opens for you to go over. Nothing is used with patients until you save it.', 'Al terminar se abre la ficha para repasarla. Nada se usa con pacientes hasta que la guardas.') }}
        </p>
        <button v-if="question" type="button" class="mt-3 text-[13px] text-ink-muted hover:text-ink-900 hover:underline" data-test="interview-to-sheet" @click="finish">
          {{ t('Fill in the rest by hand', 'Rellenar el resto a mano') }}
        </button>
      </aside>
    </div>
  </div>
</template>
