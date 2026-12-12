import { protectedResourceMetadata } from '~/server/utils/clinicMcpAuth'

// RFC 9728, at the path the MCP authorization spec derives from the resource
// URL (/api/mcp): where an MCP client learns which authorization server
// issues tokens for the clinic MCP server.
export default defineEventHandler((event) => {
  setHeader(event, 'Access-Control-Allow-Origin', '*')
  setHeader(event, 'Cache-Control', 'public, max-age=3600')
  return protectedResourceMetadata(event)
})
