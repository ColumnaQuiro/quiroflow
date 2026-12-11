<script setup lang="ts">
import { sanitizeStorageFilename } from '~/utils/storageFilename'
import { shrinkImageForUpload } from '~/utils/imageShrink'
import { IMMUTABLE_CACHE_SECONDS } from '~/utils/storageCache'

// Same upload-to-public-bucket pattern as PatientsPhotoUpload, minus the
// QR/phone flow (irrelevant here -- staff upload a clinic logo from the
// settings page they're already on, not from a phone camera).
const props = defineProps<{ clinicId: string; logoStoragePath: string | null }>()
// Removing it is the page's to do (one update, beside its other autosaves).
const emit = defineEmits<{ uploaded: []; remove: [] }>()

const supabase = useSupabaseClient()
const t = useT()

const logoUrl = computed(() => {
  if (!props.logoStoragePath) return null
  return supabase.storage.from('clinic-logos').getPublicUrl(props.logoStoragePath).data.publicUrl
})

const uploading = ref(false)
const error = ref('')
const fileInput = ref<HTMLInputElement | null>(null)

function pick() {
  fileInput.value?.click()
}

async function uploadFile(original: File) {
  uploading.value = true
  error.value = ''
  // Every PDF, email and wallet pass embeds this file, so it is stored at the
  // size they draw it, not the size it was exported at.
  const file = await shrinkImageForUpload(original, 'logo')
  const path = `${useAccountStore().accountId}/${props.clinicId}/${Date.now()}-${sanitizeStorageFilename(file.name)}`
  const { error: uploadError } = await supabase.storage.from('clinic-logos').upload(path, file, { cacheControl: IMMUTABLE_CACHE_SECONDS })
  if (uploadError) {
    error.value = uploadError.message
    uploading.value = false
    return
  }
  // Read back: a refused update is not an error, it changes nothing -- and
  // "uploaded" was reported for a logo the clinic never got.
  const { data: saved, error: updateError } = await supabase.from('clinics').update({ logo_storage_path: path }).eq('id', props.clinicId).select('id')
  uploading.value = false
  if (updateError || !saved?.length) {
    error.value = updateError?.message ?? t('The logo was not saved.', 'No se ha guardado el logo.')
    return
  }
  emit('uploaded')
}

function onFileChosen(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (file) uploadFile(file)
  ;(event.target as HTMLInputElement).value = ''
}
</script>

<template>
  <div class="flex flex-wrap items-center gap-3" data-cy="clinic-logo">
    <template v-if="logoUrl">
      <span class="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-ctl border border-line bg-surface">
        <img :src="logoUrl" class="h-full w-full object-contain" :alt="t('Clinic logo', 'Logo de la clínica')" />
      </span>
      <UiBtn variant="ghost" size="sm" :disabled="uploading" data-cy="clinic-logo-change" @click="pick">{{ uploading ? '…' : t('Change', 'Cambiar') }}</UiBtn>
      <UiBtn variant="ghost" size="sm" :disabled="uploading" data-cy="clinic-logo-remove" @click="emit('remove')">{{ t('Remove', 'Quitar') }}</UiBtn>
    </template>
    <template v-else>
      <span class="text-[14px] text-ink-500">{{ t('None of its own', 'Ninguno propio') }}</span>
      <UiBtn variant="ghost" size="sm" :disabled="uploading" data-cy="clinic-logo-upload" @click="pick">{{ uploading ? '…' : t('Use one of its own', 'Usar uno propio') }}</UiBtn>
    </template>
    <input ref="fileInput" type="file" accept="image/*" class="hidden" @change="onFileChosen" />
    <p v-if="error" class="w-full text-[13px] text-danger-text">{{ error }}</p>
  </div>
</template>
