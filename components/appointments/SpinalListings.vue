<script setup lang="ts">
import { EXTREMITY_LEVELS, LISTING_CHOICES, SPINE_LEVELS, hasSide, levelWithSide, listingSummary, setListing, sideLettersFor, sideText, toggleListing, type ListingChoice, type Listings } from '../../utils/spinalListings'

// Spinal listings for one visit (visit_listings): a grid of segments, tap L
// or R (I / D in Spanish), saved as you tap. Shows what was listed on the
// patient's previous visit, segment by segment and as a line, which is what a
// chiropractor checks first. Beside today's note on My Day and in the staff
// app's visit screen, and in AppointmentsNotesPanel elsewhere.
//
// Every change the practitioner makes is emitted (`change`), so the note
// beside it can keep its "Ajustado: …" line in step (utils/spinalListings,
// syncListingLine). Loading a visit emits nothing: opening a visit charted
// before must not rewrite its note.
// `inline`: Mi Día's note, where the listing sits inside Action as rows of
// segments (Cervical / Torácica / Lumbar · pelvis), each one a chip. Tapping
// a chip opens a bar under its row with L · P · R · L/R (P = posterior, moved
// straight back), Quitar, and what it was last visit; choosing closes it.
// That replaced a chip that cycled left -> right -> both -> off, which had no
// room for posterior without a fourth tap. "Igual que la última" is the
// page's (copyPrevious, exposed). Everywhere else it is the card it always
// was, with a third button, P, beside L and R.
// `scroll` (with inline): the staff app's phone, where each row of chips
// scrolls sideways instead of wrapping onto three lines.
const props = withDefaults(defineProps<{ appointmentId: string; accountId: string; teamMemberId: string | null; editable: boolean; defaultOpen?: boolean; narrow?: boolean; inline?: boolean; scroll?: boolean }>(), { defaultOpen: false, narrow: false, inline: false, scroll: false })
const emit = defineEmits<{ change: [listings: Listings] }>()

const t = useT()
const supabase = useSupabaseClient()
const listings = ref<Listings>({})
const previous = ref<{ listings: Listings; day: string } | null>(null)
const loading = ref(true)
const open = ref(props.defaultOpen)
const showExtremities = ref(false)
const saving = ref(false)
const saveError = ref('')

const EXTREMITY_ES: Record<string, string> = { TMJ: 'ATM', Shoulder: 'Hombro', Elbow: 'Codo', Wrist: 'Muñeca', Hand: 'Mano', Ribs: 'Costillas', Hip: 'Cadera', Knee: 'Rodilla', Ankle: 'Tobillo', Foot: 'Pie' }
const extremityName = (l: string) => t(l, EXTREMITY_ES[l] ?? l)

async function load() {
  loading.value = true
  const [{ data: mine }, { data: appt }] = await Promise.all([
    supabase.from('visit_listings').select('listings').eq('appointment_id', props.appointmentId).maybeSingle(),
    supabase.from('appointments').select('patient_id, starts_at').eq('id', props.appointmentId).maybeSingle(),
  ])
  listings.value = ((mine as { listings: Listings } | null)?.listings ?? {}) as Listings
  showExtremities.value = Object.keys(listings.value).some((k) => (EXTREMITY_LEVELS as readonly string[]).includes(k))
  previous.value = null
  const a = appt as { patient_id: string | null; starts_at: string } | null
  if (a?.patient_id) {
    // The patient's visits before this one, newest first, and the first of
    // them that has listings.
    const { data: before } = await supabase.from('appointments').select('id, starts_at').eq('patient_id', a.patient_id).lt('starts_at', a.starts_at).is('deleted_at', null).order('starts_at', { ascending: false }).limit(20)
    const ids = ((before as { id: string; starts_at: string }[] | null) ?? []).map((b) => b.id)
    if (ids.length) {
      const { data: rows } = await supabase.from('visit_listings').select('appointment_id, listings').in('appointment_id', ids)
      const byId = new Map(((rows as { appointment_id: string; listings: Listings }[] | null) ?? []).map((r) => [r.appointment_id, r.listings]))
      const hit = ((before as { id: string; starts_at: string }[] | null) ?? []).find((b) => Object.keys(byId.get(b.id) ?? {}).length)
      if (hit) previous.value = { listings: byId.get(hit.id)!, day: hit.starts_at }
    }
  }
  loading.value = false
}
watch(() => props.appointmentId, load, { immediate: true })

