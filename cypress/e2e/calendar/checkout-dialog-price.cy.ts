// Changing what a visit costs from the appointment popup (CalendarCheckoutDialog).
//
// Its quick charge pays a visit in one press, so the receipt is never left
// open to be repriced, and "Split the payment or change a price" opened on
// "Not charged yet" with only "Charge 45,00 €": the special price lived on a
// receipt line, and there was no receipt. It is offered on the visit itself
// now -- saving raises the receipt and reprices its line -- and 0 € is a price
// like any other: the visit is then settled and done, as a free visit is.
//
// Also here: the popup's list of upcoming visits carries each one's type
// colour, the patient record's bar (UiAppointmentTypeBar).
import type { StaffAccount } from '../../support/commands'
import { seedVisit } from '../../support/calendar'

// Checked in ten minutes ago: in the clinic now, whatever hour the suite runs.
function tenMinutesAgo(): string {
  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)
  return new Date(Math.max(startOfToday.getTime(), Date.now() - 10 * 60000)).toISOString()
}

function inDays(days: number): string {
  const at = new Date()
  at.setDate(at.getDate() + days)
  at.setHours(10, 30, 0, 0)
  return at.toISOString()
}

function openSalida(name: string) {
  cy.visit('/calendar', {
    onBeforeLoad: (win) => {
      win.localStorage.setItem('quiroflow-calendar-view-mode', 'day')
      win.localStorage.setItem('quiroflow-calendar-click-opens-panel', '0')
    },
  })
  cy.contains('[data-cy=appt-block]', name, { timeout: 20000 }).click()
}

type Seeded = { account: StaffAccount; patientId: string; appointmentId: string; typeId: string }

function seed(first: string, last: string): Cypress.Chainable<Seeded> {
  return cy.seedStaffAccount().then((account) =>
    cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 30, defaultPriceCents: 4500, color: '#8b5cf6' }).then((type) => {
      const startsAt = tenMinutesAgo()
      return seedVisit(account, null, first, last, 10, 0, { appointmentTypeId: type.id, startsAt, checkedIn: true, checkedInAt: startsAt }).then((v) => ({ account, typeId: type.id, ...v }))
    }),
  )
}

// formatEur puts a non-breaking space before the euro sign; cy.contains
// normalises it, a plain 'contain' does not.
function textOf($el: JQuery<HTMLElement>): string {
  return $el.text().replace(/\s+/g, ' ')
}

function setPrice(price: string) {
  cy.get('[data-cy=checkout-details]', { timeout: 15000 }).click()
  cy.get('[data-cy=checkout-dialog-billing]').within(() => {
    // Not charged yet, and the price can be changed all the same.
    cy.contains('Not charged yet', { timeout: 15000 }).should('be.visible')
    cy.get('[data-cy=appt-visit-change-price]').click()
    cy.get('[data-cy=appt-special-price-input]').should('be.focused').type(price)
    // A reason prints on the receipt, so it is asked for -- in words, not by
    // a button that does nothing.
    cy.get('[data-cy=appt-special-price-save]').should('be.disabled')
    cy.get('[data-cy=appt-special-price-needs-reason]').should('be.visible')
    cy.get('[data-cy=appt-special-price-reason-Mayores]').click()
    cy.get('[data-cy=appt-special-price-needs-reason]').should('not.exist')
    cy.get('[data-cy=appt-special-price-save]').should('not.be.disabled').click()
  })
}

