import type { StaffAccount } from '../../support/commands'

// «Todas las clínicas» in the calendar's Clínica menu: the day view with one
// group of columns per clinic, and a visit booked in a column belonging to
// that column's clinic -- not to the clinic chosen in the sidebar.
//
// The menu exists only for an account with two or more clinics; a clinic of
// one sees the toolbar it always had.

const ALL_DAY = [['00:00', '23:59']]
const EVERY_DAY = { mon: ALL_DAY, tue: ALL_DAY, wed: ALL_DAY, thu: ALL_DAY, fri: ALL_DAY, sat: ALL_DAY, sun: ALL_DAY }

// Open every day, so the spec does not depend on which weekday CI runs it.
function openEveryDay(account: StaffAccount, clinicIds: string[]) {
  for (const id of clinicIds) cy.task('db:updateRows', { table: 'clinics', values: { business_hours: EVERY_DAY }, match: { id } })
  cy.task('db:updateRows', { table: 'team_members', values: { is_practitioner: true, business_hours: EVERY_DAY }, match: { id: account.teamMemberId } })
}

function openDay(account: StaffAccount) {
  cy.login(account.email, account.password)
  cy.visit('/calendar')
  cy.calendarView('day')
  cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')
}

describe('Calendar: all clinics in the day view', () => {
  it('groups the day by clinic, and books into the clinic of the column clicked', () => {
    cy.seedStaffAccount({ clinicName: 'Sede Centro' }).then((account) => {
      cy.task<{ id: string }>('db:addClinic', { accountId: account.accountId, name: 'Sede Norte' }).then((north) => {
        cy.task('db:linkTeamMemberToClinic', { teamMemberId: account.teamMemberId, clinicId: north.id })
        cy.task<{ id: string }>('db:createRoom', { accountId: account.accountId, clinicId: north.id, name: 'Sala Norte' }).then((room) => {
          openEveryDay(account, [account.clinicId, north.id])
          cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Ofelia', lastName: 'Nortezuela' })

          openDay(account)

          // One clinic on screen until «Todas» is picked.
          cy.get('[data-cy=clinic-group-head]').should('not.exist')
          cy.get('[data-cy=calendar-clinic]').should('be.visible').click()
          cy.get('[data-cy=calendar-clinic-menu]').within(() => {
            cy.get('[data-cy=calendar-clinic-option]').should('have.length', 2)
            cy.get('[data-cy=calendar-clinic-all]').click()
          })

          cy.get('[data-cy=grid-scroller]').should('have.attr', 'data-all-clinics', 'true')
          cy.get('[data-cy=clinic-group-head]').should('have.length', 2)
          cy.get(`[data-cy=clinic-group-head][data-clinic-id="${account.clinicId}"]`).should('contain.text', 'Sede Centro')
          cy.get(`[data-cy=clinic-group-head][data-clinic-id="${north.id}"]`).should('contain.text', 'Sede Norte')
          cy.get(`[data-cy=day-column-head][data-clinic-id="${north.id}"]`).should('contain.text', 'Sala Norte')
          cy.get(`[data-cal-col][data-clinic-id="${account.clinicId}"]`).should('have.length.at.least', 1)

          // A free slot in Sede Norte's room books there, though the sidebar
          // still says Sede Centro.
          cy.get(`[data-cal-col][data-clinic-id="${north.id}"]`).first().click('center', { scrollBehavior: 'center' })
          cy.get('[data-cy=create-when]').should('contain.text', 'Sala Norte')
          cy.get('[data-cy=create-sheet]').within(() => {
            cy.get('input[data-time-field]').clear().type('10:00')
            cy.get('[data-cy=create-patient-search]').type('Nortezuela')
            cy.contains('[data-cy=create-patient-result]', 'Ofelia Nortezuela').click()
            cy.get('[data-cy=create-submit]').should('not.be.disabled').click()
          })
          cy.get('[data-cy=create-sheet]').should('not.exist')

          cy.get(`[data-cal-col][data-clinic-id="${north.id}"]`).contains('[data-cy=appt-block]', 'Ofelia').should('exist')
          cy.task<{ id: string }[]>('db:selectRows', { table: 'patients', columns: 'id', match: { account_id: account.accountId, last_name: 'Nortezuela' } }).then(([patient]) => {
            cy.task<{ clinic_id: string; room_id: string | null }[]>('db:selectRows', {
              table: 'appointments',
              columns: 'clinic_id, room_id',
              match: { patient_id: patient.id },
            }).then((rows) => {
              expect(rows, 'one visit booked').to.have.length(1)
              expect(rows[0].clinic_id, 'booked at Sede Norte').to.eq(north.id)
              expect(rows[0].room_id, 'in Sala Norte').to.eq(room.id)
            })
          })

          // «Solo esta» goes back to one clinic: that one.
          cy.get(`[data-cy=clinic-group-head][data-clinic-id="${north.id}"] [data-cy=clinic-only-this]`).click()
          cy.get('[data-cy=clinic-group-head]').should('not.exist')
          cy.get('[data-cy=grid-scroller]').should('not.have.attr', 'data-all-clinics', 'true')
          cy.contains('[data-cy=appt-block]', 'Ofelia').should('exist')
          cy.get('[data-cy=calendar-clinic]').should('contain.text', 'Sede Norte')
        })
      })
    })
  })

  it('shows no Clínica menu to a clinic of one', () => {
    cy.seedStaffAccount().then((account) => {
      openDay(account)
      cy.get('[data-cy=day-column-head]').should('exist')
      cy.get('[data-cy=calendar-clinic]').should('not.exist')
      cy.get('[data-cy=clinic-group-head]').should('not.exist')
    })
  })
})
