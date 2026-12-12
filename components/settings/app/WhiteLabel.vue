<script setup lang="ts">
// Settings › App de pacientes › White label: «App propia», an app of the
// clinic's own in the App Store and Google Play. The same three plans as Marca;
// «Pedir mi app» records the request and tells QuiroFlow (WhiteLabelDialog),
// after which the card says «Solicitada» and it cannot be asked twice.
const props = defineProps<{ account: Record<string, unknown> }>()
const emit = defineEmits<{ changed: [] }>()
const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { h1 } = useSettingsAppStyles()

const brandingActive = ref(false)
onMounted(async () => {
  const { data } = await supabase.rpc('get_clinic_branding', { p_slug: store.accountSlug, p_preview: true })
  brandingActive.value = (data as { active?: boolean } | null)?.active === true
})

const adding = ref(false)
const requesting = ref(false)
const requestedAt = computed(() => (props.account.patient_app_white_label_requested_at as string | null) ?? null)
</script>

<template>
  <div class="flex max-w-[1040px] flex-col gap-7" data-cy="app-white-label">
    <h2 :class="h1">
      {{ t('White label', 'White label') }}
      <SettingsInfoTip :text="t('With Your own app we publish an app that is only yours in the stores. You need your Apple developer account (€99 a year) and your Google one ($25, about €23, once; Google charges it in dollars); we take care of the rest.', 'Con App propia publicamos una app solo tuya en las tiendas. Necesitas tu cuenta de desarrollador de Apple (99 € al año) y de Google (25 $, unos 23 €, una vez; Google lo cobra en dólares); nosotros nos ocupamos del resto.')" />
      <SettingsAppAddonTag />
    </h2>
    <SettingsAppPlans :branding-active="brandingActive" :requested-at="requestedAt" @add-branding="adding = true" @request-app="requesting = true" />
    <SettingsBrandingAddonDialog v-if="adding" @close="adding = false" @added="adding = false; brandingActive = true; emit('changed')" />
    <SettingsAppWhiteLabelDialog v-if="requesting" @close="requesting = false" @requested="requesting = false; emit('changed')" />
  </div>
</template>
