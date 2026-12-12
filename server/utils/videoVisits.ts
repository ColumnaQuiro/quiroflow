import { ensureVideoRoom } from './dailyVideo'

// One online visit as both ends of the call see it: the professional from
// /videoconsulta/<appointment id>, the patient from /v/<join_code>.
// Read with the service role -- the callers check who is asking first.

export const VIDEO_ROOM_GRACE_MINUTES = 60

export type VideoVisitState =
  | 'cancelled' // the visit was cancelled or deleted
  | 'not_online' // its type was changed back to a visit at the clinic
  | 'too_early' // the waiting room is not open yet
  | 'waiting' // open: the professional has not started the call
  | 'live' // the professional is in the call: the patient may enter
  | 'ended' // ended from QuiroFlow, or long past its end

export interface VideoVisit {
  appointmentId: string
  accountId: string
  patientId: string | null
  joinCode: string
  roomName: string | null
  startedAt: string | null
  patientJoinedAt: string | null
  endedAt: string | null
  startsAt: string
  endsAt: string
  status: string
  deleted: boolean
  online: boolean
  opensMinutesBefore: number
  typeName: string | null
  practitionerName: string | null
  clinicName: string | null
  clinicTimezone: string | null
  patientFirstName: string | null
  patientLastName: string | null
}

const SELECT = `appointment_id, account_id, join_code, room_name, started_at, patient_joined_at, ended_at,
  appointments!inner(patient_id, starts_at, ends_at, status, deleted_at, practitioner_name,
    appointment_types(name, visit_mode, video_opens_minutes_before),
    team_members(full_name), clinics(name, timezone), patients(first_name, last_name))`

function shape(row: any): VideoVisit {
  const a = row.appointments
  return {
    appointmentId: row.appointment_id,
    accountId: row.account_id,
    patientId: a.patient_id ?? null,
    joinCode: row.join_code,
    roomName: row.room_name ?? null,
    startedAt: row.started_at ?? null,
    patientJoinedAt: row.patient_joined_at ?? null,
    endedAt: row.ended_at ?? null,
    startsAt: a.starts_at,
    endsAt: a.ends_at,
    status: a.status,
    deleted: Boolean(a.deleted_at),
    online: a.appointment_types?.visit_mode === 'online',
    opensMinutesBefore: Number(a.appointment_types?.video_opens_minutes_before ?? 10),
    typeName: a.appointment_types?.name ?? null,
    practitionerName: a.team_members?.full_name ?? a.practitioner_name ?? null,
    clinicName: a.clinics?.name ?? null,
    clinicTimezone: a.clinics?.timezone ?? null,
    patientFirstName: a.patients?.first_name ?? null,
    patientLastName: a.patients?.last_name ?? null,
  }
}

export async function videoVisitByCode(service: any, code: string): Promise<VideoVisit | null> {
  if (!/^[a-z0-9]{12,32}$/.test(code)) return null
  const { data } = await service.from('video_visits').select(SELECT).eq('join_code', code).maybeSingle()
  return data ? shape(data) : null
}

export async function videoVisitByAppointment(service: any, appointmentId: string): Promise<VideoVisit | null> {
  const { data } = await service.from('video_visits').select(SELECT).eq('appointment_id', appointmentId).maybeSingle()
  return data ? shape(data) : null
}

/** When the call stops letting anybody in: an hour after the visit's end. */
export function videoRoomExpiry(v: Pick<VideoVisit, 'endsAt'>, now = new Date()): Date {
  const afterEnd = new Date(new Date(v.endsAt).getTime() + VIDEO_ROOM_GRACE_MINUTES * 60_000)
  // A call started late still gets an hour.
  const fromNow = new Date(now.getTime() + VIDEO_ROOM_GRACE_MINUTES * 60_000)
  return afterEnd > fromNow ? afterEnd : fromNow
}

export function videoVisitState(v: VideoVisit, now = new Date()): VideoVisitState {
  if (v.deleted || v.status === 'cancelled' || v.status === 'no_show') return 'cancelled'
  if (!v.online) return 'not_online'
  if (v.endedAt) return 'ended'
  const t = now.getTime()
  // Once started, the call lasts as long as its room does.
  if (v.startedAt) return t > videoRoomExpiry(v, new Date(v.startedAt)).getTime() ? 'ended' : 'live'
  if (t > new Date(v.endsAt).getTime() + VIDEO_ROOM_GRACE_MINUTES * 60_000) return 'ended'
  if (t < new Date(v.startsAt).getTime() - v.opensMinutesBefore * 60_000) return 'too_early'
  return 'waiting'
}

/** The Daily room for this visit, made the first time it is needed. */
export async function videoRoomFor(service: any, v: VideoVisit): Promise<{ name: string; url: string; exp: Date }> {
  const name = v.roomName ?? `qf-${v.joinCode}`
  const exp = videoRoomExpiry(v)
  const room = await ensureVideoRoom(name, exp)
  if (!v.roomName) {
    await service.from('video_visits').update({ room_name: room.name }).eq('appointment_id', v.appointmentId)
  }
  return { name: room.name, url: room.url, exp }
}

/** The patient's link. */
export function videoJoinUrl(origin: string, joinCode: string): string {
  return `${origin.replace(/\/$/, '')}/v/${joinCode}`
}
