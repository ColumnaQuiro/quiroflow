<script setup lang="ts">
import { Capacitor } from '@capacitor/core'
import { StatusBar, Style } from '@capacitor/status-bar'

// The photo, video or document about to go out, seen first, with room for a
// comment. It used to be sent the moment it was picked, so the wrong photo
// was already on the patient's phone.
const props = defineProps<{ file: File; name: string }>()
const emit = defineEmits<{ close: []; send: [caption: string] }>()
const t = useT()
const caption = ref('')
const kind = props.file.type.startsWith('image/') ? 'image' : props.file.type.startsWith('video/') ? 'video' : 'file'
const url = URL.createObjectURL(props.file)
onBeforeUnmount(() => URL.revokeObjectURL(url))
const { keyboardHeight } = useKeyboardInset()
// The clock is drawn over this dark screen: white while it is open, then
// back to what the theme says (plugins/theme.client.ts).
const { resolved } = useTheme()
const clock = (light: boolean) => {
  if (Capacitor.isNativePlatform()) StatusBar.setStyle({ style: light ? Style.Dark : Style.Light }).catch(() => {})
}
onMounted(() => clock(true))
onBeforeUnmount(() => clock(resolved.value === 'dark'))
const size = computed(() => (props.file.size >= 1024 * 1024 ? `${(props.file.size / 1024 / 1024).toLocaleString(regionalLocale(t('en-GB', 'es-ES')), { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(props.file.size / 1024))} KB`))
let sent = false
function send() {
  if (sent) return
  sent = true
  emit('send', caption.value.trim())
}
</script>

<template>
  <Teleport to="body">
    <!-- Dark whatever the app's theme: it is the photo that is being looked at. -->
    <div class="fixed inset-0 z-[60] flex flex-col bg-[#15171E] text-white" role="dialog" aria-modal="true" :aria-label="t('Send a file', 'Enviar un archivo')" data-cy="inbox-media-preview">
      <div class="flex shrink-0 items-center px-2 pb-2" style="padding-top: calc(env(safe-area-inset-top) + 8px)">
        <button type="button" class="flex h-11 w-11 items-center justify-center rounded-full active:bg-white/10" :aria-label="t('Discard', 'Descartar')" data-cy="inbox-media-discard" @click="emit('close')">
          <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19" /></svg>
        </button>
        <span class="min-w-0 flex-1 truncate pr-11 text-center text-[15px]">{{ t(`To ${name}`, `Para ${name}`) }}</span>
      </div>
      <div class="flex min-h-0 flex-1 items-center justify-center">
        <img v-if="kind === 'image'" :src="url" alt="" class="max-h-full max-w-full object-contain" />
        <video v-else-if="kind === 'video'" :src="url" controls playsinline class="max-h-full max-w-full" />
        <div v-else class="flex flex-col items-center gap-3 px-8 text-center">
          <svg width="52" height="52" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5" /></svg>
          <span class="text-[15px] [overflow-wrap:anywhere]">{{ file.name }}</span>
          <span class="text-[13px] text-white/70">{{ size }}</span>
        </div>
      </div>
      <form class="flex shrink-0 items-center gap-2 px-2.5 pt-3" :style="{ paddingBottom: keyboardHeight ? '12px' : 'calc(env(safe-area-inset-bottom) + 12px)' }" @submit.prevent="send">
        <input v-model="caption" type="text" maxlength="1000" enterkeyhint="send" :aria-label="t('Comment', 'Comentario')" :placeholder="t('Add a comment', 'Añade un comentario')" class="h-11 min-w-0 flex-1 rounded-[22px] border border-white/25 bg-white/10 px-4 text-[15px] text-white placeholder:text-white/70 focus:border-white/60 focus:outline-none" data-cy="inbox-media-caption" />
        <button type="submit" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand text-brand-on" :aria-label="t('Send', 'Enviar')" data-cy="inbox-media-send" @pointerdown.prevent>
          <svg class="ml-0.5" width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3.4 20.4 21.5 12 3.4 3.6l-.01 6.53L16 12 3.39 13.87z" /></svg>
        </button>
      </form>
      <div class="qf-dock shrink-0" :style="{ height: `${keyboardHeight}px` }" />
    </div>
  </Teleport>
</template>
