<script setup lang="ts">
import { formatEur } from '~/utils/billing'
import { CLINIC_BRAND_PRESETS, clinicBrandDeclarations, clinicBrandPalette } from '~/utils/clinicBrandPalette'

// Settings › App de pacientes › Marca: the «Marca propia» add-on, the clinic's
// logo, name and colour inside the patient app in place of QuiroFlow's.
//
// Without the add-on this is the plans («Planes de la app»), and «Añadir por
// 15 € al mes» adds it here (BrandingAddonDialog). With it: what it costs, the
// three fields, and the app as a patient sees it. The database decides whether
// patients get it (get_clinic_branding's `active`), not this page.
//
// The logo and colour are the same ones Reserva online › Aspecto sets for the
// booking page, free; this tab adds the name and carries them into the app.
const props = defineProps<{ account: Record<string, unknown>; save: (update: Record<string, unknown>) => Promise<boolean> }>()
const emit = defineEmits<{ changed: [] }>()
const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { h1 } = useSettingsAppStyles()

const active = ref<boolean | null>(null)
const fallbackLogoPath = ref<string | null>(null)
const price = ref<number | null>(null)
async function loadBranding() {
  const [{ data: branding }, { data: addon }] = await Promise.all([
    // Asked as a preview: it answers with what patients WOULD see, and
    // `active` says whether they do.
    supabase.rpc('get_clinic_branding', { p_slug: store.accountSlug, p_preview: true }),
    supabase.from('addons').select('monthly_price_cents').eq('id', 'branding').maybeSingle(),
  ])
  const raw = branding as { active?: boolean; logo_path?: string | null } | null
  active.value = raw?.active === true
  fallbackLogoPath.value = raw?.logo_path ?? null
  price.value = addon?.monthly_price_cents ?? null
}
onMounted(loadBranding)

const logoPath = computed(() => (props.account.patient_app_brand_logo_path as string | null) ?? null)
const color = computed(() => (props.account.patient_app_brand_color as string | null) ?? null)
const name = computed(() => (props.account.patient_app_brand_name as string | null) ?? null)

// --- add-on ---
const adding = ref(false)
const requesting = ref(false)
async function added() {
  adding.value = false
  await loadBranding()
  emit('changed')
}

// --- preview: the app in the light theme, as each phone draws it by default ---
const QUIROFLOW_COLOR = CLINIC_BRAND_PRESETS[0]!
const LIGHT = { page: '247 248 250', surface: '255 255 255', line: '232 233 237', ink: '21 23 30', muted: '104 109 125' }
const previewStyle = computed(() => {
  const palette = clinicBrandPalette(color.value || QUIROFLOW_COLOR)!
  return `${clinicBrandDeclarations(palette.light)} --pv-page: ${LIGHT.page}; --pv-surface: ${LIGHT.surface}; --pv-line: ${LIGHT.line}; --pv-ink: ${LIGHT.ink}; --pv-muted: ${LIGHT.muted};`
})
const previewLogo = computed(() => {
  const p = logoPath.value ?? fallbackLogoPath.value
  return p ? supabase.storage.from('clinic-logos').getPublicUrl(p).data.publicUrl : null
})
const shownName = computed(() => name.value?.trim() || store.accountName || t('Your clinic', 'Tu clínica'))
const initials = computed(() => shownName.value.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase())
const euros = (cents: number) => formatEur(cents).replace(/[,.]00(?=\s?€)/, '')
</script>

