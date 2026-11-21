<script setup lang="ts">
import { bookingEmbedSnippet, bookingLinkQuery } from '~/utils/bookingLink'

// Links and website widgets that offer part of the booking page: one per
// practitioner for their bio page, one that only books a first visit, one per
// location. What PracticeHub clinics already have on their sites, made here
// by ticking instead of hand-editing ids (utils/bookingLink.ts).
//
// Rendered only in the browser: the link and the snippet are built from
// window.location, as the full page's are (pages/settings/online-booking.vue).
const props = defineProps<{
  slug: string
  /** The page's own link, from the settings page (subdomain or /book/<slug>). */
  pageUrl: string
  /** Clinics taking online bookings. */
  clinics: { id: string; name: string }[]
  /** Appointment types bookable online. */
  types: { id: string; name: string }[]
}>()

const supabase = useSupabaseClient()
const t = useT()

// Who the booking page lists: get_public_booking_info's own conditions.
const practitioners = ref<{ id: string; full_name: string }[]>([])
onMounted(async () => {
  const { data } = await supabase
    .from('team_members')
    .select('id, full_name')
    .eq('online_booking_enabled', true)
    .eq('is_practitioner', true)
    .is('deleted_at', null)
    .order('full_name')
  practitioners.value = data ?? []
})

type Group = 'clinics' | 'practitioners' | 'types'
const chosen = reactive<Record<Group, string[]>>({ clinics: [], practitioners: [], types: [] })

function isChosen(group: Group, id: string) {
  return chosen[group].includes(id)
}
function toggle(group: Group, id: string) {
  const list = chosen[group]
  const at = list.indexOf(id)
  if (at === -1) list.push(id)
  else list.splice(at, 1)
}

// In the page's order, whatever order they were ticked in, so the same
// choice always gives the same link.
const filters = computed(() => ({
  clinics: props.clinics.filter((c) => chosen.clinics.includes(c.id)).map((c) => c.id),
  practitioners: practitioners.value.filter((p) => chosen.practitioners.includes(p.id)).map((p) => p.id),
  types: props.types.filter((x) => chosen.types.includes(x.id)).map((x) => x.id),
}))
const anyChosen = computed(() => filters.value.clinics.length + filters.value.practitioners.length + filters.value.types.length > 0)
const link = computed(() => {
  const url = new URL(props.pageUrl)
  return `${url.origin}${url.pathname}${bookingLinkQuery(filters.value)}`
})
const snippet = computed(() => bookingEmbedSnippet(window.location.origin, props.slug, filters.value))

function clear() {
  chosen.clinics = []
  chosen.practitioners = []
  chosen.types = []
}

const copied = ref<'link' | 'snippet' | null>(null)
let copiedTimer: ReturnType<typeof setTimeout> | undefined
async function copy(what: 'link' | 'snippet') {
  try {
    await navigator.clipboard.writeText(what === 'link' ? link.value : snippet.value)
  } catch {
    return
  }
  copied.value = what
  clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => (copied.value = null), 2000)
}
onBeforeUnmount(() => clearTimeout(copiedTimer))

const groups = computed(() => {
  const all: { key: Group; label: string; items: { id: string; name: string }[] }[] = [
    { key: 'clinics', label: t('Locations', 'Sedes'), items: props.clinics },
    { key: 'practitioners', label: t('Practitioners', 'Profesionales'), items: practitioners.value.map((p) => ({ id: p.id, name: p.full_name })) },
    { key: 'types', label: t('Services', 'Servicios'), items: props.types },
  ]
  // One location is no choice, and the link would only repeat it.
  return all.filter((g) => g.items.length > (g.key === 'clinics' ? 1 : 0))
})
</script>

