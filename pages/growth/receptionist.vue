<script setup lang="ts">
import type { ReceptionistIncludedBy } from '~/composables/useGrowthReceptionist'
import { sheetIsEmpty, type KnowledgeSheet } from '~/utils/receptionistKnowledge'

// Growth > AI receptionist: what it does, what it knows, how it behaves,
// and a place to try it.
//
// The Report tab (ReceptionistReport.vue) is how its conversations are
// going over weeks -- cancellations, who came back, why -- to decide what
// to adjust.
//
// It used to be nine cards down one long page, with the on/off switch
// first, the billing card second and the booking rules read-only. Now four
// sections: an Overview that says in one sentence what it is doing right
// now and what it has done, two sections of settings grouped by what they
// are (facts it repeats; rules it follows), and the test panel, which sits
// beside the settings on a wide screen -- change a rule, try it without
// scrolling back -- and is a section of its own on a phone.
//
// The data model and endpoint are the ones the old page used; only the way
// in changed.

const t = useT()
const { can } = usePermission()
const { hasReceptionist, resolved } = useGrowthTier()
const { config, clinics, channels, appointmentTypes, offeredTypes, testModelAvailable, repliesThisMonth, trialAllowance, includedBy, activity, loading, saving, error, notIncluded, save, saveSheet, refresh, reload, liveChannelCount } = useGrowthReceptionist()
const route = useRoute()
const router = useRouter()

// "Mejoras sugeridas" (ReceptionistSuggestions.vue): read only by a clinic
// that has the receptionist, and beside the settings rather than after them
// -- the endpoint has its own guard and does not need them, and waiting on
// them put a third of a second on the page.
const suggestions = reactive(useReceptionistSuggestions(config))
watch(() => resolved.value && hasReceptionist.value, (ready) => { if (ready && !suggestions.loaded) suggestions.load() }, { immediate: true })

type Tab = 'overview' | 'report' | 'knowledge' | 'behaviour' | 'try'
const TABS: Tab[] = ['overview', 'report', 'knowledge', 'behaviour', 'try']
const tabs = computed<{ key: Tab; label: string; narrowOnly?: boolean }[]>(() => [
  { key: 'overview', label: t('Overview', 'Resumen') },
  { key: 'report', label: t('Report', 'Informe') },
  { key: 'knowledge', label: t('What it knows', 'Lo que sabe') },
  { key: 'behaviour', label: t('How it behaves', 'Cómo actúa') },
  // On a wide screen the test panel is always beside the settings, so the
  // tab for it only exists where there is no room for that.
  { key: 'try', label: t('Try it', 'Pruébala'), narrowOnly: true },
])

// The section is in the URL, so a link from elsewhere (the appointment type
// page's "Where it is used" points at #bookable-types) lands on the right
// one, and a reload keeps it.
const tab = ref<Tab>(initialTab())
function initialTab(): Tab {
  if (route.hash === '#bookable-types') return 'behaviour'
  const q = route.query.tab
  return typeof q === 'string' && (TABS as string[]).includes(q) ? (q as Tab) : 'overview'
}
function show(next: Tab) {
  tab.value = next
  router.replace({ query: { ...route.query, tab: next === 'overview' ? undefined : next }, hash: next === 'behaviour' ? route.hash : '' })
}

// Linked from each appointment type's own page ("Where it is used"). The
// section only exists once the config has loaded, so the browser's own jump
// to the hash has nothing to land on; this does it when there is.
watch(
  () => Boolean(config.value) && tab.value === 'behaviour' && route.hash === '#bookable-types',
  async (ready) => {
    if (!ready) return
    await nextTick()
    document.getElementById('bookable-types')?.scrollIntoView({ block: 'start' })
  },
  { immediate: true },
)

const allowed = computed(() => can('communication_config'))

// The checklist's "tried it": sent a test message this session.
const tried = ref(false)

// One sentence for the mode, derived from the three columns the tick reads
// -- never stored as prose, so it cannot go stale.
const modeSentence = computed(() => {
  const c = config.value
  if (!c) return ''
  if (!c.enabled) return t('Off', 'Desactivada')
  if (c.afterHours && c.answerDuringHours) return t('Answering on its own, day and night', 'Contesta sola, de día y de noche')
  if (c.afterHours) return t('Answering on its own outside clinic hours, drafting during', 'Contesta sola fuera del horario, redacta en horario')
  if (c.answerDuringHours) return t('Answering on its own during clinic hours, drafting outside', 'Contesta sola en horario, redacta fuera')
  return t('Drafting replies for you to approve', 'Redacta respuestas para que las apruebes')
})

