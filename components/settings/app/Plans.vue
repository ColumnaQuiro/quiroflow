<script setup lang="ts">
import { formatBilling, planPriceIn } from '~/utils/billing'

// «Planes de la app» (Settings › App de pacientes › Marca without the add-on,
// and White label): the app as it comes, with the clinic's own brand, and as
// an app of its own in the stores.
//
// «Añadir» adds the branding add-on to the subscription right here
// (BrandingAddonDialog, the Subscription page's own two calls). «Pedir mi app»
// only records a request and tells QuiroFlow (WhiteLabelDialog): that app is
// built and published by hand, and charged from when it is out.
const props = defineProps<{ brandingActive: boolean; requestedAt: string | null }>()
const emit = defineEmits<{ addBranding: []; requestApp: [] }>()
const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()

const price = ref<{ monthly: number | null; annual: number | null }>({ monthly: null, annual: null })
onMounted(async () => {
  const { data } = await supabase.from('addons').select('monthly_price_cents, annual_price_cents').eq('id', 'branding').maybeSingle()
  price.value = {
    monthly: data?.monthly_price_cents == null ? null : planPriceIn(data.monthly_price_cents),
    annual: data?.annual_price_cents == null ? null : planPriceIn(data.annual_price_cents),
  }
})
// addons.annual_price_cents is already a monthly figure -- what a month costs
// when billed for the year (1300 = 13 EUR, charged as 156 EUR a year;
// 20261111065621_branding_addon_price.sql) -- as it is for the plans.
const annualMonthly = computed(() => price.value.annual)
const euros = (cents: number) => formatBilling(cents, { trimZeroCents: true })
const requestedDay = computed(() => (props.requestedAt ? new Date(props.requestedAt).toLocaleDateString(t('en-GB', 'es-ES'), { day: 'numeric', month: 'long' }) : ''))

const card = 'flex min-w-[240px] flex-1 flex-col rounded-card border p-5'
const check = 'flex gap-2.5 text-[14px] leading-snug text-ink-700'
</script>

