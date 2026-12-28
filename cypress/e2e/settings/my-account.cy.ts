import type { StaffAccount } from '../../support/commands'

// "Mi cuenta" (/account): who you are, your schedule, your language, your
// security, and removing your own access -- in the tabs Tú, Seguridad and
// Asistentes de IA (canvas «Ajustes 11», B). Every state is reached by clicking
// and asserted through data-cy hooks and the database, never by hovering.

const MON_WED_ONLY = { mon: [['09:00', '14:00']], wed: [['16:00', '21:00']] }

function teamMember(teamMemberId: string) {
  return cy.task<{ full_name: string; color: string; language_preference: string; theme_preference: string; deleted_at: string | null }>('db:teamMemberById', { teamMemberId })
}

// The server-rendered page is visible before it is interactive; the page
// marks itself ready once it has mounted and loaded, and every click waits.
function openAccount(account: { email: string; password: string }, tab?: 'security' | 'assistants') {
  cy.login(account.email, account.password)
  cy.visit(tab ? `/account?tab=${tab}` : '/account')
  cy.get('[data-cy=account-page]').should('have.attr', 'data-ready', 'true')
}

describe('My account', () => {
  it('shows who you are and your schedule, and saves name and colour as they change', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:setTeamMemberHours', { teamMemberId: account.teamMemberId, hours: MON_WED_ONLY })
      cy.intercept('PATCH', '**/rest/v1/team_members*').as('saveMe')
      openAccount(account)

      // Tú: the login email is shown, not editable; who to ask is in its «i».
      cy.get('[data-cy=account-email]').should('contain.text', account.email).find('input').should('not.exist')
      cy.get('[data-cy=account-you] [data-cy=info-tip][aria-label*="hola@quiroflow.com"]').should('exist')
      cy.get('[data-cy=account-role]').should('contain.text', 'Owner')
      cy.get('[data-cy=account-clinics] span').should('have.length.at.least', 1)

      // Tu agenda: the seeded owner is a practitioner, with their own hours, in one line.
      cy.get('[data-cy=account-hours]').should('contain.text', 'Monday, 9:00–14:00 · Wednesday, 16:00–21:00').and('not.contain.text', 'Tuesday')

      // The colour is a dropdown with its dot; the palette opens under it.
      // The seeded colour predates the palette: kept, as its own selected swatch.
      cy.get('[data-cy=account-color-name]').should('have.text', 'Custom')
      cy.get('[data-cy=account-palette]').should('not.exist')
      cy.get('[data-cy=account-color]').click()
      cy.get('[data-cy=account-palette] [role=radio]').should('have.length', 31)
      cy.get('[data-cy=account-palette] [aria-label=Custom]').should('have.attr', 'aria-checked', 'true')

      // A preset saves at once and closes the palette.
      cy.get('[data-cy=account-palette] [data-color="#3b82f6"]').click()
      cy.wait('@saveMe').its('request.body').should('deep.equal', { color: '#3b82f6' })
      cy.get('[data-cy=account-palette]').should('not.exist')
      cy.get('[data-cy=account-color-name]').should('have.text', 'Blue')

      // The name saves when the box is left; an emptied one is put back.
      cy.get('[data-cy=account-name]').clear().type('Marta Vidal').blur()
      cy.wait('@saveMe').its('request.body').should('deep.equal', { full_name: 'Marta Vidal' })
      cy.get('[data-cy=settings-saved]').should('have.attr', 'data-state', 'saved')
      cy.get('[data-cy=account-name]').clear().blur()
      cy.get('[data-cy=account-name]').should('have.value', 'Marta Vidal')
      teamMember(account.teamMemberId).then((tm) => {
        expect(tm.full_name).to.equal('Marta Vidal')
        expect(tm.color).to.equal('#3b82f6')
      })

      // After a reload the palette colour is chosen and Custom is not.
      cy.reload()
      cy.get('[data-cy=account-page]').should('have.attr', 'data-ready', 'true')
      cy.get('[data-cy=account-color-name]').should('have.text', 'Blue')
      cy.get('[data-cy=account-color]').click()
      cy.get('[data-cy=account-palette] [data-color="#3b82f6"]').should('have.attr', 'aria-checked', 'true')
      cy.get('[data-cy=account-palette] [aria-label=Custom]').should('have.attr', 'aria-checked', 'false')
      cy.get('[data-cy=account-name]').should('have.value', 'Marta Vidal')
    })
  })

  it('has no theme picker, and the account menu’s theme survives a reload', () => {
    cy.seedStaffAccount().then((account) => {
      openAccount(account)
      cy.get('main').should('not.contain.text', 'Appearance').and('not.contain.text', 'Dark')

      cy.get('[data-testid=account-menu-trigger]').click()
      cy.get('[data-cy=account-theme-dark]').click()
      cy.get('html').should('have.attr', 'data-theme', 'dark')
      teamMember(account.teamMemberId).its('theme_preference').should('equal', 'dark')

      // The store re-applies the saved theme on load: saved, it stays.
      cy.reload()
      cy.get('[data-cy=account-page]').should('have.attr', 'data-ready', 'true')
      cy.get('html').should('have.attr', 'data-theme', 'dark')
    })
  })

  it('switches the language at once and saves it', () => {
    cy.seedStaffAccount().then((account) => {
      openAccount(account)
      cy.get('[data-cy=account-language]').select('es')
      cy.contains('h1', 'Mi cuenta').should('exist')
      cy.get('[data-cy=account-language]').should('have.value', 'es')
      teamMember(account.teamMemberId).its('language_preference').should('equal', 'es')
    })
  })

  it('switches to Portuguese and German from their catalogs, and saves them', () => {
    cy.seedStaffAccount().then((account) => {
      openAccount(account)
      for (const lang of ['pt', 'de'] as const) {
        cy.readFile(`i18n/${lang}.json`).then((catalog: { s: Record<string, string> }) => {
          cy.get('[data-cy=account-language]').select(lang)
          cy.contains('h1', catalog.s['My account']!).should('exist')
          cy.get('[data-cy=account-language]').should('have.value', lang)
          teamMember(account.teamMemberId).its('language_preference').should('equal', lang)
        })
      }
      // Saved, it is what the next load opens in.
      cy.reload()
      cy.readFile('i18n/de.json').then((catalog: { s: Record<string, string> }) => {
        cy.contains('h1', catalog.s['My account']!).should('exist')
      })
    })
  })

  it('changes the password in its own dialog, and the new one signs in', () => {
    cy.seedStaffAccount().then((account) => {
      openAccount(account, 'security')
      const next = `Q-flow-${Date.now()}-renewed`
      cy.get('[data-cy=account-password-form]').should('not.exist')
      cy.get('[data-cy=account-password-open]').click()
      cy.get('[data-cy=account-new-password]').type(next)
      cy.get('[data-cy=account-confirm-password]').type(next.slice(0, -1))
      cy.get('[data-cy=account-password-form]').should('contain.text', "They don't match yet")
      cy.get('[data-cy=account-confirm-password]').type(next.slice(-1))
      cy.get('[data-cy=account-password-form]').should('contain.text', 'They match')
      cy.get('[data-cy=account-password-submit]').click()
      cy.contains('Password updated.').should('be.visible')
      cy.get('[data-cy=account-password-form]').should('not.exist')

      // Proof it took: a fresh sign-in with the new password gets in.
      cy.login(account.email, next)
      cy.visit('/account')
      cy.get('[data-cy=account-page]').should('have.attr', 'data-ready', 'true')
      cy.get('[data-cy=account-email]').should('contain.text', account.email)
    })
  })

  it('signs out the other devices', () => {
    cy.seedStaffAccount().then((account) => {
      openAccount(account, 'security')
      cy.get('[data-cy=account-last-sign-in]').should('contain.text', 'Last sign-in today')
      cy.get('[data-cy=account-sign-out-others]').click()
      cy.get('[data-cy=account-sign-out-others]').should('contain.text', 'Signed out').and('be.disabled')
      // This session is the one kept.
      cy.reload()
      cy.get('[data-cy=account-page]').should('have.attr', 'data-ready', 'true')
    })
  })

  it('turns two-factor on in its side panel, and off only through its dialog', () => {
    cy.seedStaffAccount().then((account) => {
      openAccount(account, 'security')
      cy.get('[data-testid="two-factor-card"]').should('contain.text', 'Off')
      cy.get('[data-cy=account-two-factor-on]').click()

      // Closing the panel without a code leaves it off.
      cy.get('[data-cy=account-two-factor-panel]').should('contain.text', 'Scan this code with the app')
      cy.get('[data-testid="two-factor-secret"]', { timeout: 15000 }).should('have.attr', 'data-secret')
      cy.get('[data-cy=side-panel-close]').click()
      cy.get('[data-cy=account-two-factor-panel]').should('not.exist')
      cy.get('[data-testid="two-factor-card"]').should('contain.text', 'Off')

      cy.get('[data-cy=account-two-factor-on]').click()
      // The key is there to type by hand, behind a link.
      cy.get('[data-cy=account-two-factor-show-key]').click()
      cy.get('[data-testid="two-factor-secret"] code', { timeout: 15000 }).should('be.visible')
      cy.get('[data-testid="two-factor-secret"]')
        .invoke('attr', 'data-secret')
        .then((secret) => {
          cy.task<string>('totp:code', { secret }).then((code) => {
            cy.get('#two-factor-enroll-code').type(code)
            cy.get('[data-cy=account-two-factor-activate]').click()
          })
        })
      cy.get('[data-cy=account-two-factor-panel]').should('not.exist')
      cy.get('[data-testid="two-factor-card"]').should('have.attr', 'data-on', 'true').and('contain.text', 'On since')

      // Cancel keeps it on; Escape does too.
      cy.get('[data-cy=account-two-factor-off]').click()
      cy.get('[data-cy=confirm-dialog]').should('contain.text', 'Turn off two-factor authentication?')
      cy.get('[data-cy=confirm-dialog-cancel]').should('be.focused').click()
      cy.get('[data-cy=confirm-dialog]').should('not.exist')
      cy.get('[data-cy=account-two-factor-off]').click()
      cy.get('body').type('{esc}')
      cy.get('[data-cy=confirm-dialog]').should('not.exist')
      cy.get('[data-testid="two-factor-card"]').should('have.attr', 'data-on', 'true')

      cy.get('[data-cy=account-two-factor-off]').click()
      cy.get('[data-cy=confirm-dialog-confirm]').click()
      cy.get('[data-testid="two-factor-card"]').should('have.attr', 'data-on', 'false').and('contain.text', 'Off')
    })
  })

  it('tells the only owner why they cannot remove their access', () => {
    cy.seedStaffAccount().then((account) => {
      openAccount(account, 'security')
      cy.get('[data-cy=account-sole-owner]').should('contain.text', "You're the only owner").and('contain.text', 'hola@quiroflow.com')
      cy.get('[data-cy=account-remove-access-open]').should('be.disabled')
    })
  })

  it('lets someone else remove their access once they type the word', () => {
    cy.seedStaffAccount().then((owner: StaffAccount) => {
      const email = `desk-${Date.now()}@example.test`
      cy.task<{ email: string; password: string; teamMemberId: string }>('db:createTeamMemberWithRole', {
        accountId: owner.accountId,
        clinicId: owner.clinicId,
        roleName: 'Front Desk',
        email,
        password: 'Front-desk-password-1',
        fullName: 'Carmen Ruiz',
      }).then((desk) => {
        openAccount(desk)
        // Not a practitioner: no schedule section.
        cy.get('[data-cy=account-schedule]').should('not.exist')
        cy.get('[data-cy=account-role]').should('contain.text', 'Front Desk')

        cy.get('[data-cy=account-tab-security]').click()
        cy.location('search').should('eq', '?tab=security')
        cy.get('[data-cy=account-sole-owner]').should('not.exist')
        cy.get('[data-cy=account-remove-access-open]').click()
        cy.get('[data-cy=account-remove-access-what]').should('contain.text', 'Stays').and('contain.text', 'Goes')
        cy.get('[data-cy=confirm-dialog-confirm]').should('be.disabled')
        cy.get('[data-cy=confirm-dialog-word]').type('delet')
        cy.get('[data-cy=confirm-dialog-confirm]').should('be.disabled')
        cy.get('[data-cy=confirm-dialog-word]').type('e')
        cy.get('[data-cy=confirm-dialog-confirm]').should('not.be.disabled').click()

        cy.location('pathname', { timeout: 15000 }).should('eq', '/login')
        teamMember(desk.teamMemberId).its('deleted_at').should('not.equal', null)
      })
    })
  })
})
