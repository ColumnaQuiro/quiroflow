<script setup lang="ts">
import { HINT } from '~/utils/automationUi'
import { serverMessage } from '~/utils/serverMessage'
import { WHATSAPP_HEADER_MEDIA_MAX_BYTES, whatsappHeaderMediaProblem } from '~/utils/whatsappHeaderMedia'

// What goes at the top of a WhatsApp template that declares a header: a
// place, or a file. Shown only for those: Meta rejects the whole send if a
// required header is missing.

const props = defineProps<{
  /** LOCATION, IMAGE, VIDEO or DOCUMENT. */
  format: string
  header: Record<string, any>
  /** The template's own place, sent while this is empty. */
  keptLocation: { name?: string; address?: string } | null
}>()
const emit = defineEmits<{ update: [header: Record<string, any>] }>()
const t = useT()

function setLocation(patch: Record<string, any>) {
  const next: Record<string, any> = { type: 'location', ...props.header, ...patch }
  for (const k of ['latitude', 'longitude'] as const) if (next[k] !== undefined && next[k] !== '') next[k] = Number(next[k])
  emit('update', next)
}
const uploading = ref(false)
const uploadError = ref('')
const supabase = useSupabaseClient()
// Said here, before anything is sent: a phone video is often too big or a
// .mov, and finding out only after a long upload is the worst time.
function headerMediaProblemText(kind: string, file: File): string | null {
  const problem = whatsappHeaderMediaProblem(kind, file.type, file.size)
  if (problem === 'too_large') {
    const mb = (file.size / (1024 * 1024)).toFixed(1)
    const max = WHATSAPP_HEADER_MEDIA_MAX_BYTES / (1024 * 1024)
    return t(
      `This file is ${mb} MB and WhatsApp takes at most ${max} MB. Compress it (a shorter or lower-quality export) and try again.`,
      `Este archivo pesa ${mb.replace('.', ',')} MB y WhatsApp admite como máximo ${max} MB. Comprímelo (más corto o con menos calidad) y vuelve a probar.`,
    )
  }
  if (problem === 'type') {
    return kind === 'video'
      ? t('WhatsApp only takes MP4 videos. A .mov from an iPhone has to be exported as MP4 first.', 'WhatsApp solo admite vídeos MP4. Un .mov del iPhone hay que exportarlo antes a MP4.')
      : kind === 'image'
        ? t('WhatsApp only takes JPEG or PNG images.', 'WhatsApp solo admite imágenes JPEG o PNG.')
        : t('WhatsApp only takes PDF documents here.', 'WhatsApp solo admite documentos PDF aquí.')
  }
  return null
}
async function upload(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file || !props.format) return
  const kind = props.format.toLowerCase()
  uploadError.value = headerMediaProblemText(kind, file) ?? ''
  if (uploadError.value) {
    input.value = ''
    return
  }
  uploading.value = true
  try {
    // The server checks and signs; the file goes straight to Storage, never
    // through a function and its ~6 MB request limit (header-media.post.ts).
    const result = await useStaffFetch<{ storage_path: string; filename: string; token: string }>('/api/whatsapp/header-media', {
      method: 'POST',
      body: { kind, filename: file.name, contentType: file.type, bytes: file.size },
    })
    const { error } = await supabase.storage.from('whatsapp-media').uploadToSignedUrl(result.storage_path, result.token, file, { contentType: file.type })
    if (error) throw error
    emit('update', { type: kind, storage_path: result.storage_path, filename: result.filename })
  } catch (e) {
    uploadError.value = serverMessage(e) ?? t('Could not upload that file.', 'No se ha podido subir el archivo.')
  } finally {
    uploading.value = false
    input.value = ''
  }
}
</script>

<template>
  <div v-if="format === 'LOCATION'" class="flex flex-col gap-2" data-test="header-location">
    <span class="text-[13px] text-ink-muted">{{ t('Location shown at the top of the message', 'Ubicación al principio del mensaje') }}</span>
    <div class="grid grid-cols-2 gap-2">
      <AutomationsDraftInput class="w-full min-w-0" inputmode="decimal" :model-value="header.latitude ?? ''" :placeholder="t('Latitude', 'Latitud')" @update:model-value="setLocation({ latitude: $event })" />
      <AutomationsDraftInput class="w-full min-w-0" inputmode="decimal" :model-value="header.longitude ?? ''" :placeholder="t('Longitude', 'Longitud')" @update:model-value="setLocation({ longitude: $event })" />
    </div>
    <UiInput class="w-full min-w-0" :model-value="header.name ?? ''" :placeholder="t('Place name', 'Nombre del sitio')" @update:model-value="setLocation({ name: String($event) })" />
    <UiInput class="w-full min-w-0" :model-value="header.address ?? ''" :placeholder="t('Street address', 'Dirección')" @update:model-value="setLocation({ address: String($event) })" />
    <span v-if="keptLocation" :class="HINT" data-test="header-location-kept">{{ t(`Left empty, it sends the template's own place: ${keptLocation.name || keptLocation.address}.`, `Si lo dejas vacío, envía el sitio de la plantilla: ${keptLocation.name || keptLocation.address}.`) }}</span>
  </div>
  <div v-else-if="format" class="flex flex-col gap-1.5" data-test="header-media">
    <span class="text-[13px] text-ink-muted">{{ t('File shown at the top of the message', 'Archivo al principio del mensaje') }} ({{ format.toLowerCase() }})</span>
    <span v-if="header.filename" class="text-[14.5px] text-ink-900" data-test="header-media-name">{{ header.filename }}</span>
    <input type="file" class="block w-full text-[13px] text-ink-muted file:mr-2 file:rounded-ctl file:border-0 file:bg-chip-bg file:px-2.5 file:py-1.5 file:text-[13px] file:text-ink-700" :disabled="uploading" data-test="header-media-input" @change="upload" />
    <span v-if="uploading" :class="HINT">{{ t('Uploading…', 'Subiendo…') }}</span>
    <span v-if="uploadError" class="text-[13px] text-danger-text">{{ uploadError }}</span>
    <span :class="HINT">{{ t('Stored privately and attached at send time.', 'Se guarda de forma privada y se adjunta al enviar.') }}</span>
  </div>
</template>
