// A clinic with collaborators on commission (Settings › Accounts and
// collaborators): the brackets, a practitioner's own patients, closing the
// month and what each side sees. The arithmetic is unit-tested
// (tests/unit/session-brackets.test.ts, collab-month.test.ts); this pins the
// screens to real rows.

import type { StaffAccount } from '../../support/commands'

const day = (n: number, hour = 10) => {
  const d = new Date()
  d.setDate(1)
  d.setMonth(d.getMonth() - 1)
  d.setDate(n)
  d.setHours(hour, 0, 0, 0)
  return d.toISOString()
}
const lastMonth = () => {
  const d = new Date()
  d.setDate(1)
  d.setMonth(d.getMonth() - 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}
const money = (cy_: string, re: RegExp) => cy.get(`[data-cy=${cy_}]`).invoke('text').should('match', re)
const ready = (cy_: string) => cy.get(`[data-cy=${cy_}]`).should('have.attr', 'data-ready', 'true')

const PLAN = {
  sessions_pct: 50,
  session_brackets: [{ scope: 'centro', from_cents: 400000, pct: 60 }, { scope: 'all', from_cents: 520000, pct: 75 }],
  own_pct: 60,
  irpf_pct: 7,
}

type Clinic = StaffAccount & { nora: string; noraEmail: string; own: string }

/** Nora's month as in the clinic's own example: 4.000 € of the clinic's, then 1.400 € of her own. */
function seedClinic(): Cypress.Chainable<Clinic> {
  return cy.seedStaffAccount({ comped: true, ownerName: 'Marc Vidal' }).then((account) => {
    const noraEmail = `nora-${Date.now()}@example.test`
    cy.task('db:updateRows', { table: 'accounts', match: { id: account.accountId }, values: { collaborators_enabled: true, tax_provision_pct: 25 } })
    return cy.task<{ teamMemberId: string }>('db:createTeamMemberWithRole', { accountId: account.accountId, clinicId: account.clinicId, roleName: 'Practitioner', email: noraEmail, password: 'Test1234!', fullName: 'Nora Ríos', isPractitioner: true }).then(({ teamMemberId: nora }) => {
      cy.task('db:insertRows', { table: 'pay_plans', rows: [{ team_member_id: nora, account_id: account.accountId, ...PLAN }] })
      const patient = (firstName: string, lastName: string) => cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName, lastName, defaultPractitionerId: nora })
      const paidVisit = (patientId: string, startsAt: string, cents: number, method: string) =>
        cy.task<{ id: string }>('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId, practitionerId: nora, startsAt, status: 'completed' }).then((a) => {
          cy.task<{ id: string }>('db:createInvoice', { accountId: account.accountId, patientId, totalCents: cents, status: 'paid', appointmentId: a.id }).then((i) => {
            cy.task('db:createPayment', { accountId: account.accountId, invoiceId: i.id, amountCents: cents, method, paidAt: startsAt })
          })
        })
      return patient('Pablo', 'Ortega').then((clinics) => {
        paidVisit(clinics.id, day(5), 400000, 'cash')
        return patient('Laura', 'Prats').then((own) => {
          cy.task('db:insertRows', { table: 'patient_own_claims', rows: [{ patient_id: own.id, account_id: account.accountId, team_member_id: nora, status: 'pending', requested_by: nora }] })
          return paidVisit(own.id, day(12), 140000, 'card').then(() => ({ ...account, nora, noraEmail, own: own.id }))
        })
      })
    })
  }) as unknown as Cypress.Chainable<Clinic>
}

