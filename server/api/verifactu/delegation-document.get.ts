import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { sendDelegationFile } from '~/server/utils/delegationFile'

// The clinic's own signed document (or, with ?part=id, the DNI copy), as it
// was uploaded: Settings > VeriFactu › Documento de representación › Ver.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireOwner(event)
  return await sendDelegationFile(event, serverSupabaseServiceRole<Database>(event), teamMember.account_id)
})
