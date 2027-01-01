<script setup lang="ts">
import type { AutoSaveOutcome } from '~/composables/useAutoSave'
import type { ReceptionistConfig, ReceptionistType } from '~/composables/useGrowthReceptionist'
import {
  KNOWLEDGE_LIMITS,
  KNOWLEDGE_PAYMENT_METHODS,
  KNOWLEDGE_SECTIONS,
  KNOWLEDGE_SECTION_NAMES,
  VISIT_DAY_KEYS,
  emptyVisitDay,
  sectionState,
  type FactSection,
  type KnowledgeSheet,
  type SheetSection,
} from '~/utils/receptionistKnowledge'
import { interviewStorageKey } from '~/utils/receptionistKnowledgeInterview'
import { formatMoney } from '~/utils/money'

// "Lo que sabe" as a sheet of fixed sections (canvas EG4StKzRvWMjR34mVGNXQX,
// option A): on the left the sections and how far each is filled in, in the
// middle the open one's form, on the right how the receptionist would tell
// it (ReceptionistKnowledgePreview).
//
// The whole sheet is one draft that saves on its own (useKnowledgeSheetDraft);
// only what the interview found waits for the button. "Idiomas y tono" is the
// persona, whose columns save as they change, as before.
const props = defineProps<{
  config: ReceptionistConfig
  offeredTypes: ReceptionistType[]
  saving: boolean
  save: (patch: Partial<ReceptionistConfig>) => Promise<boolean>
  saveSheet: (sheet: KnowledgeSheet) => Promise<AutoSaveOutcome>
  refresh: () => Promise<boolean>
  available: boolean
  /** A sheet the interview (C) filled in and nobody has saved yet. */
  initialDraft?: KnowledgeSheet | null
}>()
const emit = defineEmits<{ interview: [] }>()

const t = useT()
const { ask } = useConfirm()
const store = useAccountStore()
const name = computed(() => props.config.personaName || 'Alba')

const { draft, dirty, needsReview, touched, state: saveState, message: saveMessage, acting, flush, retry, confirm, loadLatest, keepMine } = useKnowledgeSheetDraft({
  config: () => props.config,
  initialDraft: () => props.initialDraft,
  save: (sheet) => props.saveSheet(sheet),
  reload: () => props.refresh(),
  // An interview that filled this in is over once it is saved.
  onSaved: () => { try { localStorage.removeItem(interviewStorageKey(store.accountId)) } catch { /* nothing kept */ } },
})
// Until a clinic saves, its sheet is read from its old cards: worth saving
// even unchanged, so it is kept as sections from then on.
const fromOldCards = computed(() => !props.config.knowledgeSheetSaved && props.config.knowledge.length > 0)

// ---------------------------------------------------------------------------
// The list on the left.

type Status = { label: string; done: boolean }
function statusOf(section: SheetSection): Status {
  if (section === 'voice') return { label: t('Complete', 'Completo'), done: true }
  // "Otras preguntas" has nothing it must say: empty is not missing.
  if (section === 'other' && !draft.value.other.cards.length) return { label: t('Optional', 'Opcional'), done: true }
  const state = sectionState(draft.value, section)
  if (state.kind === 'complete') return { label: t('Complete', 'Completo'), done: true }
  if (state.kind === 'empty') return { label: t('Not filled in', 'Sin rellenar'), done: false }
  return { label: t(`${state.count} missing`, `Falta${state.count === 1 ? '' : 'n'} ${state.count}`), done: false }
}
const statuses = computed(() => KNOWLEDGE_SECTIONS.map((s) => ({ section: s, name: t(KNOWLEDGE_SECTION_NAMES[s].en, KNOWLEDGE_SECTION_NAMES[s].es), ...statusOf(s) })))
const doneCount = computed(() => statuses.value.filter((s) => s.done).length)

// Opens on the first section with something missing.
const open = ref<SheetSection>(statuses.value.find((s) => !s.done)?.section ?? 'clinic')
const openIndex = computed(() => KNOWLEDGE_SECTIONS.indexOf(open.value))
const next = computed(() => statuses.value[openIndex.value + 1] ?? null)
const center = ref<HTMLElement | null>(null)
function go(section: SheetSection) {
  open.value = section
  if (center.value && center.value.getBoundingClientRect().top < 0) center.value.scrollIntoView({ block: 'start' })
}