describe('Changing the price in the appointment popup', () => {
  it('reprices a visit not yet charged, and the quick charge takes the new amount', () => {
    seed('Precio', 'Especial').then(({ account, appointmentId }) => {
      cy.login(account.email, account.password)
      openSalida('Precio Especial')
      cy.get('[data-cy=checkout-dialog]').within(() => {
        cy.contains('[data-cy=checkout-money]', 'Charge 45,00 €', { timeout: 15000 }).should('exist')
        setPrice('30')
        // The receipt now carries it, the normal price struck through beside it.
        cy.get('[data-cy=checkout-dialog-billing]').within(() => {
          cy.get('[data-cy=appt-receipt-status]', { timeout: 15000 }).should('contain', 'Unpaid')
          cy.contains('li', 'precio especial: Mayores').should(($li) => expect(textOf($li)).to.contain('30,00 €').and.contain('45,00 €'))
        })
        cy.get('[data-cy=checkout-dialog-billing-back]').click()
        cy.contains('[data-cy=checkout-money]', 'Charge 30,00 €', { timeout: 15000 }).should('have.attr', 'aria-checked', 'true')
        // The amount in the title is Intl's, with a no-break space before the €.
        cy.get('[data-cy=checkout-dialog-primary]').should(($b) => expect(($b.attr('title') ?? '').replace(/\s+/g, ' ')).to.contain('30,00 €'))
        cy.get('[data-cy=checkout-dialog-primary]').should('contain', 'Process').click()
      })
      cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')

      cy.task<any[]>('db:invoicesForAppointment', { appointmentId }).then((invoices) => {
        expect(invoices, 'one receipt').to.have.length(1)
        expect(invoices[0].status).to.eq('paid')
        expect(invoices[0].total_cents).to.eq(3000)
        expect(invoices[0].payments.map((p: any) => p.amount_cents)).to.deep.equal([3000])
        cy.task<any[]>('db:selectRows', { table: 'invoice_line_items', columns: 'price_cents, list_price_cents, price_change_reason', match: { invoice_id: invoices[0].id } }).then((lines) => {
          expect(lines).to.deep.equal([{ price_cents: 3000, list_price_cents: 4500, price_change_reason: 'Mayores' }])
        })
      })
    })
  })

  // «Cambiar precio» in the quick charge itself (canvas CtDChVYB…, option A),
  // as drawn: no trip to the detailed charge for a special price.
  it('reprices from inside the quick charge, without leaving it', () => {
    seed('Precio', 'Rapido').then(({ account, appointmentId }) => {
      cy.login(account.email, account.password)
      openSalida('Precio Rapido')
      cy.get('[data-cy=checkout-dialog]').within(() => {
        cy.get('[data-cy=checkout-visit-price]', { timeout: 15000 }).should(($r) => expect(textOf($r)).to.contain('Ajuste').and.contain('45,00 €'))
        cy.get('[data-cy=checkout-change-price]').click()
        cy.get('[data-cy=appt-special-price-input]').should('be.focused').type('30')
        cy.get('[data-cy=appt-special-price-save]').should('be.disabled')
        cy.get('[data-cy=appt-special-price-reason-Estudiante]').click()
        cy.get('[data-cy=appt-special-price-save]').should('not.be.disabled').click()
        // Still the quick charge, now at the new price, the old one struck through.
        cy.get('[data-cy=checkout-visit-price]', { timeout: 15000 }).should(($r) => expect(textOf($r)).to.contain('30,00 €').and.contain('45,00 €').and.contain('Estudiante'))
        cy.get('[data-cy=appt-line-price-editor]').should('not.exist')
        cy.contains('[data-cy=checkout-money]', 'Charge 30,00 €').should('have.attr', 'aria-checked', 'true')
        cy.get('[data-cy=checkout-dialog-primary]').should('contain', 'Process').click()
      })
      cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')

      cy.task<any[]>('db:invoicesForAppointment', { appointmentId }).then((invoices) => {
        expect(invoices, 'one receipt').to.have.length(1)
        expect(invoices[0].status).to.eq('paid')
        expect(invoices[0].total_cents).to.eq(3000)
        expect(invoices[0].payments.map((p: any) => p.amount_cents)).to.deep.equal([3000])
        cy.task<any[]>('db:selectRows', { table: 'invoice_line_items', columns: 'price_cents, list_price_cents, price_change_reason', match: { invoice_id: invoices[0].id } }).then((lines) => {
          expect(lines).to.deep.equal([{ price_cents: 3000, list_price_cents: 4500, price_change_reason: 'Estudiante' }])
        })
      })
    })
  })

  it('takes 0 €: settled with nothing paid, the visit done, as a free visit is', () => {
    seed('Precio', 'Cero').then(({ account, patientId, appointmentId }) => {
      cy.login(account.email, account.password)
      openSalida('Precio Cero')
      cy.get('[data-cy=checkout-dialog]').within(() => {
        setPrice('0')
        cy.get('[data-cy=checkout-dialog-billing]').within(() => {
          cy.get('[data-cy=appt-receipt-status]', { timeout: 15000 }).should('contain', 'Paid')
          cy.contains('li', 'precio especial: Mayores').should(($li) => expect(textOf($li)).to.contain('0,00 €').and.contain('45,00 €'))
        })
        cy.get('[data-cy=checkout-dialog-billing-back]').click()
        cy.get('[data-cy=checkout-dialog-nothing-to-charge]', { timeout: 15000 }).should('contain', 'Charged.')
        cy.get('[data-cy=visit-checkout]').should('not.exist')
      })

      cy.task<any[]>('db:invoicesForAppointment', { appointmentId }).then((invoices) => {
        expect(invoices, 'one receipt').to.have.length(1)
        expect(invoices[0].status).to.eq('paid')
        expect(invoices[0].total_cents).to.eq(0)
        expect(invoices[0].payments, 'nothing was paid').to.have.length(0)
      })
      // A factura is issued per payment, and there is none; no bono was touched.
      cy.task<unknown[]>('db:facturasFor', { patientId }).should('have.length', 0)
      cy.task<unknown[]>('db:selectRows', { table: 'package_sessions', columns: 'id', match: { appointment_id: appointmentId } }).should('have.length', 0)
      cy.task<any>('db:appointmentById', { appointmentId }).its('status').should('eq', 'completed')
    })
  })

  // The detailed charge used to take the footer's button with it, so a visit
  // repriced to 0 € there had nothing left to press for its next visit.
  it('books the next visit with the detailed charge open, after a 0 € price', () => {
    seed('Cero', 'Siguiente').then(({ account, patientId, appointmentId }) => {
      cy.login(account.email, account.password)
      openSalida('Cero Siguiente')
      cy.get('[data-cy=checkout-dialog]').within(() => {
        setPrice('0')
        cy.get('[data-cy=appt-receipt-status]', { timeout: 15000 }).should('contain', 'Paid')
        // Still in the detailed charge: the button is there, and only books.
        cy.get('[data-cy=checkout-dialog-billing]').should('be.visible')
        cy.get('[data-cy=checkout-dialog-primary]').should('contain', 'Done')
        cy.get('[data-cy=checkout-slot][data-state=free], [data-cy=checkout-slot][data-state=plan]').first().click()
        cy.get('[data-cy=checkout-dialog-primary]').should('have.attr', 'title').and('contain', 'Book')
        cy.get('[data-cy=checkout-dialog-primary]').click()
      })
      cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')
      cy.task<{ id: string; status: string }[]>('db:selectRows', { table: 'appointments', columns: 'id, status', match: { patient_id: patientId } }).then((rows) => {
        expect(rows.find((r) => r.id === appointmentId)!.status).to.eq('completed')
        expect(rows.filter((r) => r.id !== appointmentId).map((r) => r.status), 'the next visit').to.deep.equal(['booked'])
      })
    })
  })

  // Not charged yet: the button books the next visit and leaves the charge
  // to the detailed one's own button -- it never charges from behind it.
  it('does not charge from the footer while the detailed charge is open', () => {
    seed('Detalle', 'Abierto').then(({ account, patientId, appointmentId }) => {
      cy.login(account.email, account.password)
      openSalida('Detalle Abierto')
      cy.get('[data-cy=checkout-dialog]').within(() => {
        cy.get('[data-cy=checkout-details]', { timeout: 15000 }).click()
        cy.contains('Not charged yet', { timeout: 15000 }).should('be.visible')
        cy.get('[data-cy=checkout-dialog-primary]').should('not.exist')
        cy.get('[data-cy=checkout-slot][data-state=free], [data-cy=checkout-slot][data-state=plan]').first().click()
        cy.get('[data-cy=checkout-dialog-primary]').should('contain', 'Book').and('not.contain', 'Charge').click()
      })
      cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')
      cy.task<any[]>('db:invoicesForAppointment', { appointmentId }).should('have.length', 0)
      cy.task<{ id: string }[]>('db:selectRows', { table: 'appointments', columns: 'id', match: { patient_id: patientId, status: 'booked' } }).should('have.length', 2)
    })
  })

  it('marks the upcoming visits with their type colour', () => {
    seed('Barra', 'Proxima').then(({ account, patientId, typeId }) => {
      cy.task('db:createAppointment', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        patientId,
        practitionerId: account.teamMemberId,
        startsAt: inDays(7),
        appointmentTypeId: typeId,
      })
      cy.login(account.email, account.password)
      openSalida('Barra Proxima')
      cy.get('[data-cy=checkout-dialog-future]', { timeout: 15000 })
        .should('have.length', 1)
        .find('[data-cy=appt-type-bar]')
        .should('have.attr', 'data-state', 'held')
        .and('have.attr', 'style')
        .and('contain', '--type-color: #8b5cf6')
    })
  })
})

