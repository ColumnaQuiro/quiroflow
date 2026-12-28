import { weekdayKeyOf } from '../../../utils/bookingSlots'
import { clinicDateOf, wallClockToUtc } from '../../../utils/clinicClock'

// Blocking ONE room takes that room away, not the clinic
// (20261228213000_a_blocked_room_is_not_a_closed_clinic.sql).
//
// A room's block names no practitioner, and every way of booking read "no
// practitioner" as "the clinic is closed": one room out of use for a repair
// closed online booking, the patient app, the API and the waitlist.
//
// Each way is asked the same three things: another room is free, the blocked
// one was the only room, and the whole clinic is closed.
const MADRID = 'Europe/Madrid'
const PASSWORD = 'valencia2026'
const CLOSED = 'not available for booking'

type Rpc = { data: any; error: string | null }
type Rooms = { a: string; b: string | null }
interface Clinic {
  account: any
  type: { id: string }
  rooms: Rooms
  day: string
}

/** A Tuesday at least two days ahead. */
function tuesday(): string {
  for (let n = 2; n < 10; n++) {
    const date = clinicDateOf(new Date(Date.now() + n * 86400000), MADRID)
    if (weekdayKeyOf(date) === 'tue') return date
  }
  throw new Error('no Tuesday ahead')
}
const at = (date: string, hhmm: string) => new Date(wallClockToUtc(date, hhmm, MADRID)).toISOString()

