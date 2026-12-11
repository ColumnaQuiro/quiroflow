<script setup lang="ts">
import { templateEditBlocker } from '~/utils/whatsappTemplateDraft'
import { humanTemplateName, type ListedTemplate, type TemplateUses } from '~/utils/autoMessages'

// «Tus plantillas de WhatsApp» at the bottom of Settings › Mensajes: every
// template at Meta that is not one of QuiroFlow's own, one row per name, the
// ones that need something first. Each says what kind it is, what uses it and
// where it stands at Meta in words, with Editar and Eliminar behind its ⋯.
// Six show; a search or a filter shows every match.

const props = defineProps<{
  templates: ListedTemplate[]
  inReview: ListedTemplate[]
  uses: Map<string, TemplateUses>
  loaded: boolean
  connected: boolean
  /** Names of QuiroFlow's own templates, which are listed above instead. */
  ownNames: Set<string>
}>()
const emit = defineEmits<{ create: []; edit: [template: ListedTemplate]; delete: [template: ListedTemplate] }>()
const t = useT()

interface Row {
  name: string
  variants: ListedTemplate[]
  category: string
  status: 'approved' | 'review' | 'rejected' | 'paused'
  uses: TemplateUses | undefined
}

const rows = computed<Row[]>(() => {
  const byName = new Map<string, ListedTemplate[]>()
  for (const x of [...props.templates, ...props.inReview]) {
    if (props.ownNames.has(x.name)) continue
    byName.set(x.name, [...(byName.get(x.name) ?? []), x])
  }
  return [...byName.entries()].map(([name, variants]) => {
    const statuses = variants.map((v) => v.status)
    const status: Row['status'] = statuses.some((s) => s === 'REJECTED' || s === 'DISABLED')
      ? 'rejected'
      : statuses.some((s) => s === 'PAUSED')
        ? 'paused'
        : statuses.every((s) => s === 'APPROVED')
          ? 'approved'
          : statuses.some((s) => s === 'APPROVED')
            ? 'approved'
            : 'review'
    return { name, variants, category: variants[0]?.category ?? '', status, uses: props.uses.get(name) }
  })
})

const needsSomething = (r: Row) => r.status !== 'approved' || r.variants.some((v) => v.status !== 'APPROVED')
const unused = (r: Row) => !r.uses || (!r.uses.messages.length && !r.uses.automations && !r.uses.campaigns)

type Filter = 'all' | 'attention' | 'unused'
const filter = ref<Filter>('all')
const query = ref('')
const showAll = ref(false)
const FILTERS = computed<{ key: Filter; label: string; count: number }[]>(() => [
  { key: 'all', label: t('All', 'Todas'), count: rows.value.length },
  { key: 'attention', label: t('Need something', 'Necesitan algo'), count: rows.value.filter(needsSomething).length },
  { key: 'unused', label: t('Unused', 'Sin usar'), count: rows.value.filter(unused).length },
])

const matching = computed(() => {
  const q = query.value.trim().toLowerCase()
  return rows.value
    .filter((r) => (filter.value === 'attention' ? needsSomething(r) : filter.value === 'unused' ? unused(r) : true))
    .filter((r) => !q || r.name.toLowerCase().includes(q) || humanTemplateName(r.name).toLowerCase().includes(q) || r.variants.some((v) => v.bodyText.toLowerCase().includes(q)))
    .sort((a, b) => Number(needsSomething(b)) - Number(needsSomething(a)) || a.name.localeCompare(b.name))
})
const LIMIT = 6
const narrowed = computed(() => !!query.value.trim() || filter.value !== 'all')
const shown = computed(() => (showAll.value || narrowed.value ? matching.value : matching.value.slice(0, LIMIT)))

function categoryWord(c: string) {
  if (c === 'MARKETING') return t('Marketing', 'Marketing')
  if (c === 'AUTHENTICATION') return t('Authentication', 'Autenticación')
  return t('Service', 'Servicio')
}
function usesWords(r: Row) {
  if (unused(r)) return t('unused', 'sin usar')
  const parts: string[] = []
  const u = r.uses!
  for (const m of u.messages) parts.push(m)
  if (u.automations) parts.push(u.automations === 1 ? t('used in 1 automation', 'usada en 1 automatización') : t(`used in ${u.automations} automations`, `usada en ${u.automations} automatizaciones`))
  if (u.campaigns) parts.push(u.campaigns === 1 ? t('used in 1 campaign', 'usada en 1 campaña') : t(`used in ${u.campaigns} campaigns`, `usada en ${u.campaigns} campañas`))
  return parts.join(' · ')
}
function statusWords(r: Row) {
  if (r.status === 'rejected') return t('Rejected by Meta', 'Rechazada por Meta')
  if (r.status === 'paused') return t('Paused by Meta', 'Pausada por Meta')
  if (r.status === 'review') return t('In review at Meta', 'En revisión en Meta')
  return r.variants.some((v) => v.status !== 'APPROVED') ? t('Approved · one language in review', 'Aprobada · un idioma en revisión') : t('Approved', 'Aprobada')
}
const dot = (r: Row) => (r.status === 'approved' ? (needsSomething(r) ? 'bg-toggle-off' : 'bg-success-accent') : r.status === 'review' ? 'bg-toggle-off' : 'bg-warning-accent')