// «Dividir el pago» inside the quick charge (canvas CtDChVYB…, option A):
// part in cash, the rest by card, in the same card and one press -- the last
// part is always the rest, and nothing is charged while the parts add up to
// more than is due.
describe('Splitting the payment in the quick charge', () => {
  it('charges part in cash and the rest by card, one payment each', () => {
    seed('Pago', 'Dividido').then(({ account, appointmentId }) => {
      cy.login(account.email, account.password)
      openSalida('Pago Dividido')
      cy.get('[data-cy=checkout-dialog]').within(() => {
        cy.contains('[data-cy=checkout-money]', 'Charge 45,00 €', { timeout: 15000 }).should('have.attr', 'aria-checked', 'true')
        cy.get('[data-cy=checkout-split-add]').should('contain', 'Split between methods').click()
        cy.get('[data-cy=checkout-split-part]').should('have.length', 2)
        cy.get('[data-cy=checkout-split-method]').eq(0).select('cash')
        cy.get('[data-cy=checkout-split-method]').eq(1).select('card')

        // More than is due: said, and nothing to process.
        cy.get('[data-cy=checkout-split-amount]').type('50')
        cy.get('[data-cy=checkout-split-error]').should('contain', 'more than')
        cy.get('[data-cy=checkout-split-rest]').should(($r) => expect(textOf($r)).to.contain('0,00 €'))

        cy.get('[data-cy=checkout-split-amount]').clear().type('20')
        cy.get('[data-cy=checkout-split-error]').should('not.exist')
        cy.get('[data-cy=checkout-split-rest]').should(($r) => expect(textOf($r)).to.contain('25,00 €'))
        cy.get('[data-cy=checkout-dialog-primary]').should(($b) => {
          const title = ($b.attr('title') ?? '').replace(/\s+/g, ' ')
          expect(title).to.contain('20,00 € by cash').and.contain('25,00 € by card')
        })
        cy.get('[data-cy=checkout-dialog-primary]').should('contain', 'Process').click()
      })
      cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')

      cy.task<any[]>('db:invoicesForAppointment', { appointmentId }).then((invoices) => {
        expect(invoices, 'one receipt').to.have.length(1)
        expect(invoices[0].status).to.eq('paid')
        const payments = invoices[0].payments.map((p: any) => `${p.method}:${p.amount_cents}`).sort()
        expect(payments).to.deep.equal(['card:2500', 'cash:2000'])
      })
    })
  })

  it('goes back to one method when a part is taken off', () => {
    seed('Pago', 'Unico').then(({ account }) => {
      cy.login(account.email, account.password)
      openSalida('Pago Unico')
      cy.get('[data-cy=checkout-dialog]').within(() => {
        cy.get('[data-cy=checkout-split-add]', { timeout: 15000 }).click()
        cy.get('[data-cy=checkout-split-part]').should('have.length', 2)
        cy.get('[data-cy=checkout-split-add]').should('contain', 'Another method').click()
        cy.get('[data-cy=checkout-split-part]').should('have.length', 3)
        cy.get('[data-cy=checkout-split-remove]').eq(2).click()
        cy.get('[data-cy=checkout-split-remove]').eq(1).click()
        cy.get('[data-cy=checkout-split]').should('not.exist')
        cy.get('[data-cy=checkout-method]').should('be.visible')
      })
    })
  })
})
