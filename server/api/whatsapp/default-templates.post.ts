import { serverSupabaseServiceRole } from '#supabase/server'
import { requirePermission } from '~/server/utils/requirePermission'
import { sendDefaultTemplates, type DefaultTemplateRequest } from '~/server/utils/whatsappDefaultTemplates'

// Sends QuiroFlow's own templates (utils/whatsappDefaultTemplates.ts) to Meta:
// one from its draft in Settings › WhatsApp › Plantillas, or all the ticked
// ones at once after connecting. Body: { templates: [{ key, bodies: { es, en } }] },
// each body with its {{n}} as the default's slots.
//
// Same permission as creating a template by hand (templates.post.ts).
export default defineEventHandler(async (event) => {
  const { teamMember } = await requirePermission(event, 'communication_config')
  const body = await readBody<{ templates?: DefaultTemplateRequest[] }>(event)
  const requests = Array.isArray(body?.templates) ? body.templates.slice(0, 20) : []
  if (!requests.length)
    throw createError({
      statusCode: 400,
      statusMessage: 'No templates to send.',
    })

  const results = await sendDefaultTemplates(serverSupabaseServiceRole(event), teamMember.account_id, requests, getRequestURL(event).origin)
  return { results }
})