const INCLUDED: Record<NonNullable<ReceptionistIncludedBy>, { en: string; es: string }> = {
  comped: { en: 'No charge', es: 'Sin cargo' },
  trial: { en: 'In your trial', es: 'En tu prueba' },
  growth: { en: 'Included in Growth', es: 'Incluida en Growth' },
  addon: { en: 'Add-on', es: 'Complemento' },
}
// "Lo que sabe": the sheet by sections (ReceptionistKnowledgeSheet), or --
// the first time, with nothing written and nothing saved -- the interview
// that fills it in (ReceptionistKnowledgeInterview), which hands what it
// learnt to the sheet as an unsaved draft.
const knowledgeView = ref<'sheet' | 'interview' | null>(null)
const interviewDraft = ref<KnowledgeSheet | null>(null)
// A new draft from the interview remounts the sheet, which reads it once.
const sheetRun = ref(0)
const showInterview = computed(() => {
  if (knowledgeView.value) return knowledgeView.value === 'interview'
  const c = config.value
  return Boolean(c) && !c!.knowledgeSheetSaved && sheetIsEmpty(c!.knowledgeSheet)
})
function interviewDone(sheet: KnowledgeSheet) {
  interviewDraft.value = sheet
  sheetRun.value++
  knowledgeView.value = 'sheet'
}

const includedLabel = computed(() => (includedBy.value ? t(INCLUDED[includedBy.value].en, INCLUDED[includedBy.value].es) : null))
</script>