const INTRO = computed<Record<SheetSection, string>>(() => ({
  clinic: t('Who you are, in the words you would use to introduce the clinic.', 'Quiénes sois, con las palabras con que presentaríais la clínica.'),
  treat: t(`What ${name.value} says when someone asks whether you can help with what they have.`, `Lo que ${name.value} contesta cuando alguien pregunta si le podéis ayudar con lo suyo.`),
  firstVisit: t(`What ${name.value} tells someone who asks what happens on the first day.`, `Lo que ${name.value} cuenta cuando alguien pregunta qué se hace el primer día.`),
  followUp: t('What comes after the first visit: the sessions and the plans.', 'Lo que viene después de la primera visita: las sesiones y los planes.'),
  payments: t('How patients can pay, and whether you work with insurers.', 'Cómo se puede pagar y si trabajáis con mutuas.'),
  gettingThere: t('The address comes from Settings. Here, what only you know: the way in, where to park.', 'La dirección sale de Ajustes. Aquí, lo que solo sabéis vosotros: cómo llegar, dónde aparcar.'),
  kidsPregnancy: t('Whether you see children and pregnant women, and anything they should know.', 'Si atendéis a niños y a embarazadas, y lo que deben saber.'),
  other: t('Anything else patients ask that has no section of its own: one card per question.', 'Lo que preguntan los pacientes y no tiene apartado propio: una tarjeta por pregunta.'),
  voice: t('Its name, how it writes and the languages it answers in.', 'Su nombre, cómo escribe y los idiomas en los que contesta.'),
}))

// ---------------------------------------------------------------------------
// The plain text sections, as fields.

interface Field { key: string; label: string; placeholder: string }
const FIELDS = computed<Partial<Record<FactSection, Field[]>>>(() => ({
  clinic: [
    { key: 'about', label: t('About the clinic', 'Sobre la clínica'), placeholder: t('A chiropractic clinic in the town centre, open since 2015…', 'Clínica de quiropráctica en el centro, abierta desde 2015…') },
    { key: 'team', label: t('The team', 'El equipo'), placeholder: t('Marta and Iván, chiropractors; Sara at the front desk.', 'Marta e Iván, quiroprácticos; Sara en recepción.') },
  ],
  treat: [
    { key: 'conditions', label: t('What you treat', 'Lo que tratáis'), placeholder: t('Back and neck pain, sciatica, headaches…', 'Dolor de espalda y cuello, ciática, dolores de cabeza…') },
    { key: 'techniques', label: t('How you work', 'Cómo trabajáis'), placeholder: t('Manual adjustments, gentle and controlled.', 'Ajustes manuales, suaves y controlados.') },
    { key: 'notDone', label: t('What you do not do (optional)', 'Lo que no hacéis (opcional)'), placeholder: t('No massages or physiotherapy.', 'No hacemos masajes ni fisioterapia.') },
  ],
  followUp: [
    { key: 'sessions', label: t('Follow-up sessions', 'Las sesiones de seguimiento'), placeholder: t('About 15 minutes: an adjustment and a check on how you are.', 'Unos 15 minutos: ajuste y revisión de cómo vas.') },
    { key: 'plans', label: t('Plans and bonos', 'Planes y bonos'), placeholder: t('After the first visit we suggest a plan; bonos work out cheaper.', 'Tras la primera visita proponemos un plan; los bonos salen más baratos.') },
  ],
  payments: [
    { key: 'insurers', label: t('Insurers', 'Mutuas y seguros'), placeholder: t('We do not work with insurers; we give an invoice for yours.', 'No trabajamos con mutuas; damos factura para presentar a la tuya.') },
    { key: 'invoice', label: t('Invoices (optional)', 'Facturas (opcional)'), placeholder: t('Ask at the desk and we send it by email.', 'Se pide en recepción y la enviamos por email.') },
  ],
  gettingThere: [
    { key: 'directions', label: t('How to get here', 'Cómo llegar'), placeholder: t('Two minutes from the metro, line 3.', 'A dos minutos del metro, línea 3.') },
    { key: 'parking', label: t('Parking', 'Aparcamiento'), placeholder: t('Pay-and-display on the street and a car park 100 m away.', 'Zona azul en la calle y un parking público a 100 m.') },
    { key: 'access', label: t('Access (optional)', 'Accesibilidad (opcional)'), placeholder: t('Ground floor, no steps.', 'Planta baja, sin escalones.') },
  ],
}))

