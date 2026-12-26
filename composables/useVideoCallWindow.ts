// The call's own window (utils/videoCallWindow.ts), seen from the visit's
// screen: whether it is open, opening it or bringing it to the front, and
// closing it when the visit is finished.
//
// `isOpen` is asked, not remembered: this screen may have been left and come
// back to, or loaded again under another account, while the call went on.
const ASK_EVERY_MS = 4000

export function useVideoCallWindow(appointmentId: string) {
  const isOpen = ref(false)
  const blocked = ref(false)
  let channel: BroadcastChannel | null = null
  let timer: ReturnType<typeof setInterval> | undefined
  let answered = false

  const send = (message: VideoCallMessage) => channel?.postMessage(message)

  onMounted(() => {
    channel = new BroadcastChannel(videoCallName(appointmentId))
    channel.onmessage = (e: MessageEvent<VideoCallMessage>) => {
      if (e.data === 'open') {
        answered = true
        isOpen.value = true
        blocked.value = false
      } else if (e.data === 'closed') {
        isOpen.value = false
      }
    }
    send('ping')
    // A window that crashed never said it was closing.
    timer = setInterval(() => {
      if (!answered) isOpen.value = false
      answered = false
      send('ping')
    }, ASK_EVERY_MS)
  })
  onBeforeUnmount(() => {
    clearInterval(timer)
    channel?.close()
    channel = null
  })

  // Called straight from the click: after an await the browser would block it.
  function open() {
    const url = videoCallPath(appointmentId)
    // An empty address finds the window by name without loading it again,
    // which would drop the call.
    const win = window.open(isOpen.value ? '' : url, videoCallName(appointmentId), VIDEO_CALL_WINDOW_FEATURES)
    blocked.value = !win
    if (!win) return
    // Opened from a tab this one cannot reach by name: the browser made an
    // empty window instead. The call moves to it, and the other one closes.
    if (isOpen.value && win.location.href === 'about:blank') win.location.href = url
    win.focus()
  }

  return { isOpen, blocked, open, end: () => send('end') }
}
