import { addMonthsToDate } from '~/utils/clinicClock'

// Undoes a closing. Only the latest one: the month after opens with the bono
// balance this one ended on, so reopening under it would change a closed month.
export default defineEventHandler(async (event) => {
  const { admin, accountId } = await requireCollabAccess(event, { ownerOnly: true })
  const first = `${monthParam((await readBody(event))?.month)}-01`
  const { data: next, error: nextError } = await admin.from('month_closings').select('id').eq('account_id', accountId).eq('month', addMonthsToDate(first, 1)).maybeSingle()
  if (nextError) throw createError({ statusCode: 500, statusMessage: nextError.message })
  if (next) throw createError({ statusCode: 409, statusMessage: 'Reopen the month after it first' })
  const { error } = await admin.from('month_closings').delete().eq('account_id', accountId).eq('month', first)
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })
  return { ok: true }
})
