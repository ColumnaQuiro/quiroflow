<script setup lang="ts">
import { legacyFromAtom, ruleAtom } from '~/utils/automationTrigger'

// Settings › Captación › Reseñas (canvas «Ajustes 9 · Captación», 17 Dec
// 2026): the clinic's review link on top, saved as it changes, and below it
// «Dónde se pide» -- every place that sends patients to it, each with its
// status and an icon that opens where it is set:
//
//   Mensaje tras la visita    the review-request automation (2 days after a
//                             completed visit, appointment.review_request)
//   Pregunta de satisfacción  the satisfaction check (hours after the visit,
//                             appointment.satisfaction), which offers the link
//                             to whoever answers 4 or 5 (satisfactionSurvey.ts)
//   En la app                 App de pacientes › Reseñas. It stays there
//                             (decision 10 of the canvas); this page links to it.
//
// The link is google_review_url, which the {{google_review_link}} merge field
// fills in. It is a page of its own rather than a field on Growth ›
// Reputation because review requests are not part of Growth: a clinic without
// Growth sends them too, and has to be able to set where they point.
//
// Not filled in from Google Business Profile: the connection reads only the
// listing's name and address, not its place id or review link (decision 9 is
// pending that).

type Status = 'on' | 'off' | 'missing'
interface Place {
  key: 'review_request' | 'satisfaction' | 'app'
  label: string
  where: string
  status: Status | null
  to: string
  open: string
}

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()

const url = ref('')
const savedUrl = ref('')
const appReviews = ref<boolean | null>(null)
const loading = ref(true)
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')

async function load() {
  const { data } = await supabase.from('accounts').select('google_review_url, patient_app_review_enabled').eq('id', store.accountId!).maybeSingle()
  url.value = data?.google_review_url ?? ''
  savedUrl.value = url.value
  appReviews.value = data?.patient_app_review_enabled === true
  loading.value = false
}

// A link patients are sent to has to open: "g.page/r/..." without the scheme
// becomes a relative link in an email.
const invalid = computed(() => {
  const value = url.value.trim()
  return value !== '' && !/^https?:\/\/\S+$/i.test(value)
})

async function save() {
  const value = url.value.trim()
  if (value === savedUrl.value) return
  if (invalid.value) {
    saveState.value = 'error'
    showToast(t('The link has to start with https://', 'El enlace tiene que empezar por https://'), 'error')
    return
  }
  saveState.value = 'saving'
  // Read back: an update a policy refuses is not an error, it changes nothing.
  const { data, error } = await supabase.from('accounts').update({ google_review_url: value || null }).eq('id', store.accountId!).select('id')
  if (error || !data?.length) {
    saveState.value = 'error'
    showToast(error?.message ?? t('This change was not saved.', 'No se ha guardado el cambio.'), 'error')
    return
  }
  url.value = value
  savedUrl.value = value
  saveState.value = 'saved'
}

// --- where it is asked for ---------------------------------------------------------------
interface Found {
  id: string
  name: string
  enabled: boolean
}
const rules = ref<Record<'review_request' | 'satisfaction', Found[]> | null>(null)

/** The automations that ask for a review, recognised by what starts them, as the builder's old names say it. */
async function loadRules() {
  const { data } = await supabase.from('automation_rules').select('id, name, enabled, trigger, trigger_event, filters').order('created_at')
  const found: Record<'review_request' | 'satisfaction', Found[]> = { review_request: [], satisfaction: [] }
  for (const rule of data ?? []) {
    const legacy = legacyFromAtom(ruleAtom(rule), (rule.filters ?? {}) as Record<string, unknown>)
    const kind = legacy?.trigger_event === 'appointment.review_request' ? 'review_request' : legacy?.trigger_event === 'appointment.satisfaction' ? 'satisfaction' : null
    if (kind) found[kind].push({ id: rule.id, name: rule.name, enabled: rule.enabled })
  }
  rules.value = found
}

onMounted(() => {
  load()
  loadRules()
})

function automationPlace(key: 'review_request' | 'satisfaction', label: string, template: string): Place {
  const list = rules.value?.[key] ?? null
  // The one that is on, if any; otherwise the first, to switch it on.
  const rule = list?.find((r) => r.enabled) ?? list?.[0] ?? null
  return {
    key,
    label,
    where: rule ? t(`Automations › ${rule.name}`, `Automatizaciones › ${rule.name}`) : t(`Automations › ${template}`, `Automatizaciones › ${template}`),
    status: list === null ? null : !rule ? 'missing' : rule.enabled ? 'on' : 'off',
    to: rule ? `/automations/${rule.id}` : '/automations?templates=1',
    open: rule ? t('Open the automation', 'Abrir la automatización') : t('Create it from the templates', 'Crearla desde las plantillas'),
  }
}

