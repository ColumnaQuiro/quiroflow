<script setup lang="ts">
import { sanitizeStorageFilename } from '~/utils/storageFilename'
import { shrinkImageForUpload } from '~/utils/imageShrink'
import { IMMUTABLE_CACHE_SECONDS } from '~/utils/storageCache'
import { CLINIC_BRAND_PRESETS, normalizeBrandColor } from '~/utils/clinicBrandPalette'

// The clinic's logo and colour, and (with `withName`) the name the app shows,
// as rows that save as they change. One set of columns,
// accounts.patient_app_brand_* (20261111063546_patient_app_branding.sql), shown
// in two places: Reserva online › Aspecto, free, where they style the booking
// page; and Settings › App de pacientes › Marca, where the «Marca propia»
// add-on carries them into the patient app. Changing them in one changes both.
const props = defineProps<{
  logoPath: string | null
  color: string | null
  name?: string | null
  withName?: boolean
  /** The first clinic's logo, which is used while none is set here. */
  fallbackLogoPath?: string | null
  save: (update: Record<string, unknown>) => Promise<boolean>
  cyPrefix?: string
}>()
const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()
const { row, labelCol, iconBtn, inputClass } = useSettingsAppStyles()
const cy = (s: string) => `${props.cyPrefix ?? 'brand'}-${s}`

const QUIROFLOW_COLOR = CLINIC_BRAND_PRESETS[0]!
const logoUrl = computed(() => {
  const p = props.logoPath ?? props.fallbackLogoPath ?? null
  return p ? supabase.storage.from('clinic-logos').getPublicUrl(p).data.publicUrl : null
})
const shownName = computed(() => props.name?.trim() || store.accountName || '')
const initials = computed(() => shownName.value.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase())

// --- logo ---
const uploading = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
async function onFileChosen(event: Event) {
  const input = event.target as HTMLInputElement
  const original = input.files?.[0]
  input.value = ''
  if (!original) return
  uploading.value = true
  // The app, the lock screen and the wallet pass all draw this small.
  const file = await shrinkImageForUpload(original, 'logo')
  const path = `${store.accountId}/brand/${Date.now()}-${sanitizeStorageFilename(file.name)}`
  const { error } = await supabase.storage.from('clinic-logos').upload(path, file, { cacheControl: IMMUTABLE_CACHE_SECONDS })
  uploading.value = false
  if (error) {
    showToast(error.message, 'error')
    return
  }
  await props.save({ patient_app_brand_logo_path: path })
}

// --- name ---
const nameText = ref(props.name ?? '')
watch(() => props.name, (n) => { nameText.value = n ?? '' })
function saveName() {
  const v = nameText.value.trim()
  if (v === (props.name ?? '').trim()) return
  void props.save({ patient_app_brand_name: v || null })
}

// --- colour ---
const colorText = ref(props.color ?? '')
watch(() => props.color, (c) => { colorText.value = c ?? '' })
const colorInvalid = computed(() => colorText.value.trim() !== '' && !normalizeBrandColor(colorText.value))
function pickColor(hex: string) {
  const v = hex === QUIROFLOW_COLOR ? null : normalizeBrandColor(hex)
  if (v === (props.color || null)) return
  void props.save({ patient_app_brand_color: v })
}
function saveTypedColor() {
  if (colorText.value.trim() === '') return pickColor(QUIROFLOW_COLOR)
  const hex = normalizeBrandColor(colorText.value)
  if (hex) pickColor(hex)
}
</script>

