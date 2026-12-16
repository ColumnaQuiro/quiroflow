// Deleting a bono that was paid for and drawn from.
//
// A bare delete left the bono's payments behind as credit and its sessions
// covering visits for no bono (both foreign keys are `on delete set null`).
// The case it came from: two personal bonos sold by mistake, each paid by
// transfer with a session used, replaced by one shared family bono. Deleting
// one now asks where its money and its sessions go, and does it in one go
// (void_bono).

interface Seed { email: string; password: string; owner: string; wrong: string; family: string | null }

function seedPaidBono(withFamilyBono: boolean): Cypress.Chainable<Seed> {
  const seed: Seed = { email: '', password: '', owner: '', wrong: '', family: null }
  return cy
    .seedStaffAccount()
    .then((account) => {
      const a = account.accountId
      seed.email = account.email
      seed.password = account.password
      cy.task<{ id: string }>('db:createPatient', { accountId: a, clinicId: account.clinicId, firstName: 'Nora', lastName: 'Anula' }).then((owner) => {
        seed.owner = owner.id
        cy.task<{ id: string }>('db:createPackagePurchase', { accountId: a, patientId: owner.id, packageName: 'Bono 12 personal', sessionsTotal: 12, sessionsUsed: 1, priceCents: 21000 }).then((wrong) => {
          seed.wrong = wrong.id
          cy.task('db:insertRows', {
            table: 'payments',
            rows: [{ account_id: a, patient_id: owner.id, amount_cents: 21000, method: 'transfer', purpose: 'bono', package_purchase_id: wrong.id }],
          })
          cy.task('db:insertRows', {
            table: 'package_sessions',
            rows: [{ account_id: a, patient_id: owner.id, package_purchase_id: wrong.id, amount_cents: 1750, used_at: new Date().toISOString() }],
          })
        })
        if (!withFamilyBono) return
        // The replacement: owned by a relative, shared with the owner.
        cy.task<{ id: string }>('db:createPatient', { accountId: a, clinicId: account.clinicId, firstName: 'Iker', lastName: 'Anula' }).then((relative) => {
          cy.task<{ id: string }>('db:createPackagePurchase', { accountId: a, patientId: relative.id, packageName: 'Bono familiar 24', sessionsTotal: 24, sessionsUsed: 0, priceCents: 42000 }).then((family) => {
            seed.family = family.id
            cy.task('db:sharePackageWith', { accountId: a, packagePurchaseId: family.id, patientId: owner.id })
          })
        })
      })
    })
    .then(() => seed)
}

function openDelete(email: string, password: string, patientId: string) {
  cy.login(email, password)
  cy.visit(`/patients/${patientId}?tab=money`)
  cy.contains('[data-cy="bono-card"]', 'Bono 12 personal', { timeout: 20000 }).find('[data-cy="bono-delete"]').click()
  cy.get('[data-cy="void-bono-dialog"]').should('be.visible')
}

