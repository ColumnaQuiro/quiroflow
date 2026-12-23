import { uploadPercent, uploadWithProgress } from '../utils/storageUpload'

/** Uploads to a storage bucket with a percentage to show (UiUploadBtn). Null when nothing is going up. */
export function useStorageUpload() {
  const supabase = useSupabaseClient()
  const api = useRuntimeConfig().public.supabase as { url: string; key: string }
  const progress = ref<number | null>(null)
  let sentBefore = 0
  let total = 0

  /** Before the first file: the bar covers all of them. */
  function begin(files: File[]) {
    sentBefore = 0
    total = files.reduce((sum, f) => sum + f.size, 0)
    progress.value = 0
  }
  async function send(bucket: string, path: string, file: File) {
    const result = await uploadWithProgress(supabase, api, { bucket, path, file }, (sent) => (progress.value = uploadPercent(sentBefore + sent, total)))
    sentBefore += file.size
    progress.value = uploadPercent(sentBefore, total)
    return result
  }
  function end() {
    progress.value = null
  }
  return { progress, begin, send, end }
}
