import { createError } from 'h3'
import { e2eLoopbackAllowed } from '~/server/utils/httpOutbox'

/** A PracticeHub is always at https://<clinic>.practicehub.io (or .com, or a region under it). */
export function isPracticeHubAddress(baseUrl: string): boolean {
  try {
    const url = new URL(baseUrl)
    if (url.hostname === '127.0.0.1' && e2eLoopbackAllowed()) return true
    return url.protocol === 'https:' && !url.port && !url.username && !url.password && /\.practicehub\.(io|com)$/i.test(url.hostname)
  } catch {
    return false
  }
}

/**
 * Asked before every call to the saved address, not only when it is saved: the
 * column can be written without the route that checks it, and the server sends
 * the clinic's key wherever it points.
 */
export function assertPracticeHubAddress(baseUrl: string): void {
  if (isPracticeHubAddress(baseUrl)) return
  throw createError({ statusCode: 400, statusMessage: 'The PracticeHub address is the https:// address of your PracticeHub, e.g. https://your-clinic.practicehub.io' })
}
