import type { StaffAccount } from '../../support/commands'

// A service's name and description in the booking page's other languages
// (appointment_types.online_translations, utils/serviceTranslations.ts). The
// page in English used to offer "Primera visita" and "Revisión": the clinic's
// own words were the one thing in it that never changed language.
//
// AI makes them when a type is saved, and the booking page has missing ones
// made too. CI has no model key, so neither runs here; what is tested is
// what the page does with translations that exist, and the clinic writing or
// correcting them by hand, which is the same Save either way.

const visitIn = (slug: string, lang: 'es' | 'en' | 'fr') => cy.visit(`/book/${slug}${lang === 'es' ? '' : `?lang=${lang}`}`)

function bookableClinic() {
  return cy.seedStaffAccount().then((account) => {
    cy.task('db:enableOnlineBooking', { clinicId: account.clinicId })
    // Two, so the page shows its service cards.
    cy.task('db:createAppointmentType', { accountId: account.accountId, name: 'Revisión', onlineBookingEnabled: true })
    return cy.wrap(account)
  })
}

function createType(account: StaffAccount, name: string) {
  return cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name, onlineBookingEnabled: true })
}

type StoredTranslations = Record<string, { name: string; description: string | null }> | null
function withTranslationsOf(id: string, check: (stored: StoredTranslations) => void) {
  cy.task<{ row: { online_translations: StoredTranslations } | null }>('db:appointmentTypeRow', { id }).then((st) => check(st.row?.online_translations ?? null))
}

const option = (name: string) => cy.contains('[data-cy=booking-service-option]', name)

describe('A service in the booking page\'s language', () => {
  it('shows a translated service in English and French, and the clinic\'s own words once it is renamed', () => {
    bookableClinic().then((account) => {
      createType(account, 'Primera visita').then((type) => {
        cy.task('db:updateRows', {
          table: 'appointment_types',
          match: { id: type.id },
          values: {
            online_description: 'Primera valoración.',
            online_translations: {
              from: { name: 'Primera visita', description: 'Primera valoración.' },
              en: { name: 'First visit', description: 'First assessment.' },
              fr: { name: 'Première visite', description: 'Premier bilan.' },
            },
          },
        })

        visitIn(account.accountSlug, 'en')
        option('First visit').find('[data-cy=booking-service-description]').should('have.text', 'First assessment.')
        cy.contains('Primera visita').should('not.exist')
        // Untranslated, it is shown as the clinic wrote it rather than left out.
        option('Revisión').should('exist')

        visitIn(account.accountSlug, 'fr')
        option('Première visite').find('[data-cy=booking-service-description]').should('have.text', 'Premier bilan.')

        visitIn(account.accountSlug, 'es')
        option('Primera visita').find('[data-cy=booking-service-description]').should('have.text', 'Primera valoración.')
        cy.contains('First visit').should('not.exist')

        // Renamed since: the translation is of the old name, so the page
        // shows the new one in Spanish rather than "First visit".
        cy.task('db:updateRows', { table: 'appointment_types', match: { id: type.id }, values: { name: 'Primera consulta' } })
        visitIn(account.accountSlug, 'en')
        option('Primera consulta').should('exist')
        cy.contains('First visit').should('not.exist')
      })
    })
  })

  it('is written by the clinic in settings, and kept until the Spanish it translates changes', () => {
    bookableClinic().then((account) => {
      createType(account, 'Ajuste').then((type) => {
        cy.login(account.email, account.password)
        cy.visit(`/settings/appointment-types/${type.id}#online`)
        cy.get('[data-cy=type-page]').should('have.attr', 'data-ready', 'true')
        cy.get('[data-cy=type-translations-toggle]').click()
        cy.get('[data-cy=type-translation-en-name]').should('have.attr', 'placeholder', 'Ajuste').type('Adjustment')
        cy.get('[data-cy=type-translation-fr-name]').type('Ajustement')
        cy.contains('button', 'Save').click()
        cy.contains(/^Saved$/).should('be.visible')
        withTranslationsOf(type.id, (stored) => {
          expect(stored?.from).to.deep.eq({ name: 'Ajuste', description: null })
          expect(stored?.en).to.deep.eq({ name: 'Adjustment', description: null })
          expect(stored?.fr).to.deep.eq({ name: 'Ajustement', description: null })
        })

        visitIn(account.accountSlug, 'en')
        option('Adjustment').should('exist')
        visitIn(account.accountSlug, 'fr')
        option('Ajustement').should('exist')

        // Renamed in Spanish: the editor says Save translates it again. With
        // no model to do it (CI), the old words stay stored but are not shown
        // for the new name.
        cy.visit(`/settings/appointment-types/${type.id}#online`)
        cy.get('[data-cy=type-page]').should('have.attr', 'data-ready', 'true')
        cy.get('[data-cy=type-translations-toggle]').click()
        cy.get('[data-cy=type-translation-en-name]').should('have.value', 'Adjustment')
        cy.get('[data-cy=type-translations-outdated]').should('not.exist')
        // The name is on the first tab; the note about it is on Reserva online.
        cy.get('[data-cy=type-tab-tipo]').click()
        cy.get('[data-cy=type-name]').clear().type('Ajuste vertebral')
        cy.get('[data-cy=type-tab-online]').click()
        cy.get('[data-cy=type-translations-outdated]').scrollIntoView().should('be.visible')
        cy.contains('button', 'Save').click()
        cy.contains(/^Saved$/).should('be.visible')
        visitIn(account.accountSlug, 'en')
        option('Ajuste vertebral').should('exist')
        cy.contains('Adjustment').should('not.exist')
      })
    })
  })
})