const fields = computed(() => (open.value === 'voice' || open.value === 'other' ? [] : FIELDS.value[open.value] ?? []))
function fieldValue(key: string): string {
  const s = open.value as Exclude<FactSection, 'other'>
  return String((draft.value[s] as unknown as Record<string, unknown>)[key] ?? '')
}
function setField(key: string, value: string) {
  const s = open.value as Exclude<FactSection, 'other'>
  ;(draft.value[s] as unknown as Record<string, unknown>)[key] = value
}
const extra = computed({
  get: () => (open.value === 'voice' || open.value === 'other' ? [] : draft.value[open.value].extra),
  set: (value: string[]) => { if (open.value !== 'voice' && open.value !== 'other') draft.value[open.value].extra = value },
})

// ---------------------------------------------------------------------------
// First visit.

const DAYS = computed(() => [{ value: 1 as const, label: t('One day', 'Un día') }, { value: 2 as const, label: t('Two days', 'Dos días') }])
const YES_NO = computed(() => [{ value: 'yes' as const, label: t('Yes', 'Sí') }, { value: 'no' as const, label: t('No', 'No') }])
const visitDays = computed(() => (draft.value.firstVisit.days === 2 ? VISIT_DAY_KEYS : VISIT_DAY_KEYS.slice(0, 1)))
function dayLabel(key: 'day1' | 'day2') {
  if (draft.value.firstVisit.days !== 2) return t('The first visit', 'La primera visita')
  return key === 'day1' ? t('Day 1', 'Día 1') : t('Day 2', 'Día 2')
}
function setMinutes(key: 'day1' | 'day2', value: string) {
  const n = Number(value)
  draft.value.firstVisit[key].minutes = value.trim() && Number.isFinite(n) && n > 0 ? Math.round(n) : null
}
function setDays(value: 1 | 2 | null) {
  draft.value.firstVisit.days = value
  if (value === 2 && !draft.value.firstVisit.day2) draft.value.firstVisit.day2 = emptyVisitDay()
}
async function addPoint(key: 'day1' | 'day2') {
  draft.value.firstVisit[key].points.push({ title: '', text: '' })
  await nextTick()
  const inputs = center.value?.querySelectorAll<HTMLInputElement>(`[data-test="knowledge-${key}-point-title"]`)
  inputs?.[inputs.length - 1]?.focus()
}
function removePoint(key: 'day1' | 'day2', i: number) {
  draft.value.firstVisit[key].points.splice(i, 1)
}

// The price is never written on the sheet: it is the type's, so it cannot
// disagree with what the receptionist books.
const priceTypes = computed(() => {
  const offer = props.offeredTypes.find((ty) => ty.stage === 'first_visit_offer' && ty.priceCents != null)
  const regular = props.offeredTypes.find((ty) => ty.stage === 'first_visit' && ty.priceCents != null)
  return { offer, regular }
})

// ---------------------------------------------------------------------------
// Payments, children and pregnancy.

const methods = computed(() => Object.entries(KNOWLEDGE_PAYMENT_METHODS).map(([key, n]) => ({ key, label: t(n.en, n.es) })))
function toggleMethod(key: string) {
  const list = draft.value.payments.methods
  draft.value.payments.methods = list.includes(key) ? list.filter((m) => m !== key) : [...list, key]
}

// ---------------------------------------------------------------------------
// Other questions.

function addCard() {
  const id = globalThis.crypto?.randomUUID?.() ?? `k${Math.random().toString(36).slice(2, 12)}`
  draft.value.other.cards.push({ id, title: '', lines: [''] })
}
function removeCard(id: string) {
  draft.value.other.cards = draft.value.other.cards.filter((c) => c.id !== id)
}

