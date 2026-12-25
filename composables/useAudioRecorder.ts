// Voice notes for the Inbox composer, web and mobile alike -- both run in a
// WebView/browser with standard getUserMedia/MediaRecorder support, no
// native plugin needed. mimeType matters more than usual here: WhatsApp's
// audio message type only accepts a handful of containers/codecs (mp4/aac,
// ogg/opus, mpeg, amr) -- Chrome's MediaRecorder default (webm/opus) isn't
// one of them, so this explicitly prefers whatever the browser can produce
// that Meta will actually accept, falling back to webm only if nothing
// better is supported (which will fail Meta-side on that browser -- a real
// limitation, not silently hidden, since the existing send-error path
// surfaces Meta's rejection same as any other failed send).
const MIME_CANDIDATES = ['audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/webm']

function pickMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return ''
  for (const type of MIME_CANDIDATES) {
    if (MediaRecorder.isTypeSupported(type)) return type
  }
  return ''
}

// How loud it was, sampled ten times a second: the bars drawn while recording.
const LEVEL_MS = 100
const LEVELS_KEPT = 60

/** `levels`: also measure the sound as it comes in, for a waveform (the staff app's). */
export function useAudioRecorder(opts: { levels?: boolean } = {}) {
  const recording = ref(false)
  const seconds = ref(0)
  let mediaRecorder: MediaRecorder | null = null
  let chunks: Blob[] = []
  let timer: ReturnType<typeof setInterval> | null = null
  let stream: MediaStream | null = null
  const levels = ref<number[]>([])
  let audio: AudioContext | null = null
  let levelTimer: ReturnType<typeof setInterval> | null = null

  // Only decoration: a browser that will not measure still records.
  function listen(from: MediaStream) {
    levels.value = []
    try {
      audio = new AudioContext()
      const analyser = audio.createAnalyser()
      analyser.fftSize = 512
      audio.createMediaStreamSource(from).connect(analyser)
      const samples = new Uint8Array(analyser.fftSize)
      levelTimer = setInterval(() => {
        analyser.getByteTimeDomainData(samples)
        let sum = 0
        for (const v of samples) sum += ((v - 128) / 128) ** 2
        levels.value = [...levels.value, Math.min(1, Math.sqrt(sum / samples.length) * 4)].slice(-LEVELS_KEPT)
      }, LEVEL_MS)
    } catch {
      audio = null
    }
  }

  function cleanup() {
    recording.value = false
    if (levelTimer) clearInterval(levelTimer)
    levelTimer = null
    audio?.close().catch(() => {})
    audio = null
    if (timer) clearInterval(timer)
    timer = null
    stream?.getTracks().forEach((t) => t.stop())
    stream = null
    mediaRecorder = null
  }

  async function start() {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    const mimeType = pickMimeType()
    mediaRecorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
    chunks = []
    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data)
    }
    mediaRecorder.start()
    if (opts.levels) listen(stream)
    recording.value = true
    seconds.value = 0
    timer = setInterval(() => {
      seconds.value += 1
    }, 1000)
  }

  function stop(): Promise<{ blob: Blob; mimeType: string } | null> {
    return new Promise((resolve) => {
      if (!mediaRecorder || mediaRecorder.state === 'inactive') {
        cleanup()
        resolve(null)
        return
      }
      const mimeType = mediaRecorder.mimeType || 'audio/webm'
      // Below ~500ms some browsers hand back a technically-valid but
      // near-empty container (a header with no real audio data) -- Meta's
      // media processor rejects that as corrupt rather than "too short",
      // which read as a mysterious, hard-to-diagnose failure. Rejecting it
      // here instead gives an honest reason.
      const tooShort = seconds.value < 1
      mediaRecorder.onstop = () => {
        const blob = new Blob(chunks, { type: mimeType })
        cleanup()
        resolve(blob.size > 0 && !tooShort ? { blob, mimeType } : null)
      }
      mediaRecorder.stop()
    })
  }

  function cancel() {
    if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop()
    cleanup()
  }

  return { recording, seconds, levels, start, stop, cancel }
}

export function extensionForAudioMimeType(mimeType: string): string {
  if (mimeType.includes('mp4')) return 'm4a'
  if (mimeType.includes('ogg')) return 'ogg'
  return 'webm'
}
