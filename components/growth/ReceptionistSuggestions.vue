<script setup lang="ts">
import type { UnwrapNestedRefs } from 'vue'
import type { KnowledgeCard } from '~/composables/useGrowthReceptionist'
import type { DismissReason, PendingReceptionistSuggestion } from '~/utils/receptionistSuggestions'

// "Mejoras sugeridas" at the top of What it knows: what the receptionist
// could not answer this week, how the team answered it, and the change to
// the cards that would let it answer next time -- approved, edited or
// dismissed by the clinic (useReceptionistSuggestions). Nothing here reaches
// the receptionist until somebody approves it.

const props = defineProps<{
  s: UnwrapNestedRefs<ReturnType<typeof useReceptionistSuggestions>>
  cards: KnowledgeCard[]
  personaName: string
}>()

const t = useT()

const editingId = ref<string | null>(null)
const editTitle = ref('')
const editLines = ref('')
/** Where edited lines go: a card's id, or '' for a card of their own. */
const editTarget = ref('')
const dismissingId = ref<string | null>(null)
const dismissReason = ref<DismissReason>('wrong')

const toLines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean)
const editHasBlank = computed(() => editLines.value.includes('___') || editTitle.value.includes('___'))

function startEdit(s: PendingReceptionistSuggestion) {
  dismissingId.value = null
  editingId.value = s.id
  editTitle.value = s.title
  editLines.value = s.addLines.join('\n')
  editTarget.value = s.kind === 'new_card' ? '' : (s.cardId ?? '')
}

function startDismiss(s: PendingReceptionistSuggestion) {
  editingId.value = null
  dismissingId.value = s.id
  dismissReason.value = 'wrong'
}

async function approve(s: PendingReceptionistSuggestion) {
  await props.s.apply(s)
}

async function saveEdit(s: PendingReceptionistSuggestion) {
  const lines = toLines(editLines.value)
  if (!lines.length || editHasBlank.value) return
  const edit = s.kind === 'correct_line'
    ? { lines }
    : { lines, title: editTitle.value.trim() || s.title, cardId: editTarget.value || null }
  if (await props.s.apply(s, edit)) editingId.value = null
}

async function confirmDismiss(s: PendingReceptionistSuggestion) {
  if (await props.s.dismiss(s, dismissReason.value)) dismissingId.value = null
}

const KIND_LABEL = computed(() => ({
  new_card: t('New card', 'Tarjeta nueva'),
  add_lines: t('Add to a card', 'Añadir a una tarjeta'),
  correct_line: t('Correct', 'Corregir'),
}))
const KIND_CHIP = {
  new_card: 'bg-brand-tint text-brand-text',
  add_lines: 'bg-success-bg text-success-text',
  correct_line: 'bg-warning-bg text-warning-text',
}
const APPROVE_LABEL = computed(() => ({
  new_card: t('Add card', 'Añadir tarjeta'),
  add_lines: t('Add the lines', 'Añadir a la tarjeta'),
  correct_line: t('Correct it', 'Corregir'),
}))

const REASONS = computed<{ key: DismissReason; title: string; detail: string }[]>(() => [
  { key: 'wrong', title: t('It is not right', 'No es correcto'), detail: t('What the team answered was a mistake, or is no longer so.', 'Lo que respondió el equipo fue un error o ya no es así.') },
  { key: 'team_answers', title: t('We would rather answer it ourselves', 'Preferimos contestarlo nosotros'), detail: t('The receptionist keeps passing this question to you.', 'La recepcionista os seguirá pasando esta pregunta.') },
  { key: 'one_off', title: t('It was a one-off', 'Fue algo puntual'), detail: t('The receptionist does not need to know it.', 'No hace falta que la recepcionista lo sepa.') },
])

type PreviewLine = { text: string; change: 'keep' | 'add' | 'remove' }

/** The card as it would read once approved: its lines, with what goes and what comes marked. */
function preview(s: PendingReceptionistSuggestion): { title: string; lines: PreviewLine[] } {
  const card = s.cardId ? props.cards.find((c) => c.id === s.cardId) : undefined
  const adds: PreviewLine[] = s.addLines.map((text) => ({ text, change: 'add' }))
  if (s.kind === 'new_card' || !card) {
    const removes: PreviewLine[] = s.removeLines.map((text) => ({ text, change: 'remove' }))
    return { title: card?.title ?? s.title, lines: [...removes, ...adds] }
  }
  if (s.kind === 'add_lines') return { title: card.title, lines: [...card.lines.map((text): PreviewLine => ({ text, change: 'keep' })), ...adds] }
  const out: PreviewLine[] = []
  let placed = false
  for (const text of card.lines) {
    const removed = s.removeLines.some((r) => sameSuggestionText(r, text))
    out.push({ text, change: removed ? 'remove' : 'keep' })
    if (removed && !placed) {
      out.push(...adds)
      placed = true
    }
  }
  if (!placed) out.push(...adds)
  return { title: card.title, lines: out }
}

