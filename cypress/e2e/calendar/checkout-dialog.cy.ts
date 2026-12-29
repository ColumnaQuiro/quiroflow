// The visit's "salida" (CalendarCheckoutDialog): with the patient in the
// clinic, a click on their visit opens one screen that charges the visit and
// books the next one, behind one button -- where the panel took five clicks
// (open, check in, process, book next, book).
//
// The suite pins clicks to the full panel (cypress/support/e2e.ts); this spec
// takes the app's own behaviour, where every click opens the salida.
import { seedVisit } from '../../support/calendar'

// Checked in ten minutes ago: in the clinic now, whatever hour the suite runs.
function tenMinutesAgo(): string {
  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)
  return new Date(Math.max(startOfToday.getTime(), Date.now() - 10 * 60000)).toISOString()
}

// Five minutes ago, or midnight: today and not over, whatever hour the suite runs.
function justStarted(): string {
  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)
  return new Date(Math.max(startOfToday.getTime(), Date.now() - 5 * 60000)).toISOString()
}

// `practitionerId`: the calendar's tab, where the clinic has more than one
// practitioner (it shows one at a time, and may open on the other one).
function openSalida(name: string, practitionerId?: string) {
  cy.visit('/calendar', {
    onBeforeLoad: (win) => {
      win.localStorage.setItem('quiroflow-calendar-view-mode', 'day')
      win.localStorage.setItem('quiroflow-calendar-click-opens-panel', '0')
      if (practitionerId) win.localStorage.setItem('quiroflow-calendar-practitioner', practitionerId)
    },
  })
  cy.contains('[data-cy=appt-block]', name, { timeout: 20000 }).click()
}

