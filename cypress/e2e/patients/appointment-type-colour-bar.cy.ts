// Each visit in the patient's Appointments tab carries its type's calendar
// colour as a bar down its left edge, so a long history can be scanned for
// its re-exams without reading every row. A visit that did not happen keeps
// the colour but as a dashed bar ("missed"); a visit with no type has none.
describe("The patient's Appointments tab", () => {
  it('marks each visit with its type colour, dashed when it did not happen', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        firstName: 'Color',
        lastName: 'Tipo',
      }).then((patient) => {
        cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste barra', color: '#14B8A6' }).then((ajuste) => {
          cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Reexamen barra', color: '#8b5cf6' }).then((reexamen) => {
            const daysFromNow = (d: number) => {
              const at = new Date()
              at.setDate(at.getDate() + d)
              at.setHours(10, 30, 0, 0)
              return at.toISOString()
            }
            const visit = (startsAt: string, status: string, appointmentTypeId: string | null) =>
              cy.task('db:createAppointment', {
                accountId: account.accountId,
                clinicId: account.clinicId,
                patientId: patient.id,
                practitionerId: account.teamMemberId,
                startsAt,
                status,
                appointmentTypeId,
              })
            visit(daysFromNow(7), 'booked', ajuste.id)
            visit(daysFromNow(-7), 'completed', reexamen.id)
            visit(daysFromNow(-14), 'no_show', ajuste.id)
            visit(daysFromNow(-21), 'cancelled', ajuste.id)
            visit(daysFromNow(-28), 'completed', null)

            cy.login(account.email, account.password)
            cy.visit(`/patients/${patient.id}?tab=appointments`)
            cy.get('[data-cy=patient-appointment-row]').should('have.length', 5)

            const barOf = (rowText: string) => cy.contains('[data-cy=patient-appointment-row]', rowText).find('[data-cy=appt-type-bar]')

            // Upcoming and held visits: a solid bar in the type's colour,
            // normalised to the lower-case hex the calendar uses.
            cy.contains('[data-cy=patient-appointment-row]', 'Booked')
              .find('[data-cy=appt-type-bar]')
              .should('have.attr', 'data-state', 'held')
              .and('have.attr', 'style')
              .and('contain', '--type-color: #14b8a6')
            barOf('Reexamen barra').should('have.attr', 'data-state', 'held').and('have.attr', 'style').and('contain', '#8b5cf6')

            // Did not happen: the same colour, dashed.
            cy.contains('[data-cy=patient-appointment-row]', 'Missed').find('[data-cy=appt-type-bar]').should('have.attr', 'data-state', 'missed')
            cy.contains('[data-cy=patient-appointment-row]', 'Cancelled').find('[data-cy=appt-type-bar]').should('have.attr', 'data-state', 'missed')

            // It is a marker inside the row, not the row's edge: it does not
            // run the row's full height, so it does not read as a selection.
            cy.contains('[data-cy=patient-appointment-row]', 'Reexamen barra').then(($row) => {
              const row = $row[0]!.getBoundingClientRect()
              const bar = $row.find('[data-cy=appt-type-bar]')[0]!.getBoundingClientRect()
              expect(bar.top).to.be.greaterThan(row.top)
              expect(bar.bottom).to.be.lessThan(row.bottom)
              expect(bar.width).to.be.lessThan(5)
            })

            // No type, no bar.
            cy.get('[data-cy=appt-type-bar]').should('have.length', 4)
          })
        })
      })
    })
  })
})