// Saved per change; a change while one is in flight waits for it, so the last one wins.
let chain: Promise<void> = Promise.resolve()
function tap(level: string, side: 'L' | 'R' | 'P') {
  if (!props.editable) return
  commit(toggleListing(listings.value, level, side))
}
/** Replaces the whole listing (the previous visit's "Use today"). */
function setAll(next: Listings) {
  if (!props.editable) return
  commit({ ...next })
}
function commit(next: Listings) {
  listings.value = next
  emit('change', { ...next })
  const snapshot = { ...listings.value }
  chain = chain.then(async () => {
    saving.value = true
    saveError.value = ''
    const { error } = await supabase
      .from('visit_listings')
      .upsert({ account_id: props.accountId, appointment_id: props.appointmentId, listings: snapshot, updated_by: props.teamMemberId, updated_at: new Date().toISOString() } as never, { onConflict: 'appointment_id' })
    saving.value = false
    if (error) saveError.value = t("Couldn't save the listings. Try again.", 'No se han podido guardar los listados. Inténtalo de nuevo.')
  })
}
function copyPrevious() {
  if (previous.value) setAll(previous.value.listings)
}
// The inline chip's bar: which segment it is open on, or none.
const openLevel = ref<string | null>(null)
const rootEl = ref<HTMLElement | null>(null)
function toggleMenu(level: string) {
  if (!props.editable) return
  openLevel.value = openLevel.value === level ? null : level
  if (openLevel.value) nextTick(() => (rootEl.value?.querySelector<HTMLButtonElement>('[data-cy="listing-menu"] [aria-pressed="true"]') ?? rootEl.value?.querySelector<HTMLButtonElement>('[data-cy="listing-menu"] button'))?.focus())
}
function closeMenu() {
  const level = openLevel.value
  openLevel.value = null
  if (level) nextTick(() => rootEl.value?.querySelector<HTMLButtonElement>(`[data-cy="listing-${level}"]`)?.focus())
}
function choose(choice: ListingChoice | null) {
  const level = openLevel.value
  if (!level || !props.editable) return
  commit(setListing(listings.value, level, choice))
  closeMenu()
}
watch(() => props.appointmentId, () => { openLevel.value = null })
/** Whether "Igual que la última" has something to copy and nothing would be overwritten. */
const canCopyPrevious = computed(() => props.editable && !!previous.value && !Object.keys(listings.value).length)
defineExpose({ setAll, copyPrevious, canCopyPrevious })

