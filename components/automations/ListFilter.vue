<script setup lang="ts">
// The automations list's filters, behind one funnel (canvas «Automatizaciones
// · propuesta», row 1, 19 Dec 2026): Estado, Para and Canal in one panel, the
// way the patient list does it. With filters on, the funnel says how many.
export type ListStatus = 'all' | 'active' | 'paused' | 'failed'
export type ListAudience = '' | 'patients' | 'leads'

const props = defineProps<{
  counts: { all: number; active: number; paused: number; failed: number }
  /** How many rows the filters leave, for the panel's last line. */
  matchCount: number
  /** Campaigns are always for patients: no «Para». */
  campaigns?: boolean
}>()
const status = defineModel<ListStatus>('status', { required: true })
const audience = defineModel<ListAudience>('audience', { required: true })
const channels = defineModel<string[]>('channels', { required: true })
const t = useT()

const open = ref(false)
const root = ref<HTMLElement | null>(null)
function onDocPointer(e: PointerEvent) {
  if (open.value && root.value && !root.value.contains(e.target as Node)) open.value = false
}
onMounted(() => document.addEventListener('pointerdown', onDocPointer))
onBeforeUnmount(() => document.removeEventListener('pointerdown', onDocPointer))

const count = computed(() => (status.value !== 'all' ? 1 : 0) + (audience.value ? 1 : 0) + channels.value.length)
function clear() {
  status.value = 'all'
  audience.value = ''
  channels.value = []
}
function toggleChannel(c: string) {
  channels.value = channels.value.includes(c) ? channels.value.filter((x) => x !== c) : [...channels.value, c]
}

const STATUSES = computed(() => [
  { v: 'all' as const, l: t('All', 'Todas'), n: props.counts.all },
  { v: 'active' as const, l: t('Active', 'Activas'), n: props.counts.active },
  { v: 'paused' as const, l: t('Paused', 'Pausadas'), n: props.counts.paused },
  { v: 'failed' as const, l: t('With failures', 'Con fallos'), n: props.counts.failed },
])
const AUDIENCES = computed(() => [
  { v: '' as const, l: t('Patients and leads', 'Pacientes y leads') },
  { v: 'patients' as const, l: t('Patients only', 'Solo pacientes') },
  { v: 'leads' as const, l: t('Leads only', 'Solo leads') },
])
const CHANNELS = computed(() => [
  { v: 'whatsapp_template', l: 'WhatsApp' },
  { v: 'email', l: t('Email', 'Email') },
])
const matchLine = computed(() =>
  props.campaigns
    ? props.matchCount === 1 ? t('1 campaign', '1 campaña') : t(`${props.matchCount} campaigns`, `${props.matchCount} campañas`)
    : props.matchCount === 1 ? t('1 automation', '1 automatización') : t(`${props.matchCount} automations`, `${props.matchCount} automatizaciones`),
)
const optRow = 'flex h-8 cursor-pointer items-center gap-2.5 text-[14px] text-ink-900 touch:h-11'
const mark = 'flex h-4 w-4 shrink-0 items-center justify-center border-[1.5px]'
</script>

<template>
  <div ref="root" class="relative" @keydown.esc="open = false">
    <button
      type="button"
      data-test="list-filter"
      :aria-expanded="open"
      aria-haspopup="dialog"
      :aria-label="count ? t(`Filter (${count} on)`, `Filtrar (${count} activos)`) : t('Filter', 'Filtrar')"
      :data-tip="t('Filter', 'Filtrar')"
      class="flex h-9 items-center justify-center gap-1.5 rounded-ctl px-2.5 text-ink-700 outline-none hover:bg-surface-subtle hover:text-ink-900 focus-visible:shadow-focus touch:h-11"
      :class="count || open ? 'bg-surface-subtle text-ink-900' : ''"
      @click="open = !open"
    >
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16l-6 7.5V19l-4 2v-8.5z" /></svg>
      <span v-if="count" class="tabular-nums text-[13px]">{{ count }}</span>
    </button>

    <div
      v-if="open"
      role="dialog"
      :aria-label="t('Filter', 'Filtrar')"
      data-test="list-filter-panel"
      class="absolute left-0 top-[calc(100%+6px)] z-30 w-[290px] rounded-card border border-line bg-surface shadow-popover"
    >
      <div role="group" :aria-label="t('Status', 'Estado')" class="px-4 pb-2 pt-2.5">
        <div aria-hidden="true" class="mb-1 text-[13px] text-ink-muted">{{ t('Status', 'Estado') }}</div>
        <label v-for="o in STATUSES" :key="o.v" :class="optRow" :data-test="`filter-${o.v}`">
          <input v-model="status" type="radio" :value="o.v" class="sr-only" />
          <span aria-hidden="true" :class="[mark, 'rounded-full', status === o.v ? 'border-ink-900' : 'border-line-control']"><span v-if="status === o.v" class="h-2 w-2 rounded-full bg-ink-900" /></span>
          {{ o.l }}
          <span class="ml-auto tabular-nums text-[13px] text-ink-muted">{{ o.n }}</span>
        </label>
      </div>
      <div v-if="!campaigns" role="group" :aria-label="t('For', 'Para')" class="border-t border-line-divider px-4 pb-2 pt-2.5">
        <div aria-hidden="true" class="mb-1 text-[13px] text-ink-muted">{{ t('For', 'Para') }}</div>
        <label v-for="o in AUDIENCES" :key="o.v" :class="optRow" :data-test="`filter-${o.v || 'everyone'}`">
          <input v-model="audience" type="radio" :value="o.v" class="sr-only" />
          <span aria-hidden="true" :class="[mark, 'rounded-full', audience === o.v ? 'border-ink-900' : 'border-line-control']"><span v-if="audience === o.v" class="h-2 w-2 rounded-full bg-ink-900" /></span>
          {{ o.l }}
        </label>
      </div>
      <div role="group" :aria-label="t('Channel', 'Canal')" class="border-t border-line-divider px-4 pb-2 pt-2.5">
        <div aria-hidden="true" class="mb-1 text-[13px] text-ink-muted">{{ t('Channel', 'Canal') }}</div>
        <label v-for="o in CHANNELS" :key="o.v" :class="optRow" :data-test="`filter-channel-${o.v}`">
          <input type="checkbox" class="sr-only" :checked="channels.includes(o.v)" @change="toggleChannel(o.v)" />
          <span aria-hidden="true" :class="[mark, 'rounded-[4px]', channels.includes(o.v) ? 'border-ink-900 bg-ink-900' : 'border-line-control']">
            <svg v-if="channels.includes(o.v)" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" class="h-3 w-3"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
          </span>
          {{ o.l }}
        </label>
      </div>
      <div class="flex items-center justify-between border-t border-line-divider px-4 py-2.5">
        <button type="button" class="rounded-ctlSm text-[13.5px] text-ink-700 outline-none hover:text-ink-900 focus-visible:shadow-focus disabled:opacity-50" :disabled="!count" data-test="filter-clear" @click="clear">{{ t('Clear filters', 'Quitar filtros') }}</button>
        <span class="text-[13px] text-ink-muted">{{ matchLine }}</span>
      </div>
    </div>
  </div>
</template>
