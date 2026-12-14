// Rows mode on a clinic with 15-minute slots: every row sits between its own
// slot's line and the next. The hour used to grow as a whole while its slot
// lines stayed at its quarters, so seven visits at 17:00 and six at 17:30 put
// four of the 17:00 rows under the 17:30 line, and nobody could count them
// (reported by a clinic on 4 Dec 2026). Each slot band now grows to hold its
// own rows. A row STARTS inside its own slot; the last row of a slot then runs
// down to where the visit ends, as it does in columns, so a 30-minute visit at
// 10:00 crosses the empty 10:15 slot and stops at 10:30.
import { todayAt } from '../../support/calendar'

const AT_TEN = ['Ana Ruiz', 'Bruno Vidal', 'Clara Soler', 'Diego Mora', 'Elena Paz']
const AT_HALF = ['Félix Gil', 'Gloria Sanz', 'Hugo León']
const AT_ELEVEN = ['Irene Mas', 'Julio Rey']

describe('Rows mode, by slot', () => {
  it('keeps each start time between its own slot line and the next', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:updateRows', { table: 'clinics', values: { slot_duration_minutes: 15 }, match: { id: account.clinicId } })
      cy.task<{ id: string }>('db:createRoom', { accountId: account.accountId, clinicId: account.clinicId, name: 'Sala abierta' }).then((room) => {
        const seed = (names: string[], h: number, m: number) => {
          for (const name of names) {
            const [first, last] = name.split(' ')
            cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: first, lastName: last }).then((patient) =>
              cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, roomId: room.id, startsAt: todayAt(h, m), durationMinutes: 30 }),
            )
          }
        }
        seed(AT_TEN, 10, 0)
        seed(AT_HALF, 10, 30)
        seed(AT_ELEVEN, 11, 0)
      })

      cy.login(account.email, account.password)
      cy.visit('/calendar', {
        onBeforeLoad: (win) => {
          win.localStorage.setItem('quiroflow-calendar-view-mode', 'day')
          win.localStorage.setItem('quiroflow-calendar-stack-mode', 'rows')
        },
      })
      cy.get('[data-cy=appt-block]', { timeout: 20000 }).should('have.length', AT_TEN.length + AT_HALF.length + AT_ELEVEN.length)

      cy.get('[data-cal-col]').then(($cols) => {
          const col = $cols.filter((_, el) => !!el.querySelector('[data-cy=appt-block]'))[0]!
          const line = (label: string) => {
            const el = col.querySelector(`[data-slot="${label}"]`)
            expect(el, `${label} line`).to.exist
            return el!.getBoundingClientRect().top
          }
          // A one-row block says its time before the name; the tall last row
          // of a slot says it on the line under the name.
          const rowsAt = (time: string) =>
            [...col.querySelectorAll('[data-cy=appt-block]')]
              .filter((el) => el.querySelector('[data-cy=appt-block-lead-time], [data-cy=appt-block-time]')?.textContent?.trim() === time)
              .map((el) => el.getBoundingClientRect())
              .sort((a, b) => a.top - b.top)
          const within = (time: string, count: number, from: string, to: string, end: string) => {
            const rows = rowsAt(time)
            expect(rows, `rows at ${time}`).to.have.length(count)
            for (const [i, r] of rows.entries()) {
              expect(r.top, `${time} row ${i} top`).to.be.at.least(line(from) - 0.5)
              expect(r.top, `${time} row ${i} top`).to.be.lessThan(line(to))
              expect(r.bottom, `${time} row ${i} bottom`).to.be.at.most(line(end) + 0.5)
            }
            // The last one is not cut at its slot's line: it runs to its end.
            expect(rows[rows.length - 1].bottom, `${time} last row bottom`).to.be.greaterThan(line(to) + 0.5)
          }
          within('10:00', AT_TEN.length, '10:00', '10:15', '10:30')
          within('10:30', AT_HALF.length, '10:30', '10:45', '11:00')
          within('11:00', AT_ELEVEN.length, '11:00', '11:15', '11:30')
          // An empty slot keeps its share of the hour, no more.
          expect(line('10:30') - line('10:15')).to.be.lessThan(line('10:15') - line('10:00'))
        })
    })
  })
})
