import { requireLeads } from '~/server/utils/requireGrowth'
import { readLeadThread } from '~/utils/leadThread'
import { accountCurrency } from '~/server/utils/accountMoney'

// One lead's conversation: the messages, and the context a person needs
// beside them to answer well. The Inbox reads it from the browser now
// (useGrowthLeadThread); this keeps the same answer, behind the Growth check,
// for anything that still asks the server.
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')
  if (!id) throw createError({ statusCode: 400, statusMessage: 'Missing lead id' })

  const { supabase, teamMember } = await requireLeads(event)
  const thread = await readLeadThread(supabase, id, teamMember.account_id, await accountCurrency(supabase, teamMember.account_id))
  if (!thread) throw createError({ statusCode: 404, statusMessage: 'Lead not found' })
  return thread
})
