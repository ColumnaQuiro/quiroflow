import { sendDelegationFile } from '~/server/utils/delegationFile'

// The signed representation document (or, with ?part=id, the DNI copy that
// goes with it), for QuiroFlow to check before confirming a colaboración
// social delegation.
export default defineEventHandler(async (event) => {
  const { admin } = await requireVerifactuPlatformOwner(event)
  return await sendDelegationFile(event, admin, getRouterParam(event, 'accountId')!)
})
