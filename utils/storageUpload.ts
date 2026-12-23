import type { SupabaseClient } from '@supabase/supabase-js'

// The same request as supabase.storage.from(bucket).upload(path, file), sent
// with XMLHttpRequest: fetch cannot say how much of a body has gone, and a
// 50 MB exercise video over clinic wifi is a minute of "Uploading…" with
// nothing to show whether it is moving.
export async function uploadWithProgress(
  supabase: Pick<SupabaseClient, 'auth'>,
  api: { url: string; key: string },
  target: { bucket: string; path: string; file: File },
  onProgress: (sentBytes: number) => void,
): Promise<{ error: { message: string } | null }> {
  const { data } = await supabase.auth.getSession()
  const body = new FormData()
  body.append('cacheControl', '3600')
  body.append('', target.file)
  const path = target.path.split('/').map(encodeURIComponent).join('/')
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${api.url}/storage/v1/object/${target.bucket}/${path}`)
    xhr.setRequestHeader('apikey', api.key)
    xhr.setRequestHeader('authorization', `Bearer ${data.session?.access_token ?? api.key}`)
    xhr.setRequestHeader('x-upsert', 'false')
    xhr.upload.onprogress = (e) => onProgress(Math.min(e.loaded, target.file.size))
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve({ error: null })
      let message = `HTTP ${xhr.status}`
      try {
        message = JSON.parse(xhr.responseText).message || message
      } catch {
        // Not JSON (a proxy's own error page): the status says enough.
      }
      resolve({ error: { message } })
    }
    xhr.onerror = () => resolve({ error: { message: 'Network error' } })
    xhr.send(body)
  })
}

/** Whole percent of everything being uploaded; 100 only once it is all sent. */
export function uploadPercent(sent: number, total: number): number {
  if (total <= 0) return 0
  return Math.max(0, Math.min(100, Math.floor((sent / total) * 100)))
}
