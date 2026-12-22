// Sala abierta: the patient books a time at the clinic, not with a person,
// and whoever is on duty sees them (canvas WKR1feYffPRc38wdWyRzSv). The
// location has the switch and each appointment type says whether it goes on
// duty; the visit has no practitioner until somebody sees it.
import type { StaffAccount } from '../../support/commands'
import { seedVisit } from '../../support/calendar'

const ALL_DAY = [['00:00', '23:59']]
const EVERY_DAY = { mon: ALL_DAY, tue: ALL_DAY, wed: ALL_DAY, thu: ALL_DAY, fri: ALL_DAY, sat: ALL_DAY, sun: ALL_DAY }

// Checked in ten minutes ago: in the clinic now, whatever hour the suite runs.
function tenMinutesAgo(): string {
  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)
  return new Date(Math.max(startOfToday.getTime(), Date.now() - 10 * 60000)).toISOString()
}

function openHours(account: StaffAccount) {
  cy.task('db:updateRows', { table: 'clinics', values: { business_hours: EVERY_DAY }, match: { id: account.clinicId } })
  cy.task('db:updateRows', { table: 'team_members', values: { is_practitioner: true, business_hours: EVERY_DAY }, match: { id: account.teamMemberId } })
}

describe('Sala abierta', () => {
  it('is switched on per location, choosing which types go on duty', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 15 }).then((adjustment) => {
        cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Primera visita', durationMinutes: 45 }).then((first) => {
          cy.login(account.email, account.password)
          cy.visit(`/settings/clinics/${account.clinicId}#horario`)
          cy.get('[data-cy=clinic-open-room]', { timeout: 20000 }).click()
          // Nothing is on duty yet, so it asks; the repeat visit comes ticked.
          cy.contains('label', 'Ajuste').find('[data-cy=open-room-type]').should('be.checked')
          cy.contains('label', 'Primera visita').find('[data-cy=open-room-type]').should('not.be.checked')
          cy.contains('button', 'Switch on open room').click()
          cy.get('[data-cy=clinic-open-room-types]').should('be.visible')

          cy.task<{ open_room: boolean }[]>('db:selectRows', { table: 'clinics', columns: 'open_room', match: { id: account.clinicId } }).then((rows) => {
            expect(rows[0]!.open_room).to.eq(true)
          })
          cy.task<{ id: string; on_duty: boolean }[]>('db:selectRows', { table: 'appointment_types', columns: 'id, on_duty', match: { account_id: account.accountId } }).then((rows) => {
            expect(rows.find((r) => r.id === adjustment.id)!.on_duty).to.eq(true)
            expect(rows.find((r) => r.id === first.id)!.on_duty).to.eq(false)
          })
        })
      })
    })
  })

  it('asks who saw the patient before charging, and books the next one on duty', () => {
    cy.seedStaffAccount().then((account) => {
      openHours(account)
      cy.task('db:updateRows', { table: 'clinics', values: { open_room: true }, match: { id: account.clinicId } })
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 15, defaultPriceCents: 4000 }).then((type) => {
        cy.task('db:updateRows', { table: 'appointment_types', values: { on_duty: true, places_per_slot: 3 }, match: { id: type.id } })
        const startsAt = tenMinutesAgo()
        seedVisit(account, null, 'Sala', 'Abierta', 10, 0, { appointmentTypeId: type.id, startsAt, checkedIn: true, checkedInAt: startsAt, practitionerId: null }).then(({ patientId, appointmentId }) => {
          cy.login(account.email, account.password)
          cy.visit('/calendar', {
            onBeforeLoad: (win) => {
              win.localStorage.setItem('quiroflow-calendar-view-mode', 'day')
              win.localStorage.setItem('quiroflow-calendar-click-opens-panel', '0')
            },
          })
          // In the «On duty» column, with free places beside it.
          cy.get('[data-cy=duty-free]', { timeout: 20000 }).should('have.length.greaterThan', 0)
          cy.contains('[data-cy=duty-row]', 'Sala Abierta').click()

          cy.get('[data-cy=checkout-dialog]').within(() => {
            cy.get('[data-cy=checkout-money]', { timeout: 15000 }).should('have.attr', 'aria-checked', 'true')
            cy.get('[data-cy=checkout-dialog-primary]').should('contain', 'Process').click()
            cy.get('[data-cy=attended-by-asking]').should('be.visible')
          })
          cy.task<unknown[]>('db:selectRows', { table: 'payments', columns: 'id', match: { patient_id: patientId } }).should('have.length', 0)

          cy.get('[data-cy=checkout-dialog]').within(() => {
            cy.get('[data-cy=attended-by-attend]').click()
            cy.get('[data-cy=attended-by-pressed]', { timeout: 15000 }).should('be.visible')
            cy.get('[data-cy=attended-by-select]').should('have.value', account.teamMemberId)
            cy.get('[data-cy=checkout-money]', { timeout: 15000 }).should('have.attr', 'aria-checked', 'true')
            cy.get('[data-cy=checkout-slot][data-state=free], [data-cy=checkout-slot][data-state=plan]', { timeout: 15000 }).first().click()
            cy.get('[data-cy=checkout-dialog-primary]').click()
          })
          cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')

          cy.task<{ id: string; status: string; practitioner_id: string | null }[]>('db:selectRows', { table: 'appointments', columns: 'id, status, practitioner_id', match: { patient_id: patientId } }).then((visits) => {
            expect(visits).to.have.length(2)
            const seen = visits.find((v) => v.id === appointmentId)!
            expect(seen.status).to.eq('completed')
            expect(seen.practitioner_id, 'whoever pressed «See patient»').to.eq(account.teamMemberId)
            expect(visits.find((v) => v.id !== appointmentId)!.practitioner_id, 'the next one is on duty').to.eq(null)
          })
        })
      })
    })
  })
})