const ranLabel = computed(() => {
  if (!props.s.ranAt) return null
  const d = new Date(props.s.ranAt)
  return d.toLocaleDateString(t('en-GB', 'es-ES'), { weekday: 'long', day: 'numeric', month: 'long' })
})

const conversationHref = (key: string) => ({ path: '/inbox', query: { open: key } })
const sectionLabel = 'text-[10.5px] font-[640] uppercase tracking-[.07em] text-ink-faint'
const inputClass = 'h-8 rounded-ctl border border-line-control bg-surface px-2.5 text-[12px] text-ink-700 focus:border-brand focus:outline-none'
const areaClass = 'resize-none rounded-ctl border border-line-control bg-surface px-2.5 py-2 text-[12px] leading-[1.5] text-ink-700 focus:border-brand focus:outline-none'
</script>

<template>
  <GrowthSettingCard :title="t('Suggested improvements', 'Mejoras sugeridas')" data-test="suggestions">
    <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <p class="max-w-[560px] text-[11.5px] leading-[1.5] text-ink-muted">
        {{ t(
          `What ${personaName} could not answer, and how your team answered it. Add it and next time ${personaName} answers it instead of passing it to you.`,
          `Lo que ${personaName} no supo contestar y cómo lo resolvió tu equipo. Si lo añades, la próxima vez contesta ella sin pasároslo.`,
        ) }}
      </p>
      <span class="flex items-center gap-2 text-[11px] text-ink-faint">
        <span v-if="ranLabel" data-test="suggestions-ran">{{ t(`Checked ${ranLabel}`, `Revisado el ${ranLabel}`) }}</span>
        <button
          v-if="s.canRefresh"
          type="button"
          class="font-semibold text-brand-text hover:underline disabled:opacity-50"
          :disabled="s.busy !== null"
          data-test="suggestions-refresh"
          @click="s.refresh()"
        >{{ s.busy === 'refresh' ? t('Checking…', 'Revisando…') : t('Check now', 'Revisar ahora') }}</button>
      </span>
    </div>

    <article
      v-for="item in s.pending"
      :key="item.id"
      class="flex flex-col gap-3 rounded-ctl border border-line bg-surface-subtle p-3"
      data-test="suggestion"
      :data-kind="item.kind"
    >
      <div class="flex flex-wrap items-center gap-2">
        <span class="rounded-pill px-2 py-0.5 text-[10px] font-[640] uppercase tracking-[.07em]" :class="KIND_CHIP[item.kind]">{{ KIND_LABEL[item.kind] }}</span>
        <h3 class="text-[12.5px] font-semibold text-ink-900" data-test="suggestion-title">{{ item.title }}</h3>
        <span class="text-[11px] text-ink-faint">
          {{ item.times === 1 ? t('1 conversation this week', '1 conversación esta semana') : t(`${item.times} conversations this week`, `${item.times} conversaciones esta semana`) }}
        </span>
      </div>

      <div v-if="item.asked.length" class="flex flex-col gap-1">
        <span :class="sectionLabel">{{ t('What they asked', 'Lo que preguntaron') }}</span>
        <div class="flex flex-wrap gap-1.5">
          <span v-for="q in item.asked" :key="q" class="rounded-ctl border border-chip-border bg-chip-bg px-2 py-0.5 text-[11.5px] text-ink-700">«{{ q }}»</span>
        </div>
      </div>
      <div v-if="item.aiSaid" class="flex flex-col gap-1">
        <span :class="sectionLabel">{{ t(`${personaName} said`, `${personaName} dijo`) }}</span>
        <p class="rounded-ctl border border-line-divider bg-surface px-2.5 py-1.5 text-[12px] text-ink-700">«{{ item.aiSaid }}»</p>
      </div>
      <div v-if="item.teamSaid" class="flex flex-col gap-1">
        <span :class="sectionLabel">{{ item.kind === 'correct_line' ? t('Your team wrote after', 'Tu equipo escribió después') : t('Your team answered', 'Tu equipo respondió') }}</span>
        <p class="rounded-ctl border border-line-divider bg-surface px-2.5 py-1.5 text-[12px] text-ink-700">«{{ item.teamSaid }}»</p>
      </div>
      <div v-if="item.conversationKeys.length" class="flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
        <NuxtLink
          v-for="(key, i) in item.conversationKeys.slice(0, 5)"
          :key="key"
          :to="conversationHref(key)"
          class="font-medium text-brand-text hover:underline"
          data-test="suggestion-conversation"
        >{{ t(`Conversation ${i + 1}`, `Conversación ${i + 1}`) }}</NuxtLink>
      </div>

      <!-- Editing: the lines, and for a new fact, which card they go on. -->
      <div v-if="editingId === item.id" class="flex flex-col gap-2 rounded-ctl border border-brand-tintBorder bg-surface p-3" data-test="suggestion-edit">
        <label v-if="item.kind !== 'correct_line'" class="flex flex-col gap-1">
          <span class="text-[11.5px] font-semibold text-ink-700">{{ t('Where it goes', 'Dónde va') }}</span>
          <select v-model="editTarget" :class="inputClass" data-test="suggestion-edit-target">
            <option value="">{{ t('A new card', 'Tarjeta nueva') }}</option>
            <option v-for="card in cards" :key="card.id" :value="card.id">{{ t(`Add to “${card.title}”`, `Añadir a «${card.title}»`) }}</option>
          </select>
        </label>
        <label v-if="item.kind !== 'correct_line' && !editTarget" class="flex flex-col gap-1">
          <span class="text-[11.5px] font-semibold text-ink-700">{{ t('Title', 'Título') }}</span>
          <input v-model="editTitle" type="text" :class="inputClass" data-test="suggestion-edit-title">
        </label>
        <label class="flex flex-col gap-1">
          <span class="text-[11.5px] font-semibold text-ink-700">{{ t(`What ${personaName} will know, one fact per line`, `Lo que ${personaName} sabrá, un dato por línea`) }}</span>
          <textarea v-model="editLines" rows="4" :class="areaClass" data-test="suggestion-edit-lines" />
        </label>
        <p v-if="editHasBlank" class="text-[11px] text-warning-text">{{ t('Fill in every ___ before saving.', 'Rellena cada ___ antes de guardar.') }}</p>
        <p class="text-[11px] text-ink-muted">{{ t(`${personaName} repeats it to patients as it is written.`, `${personaName} lo repetirá tal cual a los pacientes.`) }}</p>
        <div class="flex items-center gap-2">
          <UiBtn variant="primary" size="sm" :disabled="s.busy !== null || !toLines(editLines).length || editHasBlank || (item.kind !== 'correct_line' && !editTarget && !editTitle.trim())" data-test="suggestion-edit-save" @click="saveEdit(item)">
            {{ item.kind === 'correct_line' ? t('Save and correct', 'Guardar y corregir') : t('Save and add', 'Guardar y añadir') }}
          </UiBtn>
          <UiBtn variant="ghost" size="sm" :disabled="s.busy !== null" @click="editingId = null">{{ t('Cancel', 'Cancelar') }}</UiBtn>
        </div>
      </div>

      <!-- The card as it would read. -->
      <div v-else class="flex flex-col gap-1">
        <span :class="sectionLabel">{{ item.kind === 'new_card' ? t(`${personaName} will know`, `${personaName} sabrá`) : t('The card will read', 'Así queda la tarjeta') }}</span>
        <div class="flex flex-col gap-1 rounded-ctl border border-line bg-surface p-3" data-test="suggestion-preview">
          <span class="text-[11.5px] font-semibold text-ink-900">{{ preview(item).title }}</span>
          <span
            v-for="(line, i) in preview(item).lines"
            :key="`${i}-${line.text}`"
            class="flex gap-1.5 rounded-[6px] text-[11.5px]"
            :class="{
              'text-ink-muted': line.change === 'keep',
              '-mx-1.5 bg-success-bg px-1.5 py-0.5 text-success-text': line.change === 'add',
              '-mx-1.5 bg-danger-bg px-1.5 py-0.5 text-danger-text line-through': line.change === 'remove',
            }"
            :data-change="line.change"
          >
            <span v-if="line.change !== 'keep'" aria-hidden="true" class="no-underline">{{ line.change === 'add' ? '+' : '−' }}</span>
            <span>{{ line.text }}</span>
          </span>
        </div>
      </div>

      <!-- Dismissing: why, so it is not suggested again. -->
      <fieldset v-if="dismissingId === item.id" class="flex flex-col gap-1.5 rounded-ctl border border-line bg-surface p-3" data-test="suggestion-dismiss">
        <legend class="mb-1 text-[12px] font-semibold text-ink-900">{{ t('Why not?', '¿Por qué no la añades?') }}</legend>
        <label
          v-for="r in REASONS"
          :key="r.key"
          class="flex cursor-pointer items-start gap-2 rounded-ctl border px-2.5 py-2"
          :class="dismissReason === r.key ? 'border-brand-tintBorder bg-brand-tint' : 'border-transparent'"
        >
          <input v-model="dismissReason" type="radio" :value="r.key" class="mt-0.5 accent-brand" :data-test="`dismiss-reason-${r.key}`">
          <span class="flex flex-col">
            <span class="text-[12px] font-semibold text-ink-900">{{ r.title }}</span>
            <span class="text-[11px] text-ink-muted">{{ r.detail }}</span>
          </span>
        </label>
        <p class="text-[11px] text-ink-faint">{{ t('It will not be suggested again.', 'No volveremos a sugerirla.') }}</p>
        <div class="flex items-center gap-2">
          <UiBtn variant="secondary" size="sm" :disabled="s.busy !== null" data-test="suggestion-dismiss-confirm" @click="confirmDismiss(item)">{{ t('Dismiss', 'Descartar') }}</UiBtn>
          <UiBtn variant="ghost" size="sm" :disabled="s.busy !== null" @click="dismissingId = null">{{ t('Cancel', 'Cancelar') }}</UiBtn>
        </div>
      </fieldset>

      <div v-if="editingId !== item.id && dismissingId !== item.id" class="flex flex-wrap items-center gap-2 border-t border-line-divider pt-2.5">
        <UiBtn variant="primary" size="sm" :disabled="s.busy !== null" data-test="suggestion-apply" @click="approve(item)">{{ APPROVE_LABEL[item.kind] }}</UiBtn>
        <UiBtn variant="secondary" size="sm" :disabled="s.busy !== null" data-test="suggestion-edit-start" @click="startEdit(item)">{{ t('Edit first', 'Editar antes') }}</UiBtn>
        <UiBtn variant="ghost" size="sm" class="ml-auto" :disabled="s.busy !== null" data-test="suggestion-dismiss-start" @click="startDismiss(item)">{{ t('Dismiss', 'Descartar') }}</UiBtn>
      </div>
    </article>

    <div
      v-for="d in s.decided"
      :key="d.suggestion.id"
      class="flex flex-wrap items-center gap-2 rounded-ctl px-3 py-2 text-[12px]"
      :class="d.outcome === 'applied' ? 'bg-success-bg text-success-text' : 'bg-chip-bg text-ink-muted'"
      data-test="suggestion-decided"
      :data-outcome="d.outcome"
    >
      <template v-if="d.outcome === 'applied'">
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 8.5l3 3 7-7" /></svg>
        <span><strong class="font-semibold">{{ t(`Added “${d.suggestion.title}”.`, `Añadida «${d.suggestion.title}».`) }}</strong> {{ t(`${personaName} uses it from the next reply.`, `${personaName} ya lo usa en sus próximas respuestas.`) }}</span>
      </template>
      <template v-else>
        <span>{{ t(`Dismissed “${d.suggestion.title}”. It will not be suggested again.`, `Descartada «${d.suggestion.title}». No volveremos a sugerirla.`) }}</span>
        <button type="button" class="ml-auto font-semibold text-ink-700 underline disabled:opacity-50" :disabled="s.busy !== null" data-test="suggestion-restore" @click="s.restore(d.suggestion)">{{ t('Undo', 'Deshacer') }}</button>
      </template>
    </div>

    <p v-if="s.loaded && !s.pending.length" class="rounded-ctl border border-dashed border-line-control px-3 py-3 text-center text-[11.5px] text-ink-muted" data-test="suggestions-empty">
      {{ t(
        `Nothing waiting. Every Monday the week's conversations are checked for what ${personaName} could not answer.`,
        `No hay nada pendiente. Cada lunes revisamos las conversaciones de la semana para ver qué no supo contestar ${personaName}.`,
      ) }}
    </p>

    <p v-if="s.month.applied || s.month.dismissed" class="text-[11px] text-ink-faint" data-test="suggestions-month">
      {{ t(`This month: ${s.month.applied} added · ${s.month.dismissed} dismissed`, `Este mes: ${s.month.applied} añadidas · ${s.month.dismissed} descartadas`) }}
    </p>
  </GrowthSettingCard>
</template>
