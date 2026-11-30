<script setup lang="ts">
import { bookingEmbedSnippet, bookingLinkQuery, bookingLinkUtm, type BookingLinkChannel } from '~/utils/bookingLink'
import type { BookingLanguage } from '~/utils/bookingLanguage'

// A link for each place a clinic puts its booking page: the first-visit link
// for Google Maps, one per practitioner for their bio, one for the Instagram
// bio that says it came from Instagram. Made by choosing, not by hand-editing
// ids and utm parameters (utils/bookingLink.ts).
//
// Two halves. What the page offers (locations, practitioners, services) also
// makes the website widget. Where the link goes, the campaign and the language
// are the link's alone: the widget passes on the host page's own utm_* and
// language (public/embed.js), which are better answers than any fixed here.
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
  /** Services ticked on arrival: the appointment type page links here with its own (?type=). */
  initialTypes?: string[]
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
// The types arrive with the settings page's own load, which may be after this
// mounts: ticked once they are there, and only once.
let preselected = false
watch(
  () => props.types,
  (types) => {
    if (preselected || !props.initialTypes?.length || types.length === 0) return
    preselected = true
    chosen.types = props.initialTypes.filter((id) => types.some((x) => x.id === id))
    // Arrived from that type's page: the builder is what they came for, and
    // it sits below the page's own link, so the hash alone (resolved before
    // this card existed) does not bring it into view.
    if (import.meta.client && window.location.hash === '#booking-link-builder') {
      nextTick(() => document.getElementById('booking-link-builder')?.scrollIntoView({ block: 'start' }))
    }
  },
  { immediate: true },
)

function isChosen(group: Group, id: string) {
  return chosen[group].includes(id)
}
function toggle(group: Group, id: string) {
  const list = chosen[group]
  const at = list.indexOf(id)
  if (at === -1) list.push(id)
  else list.splice(at, 1)
}

// --- where the link goes, its campaign and language: the link's alone ---
const channel = ref<BookingLinkChannel | null>(null)
const otherSource = ref('')
const campaign = ref('')
const lang = ref<BookingLanguage | ''>('')

const CHANNELS = computed<{ key: BookingLinkChannel; label: string }[]>(() => [
  { key: 'google_maps', label: 'Google Maps' },
  { key: 'instagram', label: 'Instagram' },
  { key: 'facebook', label: 'Facebook' },
  { key: 'web', label: t('Website', 'Web') },
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'email', label: 'Email' },
  { key: 'other', label: t('Other', 'Otro') },
])
function pickChannel(key: BookingLinkChannel) {
  // A second click undoes it: no channel is a real choice (no utm at all).
  channel.value = channel.value === key ? null : key
}
const LANGS = computed<{ value: BookingLanguage | ''; label: string }[]>(() => [
  { value: '', label: t("The visitor's own", 'El del visitante') },
  { value: 'es', label: 'Español' },
  { value: 'en', label: 'English' },
  { value: 'fr', label: 'Français' },
])

// In the page's order, whatever order they were ticked in, so the same
// choice always gives the same link.
const filters = computed(() => ({
  clinics: props.clinics.filter((c) => chosen.clinics.includes(c.id)).map((c) => c.id),
  practitioners: practitioners.value.filter((p) => chosen.practitioners.includes(p.id)).map((p) => p.id),
  types: props.types.filter((x) => chosen.types.includes(x.id)).map((x) => x.id),
}))
const anyChosen = computed(
  () =>
    filters.value.clinics.length + filters.value.practitioners.length + filters.value.types.length > 0 ||
    channel.value !== null ||
    campaign.value.trim() !== '' ||
    lang.value !== '',
)
const link = computed(() => {
  const url = new URL(props.pageUrl)
  return `${url.origin}${url.pathname}${bookingLinkQuery({
    ...filters.value,
    channel: channel.value,
    otherSource: otherSource.value,
    campaign: campaign.value,
    lang: lang.value || null,
  })}`
})
const snippet = computed(() => bookingEmbedSnippet(window.location.origin, props.slug, filters.value))
// Where Growth will file the bookings, said in words: what a clinic choosing
// "Instagram" wants to know is that they will show up as Instagram. Growth
// capitalises an all-lowercase source and keeps any other as written.
const reportedAs = computed(() => {
  const utm = bookingLinkUtm({ channel: channel.value, otherSource: otherSource.value, campaign: campaign.value })
  if (!utm.source) return ''
  return utm.source === utm.source.toLowerCase() ? utm.source.charAt(0).toUpperCase() + utm.source.slice(1) : utm.source
})

