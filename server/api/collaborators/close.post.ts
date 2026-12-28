import type { Json } from '~/types/database.types'
import { clinicDateOf } from '~/utils/clinicClock'

// Closes a month: its figures are worked out here, once, and kept. From then
// on its payments cannot change (payments_month_closed) and every screen that
// shows it reads this copy.
export default defineEventHandler(async (event) => {
  const { admin, teamMember, accountId } = await requireCollabAccess(event, { ownerOnly: true })
  const month = monthParam((await readBody(event))?.month)
  const tz = await collabTimeZone(admin, accountId)
  // The current month may close on its last day; a later one has nothing in it.
  if (month > clinicDateOf(new Date(), tz).slice(0, 7)) throw createError({ statusCode: 400, statusMessage: 'That month has not started' })
  const { data, closedAt } = await loadCollabMonth(admin, accountId, month, tz)
  if (closedAt) throw createError({ statusCode: 409, statusMessage: 'Already closed' })
  const { error } = await admin.from('month_closings').insert({ account_id: accountId, month: `${month}-01`, closed_by: teamMember.id, snapshot: data as unknown as Json })
  if (error) throw createError({ statusCode: error.code === '23505' ? 409 : 500, statusMessage: error.code === '23505' ? 'Already closed' : error.message })
  return { ok: true }
})