describe('The one-screen checkout', () => {
  it('charges the visit and books the next one in one press', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 30, defaultPriceCents: 4500 }).then((type) => {
        const startsAt = tenMinutesAgo()
        seedVisit(account, null, 'Salida', 'Rapida', 10, 0, { appointmentTypeId: type.id, startsAt, checkedIn: true, checkedInAt: startsAt }).then(({ patientId }) => {
          cy.login(account.email, account.password)
          cy.visit('/calendar', {
            onBeforeLoad: (win) => {
              win.localStorage.setItem('quiroflow-calendar-view-mode', 'day')
              win.localStorage.setItem('quiroflow-calendar-click-opens-panel', '0')
            },
          })
          cy.contains('[data-cy=appt-block]', 'Salida Rapida', { timeout: 20000 }).click()

          cy.get('[data-cy=checkout-dialog]').within(() => {
            cy.get('[data-cy=checkout-money]', { timeout: 15000 }).should('have.attr', 'aria-checked', 'true')
            // Nothing is ticked until the desk picks a time: the button only charges.
            cy.get('[data-cy=checkout-slot]').should('have.length.greaterThan', 0)
            cy.get('[data-cy=checkout-slot][data-state=picked]').should('not.exist')
            cy.get('[data-cy=checkout-pick-hint]').should('be.visible')
            cy.get('[data-cy=checkout-dialog-primary]').should('have.attr', 'title').and('contain', 'Charge').and('not.contain', 'book')
            // The next visit is of this one's type unless another is chosen.
            cy.get('[data-cy=checkout-next-type]').should('have.value', type.id)
            cy.get('[data-cy=checkout-slot][data-state=free], [data-cy=checkout-slot][data-state=plan]').first().click()
            cy.get('[data-cy=checkout-slot][data-state=picked]').should('have.length', 1).and('have.attr', 'aria-checked', 'true')
            // One button, whatever is ticked: what it does is its tooltip.
            cy.get('[data-cy=checkout-dialog-charge-only]').should('not.exist')
            cy.get('[data-cy=checkout-dialog-primary]').should('have.attr', 'title').and('contain', 'Charge').and('contain', 'book')
            cy.get('[data-cy=checkout-dialog-primary]').should('contain', 'Process').click()
          })
          cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')

          cy.task<{ status: string; total_cents: number }[]>('db:selectRows', { table: 'invoices', columns: 'status, total_cents', match: { patient_id: patientId } }).then((invoices) => {
            expect(invoices.map((i) => i.status)).to.deep.equal(['paid'])
            expect(invoices[0]!.total_cents).to.eq(4500)
          })
          cy.task<{ status: string; starts_at: string; appointment_type_id: string | null }[]>('db:selectRows', { table: 'appointments', columns: 'status, starts_at, appointment_type_id', match: { patient_id: patientId } }).then((visits) => {
            expect(visits).to.have.length(2)
            expect(visits.filter((v) => v.status === 'completed')).to.have.length(1)
            const next = visits.find((v) => v.status === 'booked')!
            expect(new Date(next.starts_at).getTime(), 'the next visit is ahead').to.be.greaterThan(Date.now())
            expect(next.appointment_type_id, 'booked as the same type').to.eq(type.id)
          })
        })
      })
    })
  })
  // A clinic that checks patients in: a visit nobody has marked opens with
  // "Marcar llegada" as the main button, "Procesar" beside it.
  it('leads with check-in where the clinic marks arrivals', () => {
    cy.seedStaffAccount().then((account) => {
      seedVisit(account, null, 'Llega', 'Ahora', 10, 0, { startsAt: justStarted(), durationMinutes: 45 }).then(({ appointmentId }) => {
        cy.login(account.email, account.password)
        openSalida('Llega Ahora')
        cy.get('[data-cy=checkout-dialog]').within(() => {
          cy.get('[data-cy=checkout-dialog-charge]').should('be.visible')
          cy.get('[data-cy=checkout-dialog-primary]').should('not.exist')
          cy.get('[data-cy=checkout-dialog-checkin]').should('contain', 'Mark arrived').click()
        })
        cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')
        cy.task<{ checked_in_at: string | null }[]>('db:selectRows', { table: 'appointments', columns: 'checked_in_at', match: { id: appointmentId } }).then((rows) => {
          expect(rows[0]!.checked_in_at, 'checked in').to.be.a('string')
        })
      })
    })
  })

  // One that does not: the same visit leads with the charge, and arrival is
  // not offered as a step at all.
  it('leads with the charge where the clinic does not check in', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:updateRows', { table: 'accounts', values: { calendar_flow_steps: [] }, match: { id: account.accountId } })
      seedVisit(account, null, 'Paga', 'Directo', 10, 0, { startsAt: justStarted(), durationMinutes: 45 }).then(() => {
        cy.login(account.email, account.password)
        openSalida('Paga Directo')
        cy.get('[data-cy=checkout-dialog]').within(() => {
          cy.get('[data-cy=checkout-dialog-primary]', { timeout: 15000 }).should('be.visible')
          cy.get('[data-cy=checkout-dialog-checkin]').should('not.exist')
          cy.get('[data-cy=checkout-step-arrived]').should('not.exist')
          // The retired steps are never offered.
          cy.get('[data-cy=checkout-step-withp]').should('not.exist')
          cy.get('[data-cy=checkout-step-checkout]').should('not.exist')
        })
      })
    })
  })

  // Cancelling happens in the salida's own window, not the side panel:
  // back returns to the salida, confirming cancels and closes.
  it('cancels the visit inside the window', () => {
    cy.seedStaffAccount().then((account) => {
      seedVisit(account, null, 'Cancela', 'Aqui', 10, 0, { startsAt: justStarted(), durationMinutes: 45 }).then(({ appointmentId }) => {
        cy.login(account.email, account.password)
        openSalida('Cancela Aqui')
        cy.get('[data-cy=checkout-dialog]').within(() => {
          cy.get('[data-cy=checkout-dialog-cancel]', { timeout: 15000 }).click()
          cy.get('[data-cy=cancel-sheet]').should('be.visible')
          cy.get('[data-cy=cancel-back]').click()
          cy.get('[data-cy=cancel-sheet]').should('not.exist')
          cy.get('[data-cy=checkout-dialog-cancel]').click()
          cy.get('[data-cy=confirm-cancel]').should('not.be.disabled').click()
        })
        cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')
        cy.get('[data-cy=appt-sheet]').should('not.exist')
        cy.task<{ status: string }[]>('db:selectRows', { table: 'appointments', columns: 'status', match: { id: appointmentId } }).then((rows) => {
          expect(rows[0]!.status).to.eq('cancelled')
        })
      })
    })
  })

  // One view, no tabs: the visit's facts in the first column, its history in
  // one line under the header, the no-show in the footer -- no side panel.
  it('shows the visit, its charge and the next one at once, and marks a no-show', () => {
    cy.seedStaffAccount().then((account) => {
      seedVisit(account, null, 'Falta', 'Hoy', 10, 0, { startsAt: justStarted(), durationMinutes: 45 }).then(({ appointmentId }) => {
        cy.login(account.email, account.password)
        openSalida('Falta Hoy')
        cy.get('[data-cy=checkout-dialog]').within(() => {
          cy.get('[role=tablist]').should('not.exist')
          cy.get('[data-cy=checkout-dialog-cita]', { timeout: 15000 }).find('[data-cy=appt-embedded]').should('be.visible').within(() => {
            cy.get('[data-cy=appt-sheet-when]').should('be.visible')
          })
          cy.get('[data-cy=checkout-dialog-cobro]').should('be.visible')
          cy.get('[data-cy=checkout-dialog-next]').should('be.visible')
          // Where it stands and what happened, in one line; the header's
          // history icon says who.
          cy.get('[data-cy=stage-track]').should('contain', 'Booked')
          cy.get('[data-cy=checkout-dialog-history-all]').click()
          cy.get('[data-cy=checkout-dialog-history]').should('be.visible').and('contain', 'Booked')
          cy.get('[data-cy=checkout-dialog-history-all]').click()
          cy.get('[data-cy=checkout-dialog-history]').should('not.exist')
          cy.get('[data-cy=checkout-dialog-no-show]').click()
        })
        cy.get('[data-cy=appt-sheet]').should('not.exist')
        cy.task<{ status: string }[]>('db:selectRows', { table: 'appointments', columns: 'status', match: { id: appointmentId } }).then((rows) => {
          expect(rows[0]!.status).to.eq('no_show')
        })
      })
    })
  })

  // "Split the payment or change a price" opens the detailed charge in the
  // Cobro column itself, with a way back to the quick one.
  it('opens the detailed charge inside the window', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 30, defaultPriceCents: 4500 }).then((type) => {
        const startsAt = tenMinutesAgo()
        seedVisit(account, null, 'Divide', 'Pago', 10, 0, { appointmentTypeId: type.id, startsAt, checkedIn: true, checkedInAt: startsAt }).then(() => {
          cy.login(account.email, account.password)
          openSalida('Divide Pago')
          cy.get('[data-cy=checkout-dialog]').within(() => {
            cy.get('[data-cy=checkout-details]', { timeout: 15000 }).click()
            cy.get('[data-cy=checkout-dialog-cobro]').find('[data-cy=checkout-dialog-billing]').should('be.visible')
            cy.get('[data-cy=checkout-dialog-next]').should('be.visible')
            cy.get('[data-cy=checkout-dialog-primary]').should('not.exist')
            cy.get('[data-cy=checkout-dialog-billing-back]').click()
            cy.get('[data-cy=checkout-dialog-billing]').should('not.exist')
            cy.get('[data-cy=checkout-money]', { timeout: 15000 }).should('exist')
          })
          cy.get('[data-cy=appt-sheet]').should('not.exist')
        })
      })
    })
  })

  // The week of free times covers the quick case; "Elegir en el calendario"
  // is for the whole diary. The window closes, the time is picked on the
  // calendar itself -- no side panel -- and the window comes back with it
  // ticked, so its one button charges and books it.
  it('picks the next visit on the calendar and books it from the window', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 30, defaultPriceCents: 4500 }).then((type) => {
        const startsAt = tenMinutesAgo()
        seedVisit(account, null, 'Elige', 'Calendario', 10, 0, { appointmentTypeId: type.id, startsAt, checkedIn: true, checkedInAt: startsAt }).then(({ patientId, appointmentId }) => {
          cy.login(account.email, account.password)
          openSalida('Elige Calendario')
          cy.get('[data-cy=checkout-dialog]').find('[data-cy=checkout-book-on-calendar]', { timeout: 15000 }).should('contain.text', 'Pick on the calendar').click()

          // Picking: the window is gone and nothing opens in its place.
          cy.get('[data-cy=checkout-dialog]').should('not.exist')
          cy.get('[data-cy=create-sheet]').should('not.exist')
          cy.get('[data-cy=appt-sheet]').should('not.exist')
          cy.get('[data-cy=pick-next-banner]').should('contain', 'Elige Calendario').and('contain', 'Ajuste')

          // Cancelling the pick goes back to the window, as it was.
          cy.get('[data-cy=pick-next-cancel]').click()
          cy.get('[data-cy=pick-next-banner]').should('not.exist')
          cy.get('[data-cy=checkout-dialog]').find('[data-cy=checkout-book-on-calendar]', { timeout: 15000 }).click()
          cy.get('[data-cy=pick-next-banner]').should('be.visible')

          // Tomorrow at 09:30: the day grid is twelve hours (08:00-20:00) tall.
          const expected = new Date()
          expected.setDate(expected.getDate() + 1)
          expected.setHours(9, 30, 0, 0)
          cy.get('[aria-label="Next"]').click()
          cy.get('[data-cal-col]').first().then(($c) => {
            const px = $c[0]!.getBoundingClientRect().height / 12
            cy.wrap($c).click(30, px * 1.5 + 5)
          })
          // A day nobody works asks first, as a move there would.
          cy.get('[data-cy=checkout-dialog], [data-cy=confirm-dialog]', { timeout: 15000 }).then(($el) => {
            if ($el.is('[data-cy=confirm-dialog]')) cy.get('[data-cy=confirm-dialog-confirm]').click()
          })
          cy.get('[data-cy=pick-next-banner]').should('not.exist')

          cy.get('[data-cy=checkout-dialog]', { timeout: 15000 }).within(() => {
            cy.get('[data-cy=checkout-dialog-new]', { timeout: 15000 }).should('contain', '09:30')
            cy.get('[data-cy=checkout-dialog-primary]').should('have.attr', 'title').and('contain', 'Charge').and('contain', 'book').and('contain', '09:30')
            cy.get('[data-cy=checkout-dialog-primary]').should('contain', 'Process').click()
          })
          cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')

          cy.task<{ id: string; starts_at: string; status: string }[]>('db:selectRows', { table: 'appointments', columns: 'id, starts_at, status', match: { patient_id: patientId } }).then((rows) => {
            const next = rows.find((r) => r.id !== appointmentId)
            expect(next, 'the next visit').to.exist
            expect(new Date(next!.starts_at).getTime()).to.eq(expected.getTime())
            expect(next!.status).to.eq('booked')
          })
          cy.task<{ status: string }[]>('db:selectRows', { table: 'invoices', columns: 'status', match: { appointment_id: appointmentId } }).then((invoices) => {
            expect(invoices.map((i) => i.status)).to.deep.equal(['paid'])
          })
        })
      })
    })
  })

  // "Eliminar la cita", the footer's bin icon: the question used to open
  // inside a hidden tab, so nothing showed and nothing was deleted.
  // Several next visits at once, as the staff app books them (8 Dec 2026):
  // times ticked in the week stay ticked through "Elegir en el calendario",
  // the one picked there joins them, and the one button books them all.
  it('books several next visits in one press, from the week and the calendar', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 30, defaultPriceCents: 4500 }).then((type) => {
        const startsAt = tenMinutesAgo()
        seedVisit(account, null, 'Varias', 'Citas', 10, 0, { appointmentTypeId: type.id, startsAt, checkedIn: true, checkedInAt: startsAt }).then(({ patientId, appointmentId }) => {
          cy.login(account.email, account.password)
          openSalida('Varias Citas')
          cy.get('[data-cy=checkout-dialog]').within(() => {
            cy.get('[data-cy=checkout-slot][data-state=free], [data-cy=checkout-slot][data-state=plan]', { timeout: 15000 }).eq(0).click()
            cy.get('[data-cy=checkout-slot][data-state=free], [data-cy=checkout-slot][data-state=plan]').eq(0).click()
            cy.get('[data-cy=checkout-slot][data-state=picked]').should('have.length', 2)
            cy.get('[data-cy=checkout-dialog-new]').should('have.length', 2)
            // Unticked from the list as from the week.
            cy.get('[data-cy=checkout-dialog-new-remove]').first().click()
            cy.get('[data-cy=checkout-dialog-new]').should('have.length', 1)
            cy.get('[data-cy=checkout-slot][data-state=free], [data-cy=checkout-slot][data-state=plan]').eq(1).click()
            cy.get('[data-cy=checkout-dialog-new]').should('have.length', 2)
            cy.get('[data-cy=checkout-book-on-calendar]').click()
          })

          // Tomorrow, half a day from the visit's own time: the week offers the
          // times nearest to it, and one of those may already be ticked (on a
          // Sunday from 08:16 on, that was tomorrow at 09:30).
          const hour = new Date(startsAt).getHours() < 12 ? 15 : 9
          cy.get('[aria-label="Next"]').click()
          cy.get('[data-cal-col]').first().then(($c) => {
            const px = $c[0]!.getBoundingClientRect().height / 12
            cy.wrap($c).click(30, px * (hour + 0.5 - 8) + 5)
          })
          cy.get('[data-cy=checkout-dialog], [data-cy=confirm-dialog]', { timeout: 15000 }).then(($el) => {
            if ($el.is('[data-cy=confirm-dialog]')) cy.get('[data-cy=confirm-dialog-confirm]').click()
          })

          cy.get('[data-cy=checkout-dialog]', { timeout: 15000 }).within(() => {
            cy.get('[data-cy=checkout-dialog-new]', { timeout: 15000 }).should('have.length', 3).and('contain', hour === 9 ? '09:30' : '15:30')
            cy.get('[data-cy=checkout-dialog-primary]').should('have.attr', 'title').and('contain', 'book 3 visits')
            cy.get('[data-cy=checkout-dialog-primary]').should('contain', 'Process').click()
          })
          cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')

          cy.task<{ id: string; status: string; appointment_type_id: string | null }[]>('db:selectRows', { table: 'appointments', columns: 'id, status, appointment_type_id', match: { patient_id: patientId } }).then((rows) => {
            const next = rows.filter((r) => r.id !== appointmentId)
            expect(next, 'three next visits').to.have.length(3)
            expect(next.every((r) => r.status === 'booked' && r.appointment_type_id === type.id)).to.eq(true)
          })
        })
      })
    })
  })

  // Canvas "Profesional de la próxima cita", option B (14 Dec 2026): a tab per
  // practitioner, this visit's first, and «Cualquiera» with everyone's times.
  it('books the next visit with another practitioner from their tab', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ teamMemberId: string }>('db:createTeamMemberWithRole', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        roleName: 'Practitioner',
        email: `otra-${Date.now()}@test.quiroflow.local`,
        password: 'Test1234!',
        fullName: 'Otra Profesional',
        isPractitioner: true,
      }).then((other) => {
        cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 30, defaultPriceCents: 4500 }).then((type) => {
          const startsAt = tenMinutesAgo()
          seedVisit(account, null, 'Otro', 'Profesional', 10, 0, { appointmentTypeId: type.id, startsAt, checkedIn: true, checkedInAt: startsAt }).then(({ patientId, appointmentId }) => {
            cy.login(account.email, account.password)
            openSalida('Otro Profesional', account.teamMemberId)
            cy.get('[data-cy=checkout-dialog]').within(() => {
              // Opens on this visit's practitioner.
              cy.get(`[data-cy=checkout-next-who-${account.teamMemberId}]`, { timeout: 15000 }).should('have.attr', 'aria-selected', 'true')
              // «Cualquiera» marks each time with who has it.
              cy.get('[data-cy=checkout-next-who-any]').click()
              cy.contains('[data-cy=checkout-slot][data-state=free]', 'OP', { timeout: 15000 }).should('exist')
              cy.get(`[data-cy=checkout-next-who-${other.teamMemberId}]`).click()
              cy.get(`[data-cy=checkout-slot][data-state=free][data-who=${other.teamMemberId}]`, { timeout: 15000 }).first().click()
              cy.get('[data-cy=checkout-dialog-new-what]').should('contain', 'Otra Profesional')
              cy.get('[data-cy=checkout-dialog-primary]').click()
            })
            cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')
            cy.task<{ id: string; practitioner_id: string | null }[]>('db:selectRows', { table: 'appointments', columns: 'id, practitioner_id', match: { patient_id: patientId } }).then((rows) => {
              const next = rows.filter((r) => r.id !== appointmentId)
              expect(next, 'one next visit').to.have.length(1)
              expect(next[0]!.practitioner_id, 'with the other practitioner').to.eq(other.teamMemberId)
            })
          })
        })
      })
    })
  })

  it('deletes the visit from the footer on the first try', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 30, defaultPriceCents: 4500 }).then((type) => {
        const startsAt = tenMinutesAgo()
        seedVisit(account, null, 'Borra', 'Primera', 10, 0, { appointmentTypeId: type.id, startsAt, checkedIn: true, checkedInAt: startsAt }).then(({ appointmentId }) => {
          cy.login(account.email, account.password)
          openSalida('Borra Primera')
          cy.get('[data-cy=checkout-dialog]').within(() => {
            cy.get('[data-cy=checkout-dialog-delete]', { timeout: 15000 }).should('have.attr', 'title', 'Delete the appointment').click()
            cy.get('[data-cy=confirm-dialog]').should('be.visible').and('contain', 'Delete this appointment?')
            cy.get('[data-cy=confirm-dialog-confirm]').click()
          })
          cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')
          cy.task<{ deleted_at: string | null }[]>('db:selectRows', { table: 'appointments', columns: 'deleted_at', match: { id: appointmentId } }).its('0.deleted_at').should('not.eq', null)
          cy.contains('[data-cy=appt-block]', 'Borra Primera').should('not.exist')
        })
      })
    })
  })

  // The next visit's type: this one's by default, any other on request, and
  // the times offered and booked are that type's length.
  it('books the next visit as another type when the desk changes it', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 30, defaultPriceCents: 4500 }).then((ajuste) => {
        cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Revision', durationMinutes: 15, defaultPriceCents: 3000 }).then((revision) => {
          const startsAt = tenMinutesAgo()
          seedVisit(account, null, 'Cambia', 'Tipo', 10, 0, { appointmentTypeId: ajuste.id, startsAt, checkedIn: true, checkedInAt: startsAt }).then(({ patientId, appointmentId }) => {
            cy.login(account.email, account.password)
            openSalida('Cambia Tipo')
            cy.get('[data-cy=checkout-dialog]').within(() => {
              cy.get('[data-cy=checkout-next-type]', { timeout: 15000 }).should('have.value', ajuste.id).select(revision.id)
              cy.get('[data-cy=checkout-slot][data-state=free], [data-cy=checkout-slot][data-state=plan]').first().click()
              cy.get('[data-cy=checkout-dialog-new]').should('contain', 'Revision')
              cy.get('[data-cy=checkout-dialog-primary]').should('have.attr', 'title').and('contain', 'book')
              cy.get('[data-cy=checkout-dialog-primary]').should('contain', 'Process').click()
            })
            cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')
            cy.task<{ id: string; starts_at: string; ends_at: string; appointment_type_id: string | null }[]>('db:selectRows', { table: 'appointments', columns: 'id, starts_at, ends_at, appointment_type_id', match: { patient_id: patientId } }).then((rows) => {
              const next = rows.find((r) => r.id !== appointmentId)!
              expect(next.appointment_type_id).to.eq(revision.id)
              expect((new Date(next.ends_at).getTime() - new Date(next.starts_at).getTime()) / 60000, "the new type's length").to.eq(15)
            })
          })
        })
      })
    })
  })
  // The care plan ends with this visit: "Qué sigue" in Próxima cita, done by
  // the one button -- maintenance (with no template, the account's cadence:
  // one a month, no end) proposes times a month on and books one; discharge books nothing
  // and brings the patient back into Recalls. From the calendar nothing is
  // chosen to start with, so the button leaves the plan alone unless the desk
  // picks (from My Day's "Finish visit" maintenance is: plan-renewal.cy.ts).
  function endingPlanVisit(first: string, last: string) {
    return cy.seedStaffAccount().then((account) =>
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 30, defaultPriceCents: 4500 }).then((type) => {
        const startsAt = tenMinutesAgo()
        return seedVisit(account, null, first, last, 10, 0, { appointmentTypeId: type.id, startsAt, checkedIn: true, checkedInAt: startsAt }).then(({ patientId, appointmentId }) => {
          const daysAgo = (d: number) => {
            const at = new Date(startsAt)
            at.setDate(at.getDate() - d)
            return at.toISOString()
          }
          cy.task('db:insertRows', { table: 'care_plans', rows: [{ account_id: account.accountId, patient_id: patientId, name: 'Plan lumbar', frequency_value: 1, frequency_unit: 'week', visits_per_period: 1, total_visits: 3, started_at: daysAgo(20).slice(0, 10) }] })
          cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId, practitionerId: account.teamMemberId, appointmentTypeId: type.id, startsAt: daysAgo(14), status: 'completed' })
          cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId, practitionerId: account.teamMemberId, appointmentTypeId: type.id, startsAt: daysAgo(7), status: 'completed' })
          return cy.wrap({ account, patientId, appointmentId })
        })
      }),
    )
  }

  it('starts maintenance when the plan ends with this visit, and books its first time', () => {
    endingPlanVisit('Sigue', 'Viniendo').then(({ account, patientId, appointmentId }) => {
      cy.login(account.email, account.password)
      openSalida('Sigue Viniendo')
      cy.get('[data-cy=checkout-dialog]').within(() => {
        cy.get('[data-cy=checkout-plan-next]', { timeout: 15000 }).should('contain', 'The plan ends with this visit')
        // Nothing chosen: the plan is left as it is, and the type selector stays.
        for (const c of ['maintenance', 'new_plan', 'discharge']) cy.get(`[data-cy=checkout-plan-next-${c}]`).should('have.attr', 'aria-checked', 'false')
        cy.get('[data-cy=checkout-plan-none]').should('contain', 'Nothing chosen')
        cy.get('[data-cy=checkout-plan-summary]').should('not.exist')
        cy.get('[data-cy=checkout-next-type]').should('exist')
        cy.get('[data-cy=checkout-dialog-primary]').should('have.attr', 'title').and('not.contain', 'start')
        // Picked and picked again: unpicked.
        cy.get('[data-cy=checkout-plan-next-maintenance]').click().should('have.attr', 'aria-checked', 'true')
        cy.get('[data-cy=checkout-plan-next-maintenance]').click().should('have.attr', 'aria-checked', 'false')
        cy.get('[data-cy=checkout-plan-next-maintenance]').click().should('have.attr', 'aria-checked', 'true')
        cy.get('[data-cy=checkout-plan-none]').should('not.exist')
        // The type selector gives way to the plan chosen and its cadence.
        cy.get('[data-cy=checkout-plan-summary]').should('contain', 'Maintenance').and('contain', 'in 1 month')
        cy.get('[data-cy=checkout-next-type]').should('not.exist')
        cy.get('[data-cy=checkout-plan-change]').click()
        cy.get('[data-cy=checkout-next-type]').should('exist')
        cy.get('[data-cy=checkout-plan-change]').click()
        cy.get('[data-cy=checkout-slot][data-state=free], [data-cy=checkout-slot][data-state=plan]').first().click()
        cy.get('[data-cy=checkout-dialog-primary]').should('have.attr', 'title').and('contain', 'start Maintenance').and('contain', 'book')
        cy.get('[data-cy=checkout-dialog-primary]').should('contain', 'Process').click()
      })
      cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')
      cy.task<{ name: string; frequency_unit: string; total_visits: number | null }[]>('db:selectRows', { table: 'care_plans', columns: 'name, frequency_unit, total_visits', match: { patient_id: patientId } }).then((plans) => {
        expect(plans.map((p) => p.name).sort()).to.deep.equal(['Maintenance', 'Plan lumbar'])
        const next = plans.find((p) => p.name === 'Maintenance')!
        expect(next.frequency_unit).to.eq('month')
        expect(next.total_visits).to.eq(null)
      })
      cy.task<{ id: string; starts_at: string; status: string }[]>('db:selectRows', { table: 'appointments', columns: 'id, starts_at, status', match: { patient_id: patientId } }).then((rows) => {
        const next = rows.find((r) => r.id !== appointmentId && r.status === 'booked')
        expect(next, 'the first maintenance visit').to.exist
        expect(new Date(next!.starts_at).getTime(), 'about a month on').to.be.greaterThan(Date.now() + 20 * 86400000)
      })
    })
  })

  it('discharges instead: no time to book, back in Recalls', () => {
    endingPlanVisit('Alta', 'Hoy').then(({ account, patientId }) => {
      cy.login(account.email, account.password)
      openSalida('Alta Hoy')
      cy.get('[data-cy=checkout-dialog]').within(() => {
        cy.get('[data-cy=checkout-plan-next-discharge]', { timeout: 15000 }).should('have.attr', 'aria-checked', 'false').click().should('have.attr', 'aria-checked', 'true')
        cy.get('[data-cy=checkout-plan-discharge]').should('contain', 'Back in Recalls')
        cy.get('[data-cy=checkout-slot]').should('not.exist')
        cy.get('[data-cy=checkout-plan-summary]').should('not.exist')
        cy.get('[data-cy=checkout-dialog-primary]').should('have.attr', 'title').and('contain', 'discharge').and('not.contain', 'book')
        cy.get('[data-cy=checkout-dialog-primary]').should('contain', 'Process').click()
      })
      cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')
      cy.task<{ recall_snoozed_until: string | null }[]>('db:selectRows', { table: 'patients', columns: 'recall_snoozed_until', match: { id: patientId } }).then((rows) => {
        expect(rows[0]!.recall_snoozed_until, 'back in Recalls later').to.be.a('string')
      })
      cy.task<unknown[]>('db:selectRows', { table: 'care_plans', columns: 'id', match: { patient_id: patientId } }).should('have.length', 1)
    })
  })

  // From Mi Día's "Terminar visita" the note was signed on the way in; the
  // calendar passes nothing, so the status line says nothing about it.
  it('says nothing about a signed note when opened from the calendar', () => {
    cy.seedStaffAccount().then((account) => {
      seedVisit(account, null, 'Sin', 'Nota', 10, 0, { startsAt: justStarted(), durationMinutes: 45 }).then(() => {
        cy.login(account.email, account.password)
        openSalida('Sin Nota')
        cy.get('[data-cy=checkout-dialog]').within(() => {
          cy.get('[data-cy=checkout-dialog-chart]', { timeout: 15000 }).should('have.attr', 'title', 'Chart')
          cy.get('[data-cy=checkout-dialog-close]').should('have.attr', 'aria-label', 'Close')
          cy.get('[data-cy=checkout-dialog-note-signed]').should('not.exist')
        })
      })
    })
  })

  // Straight to the patient's conversation, and to a new one when nobody has
  // written yet: the link used to open an empty Inbox for them.
  it('opens the Inbox on this patient, with or without messages', () => {
    cy.seedStaffAccount().then((account) => {
      seedVisit(account, null, 'Con', 'Mensajes', 10, 0, { startsAt: justStarted(), durationMinutes: 45 }).then(({ patientId }) => {
        cy.login(account.email, account.password)
        openSalida('Con Mensajes')
        cy.get('[data-cy=checkout-dialog-inbox]', { timeout: 15000 }).click()
        cy.location('pathname', { timeout: 20000 }).should('eq', '/inbox')
        cy.location('search').should('contain', `open=${patientId}`)
        cy.contains("Con Mensajes hasn't written to you on WhatsApp yet", { timeout: 20000 }).should('be.visible')

        cy.task('db:createWhatsappMessage', { accountId: account.accountId, patientId, phoneNumber: '+34600000001', direction: 'inbound', bodyPreview: 'Llego cinco minutos tarde' })
        openSalida('Con Mensajes')
        cy.get('[data-cy=checkout-dialog-inbox]', { timeout: 15000 }).click()
        cy.location('pathname', { timeout: 20000 }).should('eq', '/inbox')
        cy.get('[data-cy=composer-text]', { timeout: 20000 }).should('be.visible')
      })
    })
  })
})
