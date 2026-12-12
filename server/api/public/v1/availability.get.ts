import { badRequest, defineApiHandler } from '~/server/utils/publicApi'
import { computeAvailability } from '~/server/utils/availabilitySlots'

// Free slots for booking. This is the endpoint an AI receptionist or a
// third-party booking widget calls before POST /appointments, and it applies
// the same rules the clinic's own booking page does:
//
//   * a practitioner's own weekly hours are authoritative and are NOT
//     narrowed by the clinic's (see utils/businessHours.ts for why -- a
//     stale clinic record used to silently clip real schedules);
//   * the clinic's hours are the fallback for a practitioner who has never
//     set their own;
//   * slots step by the appointment's own length, so what's offered here is
//     bookable as-is rather than needing the caller to round;
//   * only practitioners who work at the clinic asked about are offered;
//   * existing appointments and availability blocks remove slots -- the
//     practitioner's appointments and own blocks at every clinic of the
//     account, since they cannot be in two places at once; a block for a
//     whole clinic only at that clinic.
//
// Everything in and out is UTC ISO 8601. business_hours are wall-clock
// strings in the clinic's timezone, so they're converted using that timezone
// rather than the server's -- Netlify runs UTC, and treating "09:00" as
// 09:00Z would offer a Madrid clinic slots an hour or two off all year.
//
// The computation is server/utils/availabilitySlots.ts, shared with the
// clinic MCP server's find_free_slots.

export default defineApiHandler({ scope: 'appointments:read' }, async ({ event, supabase, accountId }) => {
  const query = getQuery(event)
  return await computeAvailability(supabase, accountId, {
    clinicId: requireUuidParam(query.clinic_id, 'clinic_id'),
    appointmentTypeId: requireUuidParam(query.appointment_type_id, 'appointment_type_id'),
    practitionerId: query.practitioner_id ? requireUuidParam(query.practitioner_id, 'practitioner_id') : undefined,
    from: requireDateParam(query.from, 'from'),
    to: requireDateParam(query.to, 'to'),
  })
})

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function requireUuidParam(value: unknown, field: string): string {
  const raw = typeof value === 'string' ? value : ''
  if (!UUID_RE.test(raw)) throw badRequest(`"${field}" is required and must be a UUID.`, field)
  return raw
}

function requireDateParam(value: unknown, field: string): string {
  const raw = typeof value === 'string' ? value : ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(raw))) {
    throw badRequest(`"${field}" is required and must be a date in YYYY-MM-DD form.`, field)
  }
  return raw
}