<template>
  <div class="flex max-w-[1040px] flex-col gap-7" data-cy="app-brand" :data-active="active === null ? undefined : String(active)">
    <h2 :class="h1">
      {{ t('Brand', 'Marca') }}
      <SettingsInfoTip :text="t('Your logo, your name and your colours in the patient app. A change reaches each phone the next time the app is opened.', 'Tu logo, tu nombre y tus colores en la app de pacientes. Un cambio llega a cada teléfono la próxima vez que se abre la app.')" />
      <SettingsAppAddonTag />
    </h2>

    <UiSkeleton v-if="active === null" class="h-40 w-full rounded-card" />

    <SettingsAppPlans v-else-if="!active" :branding-active="false" :requested-at="(account.patient_app_white_label_requested_at as string | null) ?? null" @add-branding="adding = true" @request-app="requesting = true" />

    <template v-else>
      <div role="status" class="flex flex-wrap items-center gap-3 rounded-card border border-line py-3.5 pl-4 pr-4" data-cy="app-brand-status">
        <span aria-hidden="true" class="h-2 w-2 shrink-0 rounded-full bg-success-text" />
        <span class="flex-1 text-[14.5px] text-ink-900">{{ price === null ? t('Your own brand', 'Marca propia') : t(`Your own brand · ${euros(price)} a month`, `Marca propia · ${euros(price)} al mes`) }}</span>
        <NuxtLink v-if="store.isOwner" to="/subscription" class="text-[14px] text-ink-900 underline-offset-[3px] hover:underline" data-cy="app-brand-change-plan">{{ t('Change plan', 'Cambiar de plan') }}</NuxtLink>
      </div>

      <div class="flex flex-wrap items-start gap-12">
        <SettingsBrandFields
          class="min-w-0 flex-[1_1_420px]"
          with-name
          cy-prefix="branding"
          :logo-path="logoPath"
          :color="color"
          :name="name"
          :fallback-logo-path="fallbackLogoPath"
          :save="save"
        />

        <figure class="flex w-[300px] shrink-0 flex-col gap-2.5" aria-hidden="true">
          <figcaption class="text-[13.5px] text-ink-500">{{ t('Preview', 'Vista previa') }}</figcaption>
          <div class="flex h-[440px] flex-col overflow-hidden rounded-[28px] border" :style="`${previewStyle} background-color: rgb(var(--pv-page)); border-color: rgb(var(--pv-line)); color: rgb(var(--pv-ink));`" data-cy="branding-preview-light">
            <div class="flex items-center gap-2 px-4 pb-2 pt-4">
              <img v-if="previewLogo" :src="previewLogo" alt="" class="h-7 w-7 shrink-0 rounded-[7px] object-contain" />
              <span v-else class="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] bg-brand text-[10px] font-semibold text-brand-on">{{ initials }}</span>
              <span class="truncate text-[14px]" data-cy="branding-preview-name">{{ shownName }}</span>
            </div>
            <div class="mx-4 mt-1 rounded-[12px] border border-brand-tintBorder bg-brand-tint p-3.5">
              <p class="text-[12px] text-brand-text">{{ t('Next visit', 'Próxima cita') }}</p>
              <p class="mt-0.5 text-[14px] font-semibold">{{ t('Thursday, 10:30', 'Jueves, 10:30') }}</p>
              <p class="text-[12.5px]" style="color: rgb(var(--pv-muted))">{{ t('Adjustment', 'Ajuste') }}</p>
            </div>
            <div class="mx-4 mt-3 flex h-10 items-center justify-center rounded-[10px] bg-brand text-[13.5px] text-brand-on">{{ t('Book a visit', 'Reservar cita') }}</div>
            <p class="mx-4 mt-3 text-[13px] text-brand-text2">{{ t('See all my visits', 'Ver todas mis citas') }}</p>
            <div class="mt-auto flex justify-around border-t px-2 py-3 text-[11.5px]" style="border-color: rgb(var(--pv-line)); background-color: rgb(var(--pv-surface))">
              <span class="text-brand-text">{{ t('Home', 'Inicio') }}</span>
              <span style="color: rgb(var(--pv-muted))">{{ t('Visits', 'Citas') }}</span>
              <span style="color: rgb(var(--pv-muted))">{{ t('Messages', 'Mensajes') }}</span>
            </div>
          </div>
        </figure>
      </div>
    </template>

    <SettingsBrandingAddonDialog v-if="adding" @close="adding = false" @added="added" />
    <SettingsAppWhiteLabelDialog v-if="requesting" @close="requesting = false" @requested="requesting = false; emit('changed')" />
  </div>
</template>