describe('Blocking one room closes that room, not the clinic', () => {
  /** Monday to Friday 08:00-19:00, a 30-minute type, and "Sala A" with or without "Sala B". */
  function setUp(roomNames: ['Sala A'] | ['Sala A', 'Sala B'], run: (clinic: Clinic) => void) {
    cy.seedStaffAccount({ comped: true }).then((account: any) => {
      cy.task('db:enableOnlineBooking', { clinicId: account.clinicId })
      cy.task('db:deleteRooms', { clinicId: account.clinicId })
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Consulta', durationMinutes: 30, onlineBookingEnabled: true }).then((type) => {
        cy.task<{ id: string }[]>('db:insertRows', { table: 'calendar_resources', rows: roomNames.map((name) => ({ account_id: account.accountId, clinic_id: account.clinicId, name })) }).then((rows) => {
          run({ account, type, rooms: { a: rows[0]!.id, b: rows[1]?.id ?? null }, day: tuesday() })
        })
      })
    })
  }
  const block = ({ account, day }: Clinic, roomId: string | null, from = '10:00', to = '11:00') =>
    cy.task('db:createAvailabilityBlock', { accountId: account.accountId, clinicId: account.clinicId, roomId, startsAt: at(day, from), endsAt: at(day, to) })
  const visitAt = (id: string) => cy.task<any[]>('db:selectRows', { table: 'appointments', columns: 'room_id, starts_at', match: { id } }).then((rows) => rows[0])

  // The three cases, as every test below takes them.
  const CASES: { name: string; rooms: ['Sala A'] | ['Sala A', 'Sala B']; blocks: 'room' | 'clinic'; open: boolean }[] = [
    { name: 'stays open while another room is free', rooms: ['Sala A', 'Sala B'], blocks: 'room', open: true },
    { name: 'closes when the blocked room is the only one', rooms: ['Sala A'], blocks: 'room', open: false },
    { name: 'closes for a block on the whole clinic', rooms: ['Sala A', 'Sala B'], blocks: 'clinic', open: false },
  ]

  for (const c of CASES) {
    const each = (run: (clinic: Clinic) => void) =>
      setUp(c.rooms, (clinic) => {
        block(clinic, c.blocks === 'room' ? clinic.rooms.a : null)
        run(clinic)
      })

    it(`online booking ${c.name}`, () => {
      each(({ account, type, day }) => {
        // What the page and the patient app grey out.
        cy.task<Rpc>('db:callRpcAsAnon', { fn: 'get_booking_blocked_times', args: { p_clinic_id: account.clinicId, p_from: at(day, '00:00'), p_to: at(day, '23:59') } }).then((r) => {
          expect(r.error).to.eq(null)
          expect(r.data.map((b: any) => [new Date(b.starts_at).toISOString(), new Date(b.ends_at).toISOString(), b.practitioner_id])).to.deep.eq(c.open ? [] : [[at(day, '10:00'), at(day, '11:00'), null]])
        })
        const book = (hhmm: string) =>
          cy.task<Rpc>('db:callPublicBookingAsAnon', {
            p_account_slug: account.accountSlug,
            p_clinic_id: account.clinicId,
            p_team_member_id: account.teamMemberId,
            p_appointment_type_id: type.id,
            p_starts_at: at(day, hhmm),
            p_first_name: 'Reserva',
            p_last_name: 'Online',
            p_email: `sala-${Date.now()}-${Math.floor(Math.random() * 100000)}@example.test`,
            p_phone: '600111222',
            p_country_code: 'ES',
            p_note: '',
          })
        book('10:00').then((r) => (c.open ? expect(r.error).to.eq(null) : expect(r.error).to.contain(CLOSED)))
        book('11:00').its('error').should('eq', null)
      })
    })

    it(`the patient app ${c.name}, booking and moving`, () => {
      each(({ account, type, day, rooms }) => {
        const email = `sala-app-${Date.now()}-${Math.floor(Math.random() * 100000)}@example.test`
        cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Elena', lastName: 'Prueba', email }).then((patient) => {
          cy.task('db:givePatientAppLogin', { accountId: account.accountId, patientId: patient.id, email, password: PASSWORD })
          cy.task('db:setPatientAppReschedule', { accountId: account.accountId, enabled: true, noticeHours: 0 })
          const as = (fn: string, args: Record<string, unknown>) => cy.task<Rpc>('db:callRpcAsPatient', { email, password: PASSWORD, fn, args })
          const book = (hhmm: string) => as('create_patient_booking', { p_clinic_id: account.clinicId, p_team_member_id: account.teamMemberId, p_appointment_type_id: type.id, p_starts_at: at(day, hhmm), p_note: '' })

          book('10:00').then((r) => {
            if (!c.open) return void expect(r.error).to.contain(CLOSED)
            expect(r.error).to.eq(null)
            // "Sala A" comes first by name, and is the blocked one.
            visitAt(r.data.appointment_id).its('room_id').should('eq', rooms.b)
          })
          book('12:00').then((r) => {
            expect(r.error).to.eq(null)
            visitAt(r.data.appointment_id).its('room_id').should('eq', rooms.a)
            as('reschedule_patient_appointment', { p_appointment_id: r.data.appointment_id, p_starts_at: at(day, '10:30') }).then((moved) => {
              if (!c.open) return void expect(moved.error).to.contain(CLOSED)
              expect(moved.error).to.eq(null)
              visitAt(r.data.appointment_id).its('room_id').should('eq', rooms.b)
            })
          })
        })
      })
    })

    it(`a waitlist offer ${c.name}, with the room it was freed in blocked`, () => {
      each(({ account, day, rooms }) => {
        const offered = (roomId: string | null, expiresAt: string) => ({ startsAt: at(day, '10:00'), endsAt: at(day, '10:30'), roomId, practitionerId: account.teamMemberId, expiresAt })
        const entry = (firstName: string, status: 'waiting' | 'offered', offer?: ReturnType<typeof offered>) =>
          cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName, lastName: 'Espera' }).then((patient) =>
            cy.task<{ id: string }>('db:createWaitlistEntry', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, status, ...(offer ? { offered: offer } : {}) }).then((e) => ({ id: e.id, patientId: patient.id })),
          )

        // Claimed by whoever holds the link.
        entry('Ana', 'offered', offered(rooms.a, new Date(Date.now() + 3600000).toISOString())).then((ana: any) => {
          cy.task<any[]>('db:selectRows', { table: 'waitlist_entries', columns: 'claim_token', match: { id: ana.id } }).then((rows) => {
            cy.request({ method: 'POST', url: `/api/waitlist/${rows[0].claim_token}`, failOnStatusCode: false }).its('status').should('eq', c.open ? 200 : 409)
          })
          cy.task<any[]>('db:selectRows', { table: 'appointments', columns: 'id, room_id', match: { patient_id: ana.patientId } }).then((visits) => {
            expect(visits.map((v) => v.room_id)).to.deep.eq(c.open ? [rooms.b] : [])
            for (const v of visits) cy.task('db:updateRows', { table: 'appointments', values: { status: 'cancelled' }, match: { id: v.id } })
          })
        })
        // Lapsed, and handed on to the next in line only if it can be had.
        entry('Bea', 'offered', offered(rooms.a, new Date(Date.now() - 3600000).toISOString())).then((bea: any) => {
          entry('Caro', 'waiting').then((caro: any) => {
            // Bea is the older of the two and would be offered it again.
            cy.task('db:updateRows', { table: 'waitlist_entries', values: { practitioner_id: account.teamMemberId, preferred_time_from: '16:00', preferred_time_to: '18:00' }, match: { id: bea.id } })
            cy.request({ method: 'POST', url: '/api/waitlist/expire-cron', headers: { 'x-cron-secret': Cypress.env('CRON_SECRET') } })
            cy.task<{ status: string }>('db:waitlistEntryById', { id: caro.id }).its('status').should('eq', c.open ? 'offered' : 'waiting')
          })
        })
      })
    })

    it(`the public API ${c.name}`, () => {
      each(({ account, type, day }) => {
        cy.task<{ token: string }>('db:createApiToken', { accountId: account.accountId, scopes: ['appointments:read'] }).then(({ token }) => {
          cy.request({ url: `/api/public/v1/availability?clinic_id=${account.clinicId}&appointment_type_id=${type.id}&from=${day}&to=${day}`, headers: { Authorization: `Bearer ${token}` } }).then((res) => {
            const starts = res.body.data.days.flatMap((d: any) => d.slots.map((s: any) => s.starts_at))
            expect(starts.includes(at(day, '10:00'))).to.eq(c.open)
            expect(starts.includes(at(day, '10:30'))).to.eq(c.open)
            expect(starts).to.include(at(day, '11:00'))
          })
        })
      })
    })

    it(`«Sala abierta» ${c.name}`, () => {
      each(({ account, type, day }) => {
        cy.task('db:updateRows', { table: 'clinics', values: { open_room: true }, match: { id: account.clinicId } })
        cy.task('db:updateRows', { table: 'appointment_types', values: { on_duty: true }, match: { id: type.id } })
        cy.task<Rpc>('db:callRpcAsAnon', { fn: 'get_open_room_times', args: { p_clinic_id: account.clinicId, p_appointment_type_id: type.id, p_from: at(day, '09:00'), p_to: at(day, '13:00') } }).then((r) => {
          expect(r.error).to.eq(null)
          const starts = r.data.map((s: any) => new Date(s.starts_at).toISOString())
          expect(starts.includes(at(day, '10:00'))).to.eq(c.open)
          expect(starts).to.include(at(day, '11:00'))
        })
      })
    })
  }

  it('closes only while every room is blocked at once', () => {
    setUp(['Sala A', 'Sala B'], (clinic) => {
      block(clinic, clinic.rooms.a, '10:00', '12:00')
      block(clinic, clinic.rooms.b, '11:00', '13:00')
      const { account, day } = clinic
      cy.task<Rpc>('db:callRpcAsAnon', { fn: 'get_booking_blocked_times', args: { p_clinic_id: account.clinicId, p_from: at(day, '00:00'), p_to: at(day, '23:59') } }).then((r) => {
        expect(r.data.map((b: any) => [new Date(b.starts_at).toISOString(), new Date(b.ends_at).toISOString()])).to.deep.eq([[at(day, '11:00'), at(day, '12:00')]])
      })
    })
  })

  it('through the API, refuses a blocked room by name and moves a visit out of one', () => {
    setUp(['Sala A', 'Sala B'], (clinic) => {
      const { account, type, day, rooms } = clinic
      block(clinic, rooms.a)
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Api', lastName: 'Sala' }).then((patient) => {
        cy.task<{ token: string }>('db:createApiToken', { accountId: account.accountId, scopes: ['appointments:read', 'appointments:write'] }).then(({ token }) => {
          const headers = { Authorization: `Bearer ${token}` }
          const post = (hhmm: string) =>
            cy.request({ method: 'POST', url: '/api/public/v1/appointments', headers, failOnStatusCode: false, body: { patient_id: patient.id, clinic_id: account.clinicId, practitioner_id: account.teamMemberId, appointment_type_id: type.id, room_id: rooms.a, starts_at: at(day, hhmm) } })
          post('10:00').then((res) => {
            expect(res.status).to.eq(409)
            expect(res.body.error.field).to.eq('room_id')
          })
          post('12:00').then((res) => {
            expect(res.status).to.eq(201)
            cy.request({ method: 'PATCH', url: `/api/public/v1/appointments/${res.body.data.id}`, headers, body: { starts_at: at(day, '10:00') } }).its('status').should('eq', 200)
            visitAt(res.body.data.id).its('room_id').should('eq', rooms.b)
          })
        })
      })
    })
  })
})
