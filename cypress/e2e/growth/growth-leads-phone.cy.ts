// The leads pipeline below md (pages/growth/leads.vue): one stage at a time
// over full-width panes, "All" in place of the 640px table, and a "Move"
// sheet in place of dragging -- HTML5 drag-and-drop never fires under a
// finger, so on a phone there was no way to move a lead at all. Also "Add
// lead", which was a button that did nothing.

interface SeededAccount {
  email: string
  password: string
  accountId: string
  clinicId: string
}

describe('Leads on a phone', () => {
  let account: SeededAccount

  beforeEach(() => {
    cy.viewport(390, 844)
    cy.seedStaffAccount().then((seeded) => {
      account = seeded as SeededAccount
      cy.task('db:createLead', { accountId: account.accountId, fullName: 'Nerea Nueva', stage: 'new', source: 'Meta Ads' })
      cy.task('db:createLead', { accountId: account.accountId, fullName: 'Nico Nuevo', stage: 'new', aiHandling: true })
      cy.task('db:createLead', { accountId: account.accountId, fullName: 'Carla Contactada', stage: 'contacted' })
      cy.task('db:createLead', { accountId: account.accountId, fullName: 'Rita Reservada', stage: 'booked' })
      cy.login(account.email, account.password)
    })
  })

  it('shows one stage at a time, lists every lead under All, and finds them by search', () => {
    cy.visit('/growth/leads?growth=1')

    cy.get('[data-test=leads-phone-header]').should('be.visible')
    cy.get('[data-test="lead-column-new"]').should('not.exist')
    cy.document().its('documentElement.scrollWidth').should('be.at.most', 390)

    // It opens on new leads, the stage that needs someone.
    cy.get('[data-test=leads-stage-new]').should('have.attr', 'aria-selected', 'true').and('contain', '2')
    cy.contains('[data-test=leads-pane-new] [data-test=lead-phone-card]', 'Nerea Nueva').should('be.visible')
    cy.contains('[data-test=leads-pane-new] [data-test=lead-phone-card]', 'Nico Nuevo').should('be.visible').and('not.contain', 'AI handling')

    // A chip brings its stage into view.
    cy.get('[data-test=leads-stage-contacted]').click()
    cy.get('[data-test=leads-stage-contacted]').should('have.attr', 'aria-selected', 'true')
    cy.contains('[data-test=leads-pane-contacted] [data-test=lead-phone-card]', 'Carla Contactada').should('be.visible')

    // All is the table, as a list a phone can read.
    cy.get('[data-test=leads-stage-all]').click()
    cy.get('[data-test=leads-pane-all] [data-test=lead-row]').should('have.length', 4)
    cy.contains('[data-test=leads-pane-all] [data-test=lead-row]', 'Rita Reservada').should('be.visible').and('contain', 'Booked')

    // Search runs on the server, and the chips count what it found.
    cy.get('[data-test=leads-phone-search-toggle]').click()
    cy.get('[data-test=leads-phone-search]').should('be.focused').type('Carla')
    cy.get('[data-test=leads-stage-all]').should('contain', '1')
    cy.get('[data-test=leads-pane-all] [data-test=lead-row]').should('have.length', 1).and('contain', 'Carla Contactada')
  })

  it('moves a lead to another stage without dragging, and it stays moved', () => {
    cy.visit('/growth/leads?growth=1')

    cy.contains('[data-test=leads-pane-new] [data-test=lead-phone-card]', 'Nerea Nueva').find('[data-test=lead-move]').click()
    cy.get('[data-test=lead-move-sheet]').should('be.visible')
    cy.get('[data-test=lead-move-to-new]').should('have.attr', 'aria-checked', 'true').and('be.disabled')
    cy.get('[data-test=lead-move-to-qualified]').click()
    cy.get('[data-test=lead-move-sheet]').should('not.exist')

    cy.get('[data-test=leads-stage-new]').should('contain', '1')
    cy.get('[data-test=leads-stage-qualified]').should('contain', '1')
    cy.contains('[data-test=leads-pane-new]', 'Nerea Nueva').should('not.exist')

    cy.reload()
    cy.get('[data-test=leads-stage-qualified]').should('contain', '1').click()
    cy.contains('[data-test=leads-pane-qualified] [data-test=lead-phone-card]', 'Nerea Nueva').should('be.visible')
  })

  it('adds a lead by hand, and the drawer moves it and keeps its actions on one row', () => {
    cy.visit('/growth/leads?growth=1')
    // The server renders the laptop header (it cannot know the width); the
    // phone one replaces it once the page is hydrated, which is when a tap
    // on it does something.
    cy.get('[data-cy=sidebar]').should('have.attr', 'data-ready', 'true')
    cy.contains('[data-test=lead-phone-card]', 'Nerea Nueva').should('be.visible')

    cy.get('[data-test=leads-phone-header] [data-test=leads-add]').click()
    cy.get('[data-test=add-lead-dialog]').should('be.visible')
    cy.get('[data-test=add-lead-name]').should('be.focused').type('Pablo Puerta')
    cy.get('[data-test=add-lead-phone]').type('600111222')
    cy.get('[data-test=add-lead-channel]').select('walk_in')
    cy.get('[data-test=add-lead-save]').click()

    // The new lead opens straight away, in its stage.
    cy.get('[role=dialog][aria-label="Lead Pablo Puerta"]').should('be.visible')
    cy.get('[data-test=lead-stage]').should('contain', 'New lead').click()
    cy.get('[data-test=lead-move-sheet]').should('be.visible')
    cy.get('[data-test=lead-move-to-contacted]').click()
    cy.get('[data-test=lead-stage]').should('contain', 'Contacted')

    // Message, Call, Book and Convert share one row at this width.
    cy.get('[data-test=lead-message]').then(($msg) => {
      cy.get('[data-test=convert-lead]').should(($convert) => {
        expect(Math.abs($convert[0].getBoundingClientRect().top - $msg[0].getBoundingClientRect().top)).to.be.lessThan(4)
      })
    })
    cy.get('[data-test=lead-call]').should('have.attr', 'href').and('include', 'tel:')

    cy.get('[role=dialog][aria-label="Lead Pablo Puerta"] [aria-label="Close"]').click()
    cy.get('[data-test=leads-stage-contacted]').should('contain', '2')
  })
})