<template>
  <div>
    <div :class="row">
      <div :class="labelCol"><span class="flex items-center gap-1">{{ t('Logo', 'Logo') }} <SettingsInfoTip :text="t('Square works best. A PNG also goes on the Apple Wallet pass. With none, your patients see your initials.', 'Mejor cuadrado. Un PNG va también al pase de Apple Wallet. Sin logo, tus pacientes ven tus iniciales.')" /></span></div>
      <div class="flex flex-[2_1_260px] items-center gap-2">
        <span class="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-ctl border border-line bg-surface">
          <img v-if="logoUrl" :src="logoUrl" class="h-full w-full object-contain" :alt="t('Clinic logo', 'Logo de la clínica')" :data-cy="cy('logo')" />
          <span v-else class="text-[12px] text-ink-500">{{ initials }}</span>
        </span>
        <span class="flex-1" />
        <button v-if="logoPath" type="button" :class="iconBtn" :aria-label="t('Remove the logo', 'Quitar el logo')" :title="t('Remove the logo', 'Quitar el logo')" :data-cy="cy('logo-remove')" @click="save({ patient_app_brand_logo_path: null })">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </button>
        <button type="button" :class="iconBtn" :disabled="uploading" :aria-label="logoPath ? t('Replace the logo', 'Sustituir el logo') : t('Upload a logo', 'Subir un logo')" :title="uploading ? t('Uploading…', 'Subiendo…') : logoPath ? t('Replace the logo', 'Sustituir el logo') : t('Upload a logo', 'Subir un logo')" :data-cy="cy('logo-upload')" @click="fileInput?.click()">
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 11V3M4.5 6.5L8 3l3.5 3.5M3 13h10" /></svg>
        </button>
        <input ref="fileInput" type="file" accept="image/png,image/jpeg,image/webp" class="hidden" :data-cy="cy('logo-input')" @change="onFileChosen" />
      </div>
    </div>

    <div v-if="withName" :class="row">
      <div :class="labelCol"><span class="flex items-center gap-1"><label :for="cy('name')">{{ t('Name in the app', 'Nombre en la app') }}</label> <SettingsInfoTip :text="t('With Your own brand or Your own app. Empty: your clinic\'s name.', 'Con Marca propia o App propia. Vacío: el nombre de tu clínica.')" /></span></div>
      <input :id="cy('name')" v-model="nameText" maxlength="40" :placeholder="store.accountName" :class="[inputClass, 'flex-[2_1_260px]']" :data-cy="cy('name')" @blur="saveName" @keydown.enter="saveName" />
    </div>

    <div :class="row">
      <div :class="labelCol"><span class="flex items-center gap-1">{{ t('Colour', 'Color') }} <SettingsInfoTip :text="t('One colour is enough: buttons, links and highlights come from it, in the light and the dark theme, adjusted so the text can always be read.', 'Basta un color: botones, enlaces y resaltados salen de él, en tema claro y oscuro, y se ajustan para que el texto siempre se lea.')" /></span></div>
      <div class="flex flex-[2_1_260px] flex-wrap items-center gap-2" role="group" :aria-label="t('Colour', 'Color')">
        <button
          v-for="preset in CLINIC_BRAND_PRESETS"
          :key="preset"
          type="button"
          class="h-7 w-7 rounded-full ring-offset-2 ring-offset-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-ink-900 touch:h-10 touch:w-10"
          :class="(color || QUIROFLOW_COLOR) === preset ? 'ring-2 ring-ink-900' : ''"
          :style="{ backgroundColor: preset }"
          :aria-label="preset === QUIROFLOW_COLOR ? t('QuiroFlow indigo', 'Índigo de QuiroFlow') : preset"
          :aria-pressed="(color || QUIROFLOW_COLOR) === preset"
          :data-cy="cy(`preset-${preset.slice(1)}`)"
          @click="pickColor(preset)"
        />
        <input
          v-model="colorText"
          maxlength="7"
          :placeholder="QUIROFLOW_COLOR"
          :class="[inputClass, 'w-28 tabular-nums', colorInvalid ? '!border-danger-text' : '']"
          :aria-label="t('Colour code', 'Código del color')"
          :aria-invalid="colorInvalid"
          :data-cy="cy('colour')"
          @blur="saveTypedColor"
          @keydown.enter="saveTypedColor"
        />
      </div>
    </div>
  </div>
</template>
