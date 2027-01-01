// Signed addresses for the small pictures of a clinic's own exercise videos
// and photos, asked for in one request however many rows want one at once
// (components/exercises/Thumb.vue), and kept while they are good.
import { useExerciseMedia } from './useExerciseMedia'

const KEEP_MS = 50 * 60 * 1000 // signed for an hour
const signed = reactive<Record<string, { url: string | null; at: number }>>({})
let queue = new Set<string>()
let scheduled = false

export function useExerciseThumbs() {
  const media = useExerciseMedia()

  function want(path: string) {
    const known = signed[path]
    if (known && Date.now() - known.at < KEEP_MS) return
    queue.add(path)
    if (scheduled || import.meta.server) return
    scheduled = true
    nextTick(async () => {
      scheduled = false
      const paths = [...queue]
      queue = new Set()
      const urls = await media.signedUrls(paths)
      for (const p of paths) signed[p] = { url: urls[p] ?? null, at: Date.now() }
    })
  }

  return { want, url: (path: string): string | null => signed[path]?.url ?? null }
}