describe('Accounts with collaborators', () => {
  it('pays a patient as own once approved, closes the month and hands the figures on', () => {
    seedClinic().then((c) => {
      cy.login(c.email, c.password)

      // Waiting for the owner: Laura counts as the clinic's.
      // 4.000 at 50 % + 1.200 at 60 % + 200 at 75 % is the same either way, so
      // the category is what tells them apart.
      cy.visit(`/reports/collections?month=${lastMonth()}`)
      ready('collections')
      cy.contains('[data-cy=collections-row]', 'Laura Prats').should('contain.text', 'Clinic').and('not.contain.text', 'Own')

      cy.visit('/patients/own')
      cy.contains('[data-cy=own-pending-row]', 'Laura Prats').find('[data-cy=own-approve]').click()
      cy.contains('[data-cy=own-approved-row]', 'Laura Prats').should('contain.text', 'Nora Ríos')

      cy.visit(`/reports/commissions?month=${lastMonth()}`)
      ready('commissions')
      cy.contains('[data-cy=commissions-people-row]', 'Nora Ríos').invoke('text').should('match', /5[.,]?400[.,]00.*2[.,]?870[.,]00.*2[.,]?530[.,]00.*200[.,]90.*2[.,]?669[.,]10/)
      cy.get('[data-cy=commissions-brackets-row]').should('have.length', 3).eq(1).should('contain.text', 'Own').and('contain.text', '60 %')
      cy.get('[data-cy=commissions-draft]').click()
      money('invoice-draft-total', /2[.,]?669[.,]10/)
      cy.get('body').type('{esc}')
      cy.get('[data-cy=invoice-draft]').should('not.exist')

      // Closed: its payments stay as they are, and it can be undone.
      cy.get('[data-cy=month-close]').click()
      money('close-month-total', /2[.,]?669[.,]10/)
      cy.get('[data-cy=close-month-confirm]').click()
      cy.get('[data-cy=month-closed]').should('be.visible')
      cy.get('[data-cy=commissions-edit]').should('not.exist')
      cy.task('db:selectRows', { table: 'month_closings', columns: 'month', match: { account_id: c.accountId } }).should('have.length', 1)
      cy.get('[data-cy=month-reopen]').click()
      cy.contains('[role=dialog] button', 'Reopen').click()
      cy.get('[data-cy=month-close]').should('be.visible')

      // What is left for the owner: 2.530 less 1.000 of costs, less 25 %.
      cy.visit(`/reports/accounts?month=${lastMonth()}`)
      ready('report-accounts')
      cy.get('[data-cy=month-accounts]').should('have.attr', 'data-saved', 'true')
      cy.get('[data-cy=accounts-fixed]').type('1000').blur()
      money('accounts-withdrawable', /1[.,]?147[.,]50/)
      cy.reload()
      ready('report-accounts')
      money('accounts-withdrawable', /1[.,]?147[.,]50/)
    })
  })

  it('asks the owner in the bell, and only an answer takes it off', () => {
    seedClinic().then((c) => {
      cy.task('db:deleteRows', { table: 'patient_own_claims', match: { patient_id: c.own } })
      cy.task<{ error: string | null }>('db:rpcAsStaff', { email: c.noraEmail, password: 'Test1234!', fn: 'set_own_patient', args: { p_patient_id: c.own, p_team_member_id: c.nora } }).then(({ error }) => expect(error).to.eq(null))
      cy.task<{ error: string | null }>('db:updateAsStaff', { email: c.email, password: c.password, table: 'staff_tasks', values: { done_at: new Date().toISOString() }, match: { patient_id: c.own } }).then(({ error }) => expect(error).to.contain('approved or refused'))
      cy.login(c.email, c.password)
      cy.visit('/dashboard')
      cy.get('[data-cy=top-bar-bell] [data-cy=bell-count]').should('have.text', '1')
      cy.get('[data-cy=top-bar-bell]').click()
      cy.get('[data-cy=bell-own-claim]').should('have.length', 1).and('contain', 'Nora Ríos’s own patient: Laura Prats')
      // Neither ticked off nor picked with the rest.
      cy.get('[data-cy=bell-task]').should('not.exist')
      cy.get('[data-cy=bell-select]').should('not.exist')
      cy.get('[data-cy=bell-own-claim] [data-cy=own-approve]').click()
      cy.get('[data-cy=bell-own-claim]').should('not.exist')
      cy.get('[data-cy=top-bar-bell] [data-cy=bell-count]').should('not.exist')
      cy.task('db:selectRows', { table: 'patient_own_claims', columns: 'patient_id', match: { patient_id: c.own, status: 'approved' } }).should('have.length', 1)
      cy.task('db:selectRows', { table: 'staff_tasks', columns: 'done_at', match: { patient_id: c.own, own_patient_claim: true } }).then((rows: any) => expect(rows.map((r: any) => !!r.done_at)).to.deep.eq([true]))
    })
  })

  it('shows a collaborator their own month and nothing of the clinic', () => {
    seedClinic().then((c) => {
      cy.login(c.noraEmail, 'Test1234!')
      cy.visit(`/reports/my-month?month=${lastMonth()}`)
      ready('report-my-month')
      money('my-month-payable', /2[.,]?669[.,]10/)
      cy.get('[data-cy=my-month-claims]').should('be.visible')

      // Her card payment has no proof yet: added here, it leaves the list.
      cy.get('[data-cy=my-month-receipts]').click()
      cy.get('[data-cy=receipts-row]').should('have.length', 1).and('contain.text', 'Laura Prats')
      cy.get('[data-cy=receipt-upload]').selectFile({ contents: Cypress.Buffer.from('%PDF-1.4\n%%EOF'), fileName: 'proof.pdf', mimeType: 'application/pdf' }, { force: true })
      cy.get('[data-cy=receipts-row]').should('not.exist')
      cy.task('db:selectRows', { table: 'payment_receipts', columns: 'payment_id', match: { account_id: c.accountId } }).should('have.length', 1)

      for (const path of ['/reports/accounts', '/reports/collections', '/reports/taxes', '/reports/year', '/reports/bono-reserve', '/patients/own']) {
        cy.visit(path)
        cy.get('[data-cy=month-accounts], [data-cy=collections-table], [data-cy=taxes-aside], [data-cy=year-months], [data-cy=reserve-end], [data-cy=own-patients]').should('not.exist')
      }
      // The figures themselves are refused too, not only their screens.
      cy.request({ url: `/api/collaborators/year?year=${new Date().getFullYear()}`, failOnStatusCode: false }).its('status').should('eq', 403)
      cy.request({ method: 'POST', url: '/api/collaborators/close', body: { month: lastMonth() }, failOnStatusCode: false }).its('status').should('eq', 403)
    })
  })

  it('counts a bono in the reserve only for what has been paid of it', () => {
    seedClinic().then((c) => {
      // 300 € for ten sessions, three times: paid in full with 4 done, 100 €
      // paid with 2 done, and nothing paid yet.
      const bono = (used: number, paidCents: number) =>
        cy.task<{ id: string }[]>('db:insertRows', { table: 'package_purchases', rows: [{ account_id: c.accountId, patient_id: c.own, package_name: 'Bono 10', sessions_total: 10, sessions_used: used, price_cents: 30000, owed_cents: 30000 }] }).then(() => {
          if (!paidCents) return
          cy.task<{ id: string }[]>('db:selectRows', { table: 'package_purchases', columns: 'id', match: { account_id: c.accountId, sessions_used: used } }).then((rows) => {
            cy.task('db:insertRows', { table: 'payments', rows: [{ account_id: c.accountId, patient_id: c.own, package_purchase_id: rows[0]!.id, amount_cents: paidCents, method: 'card', purpose: 'bono' }] })
          })
        })
      bono(4, 30000)
      bono(2, 10000)
      bono(0, 0)
      cy.login(c.email, c.password)
      cy.visit('/reports/bono-reserve')
      ready('report-reserve')
      // 6 sessions at 30 € and the 40 € left of the 100 €; all 24 sessions are owed.
      money('reserve-end', /220[.,]00/)
      cy.get('[data-cy=reserve-bonos]').should('contain.text', '24')
      cy.get('[data-cy=reserve-patients]').click()
      cy.get('[data-cy=reserve-list]').should('contain.text', 'Laura Prats').and('contain.text', '220,00')
    })
  })

  it('stays out of the way of a clinic without collaborators', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/reports')
      cy.get('[data-cy=reports-link-commissions]').should('exist')
      for (const p of ['collections', 'accounts', 'bono-reserve', 'taxes', 'year', 'my-month']) cy.get(`[data-cy=reports-link-${p}]`).should('not.exist')
      cy.visit('/settings/collaborators')
      cy.get('[data-cy=collaborator-settings][data-ready=true]').should('be.visible')
      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saved')
      cy.get('[data-cy=collaborators_enabled]').click()
      cy.wait('@saved')
      cy.task('db:selectRows', { table: 'accounts', columns: 'collaborators_enabled', match: { id: account.accountId } }).then((rows: any) => expect(rows[0].collaborators_enabled).to.eq(true))
      cy.visit('/reports')
      cy.get('[data-cy=reports-link-accounts]').should('exist')
    })
  })
})
