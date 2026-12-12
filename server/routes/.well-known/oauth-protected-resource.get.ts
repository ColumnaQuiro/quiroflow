import { protectedResourceMetadata } from '~/server/utils/clinicMcpAuth'

// RFC 9728 at the origin's root, for MCP clients that look there instead of
// at the resource's own path (.well-known/oauth-protected-resource/api/mcp).
export default defineEventHandler((event) => {
  setHeader(event, 'Access-Control-Allow-Origin', '*')
  setHeader(event, 'Cache-Control', 'public, max-age=3600')
  return protectedResourceMetadata(event)
})
