// "+" in the top bar (components/AppNewMenu.vue): a new appointment, patient
// or receipt from any screen, as PracticeHub's "+" does. The receipt is made
// in a dialog by the Quick receipt page's own form, without going into the
// patient's record, and the person stays where they were.

import { newAppointmentFromTopBar } from '../../support/calendar'

const PASSWORD = 'Test1234!'

function openNewMenu() {
  // Rendered on the server: a click before hydration does nothing.
  cy.clickUntil('[data-cy=new-menu]', '[data-cy=new-menu-list]')
}

describe('+ (create)', () => {
  it('creates a receipt for any patient from the menu and stays on the screen', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createServiceProduct', { accountId: account.accountId, name: 'Ajuste de prueba', priceCents: 4500 })
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Begoña', lastName: 'Íñiguez' }).then((patient: any) => {
        cy.login(account.email, account.password)
        cy.visit('/dashboard')
        openNewMenu()
        cy.get('[data-cy=new-menu-appointment]').should('be.visible')
        cy.get('[data-cy=new-menu-receipt]').click()

        cy.get('[data-cy=new-receipt-dialog]').within(() => {
          // The patient is chosen here, first thing, with the search the
          // patient list uses: no accents needed.
          cy.get('[data-cy=receipt-patient-search]').should('have.focus').type('iniguez')
          cy.contains('[data-cy=receipt-patient-option]', 'Begoña Íñiguez').click()
          cy.get('[data-cy=receipt-patient-selected]').should('contain.text', 'Begoña Íñiguez')
          cy.get('[data-cy=receipt-line-service]').select('Ajuste de prueba')
          cy.get('[data-cy=receipt-line-price]').should('have.value', '45.00')
          cy.get('[data-cy=new-receipt-save]').click()
        })

        cy.get('[data-cy=new-receipt-dialog]').should('not.exist')
        cy.location('pathname').should('eq', '/dashboard')
        cy.contains('Begoña Íñiguez').should('be.visible')

        cy.task('db:invoicesFor', { patientId: patient.id }).then((rows: any) => {
          expect(rows).to.have.length(1)
          expect(rows[0].status).to.eq('unpaid')
          expect(rows[0].total_cents).to.eq(4500)
          expect(rows[0].invoice_line_items.map((l: { description: string }) => l.description)).to.deep.eq(['Ajuste de prueba'])
        })

        // The toast leads to the patient, where the receipt now is.
        cy.contains('[data-cy=toast-link]', 'View patient').click()
        cy.location('pathname').should('eq', `/patients/${patient.id}`)
      })
    })
  })

  it('opens the new-appointment panel from another screen, and on the calendar in place', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/patients')
      openNewMenu()
      cy.get('[data-cy=new-menu-appointment]').click()
      cy.location('pathname').should('eq', '/calendar')
      cy.get('[data-cy=create-sheet]', { timeout: 20000 }).should('be.visible')
      cy.location('search').should('not.contain', 'new=')

      // On the calendar the top bar's "+" is the only one: the toolbar has no
      // "+ Nueva cita" of its own, and the menu opens the panel right here.
      cy.visit('/calendar')
      cy.get('[data-cy=grid-scroller]', { timeout: 20000 }).should('exist')
      cy.get('[data-cy=new-appointment]').should('not.exist')
      cy.get('[data-cy=new-menu]').should('have.length', 1)
      newAppointmentFromTopBar('[data-cy=create-sheet]')
      cy.get('[data-cy=create-sheet]').should('be.visible')
      cy.location('pathname').should('eq', '/calendar')
      cy.location('search').should('not.contain', 'new=')
    })
  })

  it('creates a patient from any screen and opens their record', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/dashboard')
      openNewMenu()
      cy.get('[data-cy=new-menu-patient]').click()
      cy.get('#first-name').type('Ximena')
      cy.get('#last-name').type('Desdemenú')
      cy.get('input[type="tel"]').type('600123456')
      cy.contains('button', 'Add patient').click()
      cy.location('pathname', { timeout: 15000 }).should('match', /^\/patients\/[0-9a-f-]+$/)
      cy.contains('Ximena Desdemenú').should('be.visible')
    })
  })

  it('offers no receipt to a role that cannot charge', () => {
    cy.seedStaffAccount().then((account) => {
      const email = `newmenu-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.test`
      cy.task('db:setRolePermissions', {
        accountId: account.accountId,
        roleName: 'Front Desk',
        patch: { dashboard_scope: 'all', calendar_scope: 'all', calendar_read_only: false, billing_access: false },
      })
      cy.task('db:createTeamMemberWithRole', { accountId: account.accountId, clinicId: account.clinicId, roleName: 'Front Desk', email, password: PASSWORD, fullName: 'Menu Test' })

      cy.login(email, PASSWORD)
      cy.visit('/dashboard')
      openNewMenu()
      cy.get('[data-cy=new-menu-appointment]').should('be.visible')
      cy.get('[data-cy=new-menu-receipt]').should('not.exist')

      // The same menu on the calendar, still without the receipt.
      cy.visit('/calendar')
      cy.get('[data-cy=grid-scroller]', { timeout: 20000 }).should('exist')
      openNewMenu()
      cy.get('[data-cy=new-menu-appointment]').should('be.visible')
      cy.get('[data-cy=new-menu-receipt]').should('not.exist')
    })
  })
})