const places = computed<Place[]>(() => [
  automationPlace('review_request', t('Message after the visit', 'Mensaje tras la visita'), t('Ask for a review', 'Pedir reseña')),
  automationPlace('satisfaction', t('Satisfaction question', 'Pregunta de satisfacción'), t('How did we do?', '¿Qué tal te hemos atendido?')),
  {
    key: 'app',
    label: t('In the app', 'En la app'),
    where: t('Patient app › Reviews', 'App de pacientes › Reseñas'),
    status: appReviews.value === null ? null : appReviews.value ? 'on' : 'off',
    to: '/settings/app#resenas',
    open: t('Open Patient app › Reviews', 'Abrir App de pacientes › Reseñas'),
  },
])
const statusWords = computed<Record<Status, string>>(() => ({ on: t('Switched on', 'Activa'), off: t('Switched off', 'Apagada'), missing: t('Not created', 'Sin crear') }))

const row = 'flex min-h-[56px] flex-wrap items-center gap-x-4 gap-y-2 border-t border-line-row py-2'
const labelCol = 'flex w-[220px] shrink-0 items-center gap-1 text-[14.5px] text-ink-900 max-sm:w-full'
const hint = 'text-[14px] text-ink-500'
const iconBtn = 'inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-ctl text-ink-500 hover:bg-surface-subtle hover:text-ink-900 touch:h-11 touch:w-11'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Reviews', 'Reseñas')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[900px] flex-1 flex-col gap-9" data-cy="reviews-settings" :data-ready="loading ? undefined : 'true'">
          <header class="flex items-center gap-1">
            <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Reviews', 'Reseñas') }}</h2>
            <UiInfoTip :text="t('Where patients are sent to leave you a review. The reviews themselves are in Growth › Reputation. Saved as you change it.', 'Adónde se envía a los pacientes para que te dejen una reseña. Las reseñas en sí están en Crecimiento › Reputación. Se guarda solo.')" />
          </header>

          <section :aria-label="t('Your review page', 'Tu página de reseñas')" class="border-b border-line-row">
            <div :class="row">
              <span :class="labelCol">
                <label for="review-url">{{ t('Your review page', 'Tu página de reseñas') }}</label>
                <UiInfoTip :text="t('Google Business Profile gives it to you under «Ask for reviews». Every place below sends patients here.', 'Te la da tu Perfil de Empresa de Google, en «Pedir reseñas». Todos los sitios de abajo envían aquí a los pacientes.')" />
              </span>
              <UiSkeleton v-if="loading" class="h-9 min-w-[240px] flex-1 rounded-ctl" />
              <input
                v-else
                id="review-url"
                v-model="url"
                type="url"
                inputmode="url"
                data-cy="review-url"
                placeholder="https://g.page/r/…/review"
                :aria-invalid="invalid || undefined"
                class="h-9 min-w-[240px] flex-1 rounded-ctl border bg-surface px-3 text-[14px] text-ink-900 placeholder:text-ink-faint2 focus:border-ink-900 focus:outline-none focus:ring-1 focus:ring-ink-900 touch:h-11"
                :class="invalid ? 'border-danger-text' : 'border-line-control'"
                @change="save"
                @keydown.enter="($event.target as HTMLInputElement).blur()"
              />
            </div>
          </section>

          <section aria-labelledby="h-review-places" data-cy="review-places">
            <h3 id="h-review-places" class="flex items-center gap-1 pb-2 text-[13px] text-ink-500">
              {{ t('Where it is asked for', 'Dónde se pide') }}
              <UiInfoTip :text="t('They all use the link above. Each one is set up where it lives.', 'Todas usan el enlace de arriba. Cada una se configura en su sitio.')" />
            </h3>
            <div class="border-b border-line-row">
              <div v-for="p in places" :key="p.key" :class="row" :data-cy="`review-place-${p.key}`" :data-status="p.status ?? undefined">
                <span :class="labelCol">{{ p.label }}</span>
                <div class="flex min-w-0 flex-1 items-center gap-2.5">
                  <span class="min-w-0 truncate" :class="hint">{{ p.where }}</span>
                  <span class="flex-1" />
                  <UiSkeleton v-if="!p.status" class="h-[14px] w-[70px] rounded-ctlSm" />
                  <span v-else class="flex shrink-0 items-center gap-[7px] text-[14px]" :class="p.status === 'on' ? 'text-ink-900' : 'text-ink-500'" data-cy="review-place-status">
                    <span class="h-[7px] w-[7px] rounded-full" :class="p.status === 'on' ? 'bg-ink-900' : 'bg-toggle-off'" aria-hidden="true" />
                    {{ statusWords[p.status] }}
                  </span>
                  <NuxtLink :to="p.to" :class="iconBtn" :aria-label="p.open" :title="p.open" :data-cy="`review-place-open-${p.key}`">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6" /><path d="M20 4l-9 9" /><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" /></svg>
                  </NuxtLink>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
    <SettingsSaveState :state="saveState" />
  </div>
</template>