<template>
  <section aria-labelledby="h-app-plans" data-cy="app-plans">
    <h3 id="h-app-plans" class="pb-3 text-[17px] font-medium tracking-tightTitle text-ink-900">{{ t('App plans', 'Planes de la app') }}</h3>
    <div class="flex flex-wrap gap-4">
      <!-- Estándar -->
      <div :class="[card, !brandingActive ? 'border-ink-900' : 'border-line']" data-cy="app-plan-standard">
        <span class="text-[15px] font-medium text-ink-900">{{ t('Standard', 'Estándar') }}</span>
        <span class="mt-3 text-[20px] font-semibold text-ink-900">{{ t('Included', 'Incluido') }}</span>
        <span class="text-[13px] text-ink-500">{{ t('In your subscription', 'En tu suscripción') }}</span>
        <ul class="mt-4 flex flex-col gap-2.5">
          <li :class="check"><SettingsAppCheck />{{ t('The QuiroFlow app, with your clinic inside', 'La app QuiroFlow, con tu clínica dentro') }}</li>
          <li :class="check"><SettingsAppCheck />{{ t('Visits, exercises, documents and notices', 'Citas, ejercicios, documentos y avisos') }}</li>
          <li :class="check"><SettingsAppCheck />{{ t('They join with your clinic code', 'Entran con el código de tu clínica') }}</li>
        </ul>
        <span class="mt-auto pt-6 text-[14px] text-ink-500">{{ brandingActive ? '' : t('Your plan', 'Tu plan') }}</span>
      </div>

      <!-- Marca propia -->
      <div :class="[card, brandingActive ? 'border-ink-900' : 'border-line']" data-cy="app-plan-brand">
        <span class="flex items-center gap-2 text-[15px] font-medium text-ink-900">{{ t('Your own brand', 'Marca propia') }} <SettingsAppAddonTag /></span>
        <span class="mt-3 text-[20px] font-semibold text-ink-900">{{ price.monthly === null ? '—' : t(`${euros(price.monthly)} a month`, `${euros(price.monthly)} al mes`) }}</span>
        <span class="text-[13px] text-ink-500">{{ annualMonthly ? t(`${euros(annualMonthly)} a month if you pay for the year`, `${euros(annualMonthly)} al mes si pagas el año`) : '' }}</span>
        <ul class="mt-4 flex flex-col gap-2.5">
          <li :class="check"><SettingsAppCheck />{{ t('Everything in Standard', 'Todo lo de Estándar') }}</li>
          <li :class="check"><SettingsAppCheck />{{ t('Your logo and your name in the app, in place of QuiroFlow', 'Tu logo y tu nombre dentro de la app, en lugar de QuiroFlow') }}</li>
          <li :class="check"><SettingsAppCheck />{{ t('Your colours on buttons and links', 'Tus colores en botones y enlaces') }}</li>
        </ul>
        <div class="mt-auto pt-6">
          <span v-if="brandingActive" class="text-[14px] text-ink-500">{{ t('Your plan', 'Tu plan') }}</span>
          <template v-else-if="store.isOwner">
            <button type="button" class="h-9 w-full rounded-ctl border border-line-control bg-surface text-[14px] text-ink-900 hover:border-line-controlHover touch:h-11" data-cy="app-plan-brand-add" @click="emit('addBranding')">
              {{ price.monthly === null ? t('Add', 'Añadir') : t(`Add for ${euros(price.monthly)} a month`, `Añadir por ${euros(price.monthly)} al mes`) }}
            </button>
          </template>
          <span v-else class="text-[13px] leading-snug text-ink-500" data-cy="app-plan-brand-ask-owner">{{ t('The account owner can add it.', 'El propietario de la cuenta puede añadirlo.') }}</span>
        </div>
      </div>

      <!-- App propia -->
      <div :class="[card, requestedAt ? 'border-ink-900' : 'border-line']" data-cy="app-plan-own-app">
        <span class="flex items-center gap-2 text-[15px] font-medium text-ink-900">{{ t('Your own app', 'App propia') }} <SettingsAppAddonTag /></span>
        <span class="mt-3 text-[20px] font-semibold text-ink-900">{{ t('€40 a month', '40 € al mes') }}</span>
        <span class="text-[13px] leading-snug text-ink-500">{{ t('Plus your developer account: Apple €99 a year and Google $25 (about €23) once', 'Más tu cuenta de desarrollador: Apple 99 € al año y Google 25 $ (unos 23 €) una vez') }}</span>
        <ul class="mt-4 flex flex-col gap-2.5">
          <li :class="check"><SettingsAppCheck />{{ t('Everything in Your own brand', 'Todo lo de Marca propia') }}</li>
          <li :class="check"><SettingsAppCheck />{{ t('Your app in the stores, with your name, your icon and your screenshots', 'Tu app en las tiendas, con tu nombre, tu icono y tus capturas') }}</li>
          <li :class="check"><SettingsAppCheck />{{ t('A launch screen with your logo', 'Pantalla de inicio con tu logo') }}</li>
          <li :class="check"><SettingsAppCheck />{{ t('They sign up without a clinic code', 'Se registran sin código de clínica') }}</li>
        </ul>
        <div class="mt-auto pt-6">
          <span v-if="requestedAt" class="text-[14px] text-ink-900" data-cy="app-plan-own-app-requested">{{ t(`Requested on ${requestedDay}`, `Solicitada el ${requestedDay}`) }}</span>
          <button v-else type="button" class="h-9 w-full rounded-ctl border border-line-control bg-surface text-[14px] text-ink-900 hover:border-line-controlHover touch:h-11" data-cy="app-plan-own-app-request" @click="emit('requestApp')">
            {{ t('Ask for my app', 'Pedir mi app') }}
          </button>
        </div>
      </div>
    </div>
  </section>
</template>
