<script setup lang="ts">
// The call itself: Daily's own call screen (Prebuilt) in an iframe that fills
// this box. Camera, microphone, screen sharing, chat and leaving are Daily's
// buttons. daily-js is loaded here, in the browser, and only when a call
// opens -- it is a sizeable library and no other screen needs it.
const props = defineProps<{ url: string; token: string; lang?: string }>()
const emit = defineEmits<{ left: []; error: [message: string] }>()

const box = ref<HTMLElement | null>(null)
let frame: { destroy: () => Promise<void> } | null = null

onMounted(async () => {
  try {
    const { default: Daily } = await import('@daily-co/daily-js')
    if (!box.value) return
    const call = Daily.createFrame(box.value, {
      iframeStyle: { width: '100%', height: '100%', border: '0' },
      showLeaveButton: true,
      showFullscreenButton: true,
      lang: (props.lang === 'en' ? 'en' : 'es') as 'es',
      theme: {
        colors: {
          accent: '#18181b',
          accentText: '#ffffff',
          background: '#ffffff',
          backgroundAccent: '#f4f4f5',
          baseText: '#18181b',
          border: '#e4e4e7',
          mainAreaBg: '#18181b',
          mainAreaBgAccent: '#27272a',
          mainAreaText: '#ffffff',
          supportiveText: '#71717a',
        },
      },
    })
    frame = call
    call.on('left-meeting', () => emit('left'))
    call.on('error', (e: { errorMsg?: string } | undefined) => emit('error', e?.errorMsg ?? 'error'))
    await call.join({ url: props.url, token: props.token })
  } catch (err) {
    emit('error', (err as Error).message)
  }
})

onBeforeUnmount(() => {
  frame?.destroy().catch(() => {})
  frame = null
})
</script>

<template>
  <div ref="box" class="size-full overflow-hidden bg-[#18181b]" data-cy="video-call-frame" />
</template>