// ---------------------------------------------------------------------------

/** A field left behind is written at once, not after the pause. */
function onFocusOut() { void flush() }

async function openInterview() {
  await flush()
  // Not written (its status says why): the interview would start without it.
  if (dirty.value && !needsReview.value) return
  emit('interview')
}

// On the way out, write what is pending; closing the browser with something
// still unwritten asks first, and so does a page change whose save failed.
function beforeUnload(e: BeforeUnloadEvent) {
  if (!dirty.value) return
  void flush()
  e.preventDefault()
  e.returnValue = ''
}
function onVisibility() {
  if (document.visibilityState === 'hidden') void flush()
}
onMounted(() => {
  window.addEventListener('beforeunload', beforeUnload)
  document.addEventListener('visibilitychange', onVisibility)
})
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', beforeUnload)
  document.removeEventListener('visibilitychange', onVisibility)
})
onDeactivated(() => { void flush() })
onBeforeRouteLeave(async () => {
  if (!dirty.value) return true
  await flush()
  if (!dirty.value) return true
  return ask({
    title: t('Leave without saving?', '¿Salir sin guardar?'),
    body: t('What you changed in “What it knows” is not saved.', 'Lo que has cambiado en «Lo que sabe» no está guardado.'),
    confirmLabel: t('Leave', 'Salir'),
    danger: true,
  })
})

const label = 'mb-2 block text-[13px] text-ink-muted'
</script>

