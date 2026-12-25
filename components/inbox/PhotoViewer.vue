<script setup lang="ts">
// A photo of the conversation, the whole screen. A modal: Escape closes it
// and focus comes back to the message that opened it.
const url = defineModel<string | null>({ required: true })
const t = useT()
const panel = ref<HTMLElement | null>(null)
useFocusTrap(panel, () => (url.value = null), () => !!url.value)
const round = 'flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 touch:h-11 touch:w-11'
</script>

<template>
  <div v-if="url" ref="panel" role="dialog" aria-modal="true" :aria-label="t('Image', 'Imagen')" class="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-6" @click="url = null"> <!-- ui-primitives-ok: a photo, the whole screen -->
    <img :src="url" :alt="t('Image sent in the conversation', 'Imagen enviada en la conversación')" class="max-h-full max-w-full rounded-ctl object-contain" @click.stop />
    <div class="absolute right-4 top-4 flex gap-2">
      <a :href="url" download target="_blank" :class="round" :aria-label="t('Download image', 'Descargar imagen')" :title="t('Download image', 'Descargar imagen')" @click.stop>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M8 1.5v9M4.5 7 8 10.5 11.5 7M2 12.5v1a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-1" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </a>
      <button type="button" :class="round" :aria-label="t('Close image', 'Cerrar imagen')" :title="t('Close image', 'Cerrar imagen')" @click="url = null">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M3 3l10 10M13 3 3 13" stroke-linecap="round" /></svg>
      </button>
    </div>
  </div>
</template>
