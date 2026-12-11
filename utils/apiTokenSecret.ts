// A new API token, made in the browser: the raw value is shown to the person
// once and only its SHA-256 digest is stored (server/utils/apiTokens.ts
// re-derives the same digest to check a bearer token). Shared by "New token"
// and "Rotate" so the two can never make tokens differently.
export async function newApiTokenSecret() {
  const toHex = (bytes: Uint8Array) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('')
  const raw = `qf_live_${toHex(crypto.getRandomValues(new Uint8Array(24)))}`
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))
  return { raw, hash: toHex(new Uint8Array(digest)), prefix: raw.slice(0, 16) }
}