describe('Deleting a bono with payments and sessions on it', () => {
  it('moves the money and the used session onto the family bono', () => {
    seedPaidBono(true).then((seed) => {
      openDelete(seed.email, seed.password, seed.owner)

      // Says what is on the bono, and offers the family bono for both.
      cy.get('[data-cy="void-bono-payments"]').should('contain', '210')
      cy.get('[data-cy="void-bono-payments-move"]').should('be.checked')
      cy.get('[data-cy="void-bono-payments-to"]').should('contain', 'Bono familiar 24')
      cy.get('[data-cy="void-bono-sessions"]').should('be.visible')
      cy.get('[data-cy="void-bono-sessions-move"]').should('be.checked')
      cy.get('[data-cy="void-bono-sessions-to"]').should('contain', 'Bono familiar 24')

      cy.get('[data-cy="confirm-dialog-confirm"]').should('not.be.disabled').click()
      cy.get('[data-cy="void-bono-dialog"]').should('not.exist')
      cy.contains('[data-cy="bono-card"]', 'Bono 12 personal').should('not.exist')

      cy.task<unknown[]>('db:selectRows', { table: 'package_purchases', columns: 'id', match: { id: seed.wrong } }).should('have.length', 0)
      cy.task<{ package_purchase_id: string | null }[]>('db:selectRows', { table: 'payments', columns: 'package_purchase_id', match: { patient_id: seed.owner } })
        .should('deep.equal', [{ package_purchase_id: seed.family }])
      cy.task<{ package_purchase_id: string | null }[]>('db:selectRows', { table: 'package_sessions', columns: 'package_purchase_id', match: { patient_id: seed.owner } })
        .should('deep.equal', [{ package_purchase_id: seed.family }])
      cy.task<{ sessions_used: number }[]>('db:selectRows', { table: 'package_purchases', columns: 'sessions_used', match: { id: seed.family } })
        .should('deep.equal', [{ sessions_used: 1 }])
    })
  })

  // An imported bono: its counter says 2 used, with no session row and no
  // payment behind it. Replacing it used to leave the new bono at 0 used.
  it('counts the imported sessions of an imported bono on the replacement', () => {
    const seed = { email: '', password: '', owner: '', family: '' }
    cy.seedStaffAccount().then((account) => {
      const a = account.accountId
      seed.email = account.email
      seed.password = account.password
      cy.task<{ id: string }>('db:createPatient', { accountId: a, clinicId: account.clinicId, firstName: 'Olga', lastName: 'Importada' }).then((owner) => {
        seed.owner = owner.id
        cy.task('db:createPackagePurchase', { accountId: a, patientId: owner.id, packageName: 'Bono 12 personal', sessionsTotal: 12, sessionsUsed: 2, priceCents: 48000 })
        cy.task<{ id: string }>('db:createPackagePurchase', { accountId: a, patientId: owner.id, packageName: 'Bono familiar 12', sessionsTotal: 12, sessionsUsed: 0, priceCents: 42000 }).then((right) => {
          seed.family = right.id
        })
      })
    })
    cy.then(() => {
      openDelete(seed.email, seed.password, seed.owner)

      cy.get('[data-cy="void-bono-sessions"]').should('contain', '2')
      cy.get('[data-cy="void-bono-imported"]').should('be.visible')
      cy.get('[data-cy="void-bono-sessions-move"]').should('be.checked')
      cy.get('[data-cy="void-bono-sessions-to"]').should('contain', 'Bono familiar 12')

      cy.get('[data-cy="confirm-dialog-confirm"]').should('not.be.disabled').click()
      cy.get('[data-cy="void-bono-dialog"]').should('not.exist')
      cy.contains('[data-cy="bono-card"]', 'Bono 12 personal').should('not.exist')

      cy.task<{ sessions_used: number }[]>('db:selectRows', { table: 'package_purchases', columns: 'sessions_used', match: { id: seed.family } })
        .should('deep.equal', [{ sessions_used: 2 }])
    })
  })

  it('keeps the money as credit and drops the session when there is no other bono', () => {
    seedPaidBono(false).then((seed) => {
      openDelete(seed.email, seed.password, seed.owner)

      // Nowhere to move to: keep and drop are what is picked.
      cy.get('[data-cy="void-bono-payments-move"]').should('not.exist')
      cy.get('[data-cy="void-bono-payments-keep"]').should('be.checked')
      cy.get('[data-cy="void-bono-payments-delete"]').should('exist')
      cy.get('[data-cy="void-bono-sessions-move"]').should('not.exist')
      cy.get('[data-cy="void-bono-sessions-drop"]').should('be.checked')

      cy.get('[data-cy="confirm-dialog-confirm"]').click()
      cy.get('[data-cy="void-bono-dialog"]').should('not.exist')

      cy.task<unknown[]>('db:selectRows', { table: 'package_purchases', columns: 'id', match: { id: seed.wrong } }).should('have.length', 0)
      // The money is still there, on account.
      cy.task<{ package_purchase_id: string | null; amount_cents: number }[]>('db:selectRows', { table: 'payments', columns: 'package_purchase_id, amount_cents', match: { patient_id: seed.owner } })
        .should('deep.equal', [{ package_purchase_id: null, amount_cents: 21000 }])
      cy.task<unknown[]>('db:selectRows', { table: 'package_sessions', columns: 'id', match: { patient_id: seed.owner } }).should('have.length', 0)
    })
  })

  it('deletes the money when asked to', () => {
    seedPaidBono(false).then((seed) => {
      openDelete(seed.email, seed.password, seed.owner)
      cy.get('[data-cy="void-bono-payments-delete"]').check()
      cy.get('[data-cy="confirm-dialog-confirm"]').click()
      cy.get('[data-cy="void-bono-dialog"]').should('not.exist')
      cy.task<unknown[]>('db:selectRows', { table: 'payments', columns: 'id', match: { patient_id: seed.owner } }).should('have.length', 0)
    })
  })
})
