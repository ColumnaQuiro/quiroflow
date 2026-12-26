<script setup lang="ts">
import type { TablesUpdate } from '~/types/database.types'

// Settings › App de pacientes (canvas «Ajustes 7 · Para tus pacientes», 12 Dec
// 2026): everything about the app a clinic's patients use, on one page with
// tabs.
//
//   General       how a patient gets in: the clinic code, the store links,
//                 the signs for the desk. Usage numbers live in Informes.
//   Visibilidad   what the app offers: booking, check-in, bonos, Cuidarme…
//   Avisos        what was sent to the patients: notifications (cannot be
//                 recalled) and banners in the app (can).
//   Reseñas       asking for a review in the app after the Nth visit.
//   Marca         the paid «Marca propia» add-on: logo, name and colour in the
//                 app. Without it, the plans.
//   White label   «App propia», an app of the clinic's own in the stores:
//                 asked for, set up by hand.
//
// The clinic's free logo and colour for the booking page are in Reserva
// online › Aspecto. /settings/branding and /settings/patient-app redirect here.
//
// Everything saves as it changes (SettingsSaveState), like the rest of Settings.
const supabase = useSupabaseClient()
const store = useAccountStore()
const route = useRoute()
const router = useRouter()
const t = useT()
const { showToast } = useToast()
const { can } = usePermission()

type Tab = 'general' | 'visibilidad' | 'avisos' | 'resenas' | 'marca' | 'white-label'
const TABS = computed<{ id: Tab; label: string; addon?: boolean }[]>(() => [
  { id: 'general', label: t('General', 'General') },
  { id: 'visibilidad', label: t('Visibility', 'Visibilidad') },
  { id: 'avisos', label: t('Notices', 'Avisos') },
  { id: 'resenas', label: t('Reviews', 'Reseñas') },
  { id: 'marca', label: t('Brand', 'Marca'), addon: true },
  { id: 'white-label', label: t('White label', 'White label'), addon: true },
])
// The server never sees the hash, so the first render is General everywhere
// and the tab in the address takes over once mounted (no hydration mismatch).
const hashReady = ref(false)
onMounted(() => (hashReady.value = true))
const tab = computed<Tab>(() => {
  const h = hashReady.value ? route.hash.replace('#', '') : ''
  return (TABS.value.find((x) => x.id === h)?.id ?? 'general') as Tab
})
function openTab(id: Tab) {
  router.replace({ query: route.query, hash: id === 'general' ? '' : `#${id}` })
}

// --- the account's columns this page writes, saved as they change -----------
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')
// A plain record in a shallowRef: the accounts row type, unwrapped by a ref,
// is more than the type checker will instantiate (TS2589).
const account = shallowRef<Record<string, unknown> | null>(null)
const COLUMNS = [
  'patient_app_booking_enabled', 'patient_app_cancel_enabled', 'patient_app_reschedule_enabled', 'patient_app_change_notice_hours',
  'patient_app_max_changes', 'patient_app_cancel_counts_as_change',
  'patient_app_features', 'stripe_app_payments_enabled', 'stripe_connect_account_id', 'referral_program_enabled',
  'patient_app_review_enabled', 'patient_app_review_after_visit', 'patient_app_review_min_stars', 'google_review_url',
  'patient_app_brand_name', 'patient_app_brand_color', 'patient_app_brand_logo_path',
  'patient_app_white_label_requested_at',
].join(', ')

async function load() {
  if (!store.accountId) return
  const { data } = await supabase.from('accounts').select(COLUMNS as '*').eq('id', store.accountId).maybeSingle()
  account.value = (data as Record<string, unknown> | null) ?? {}
}
onMounted(load)
watch(() => store.accountId, load)

/** Writes these columns; false when it was refused. Read back: an update a policy refuses is not an error, it changes nothing. */
async function save(update: Record<string, unknown>): Promise<boolean> {
  if (!Object.keys(update).length) return true
  saveState.value = 'saving'
  const { data, error } = await supabase.from('accounts').update(update as TablesUpdate<'accounts'>).eq('id', store.accountId!).select('id')
  if (error || !data?.length) {
    saveState.value = 'error'
    showToast(error?.message ?? t('This change was not saved.', 'No se ha guardado el cambio.'), 'error')
    return false
  }
  account.value = { ...(account.value ?? {}), ...update }
  saveState.value = 'saved'
  return true
}
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Patient app', 'App de pacientes')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="relative flex min-w-0 max-w-[1080px] flex-1 flex-col gap-7" data-cy="app-settings" :data-ready="account ? 'true' : undefined">
          <nav :aria-label="t('Parts of the patient app', 'Partes de la app de pacientes')" class="flex gap-7 overflow-x-auto border-b border-line">
            <button
              v-for="x in TABS"
              :key="x.id"
              type="button"
              :data-cy="`app-tab-${x.id}`"
              :aria-current="tab === x.id ? 'page' : undefined"
              class="relative -mb-px flex shrink-0 items-center gap-1.5 pb-3 text-[14.5px]"
              :class="tab === x.id ? 'border-b-2 border-ink-900 font-medium text-ink-900' : 'text-ink-500 hover:text-ink-900'"
              @click="openTab(x.id)"
            >
              {{ x.label }}
              <SettingsAppAddonTag v-if="x.addon" />
            </button>
          </nav>

          <!-- General holds no setting, only the code and the links, so it does
               not wait for the account: someone pasting the link to a patient
               mid-call should not wait on a round trip. -->
          <SettingsAppGeneral v-if="tab === 'general'" />
          <UiSkeleton v-else-if="!account" class="h-40 w-full max-w-[820px] rounded-card" />
          <template v-else>
            <SettingsAppVisibility v-if="tab === 'visibilidad'" :account="account" :save="save" />
            <SettingsAppNotices v-else-if="tab === 'avisos' && can('communication_config')" />
            <p v-else-if="tab === 'avisos'" class="text-[14px] text-ink-500" data-cy="app-notices-no-permission">
              {{ t('Sending notices to patients needs the permission to manage messages.', 'Enviar avisos a los pacientes necesita el permiso de gestionar los mensajes.') }}
            </p>
            <SettingsAppReviews v-else-if="tab === 'resenas'" :account="account" :save="save" />
            <SettingsAppBrand v-else-if="tab === 'marca'" :account="account" :save="save" @changed="load" />
            <SettingsAppWhiteLabel v-else-if="tab === 'white-label'" :account="account" @changed="load" />
          </template>

          <SettingsSaveState :state="saveState" />
        </div>
      </div>
    </div>
  </div>
</template>