<template>
  <div class="grid gap-x-10 gap-y-8 text-[14px] text-ink-900 lg:grid-cols-[220px_minmax(0,1fr)] xl:grid-cols-[220px_minmax(0,1fr)_320px]" data-test="knowledge-sheet" @focusout="onFocusOut">
    <!-- The sections. -->
    <nav class="min-w-0" :aria-label="t('Sections', 'Apartados')">
      <div class="mb-2 text-[13px] text-ink-muted" data-test="knowledge-progress">
        {{ t(`${doneCount} of ${statuses.length} sections complete`, `${doneCount} de ${statuses.length} apartados completos`) }}
      </div>
      <div class="mb-4 h-0.5 bg-line-divider" aria-hidden="true">
        <div class="h-0.5 bg-ink-900 transition-[width]" :style="{ width: `${Math.round((doneCount / statuses.length) * 100)}%` }" />
      </div>
      <button
        v-for="s in statuses"
        :key="s.section"
        type="button"
        class="flex w-full items-baseline justify-between gap-2 border-b border-line-divider py-[9px] text-left touch:py-3"
        :class="open === s.section ? 'font-semibold text-ink-900' : 'font-normal text-ink-900 hover:text-ink-700'"
        :aria-current="open === s.section ? 'step' : undefined"
        :data-test="`knowledge-section-${s.section}`"
        @click="go(s.section)"
      >
        <span>{{ s.name }}</span>
        <span class="shrink-0 text-[13px] font-normal text-ink-muted" :data-test="`knowledge-status-${s.section}`">{{ s.label }}</span>
      </button>
      <button type="button" class="mt-4 text-left text-[13px] text-ink-muted hover:text-ink-900 hover:underline" data-test="knowledge-open-interview" @click="openInterview">
        {{ t(`Fill it in by talking to ${name}`, `Rellenarla hablando con ${name}`) }}
      </button>
    </nav>

    <!-- The open section. -->
    <div ref="center" class="min-w-0 max-w-[640px] scroll-mt-4">
      <slot name="top" />
      <h2 class="text-[18px] font-semibold" data-test="knowledge-section-title">{{ t(KNOWLEDGE_SECTION_NAMES[open].en, KNOWLEDGE_SECTION_NAMES[open].es) }}</h2>
      <p class="mt-1 text-ink-muted">{{ INTRO[open] }}</p>
      <p v-if="fromOldCards && open !== 'voice'" class="mt-3 text-[13px] text-ink-muted" data-test="knowledge-from-cards">
        {{ t('What you had written as cards has been put in its sections. Check it and save to keep it this way.', 'Lo que teníais escrito en tarjetas está ya en su apartado. Revísalo y guarda para quedároslo así.') }}
      </p>

      <div class="mt-6 flex flex-col gap-[22px]">
        <GrowthReceptionistPersonaCard v-if="open === 'voice'" :config="config" :saving="saving" :save="save" />

        <template v-else-if="open === 'firstVisit'">
          <div>
            <span :class="label">{{ t('Is the first visit one day or two?', '¿La primera visita es en uno o en dos días?') }}</span>
            <GrowthReceptionistKnowledgeChoice :model-value="draft.firstVisit.days" :options="DAYS" test="knowledge-days" @update:model-value="setDays" />
          </div>

          <div v-for="key in visitDays" :key="key" class="border-t border-line pt-[18px]" :data-test="`knowledge-${key}`">
            <div class="flex flex-wrap items-baseline justify-between gap-3">
              <div class="font-semibold">{{ dayLabel(key) }}</div>
              <label class="text-[13px] text-ink-muted">
                {{ t('Lasts', 'Dura') }}
                <input
                  :value="draft.firstVisit[key].minutes ?? ''"
                  type="number"
                  min="1"
                  max="600"
                  inputmode="numeric"
                  class="w-12 border-0 border-b border-line bg-transparent px-0 py-0.5 text-center text-[14px] text-ink-900 focus:border-ink-900 focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
                  :data-test="`knowledge-${key}-minutes`"
                  @input="setMinutes(key, ($event.target as HTMLInputElement).value)"
                >
                min
              </label>
            </div>
            <div v-for="(point, i) in draft.firstVisit[key].points" :key="i" class="flex items-start gap-2 border-b border-line-divider py-2.5">
              <div class="flex min-w-0 flex-1 flex-col">
                <input
                  v-model="point.title"
                  type="text"
                  maxlength="120"
                  :placeholder="t('What happens', 'Qué se hace')"
                  class="bg-transparent font-medium text-ink-900 placeholder:font-normal placeholder:text-ink-faint focus:outline-none"
                  :data-test="`knowledge-${key}-point-title`"
                >
                <textarea
                  v-model="point.text"
                  rows="1"
                  maxlength="600"
                  :placeholder="t('In a sentence, as you would tell a patient', 'En una frase, como se lo contarías a un paciente')"
                  class="mt-0.5 resize-none bg-transparent text-ink-muted [field-sizing:content] placeholder:text-ink-faint focus:text-ink-900 focus:outline-none"
                  :data-test="`knowledge-${key}-point-text`"
                />
              </div>
              <UiIconBtn icon="close" size="md" :label="t('Remove this point', 'Quitar este punto')" @click="removePoint(key, i)" />
            </div>
            <UiBtn v-if="draft.firstVisit[key].points.length < KNOWLEDGE_LIMITS.points" variant="link" tone="ink" inline class="mt-2.5" :data-test="`knowledge-${key}-add-point`" @click="addPoint(key)">+ {{ t('Add a point', 'Añadir punto') }}</UiBtn>
          </div>

          <div class="flex flex-col gap-3.5 border-t border-line pt-[18px]">
            <div data-test="knowledge-price">
              <div class="text-[13px] text-ink-muted">{{ t('Price · comes from Appointment types, not written here', 'Precio · sale de Tipos de cita, no se escribe aquí') }}</div>
              <div v-if="priceTypes.offer || priceTypes.regular" class="mt-1">
                <template v-if="priceTypes.offer">
                  «{{ priceTypes.offer.name }}» {{ formatMoney(priceTypes.offer.priceCents!) }}<template v-if="priceTypes.regular"> · {{ t('regular', 'normal') }} {{ formatMoney(priceTypes.regular.priceCents!) }}</template>
                  <span class="text-ink-muted"> — {{ t('only for people who come from ads', 'solo para quien llega por anuncios') }}</span>
                </template>
                <template v-else>«{{ priceTypes.regular!.name }}» {{ formatMoney(priceTypes.regular!.priceCents!) }}</template>
                · <NuxtLink :to="`/settings/appointment-types/${(priceTypes.offer ?? priceTypes.regular)!.id}`" class="underline-offset-2 hover:underline" data-test="knowledge-price-change">{{ t('Change', 'Cambiar') }}</NuxtLink>
              </div>
              <div v-else class="mt-1 text-ink-muted">
                {{ t('No first-visit type with a price is offered yet.', 'Todavía no se ofrece ningún tipo de primera visita con precio.') }}
                <NuxtLink to="/settings/appointment-types" class="text-ink-900 underline-offset-2 hover:underline">{{ t('Appointment types', 'Tipos de cita') }}</NuxtLink>
              </div>
            </div>
            <label class="block">
              <span :class="label">{{ t('What to bring and how to come', 'Qué traer y cómo venir') }}</span>
              <GrowthReceptionistKnowledgeText v-model="draft.firstVisit.bring" :placeholder="t('Comfortable clothes. Bring any recent reports or scans.', 'Ropa cómoda. Si tienes informes o pruebas recientes, tráelos.')" data-test="knowledge-bring" />
            </label>
            <div class="flex items-center justify-between gap-3">
              <span>
                {{ t('Can two people come together?', '¿Pueden venir dos personas juntas?') }}
                <span class="block text-[13px] text-ink-muted">{{ t(`If so, ${name} looks for two times in a row.`, `Si es que sí, ${name} les busca dos huecos seguidos.`) }}</span>
              </span>
              <GrowthReceptionistKnowledgeChoice v-model="draft.firstVisit.together" :options="YES_NO" clearable test="knowledge-together" :label="t('Can two people come together?', '¿Pueden venir dos personas juntas?')" />
            </div>
          </div>
        </template>

        <template v-else-if="open === 'kidsPregnancy'">
          <div class="flex flex-col gap-3">
            <div class="flex items-center justify-between gap-3">
              <span>{{ t('Do you see children?', '¿Atendéis a niños?') }}</span>
              <GrowthReceptionistKnowledgeChoice v-model="draft.kidsPregnancy.children" :options="YES_NO" clearable test="knowledge-children" :label="t('Do you see children?', '¿Atendéis a niños?')" />
            </div>
            <GrowthReceptionistKnowledgeText v-model="draft.kidsPregnancy.childrenNote" :placeholder="t('e.g. From age 3, always with an adult.', 'p. ej. A partir de 3 años, siempre con un adulto.')" data-test="knowledge-children-note" />
          </div>
          <div class="flex flex-col gap-3 border-t border-line pt-[18px]">
            <div class="flex items-center justify-between gap-3">
              <span>{{ t('Do you see pregnant women?', '¿Atendéis a embarazadas?') }}</span>
              <GrowthReceptionistKnowledgeChoice v-model="draft.kidsPregnancy.pregnancy" :options="YES_NO" clearable test="knowledge-pregnancy" :label="t('Do you see pregnant women?', '¿Atendéis a embarazadas?')" />
            </div>
            <GrowthReceptionistKnowledgeText v-model="draft.kidsPregnancy.pregnancyNote" :placeholder="t('e.g. In any trimester, with adapted techniques.', 'p. ej. En cualquier trimestre, con técnicas adaptadas.')" data-test="knowledge-pregnancy-note" />
          </div>
        </template>

        <template v-else-if="open === 'other'">
          <div v-for="card in draft.other.cards" :key="card.id" class="border-t border-line pt-[18px]" data-test="knowledge-card">
            <div class="flex items-center gap-2">
              <input
                v-model="card.title"
                type="text"
                maxlength="120"
                :placeholder="t('The question, e.g. Do you give invoices for insurers?', 'La pregunta, p. ej. ¿Dais factura para la mutua?')"
                class="min-w-0 flex-1 bg-transparent font-semibold text-ink-900 placeholder:font-normal placeholder:text-ink-faint focus:outline-none"
                data-test="card-title"
              >
              <UiBtn variant="link" tone="muted" class="shrink-0" data-test="remove-card" @click="removeCard(card.id)">{{ t('Remove', 'Quitar') }}</UiBtn>
            </div>
            <GrowthReceptionistKnowledgeLines v-model="card.lines" class="mt-1" :add-label="t('Add a line', 'Añadir línea')" :placeholder="t('What it answers', 'Lo que contesta')" test="card" />
          </div>
          <p v-if="!draft.other.cards.length" class="text-ink-muted" data-test="knowledge-empty">{{ t('No questions of your own yet.', 'Todavía no hay preguntas vuestras.') }}</p>
          <UiBtn v-if="draft.other.cards.length < KNOWLEDGE_LIMITS.cards" variant="link" tone="ink" inline class="self-start" data-test="add-card" @click="addCard">+ {{ t('Add a question', 'Añadir pregunta') }}</UiBtn>
        </template>

        <template v-else>
          <div v-if="open === 'payments'">
            <span :class="label">{{ t('How patients can pay', 'Cómo se puede pagar') }}</span>
            <div class="inline-flex flex-wrap overflow-hidden rounded-ctl border border-line" role="group" :aria-label="t('How patients can pay', 'Cómo se puede pagar')">
              <button
                v-for="(m, i) in methods"
                :key="m.key"
                type="button"
                class="h-9 px-4 text-[14px] touch:h-11"
                :class="[i > 0 ? 'border-l border-line' : '', draft.payments.methods.includes(m.key) ? 'bg-line-divider font-medium text-ink-900' : 'bg-surface text-ink-muted hover:text-ink-900']"
                :aria-pressed="draft.payments.methods.includes(m.key)"
                :data-test="`knowledge-method-${m.key}`"
                @click="toggleMethod(m.key)"
              >{{ m.label }}</button>
            </div>
          </div>
          <label v-for="f in fields" :key="`${open}-${f.key}`" class="block">
            <span :class="label">{{ f.label }}</span>
            <GrowthReceptionistKnowledgeText
              :model-value="fieldValue(f.key)"
              :placeholder="f.placeholder"
              :data-test="`knowledge-field-${f.key}`"
              @update:model-value="setField(f.key, $event)"
            />
          </label>
        </template>

        <div v-if="open !== 'voice' && open !== 'other'" class="border-t border-line pt-[18px]" data-test="knowledge-extra">
          <span :class="label">{{ t('Anything else it should know about this', 'Otros datos de este apartado') }}</span>
          <GrowthReceptionistKnowledgeLines v-model="extra" :add-label="t('Add a line', 'Añadir dato')" test="knowledge-extra" />
        </div>

        <!-- Always in sight, so a save that failed is seen while writing. -->
        <div class="sticky bottom-0 z-10 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line bg-surface py-3">
          <template v-if="open !== 'voice'">
            <UiBtn v-if="needsReview || fromOldCards" variant="primary" :disabled="acting" data-test="knowledge-save" @click="confirm">{{ t('Save', 'Guardar') }}</UiBtn>
            <span v-if="needsReview" class="text-[13px] text-ink-muted" data-test="knowledge-unsaved">{{ t('Check it and save', 'Revísalo y guarda') }}</span>
            <UiAutoSaveStatus
              v-if="!needsReview || saveState !== 'saved'"
              :state="saveState"
              :message="saveMessage"
              :saved-label="touched ? undefined : t('Saves on its own', 'Se guarda solo')"
              @retry="retry"
            >
              <template v-if="saveState === 'conflict'">
                <UiBtn size="sm" class="shrink-0" data-test="conflict-reload" @click="loadLatest">{{ t('Load the latest', 'Cargar la última') }}</UiBtn>
                <UiBtn size="sm" class="shrink-0" data-test="conflict-keep" @click="keepMine">{{ t('Keep mine', 'Quedarme con la mía') }}</UiBtn>
              </template>
            </UiAutoSaveStatus>
          </template>
          <UiBtn v-if="next" variant="link" tone="muted" data-test="knowledge-next" @click="go(next.section)">
            {{ t('Next', 'Siguiente') }}: {{ next.name }}
          </UiBtn>
        </div>
      </div>
    </div>

    <GrowthReceptionistKnowledgePreview class="lg:col-start-2 xl:col-start-auto" :sheet="draft" :section="open" :persona-name="name" :available="available" />
  </div>
</template>