<template>
  <UiPageHeader :title="t('AI receptionist', 'Recepcionista IA')" />

  <div class="flex-1 overflow-y-auto bg-surface">
    <div class="px-4 pb-10 pt-4 sm:px-6 lg:px-10 lg:pt-7">
      <GrowthPageNotice v-if="!allowed" kind="no-access" />

      <GrowthReceptionistLocked v-else-if="(resolved && !hasReceptionist) || notIncluded" />

      <GrowthPageNotice v-else-if="error" kind="error" :title="error" data-test="receptionist-error" @retry="reload" />

      <div v-else-if="loading || !config" class="grid animate-pulse gap-16 lg:grid-cols-[minmax(0,1fr)_320px]" aria-hidden="true">
        <div class="h-[520px] rounded-ctl bg-surface-subtle" />
        <div class="h-[420px] rounded-ctl bg-surface-subtle" />
      </div>

      <div v-else class="flex flex-col gap-[18px]">
        <!-- The tabs, and at the end of their row the status as a dot and a
        word (canvas MxDXfys64T6RGM8rmFAVMe): filled ink when it answers,
        hollow grey when it is off. What pays for it links to the plan. -->
        <div class="flex flex-wrap items-center gap-x-[22px] border-b border-line">
          <div v-glide role="tablist" class="flex gap-[22px] overflow-x-auto" data-test="receptionist-tabs">
            <button
              v-for="tb in tabs"
              :key="tb.key"
              type="button"
              role="tab"
              :aria-selected="tab === tb.key"
              :data-test="`receptionist-tab-${tb.key}`"
              class="-mb-px flex h-9 shrink-0 items-center border-b-2 px-0.5 text-[13.5px] touch:h-11"
              :class="[
                tab === tb.key ? 'border-ink-900 font-medium text-ink-900' : 'border-transparent font-normal text-ink-muted hover:text-ink-900',
                tb.narrowOnly ? 'lg:hidden' : '',
              ]"
              @click="show(tb.key)"
            >
              {{ tb.label }}
              <span
                v-if="tb.key === 'knowledge' && suggestions.pending.length"
                class="ml-1.5 tabular-nums text-[12px] font-normal text-ink-muted"
                data-test="receptionist-suggestions-count"
              >{{ suggestions.pending.length }}</span>
            </button>
          </div>
          <p class="ml-auto flex items-center gap-2 py-2 text-[13px]">
            <span class="flex items-center gap-2" :class="config.enabled ? 'text-ink-900' : 'text-ink-muted'" data-test="receptionist-status">
              <span aria-hidden="true" class="h-[7px] w-[7px] shrink-0 rounded-full border-[1.5px]" :class="config.enabled ? 'border-ink-900 bg-ink-900' : 'border-ink-faint bg-transparent'" />
              {{ config.enabled ? `${t('On', 'Activa')} · ${liveChannelCount} ${liveChannelCount === 1 ? t('channel', 'canal') : t('channels', 'canales')}` : t('Off', 'Desactivada') }}
            </span>
            <template v-if="includedLabel">
              <span class="text-ink-faint" aria-hidden="true">·</span>
              <NuxtLink to="/subscription" class="text-ink-muted hover:text-ink-900 hover:underline" data-test="receptionist-included-by">{{ includedLabel }}</NuxtLink>
            </template>
          </p>
        </div>

        <!-- What it knows: the sheet across the whole width, with its own
        preview where the test panel would be (canvas EG4StKzRvWMjR34mVGNXQX). -->
        <GrowthReceptionistKnowledgeInterview
          v-if="tab === 'knowledge' && showInterview"
          :persona-name="config.personaName"
          :offered-types="offeredTypes"
          :start="config.knowledgeSheet"
          @done="interviewDone"
        />
        <!-- Kept while another tab is open, so text whose save failed is
        still there on coming back. One at most: a new draft from the
        interview replaces the one before it. -->
        <KeepAlive :max="1">
          <GrowthReceptionistKnowledgeSheet
            v-if="tab === 'knowledge' && !showInterview"
            :key="sheetRun"
            :config="config"
            :offered-types="offeredTypes"
            :saving="saving"
            :save="save"
            :save-sheet="saveSheet"
            :refresh="refresh"
            :available="testModelAvailable"
            :initial-draft="interviewDraft"
            @interview="knowledgeView = 'interview'"
          >
            <template #top>
              <GrowthReceptionistSuggestions class="mb-8" :s="suggestions" :cards="config.knowledge" :persona-name="config.personaName" />
            </template>
          </GrowthReceptionistKnowledgeSheet>
        </KeepAlive>

        <div v-if="tab !== 'knowledge'" class="grid gap-x-16 gap-y-8 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
        <div class="flex min-w-0 max-w-[720px] flex-col gap-[30px]">

          <!-- Overview: what it is doing now, what is left to set up, what
          it has done, and what the month costs. -->
          <template v-if="tab === 'overview'">
            <p class="flex flex-wrap items-baseline gap-x-2 text-[13px] text-ink-muted" data-test="receptionist-mode-sentence">
              {{ t('Right now', 'Ahora mismo') }}:
              <span class="text-ink-900">{{ modeSentence }}</span>
            </p>
            <GrowthReceptionistSuggestionsNotice v-if="suggestions.pending.length" :count="suggestions.pending.length" :persona-name="config.personaName" @review="show('knowledge')" />
            <GrowthReceptionistChecklist :config="config" :offered-types="offeredTypes" :live-channel-count="liveChannelCount" :tried="tried" @go="show" />
            <GrowthReceptionistModeCard :config="config" :channels="channels" :saving="saving" :save="save" />
            <GrowthReceptionistActivity :activity="activity" @reload="reload" />
            <GrowthReceptionistUsage
              :replies="repliesThisMonth"
              :trial="trialAllowance"
              :limit="config.monthlyReplyLimit"
              :saving="saving"
              :save="(limit: number | null) => save({ monthlyReplyLimit: limit })"
            />
          </template>

          <!-- Report: the last few weeks, what came of its cancellations
          and of the earlier-time offers. Fetched when opened. -->
          <GrowthReceptionistReport v-else-if="tab === 'report'" />

          <!-- How it behaves: what it asks, when it stops, what it books. -->
          <template v-else-if="tab === 'behaviour'">
            <GrowthReceptionistQuestionsCard :config="config" :saving="saving" :save="save" />
            <GrowthReceptionistEscalationCard :config="config" :saving="saving" :save="save" />
            <GrowthReceptionistNoReplyCard :config="config" :saving="saving" :save="save" />
            <GrowthReceptionistBookingRulesCard :config="config" :clinics="clinics" :offered-types="offeredTypes" :saving="saving" :save="save" />
            <GrowthBookableTypesEditor
              :types="appointmentTypes"
              :selected-ids="config.bookableAppointmentTypeIds"
              :offered="offeredTypes"
              :saving="saving"
              :save="(ids: string[]) => save({ bookableAppointmentTypeIds: ids })"
            />
          </template>

          <!-- The test panel as a section, where the screen is too narrow
          to show it beside the settings. -->
          <GrowthReceptionistTestChat v-else-if="tab === 'try'" class="lg:hidden" :available="testModelAvailable" :persona-name="config.personaName" fill @tried="tried = true" />
        </div>

        <GrowthReceptionistTestChat class="hidden lg:flex" :available="testModelAvailable" :persona-name="config.personaName" @tried="tried = true" />
        </div>
      </div>
    </div>
  </div>
</template>