/** The variant Edit opens: the Spanish one when there is one, and only one Meta lets be edited. */
function editable(r: Row) {
  const pick = r.variants.find((v) => v.language === 'es') ?? r.variants[0]
  return pick && !templateEditBlocker(pick) ? pick : null
}
function menu(r: Row) {
  const items = []
  const e = editable(r)
  if (e) items.push({ label: t('Edit', 'Editar'), action: () => emit('edit', e), cy: 'whatsapp-template-edit' })
  const del = r.variants.find((v) => v.id) ?? null
  if (del) items.push({ label: t('Delete', 'Eliminar'), action: () => emit('delete', del), danger: true, cy: 'whatsapp-template-delete' })
  return items
}

const hint = 'text-[13px] leading-snug text-ink-500'
</script>

<template>
  <section class="flex flex-col gap-4" aria-labelledby="h-own-templates" data-cy="whatsapp-own-templates">
    <div class="flex flex-wrap items-end justify-between gap-4">
      <div class="flex flex-col gap-1">
        <h3 id="h-own-templates" class="text-[16px] font-medium text-ink-900">
          {{ t('Your WhatsApp templates', 'Tus plantillas de WhatsApp') }}
          <span v-if="loaded" class="ml-1 font-normal text-ink-500" data-cy="own-templates-count">{{ rows.length }}</span>
        </h3>
        <p :class="hint">{{ t('For automations, campaigns and messages sent from a conversation.', 'Para automatizaciones, campañas y mensajes enviados desde una conversación.') }}</p>
      </div>
      <UiBtn v-if="connected" variant="primary" data-cy="whatsapp-template-new" @click="emit('create')">{{ t('New template', 'Nueva plantilla') }}</UiBtn>
    </div>

    <template v-if="loaded && rows.length">
      <div class="flex flex-wrap items-center gap-x-5 gap-y-2">
        <label class="flex h-9 min-w-[220px] flex-1 items-center gap-2 rounded-ctl border border-line-control px-3 text-ink-muted focus-within:border-ink-500 touch:h-11 sm:max-w-[320px]">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
          <input v-model="query" type="search" autocomplete="off" data-1p-ignore data-lpignore="true" data-cy="own-templates-search" :placeholder="t('Search by name or text', 'Buscar por nombre o texto')" :aria-label="t('Search templates', 'Buscar plantillas')" class="min-w-0 flex-1 border-0 bg-transparent text-[14px] text-ink-900 outline-none" />
        </label>
        <div role="tablist" :aria-label="t('Which templates', 'Qué plantillas')" class="flex gap-4">
          <button
            v-for="f in FILTERS"
            :key="f.key"
            type="button"
            role="tab"
            :aria-selected="filter === f.key"
            :data-cy="`own-templates-filter-${f.key}`"
            class="border-b py-1 text-[14px]"
            :class="filter === f.key ? 'border-ink-900 text-ink-900' : 'border-transparent text-ink-500 hover:text-ink-900'"
            @click="filter = f.key"
          >
            {{ f.label }} <span class="text-ink-500">{{ f.count }}</span>
          </button>
        </div>
      </div>

      <ul>
        <li v-for="r in shown" :key="r.name" class="flex min-h-[60px] items-center gap-3 border-t border-line-row py-2 last:border-b" data-cy="whatsapp-template-row" :data-template-name="r.name">
          <div class="flex min-w-0 flex-1 flex-col gap-0.5">
            <span class="truncate text-[14.5px] text-ink-900">{{ humanTemplateName(r.name) }}</span>
            <span class="truncate text-[13px] text-ink-500">{{ categoryWord(r.category) }} · {{ usesWords(r) }}</span>
          </div>
          <span class="hidden w-[210px] shrink-0 items-center gap-[7px] text-[13.5px] text-ink-700 sm:flex" data-cy="whatsapp-template-status">
            <span class="h-[7px] w-[7px] shrink-0 rounded-full" :class="dot(r)" aria-hidden="true" />
            {{ statusWords(r) }}
          </span>
          <SettingsRowMenu v-if="menu(r).length" :items="menu(r)" :name="humanTemplateName(r.name)" cy="whatsapp-template-menu" />
          <span v-else class="w-[34px] shrink-0" />
        </li>
      </ul>
      <p v-if="!matching.length" class="text-[13.5px] text-ink-500">{{ t('No template matches.', 'Ninguna plantilla coincide.') }}</p>
      <button v-if="!narrowed && !showAll && matching.length > LIMIT" type="button" class="self-start text-[14px] text-ink-900 underline underline-offset-[3px]" data-cy="own-templates-more" @click="showAll = true">
        {{ t(`See all ${matching.length}`, `Ver las ${matching.length}`) }}
      </button>
    </template>
    <p v-else-if="loaded" :class="hint" data-cy="own-templates-empty">{{ t('None yet. QuiroFlow’s own are enough to start.', 'Todavía ninguna. Con las de QuiroFlow basta para empezar.') }}</p>
  </section>
</template>