<template>
  <div class="flex flex-col gap-3 border-t border-line-row px-[18px] pb-4 pt-3.5" data-cy="booking-link-builder">
    <div class="flex flex-col gap-0.5">
      <h3 class="text-[14.5px] font-bold text-ink-900">{{ t('A link or widget for part of the page', 'Un enlace o widget para una parte de la página') }}</h3>
      <p class="text-[13px] text-ink-500">
        {{ t('For a practitioner’s own page, or a button that only books a first visit. Tick what it offers; a group left empty offers all of it. A single choice skips its step.', 'Para la página de un profesional, o un botón que solo reserva primera visita. Marca lo que ofrece; un grupo sin marcar lo ofrece todo. Una sola opción se salta su paso.') }}
      </p>
    </div>

    <div v-for="g in groups" :key="g.key" class="flex flex-wrap items-start gap-2.5">
      <span :id="`booking-link-${g.key}`" class="w-full shrink-0 text-[13px] font-semibold text-ink-700 sm:w-[110px] sm:pt-1.5">{{ g.label }}</span>
      <div role="group" :aria-labelledby="`booking-link-${g.key}`" class="flex min-w-0 flex-1 flex-wrap gap-1.5">
        <button
          v-for="item in g.items"
          :key="item.id"
          type="button"
          role="checkbox"
          :aria-checked="isChosen(g.key, item.id)"
          :data-cy="`booking-link-${g.key}-option`"
          :data-id="item.id"
          class="inline-flex min-h-8 items-center gap-1.5 rounded-pill border px-3 text-[13px] font-semibold touch:min-h-11"
          :class="isChosen(g.key, item.id) ? 'border-brand bg-brand-tint text-brand-text' : 'border-line-control bg-surface text-ink-700 hover:bg-surface-subtle'"
          @click="toggle(g.key, item.id)"
        >
          <svg v-if="isChosen(g.key, item.id)" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg>
          {{ item.name }}
        </button>
      </div>
    </div>

    <div class="flex flex-wrap items-center gap-2.5">
      <span class="w-full shrink-0 text-[13.5px] font-semibold text-ink-700 sm:w-[110px]">{{ t('Link', 'Enlace') }}</span>
      <code class="min-w-0 flex-1 truncate rounded-ctlSm bg-surface-page px-2.5 py-2 font-mono text-[12.5px] text-ink-500" data-cy="booking-link-url">{{ link }}</code>
      <UiBtn class="w-24" data-cy="booking-link-copy" @click="copy('link')">{{ copied === 'link' ? t('Copied', 'Copiado') : t('Copy', 'Copiar') }}</UiBtn>
    </div>
    <div class="flex flex-wrap items-start gap-2.5">
      <span class="w-full shrink-0 text-[13.5px] font-semibold text-ink-700 sm:w-[110px] sm:pt-2">{{ t('Website embed', 'Insertar en tu web') }}</span>
      <textarea
        :value="snippet"
        data-cy="booking-link-snippet"
        readonly
        rows="2"
        :aria-label="t('Website embed code', 'Código para insertar en tu web')"
        class="min-w-0 flex-1 resize-none rounded-ctlSm border-0 bg-surface-page px-2.5 py-2 font-mono text-[12px] leading-relaxed text-ink-500"
      />
      <UiBtn class="w-24" data-cy="booking-link-snippet-copy" @click="copy('snippet')">{{ copied === 'snippet' ? t('Copied', 'Copiado') : t('Copy', 'Copiar') }}</UiBtn>
    </div>
    <div class="flex flex-wrap items-center gap-3 sm:ml-[120px]">
      <a :href="link" target="_blank" rel="noopener" class="text-[13px] font-semibold text-brand-text hover:text-brand-hover" data-cy="booking-link-open">{{ t('Try this link', 'Probar este enlace') }}</a>
      <button v-if="anyChosen" type="button" class="text-[13px] font-semibold text-ink-500 hover:text-ink-900" data-cy="booking-link-clear" @click="clear">{{ t('Clear', 'Quitar selección') }}</button>
    </div>
  </div>
</template>
