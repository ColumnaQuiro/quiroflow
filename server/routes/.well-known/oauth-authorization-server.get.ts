// The authorization server's metadata (RFC 8414), passed through from
// Supabase Auth, for MCP clients written to the March 2025 spec: those
// assume the MCP server's own origin is the authorization server and look
// here, never reading the protected-resource document that points at
// Supabase. Everything in it -- issuer, endpoints -- stays Supabase's.
let cached: { at: number; body: unknown } | null = null

export default defineEventHandler(async (event) => {
  setHeader(event, 'Access-Control-Allow-Origin', '*')
  setHeader(event, 'Cache-Control', 'public, max-age=3600')
  if (!cached || Date.now() - cached.at > 3600_000) {
    const supabaseUrl = useRuntimeConfig().public.supabase.url as string
    cached = { at: Date.now(), body: await $fetch(`${supabaseUrl}/auth/v1/.well-known/oauth-authorization-server`) }
  }
  return cached.body
})