const letters = computed(() => sideLettersFor(t))
const summary = computed(() => listingSummary(listings.value, extremityName, letters.value))
const prevSummary = computed(() => (previous.value ? listingSummary(previous.value.listings, extremityName, letters.value) : ''))
// What this segment was last time, beside it: "antes I/D", or "antes sin lado".
const prevSide = (level: string) => {
  const v = previous.value?.listings[level]
  if (v === 'X') return t('no side', 'sin lado')
  return v ? sideText(v, letters.value) : ''
}
const prevDay = computed(() => (previous.value ? new Date(previous.value.day).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short' }) : ''))
const GROUPS = computed(() => [
  { key: 'cervical', label: t('Cervical', 'Cervical'), levels: SPINE_LEVELS.slice(0, 8) as readonly string[] },
  { key: 'thoracic', label: t('Thoracic', 'Torácica'), levels: SPINE_LEVELS.slice(8, 20) as readonly string[] },
  { key: 'lumbar', label: t('Lumbar · pelvis', 'Lumbar · pelvis'), levels: SPINE_LEVELS.slice(20) as readonly string[] },
])
function chipLabel(level: string, name = level) {
  const v = listings.value[level]
  return v ? levelWithSide(name, v, letters.value) : name
}
function choiceName(v: string) {
  return v === 'L' ? t('left', 'izquierda') : v === 'R' ? t('right', 'derecha') : v === 'B' ? t('both sides', 'ambos lados') : v === 'P' ? t('posterior', 'posterior') : t('adjusted, no side', 'ajustado, sin lado')
}
/** The bar's buttons: L · P · R · L/R, in the reader's letters. */
const menuChoices = computed(() => LISTING_CHOICES.map((c) => ({ value: c, label: sideText(c, letters.value), name: choiceName(c) })))
const menuGroup = computed(() => {
  const l = openLevel.value
  if (!l) return null
  return (EXTREMITY_LEVELS as readonly string[]).includes(l) ? 'extremities' : GROUPS.value.find((g) => g.levels.includes(l))?.key ?? null
})
const menuName = computed(() => (openLevel.value && (EXTREMITY_LEVELS as readonly string[]).includes(openLevel.value) ? extremityName(openLevel.value) : openLevel.value ?? ''))
const menuBefore = computed(() => (openLevel.value ? prevSide(openLevel.value) : ''))
const menuBtn = (on: boolean, i: number) =>
  `h-9 min-w-[48px] px-3 text-[13px] first:rounded-l-[7px] last:rounded-r-[7px] ${i ? 'border-l border-line-control' : ''} ${on ? 'bg-brand font-semibold text-brand-on' : 'bg-surface text-ink-700 hover:bg-surface-subtle'}`
function chipTitle(level: string, name = level) {
  const v = listings.value[level]
  const now = v ? choiceName(v) : t('not listed', 'sin listar')
  const before = prevSide(level)
  return [`${name}: ${now}`, before ? t(`last time ${before}`, `la última vez ${before}`) : '', props.editable ? t('Tap to change the side', 'Pulsa para cambiar el lado') : ''].filter(Boolean).join(' · ')
}
const chipClass = (level: string) =>
  `inline-flex h-[26px] min-w-[32px] items-center justify-center whitespace-nowrap rounded-[6px] px-1.5 text-[11.5px] tabular-nums touch:h-9 ${
    listings.value[level] ? 'bg-brand-tint font-medium text-brand-text' : 'bg-surface-subtle text-ink-muted2 hover:bg-surface-subtle2'
  } ${openLevel.value === level ? 'ring-[1.5px] ring-inset ring-ink-700' : listings.value[level] ? 'ring-1 ring-inset ring-brand-tintDeep' : ''} ${props.editable ? '' : 'cursor-default'}`
const rowClass = computed(() => (props.scroll ? 'flex flex-nowrap items-center gap-1 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden' : 'flex flex-wrap items-center gap-[3px]'))
const sideBtn = (on: boolean) =>
  `h-7 w-7 rounded-ctlSm text-[11.5px] font-semibold ${on ? 'bg-brand text-brand-on' : 'border border-line-control bg-surface text-ink-muted'} ${props.editable ? '' : 'cursor-default'}`
</script>

<template>
  <div v-if="inline" ref="rootEl" class="flex flex-col gap-2.5" data-cy="spinal-listings" data-variant="inline">
    <div v-for="g in GROUPS" :key="g.key" class="flex flex-col gap-1.5">
      <span class="text-[11.5px] text-ink-muted2">{{ g.label }}</span>
      <div :class="rowClass">
        <button
          v-for="level in g.levels"
          :key="level"
          type="button"
          :class="chipClass(level)"
          :aria-pressed="!!listings[level]"
          :aria-expanded="editable ? openLevel === level : undefined"
          :aria-label="chipTitle(level)"
          :title="chipTitle(level)"
          :disabled="!editable"
          :data-cy="`listing-${level}`"
          :data-side="listings[level] ?? ''"
          @click="toggleMenu(level)"
        >{{ chipLabel(level) }}</button>
        <button
          v-if="g.key === 'lumbar'"
          type="button"
          class="ml-1.5 shrink-0 whitespace-nowrap text-[12px] text-ink-700 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900"
          data-cy="listings-extremities"
          @click="showExtremities = !showExtremities"
        >{{ showExtremities ? t('Hide extremities', 'Ocultar extremidades') : t('+ Extremities', '+ Extremidades') }}</button>
      </div>
      <div
        v-if="menuGroup === g.key"
        role="group"
        :aria-label="menuName"
        class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[10px] border border-line bg-surface px-2.5 py-2 shadow-[0_6px_20px_rgba(21,23,30,0.07)]"
        data-cy="listing-menu"
        @keydown.esc.stop="closeMenu"
      >
        <span class="min-w-[40px] text-[13px] font-semibold text-ink-900">{{ menuName }}</span>
        <div class="flex rounded-[8px] border border-line-control">
          <button
            v-for="(c, i) in menuChoices"
            :key="c.value"
            type="button"
            :class="menuBtn(listings[openLevel!] === c.value, i)"
            :aria-pressed="listings[openLevel!] === c.value"
            :aria-label="c.name"
            :title="c.name"
            :data-cy="`listing-choice-${c.value}`"
            @click="choose(c.value)"
          >{{ c.label }}</button>
        </div>
        <button v-if="listings[openLevel!]" type="button" class="h-9 px-1 text-[12.5px] text-ink-700 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900" data-cy="listing-choice-clear" @click="choose(null)">{{ t('Clear', 'Quitar') }}</button>
        <span v-if="menuBefore" class="ml-auto text-[12px] text-ink-muted2" data-cy="listing-menu-before">{{ t('Last visit', 'Visita anterior') }}: {{ menuBefore }}</span>
      </div>
    </div>
    <div v-if="showExtremities" class="flex flex-col gap-1.5">
      <span class="text-[11.5px] text-ink-muted2">{{ t('Extremities', 'Extremidades') }}</span>
      <div :class="rowClass">
        <button
          v-for="level in EXTREMITY_LEVELS"
          :key="level"
          type="button"
          :class="chipClass(level)"
          :aria-pressed="!!listings[level]"
          :aria-expanded="editable ? openLevel === level : undefined"
          :aria-label="chipTitle(level, extremityName(level))"
          :title="chipTitle(level, extremityName(level))"
          :disabled="!editable"
          :data-cy="`listing-${level}`"
          :data-side="listings[level] ?? ''"
          @click="toggleMenu(level)"
        >{{ chipLabel(level, extremityName(level)) }}</button>
      </div>
      <div
        v-if="menuGroup === 'extremities'"
        role="group"
        :aria-label="menuName"
        class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[10px] border border-line bg-surface px-2.5 py-2 shadow-[0_6px_20px_rgba(21,23,30,0.07)]"
        data-cy="listing-menu"
        @keydown.esc.stop="closeMenu"
      >
        <span class="min-w-[40px] text-[13px] font-semibold text-ink-900">{{ menuName }}</span>
        <div class="flex rounded-[8px] border border-line-control">
          <button
            v-for="(c, i) in menuChoices"
            :key="c.value"
            type="button"
            :class="menuBtn(listings[openLevel!] === c.value, i)"
            :aria-pressed="listings[openLevel!] === c.value"
            :aria-label="c.name"
            :title="c.name"
            :data-cy="`listing-choice-${c.value}`"
            @click="choose(c.value)"
          >{{ c.label }}</button>
        </div>
        <button v-if="listings[openLevel!]" type="button" class="h-9 px-1 text-[12.5px] text-ink-700 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900" data-cy="listing-choice-clear" @click="choose(null)">{{ t('Clear', 'Quitar') }}</button>
        <span v-if="menuBefore" class="ml-auto text-[12px] text-ink-muted2" data-cy="listing-menu-before">{{ t('Last visit', 'Visita anterior') }}: {{ menuBefore }}</span>
      </div>
    </div>
    <p v-if="saveError" role="alert" class="text-[12.5px] text-ink-900">{{ saveError }}</p>
  </div>
  <section v-else class="rounded-ctl border border-line bg-surface" data-cy="spinal-listings">
    <button type="button" class="flex w-full items-center gap-2 px-3 py-2.5 text-left" :aria-expanded="open" data-cy="listings-toggle" @click="open = !open">
      <span class="text-[13px] font-normal text-ink-900">{{ t('Listings', 'Listados') }}</span>
      <span class="min-w-0 flex-1 truncate text-[12.5px]" :class="summary ? 'text-ink-700' : 'text-ink-faint'" data-cy="listings-summary">
        {{ loading ? '' : summary || (editable ? t('None yet — tap to add', 'Ninguno aún — toca para añadir') : t('None', 'Ninguno')) }}
      </span>
      <span v-if="saving" class="text-[11px] text-ink-faint">{{ t('Saving…', 'Guardando…') }}</span>
      <svg width="12" height="12" viewBox="0 0 12 12" class="shrink-0 text-ink-muted transition-transform" :class="open ? 'rotate-180' : ''" aria-hidden="true"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" /></svg>
    </button>

    <div v-if="open && !loading" class="border-t border-line-row px-3 pb-3 pt-2.5">
      <div v-if="previous" class="mb-2.5 flex flex-wrap items-center gap-2 rounded-ctlSm bg-surface-subtle px-2.5 py-1.5 text-[12px]" data-cy="listings-previous">
        <span class="text-ink-muted">{{ t(`Last visit (${prevDay}):`, `Visita anterior (${prevDay}):`) }}</span>
        <span class="font-normal text-ink-800">{{ prevSummary }}</span>
        <button v-if="editable && !summary" type="button" class="ml-auto font-normal text-brand-text" data-cy="listings-copy-previous" @click="copyPrevious">{{ t('Same as last time', 'Igual que la última vez') }}</button>
      </div>

      <!-- Head to foot down each column, as a spine is read. -->
      <!-- One column beside the note (narrow), two on their own. -->
      <div class="grid grid-cols-1 gap-x-6 gap-y-1" :class="narrow ? '' : 'sm:grid-flow-col sm:grid-cols-2 sm:grid-rows-[repeat(15,minmax(0,auto))]'">
        <div v-for="level in SPINE_LEVELS" :key="level" class="flex items-center gap-1.5" :data-cy="`listing-${level}`">
          <button type="button" :class="sideBtn(hasSide(listings, level, 'L'))" :aria-pressed="hasSide(listings, level, 'L')" :aria-label="`${level} ${t('left', 'izquierda')}`" :disabled="!editable" data-cy="listing-L" @click="tap(level, 'L')">{{ letters.L }}</button>
          <span class="w-14 text-center text-[12.5px]" :class="listings[level] === 'X' ? 'font-semibold text-ink-900' : 'font-normal text-ink-800'">{{ level }}</span>
          <button type="button" :class="sideBtn(hasSide(listings, level, 'R'))" :aria-pressed="hasSide(listings, level, 'R')" :aria-label="`${level} ${t('right', 'derecha')}`" :disabled="!editable" data-cy="listing-R" @click="tap(level, 'R')">{{ letters.R }}</button>
          <button type="button" :class="sideBtn(listings[level] === 'P')" :aria-pressed="listings[level] === 'P'" :aria-label="`${level} ${t('posterior', 'posterior')}`" :disabled="!editable" data-cy="listing-P" @click="tap(level, 'P')">P</button>
          <span v-if="listings[level] === 'X'" class="text-[11px] text-ink-700" data-cy="listing-no-side">{{ t('adjusted, no side', 'ajustado, sin lado') }}</span>
          <span v-if="prevSide(level)" class="text-[11px] text-ink-faint" :title="t('Last visit', 'Visita anterior')" data-cy="listing-prev">{{ t('before', 'antes') }} {{ prevSide(level) }}</span>
        </div>
      </div>

      <button type="button" class="mt-2.5 text-[12.5px] font-normal text-brand-text" data-cy="listings-extremities" @click="showExtremities = !showExtremities">
        {{ showExtremities ? t('Hide extremities', 'Ocultar extremidades') : t('+ Extremities', '+ Extremidades') }}
      </button>
      <div v-if="showExtremities" class="mt-1.5 grid grid-cols-1 gap-x-6 gap-y-1" :class="narrow ? '' : 'sm:grid-cols-2'">
        <div v-for="level in EXTREMITY_LEVELS" :key="level" class="flex items-center gap-1.5" :data-cy="`listing-${level}`">
          <button type="button" :class="sideBtn(hasSide(listings, level, 'L'))" :aria-pressed="hasSide(listings, level, 'L')" :aria-label="`${extremityName(level)} ${t('left', 'izquierda')}`" :disabled="!editable" data-cy="listing-L" @click="tap(level, 'L')">{{ letters.L }}</button>
          <span class="w-20 text-center text-[12.5px]" :class="listings[level] === 'X' ? 'font-semibold text-ink-900' : 'font-normal text-ink-800'">{{ extremityName(level) }}</span>
          <button type="button" :class="sideBtn(hasSide(listings, level, 'R'))" :aria-pressed="hasSide(listings, level, 'R')" :aria-label="`${extremityName(level)} ${t('right', 'derecha')}`" :disabled="!editable" data-cy="listing-R" @click="tap(level, 'R')">{{ letters.R }}</button>
          <button type="button" :class="sideBtn(listings[level] === 'P')" :aria-pressed="listings[level] === 'P'" :aria-label="`${extremityName(level)} ${t('posterior', 'posterior')}`" :disabled="!editable" data-cy="listing-P" @click="tap(level, 'P')">P</button>
          <span v-if="listings[level] === 'X'" class="text-[11px] text-ink-700" data-cy="listing-no-side">{{ t('adjusted, no side', 'ajustado, sin lado') }}</span>
        </div>
      </div>
      <p v-if="saveError" role="alert" class="mt-2 text-[12.5px] text-danger-text">{{ saveError }}</p>
    </div>
  </section>
</template>
