import type { RealtimeChannel } from '@supabase/supabase-js'

// Whether the screen is hearing about changes as they happen. With the pull
// to refresh gone, the list has to say so itself when it is not: its title
// turns into "Connecting…", and `read` reads the list again every few seconds
// and, once back, what was missed.
//
// Asked every two seconds rather than taken from the channel's own events
// alone: a phone that loses its signal says nothing for up to half a minute,
// and a channel that never dropped says nothing when the signal is back.
const CHECK_MS = 2000
// Joining takes a moment on every start; that is not worth a word.
const QUIET_MS = 2500
// Without the live connection but with a network, the list is read this often.
const READ_MS = 10000

export function useLiveConnection(channel: () => RealtimeChannel | null, read: () => void) {
  const supabase = useSupabaseClient()
  const connecting = ref(false)
  let downSince: number | null = null
  let everUp = false
  let lastRead = 0
  let timer: ReturnType<typeof setInterval> | undefined

  function check() {
    if (document.visibilityState !== 'visible') {
      downSince = null
      return
    }
    const up = navigator.onLine !== false && supabase.realtime.isConnected() && channel()?.state === 'joined'
    if (up) {
      const missed = everUp && downSince !== null
      everUp = true
      downSince = null
      connecting.value = false
      if (missed) read()
      return
    }
    downSince ??= Date.now()
    if (Date.now() - downSince < QUIET_MS) return
    connecting.value = true
    if (navigator.onLine !== false && Date.now() - lastRead >= READ_MS) {
      lastRead = Date.now()
      read()
    }
  }

  onMounted(() => {
    timer = setInterval(check, CHECK_MS)
    window.addEventListener('online', check)
    window.addEventListener('offline', check)
  })
  onBeforeUnmount(() => {
    clearInterval(timer)
    window.removeEventListener('online', check)
    window.removeEventListener('offline', check)
  })
  return { connecting, check }
}