function clear() {
  chosen.clinics = []
  chosen.practitioners = []
  chosen.types = []
  channel.value = null
  otherSource.value = ''
  campaign.value = ''
  lang.value = ''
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

const pill = (on: boolean) => (on ? 'border-brand bg-brand-tint text-brand-text' : 'border-line-control bg-surface text-ink-700 hover:bg-surface-subtle')
const labelClass = 'w-full shrink-0 text-[13px] font-semibold text-ink-700 sm:w-[110px]'
const inputClass =
  'h-9 touch:h-11 w-full rounded-ctl border border-line-control bg-surface px-3 text-[13.5px] text-ink-900 placeholder:text-ink-faint2 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand sm:w-[280px]'
</script>

<template>
  <div id="booking-link-builder" class="flex scroll-mt-4 flex-col gap-3 border-t border-line-row px-[18px] pb-4 pt-3.5" data-cy="booking-link-builder">
    <div class="flex flex-col gap-0.5">
      <h3 class="text-[14.5px] font-bold text-ink-900">{{ t('Make a link', 'Crear un enlace') }}</h3>
      <p class="text-[13px] text-ink-500">
        {{
          t(
            'One link for each place you put it: a first-visit link for Google Maps, one per practitioner, one for your Instagram bio. Choose what it offers and where it goes; a group left empty offers all of it, and a single choice skips its step.',
            'Un enlace para cada sitio donde lo pongas: uno de primera visita para Google Maps, uno por profesional, otro para la bio de Instagram. Elige qué ofrece y dónde va; un grupo sin marcar lo ofrece todo, y una sola opción se salta su paso.',
          )
        }}
      </p>
    </div>

    <div v-for="g in groups" :key="g.key" class="flex flex-wrap items-start gap-2.5">
      <span :id="`booking-link-${g.key}`" :class="labelClass" class="sm:pt-1.5">{{ g.label }}</span>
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
          :class="pill(isChosen(g.key, item.id))"
          @click="toggle(g.key, item.id)"
        >
          <svg v-if="isChosen(g.key, item.id)" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg>
          {{ item.name }}
        </button>
      </div>
    </div>

    <div class="flex flex-wrap items-start gap-2.5">
      <span id="booking-link-channel" :class="labelClass" class="sm:pt-1.5">{{ t('Where it goes', 'Dónde va') }}</span>
      <div class="flex min-w-0 flex-1 flex-col gap-2">
        <div role="radiogroup" aria-labelledby="booking-link-channel" class="flex flex-wrap gap-1.5">
          <button
            v-for="c in CHANNELS"
            :key="c.key"
            type="button"
            role="radio"
            :aria-checked="channel === c.key"
            data-cy="booking-link-channel-option"
            :data-channel="c.key"
            class="inline-flex min-h-8 items-center gap-1.5 rounded-pill border px-3 text-[13px] font-semibold touch:min-h-11"
            :class="pill(channel === c.key)"
            @click="pickChannel(c.key)"
          >
            {{ c.label }}
          </button>
        </div>
        <input
          v-if="channel === 'other'"
          v-model="otherSource"
          type="text"
          maxlength="60"
          data-cy="booking-link-other-source"
          :aria-label="t('Where it goes', 'Dónde va')"
          :placeholder="t('e.g. Gym flyer, Doctoralia', 'p. ej. Flyer gimnasio, Doctoralia')"
          :class="inputClass"
        />
        <p v-if="reportedAs" class="text-[12.5px] text-ink-muted" data-cy="booking-link-reported-as">
          {{ t('Bookings from this link show in Growth as', 'Las reservas de este enlace salen en Growth como') }}
          <strong class="font-semibold text-ink-700">{{ reportedAs }}</strong>
        </p>
      </div>
    </div>

    <div class="flex flex-wrap items-center gap-2.5">
      <label for="booking-link-campaign" :class="labelClass">{{ t('Campaign', 'Campaña') }}</label>
      <input
        id="booking-link-campaign"
        v-model="campaign"
        type="text"
        maxlength="80"
        data-cy="booking-link-campaign"
        :placeholder="t('Optional, e.g. christmas', 'Opcional, p. ej. navidad')"
        :class="inputClass"
      />
    </div>

    <div class="flex flex-wrap items-center gap-2.5">
      <label for="booking-link-lang" :class="labelClass">{{ t('Language', 'Idioma') }}</label>
      <select id="booking-link-lang" v-model="lang" data-cy="booking-link-lang" :class="inputClass">
        <option v-for="l in LANGS" :key="l.value" :value="l.value">{{ l.label }}</option>
      </select>
    </div>

    <div class="flex flex-wrap items-center gap-2.5">
      <span class="w-full shrink-0 text-[13.5px] font-semibold text-ink-700 sm:w-[110px]">{{ t('Link', 'Enlace') }}</span>
      <code class="min-w-0 flex-1 truncate rounded-ctlSm bg-surface-page px-2.5 py-2 font-mono text-[12.5px] text-ink-500" :title="link" data-cy="booking-link-url">{{ link }}</code>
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
    <p class="text-[12.5px] text-ink-muted sm:ml-[120px]">
      {{ t('The embed takes what it offers from here; where visitors came from and the language come from the website it is on.', 'El código para tu web toma de aquí qué ofrece; de dónde viene la visita y el idioma los pone la web donde lo insertes.') }}
    </p>
    <div class="flex flex-wrap items-center gap-3 sm:ml-[120px]">
      <a :href="link" target="_blank" rel="noopener" class="text-[13px] font-semibold text-brand-text hover:text-brand-hover" data-cy="booking-link-open">{{ t('Try this link', 'Probar este enlace') }}</a>
      <button v-if="anyChosen" type="button" class="text-[13px] font-semibold text-ink-500 hover:text-ink-900" data-cy="booking-link-clear" @click="clear">{{ t('Clear', 'Quitar selección') }}</button>
    </div>
  </div>
</template>
