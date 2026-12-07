import type { StaffAccount } from '../../support/commands'
import { todayAt } from '../../support/calendar'
import { openMyDayVisit } from '../../support/myday'

// Six permissions that were stored, seeded into every account and shown in the
// roles editor while nothing read them (or read them only halfway). Each test
// here flips one on a real role and checks what that person can then see and
// do -- in the browser, and where the database is the guard, against the
// database directly with the browser's own key.

const PASSWORD = 'Test1234!'

function member(account: StaffAccount, roleName: string, fullName: string, isPractitioner = false) {
  const email = `${roleName.replace(/\s/g, '').toLowerCase()}-${Date.now()}-${Math.floor(Math.random() * 1e5)}@example.test`
  // The owner already fills the plan's one included practitioner seat.
  if (isPractitioner) cy.setExtraProfessionals(account.accountId, 1)
  return cy
    .task<{ teamMemberId: string }>('db:createTeamMemberWithRole', { accountId: account.accountId, clinicId: account.clinicId, roleName, email, password: PASSWORD, fullName, isPractitioner })
    .then((m) => ({ email, teamMemberId: m.teamMemberId }))
}

function patient(account: StaffAccount, firstName: string, lastName: string) {
  return cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName, lastName })
}

function appointment(account: StaffAccount, patientId: string, practitionerId: string, startsAt: string) {
  return cy.task<{ id: string }>('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId, practitionerId, startsAt })
}

// Later today, but never past midnight.
function soonToday(minutes: number) {
  const d = new Date(Date.now() + minutes * 60000)
  const cap = new Date()
  cap.setHours(23, 55, 0, 0)
  return (d < cap ? d : cap).toISOString()
}

describe('Permissions that are enforced', () => {
  it('reports_own_only: reports count only their own appointments, and the clinic-wide ones are not offered', () => {
    cy.seedStaffAccount().then((account) => {
      // calendar_scope 'all' so the database would hand them every
      // appointment: what narrows the report is reports_own_only alone.
      cy.task('db:setRolePermissions', { accountId: account.accountId, roleName: 'Practitioner', patch: { calendar_scope: 'all', patients_scope: 'all', reports_access: true, reports_own_only: true } })
      member(account, 'Practitioner', 'Paula Propia', true).then((me) => {
        patient(account, 'Ana', 'Mia').then((p) => {
          appointment(account, p.id, me.teamMemberId, todayAt(9, 0))
          appointment(account, p.id, account.teamMemberId, todayAt(10, 0))
          appointment(account, p.id, account.teamMemberId, todayAt(11, 0))
        })

        cy.login(me.email, PASSWORD)
        cy.visit('/reports')
        cy.get('[data-cy=reports-own-only-note]').should('exist')
        cy.contains('a', 'Upcoming Visits').should('exist')
        cy.contains('a', 'Debtors').should('not.exist')
        cy.contains('a', 'Data Exports').should('not.exist')

        cy.visit('/reports/upcoming-visits')
        cy.contains('p', 'Total this month', { timeout: 20000 }).next().should('have.text', '1')

        cy.visit('/reports/appointment-distribution')
        cy.get('[data-cy=report-own-only]').should('exist')
        cy.get('[data-cy=report-practitioner-filter]').should('not.exist')

        // Typing the address is not a way round it.
        // It lands on the reports' own "no permission" page, which says why.
        cy.visit('/reports/debtors')
        cy.location('pathname', { timeout: 20000 }).should('eq', '/reports/no-access')
        cy.get('[data-cy=report-no-permission]').should('contain.text', 'about the whole clinic')

        // The owner is never narrowed, whatever their role says.
        cy.login(account.email, account.password)
        cy.visit('/reports/upcoming-visits')
        cy.contains('p', 'Total this month', { timeout: 20000 }).next().should('have.text', '3')
      })
    })
  })

  it('dashboard_scope: "own" shows only their own figures, "none" shows none', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:setRolePermissions', { accountId: account.accountId, roleName: 'Practitioner', patch: { calendar_scope: 'all', patients_scope: 'all', dashboard_scope: 'own' } })
      member(account, 'Practitioner', 'Paula Propia', true).then((me) => {
        patient(account, 'Ana', 'Mia').then((p) => appointment(account, p.id, me.teamMemberId, soonToday(20)))
        patient(account, 'Oscar', 'Ajeno').then((p) => appointment(account, p.id, account.teamMemberId, soonToday(25)))

        cy.login(me.email, PASSWORD)
        cy.visit('/dashboard')
        cy.get('[data-cy=report-own-only]').should('exist')
        // Their own visit today, not the owner's beside it: one visit this
        // week, all of it theirs.
        cy.get('[data-cy=panel-figure-visits] p', { timeout: 20000 }).first().should('have.text', '1')
        cy.get('[data-cy=panel-by-practitioner]').within(() => {
          cy.contains('Paula Propia').should('exist')
          cy.get('.tabular-nums').first().should('have.text', '1')
        })
        cy.get('[data-cy=panel-watch-list]').should('not.have.attr', 'aria-busy')
        // Money owed on bonos is the clinic's, and cannot be narrowed to one person.
        cy.get('[data-cy=watch-bonos]').should('not.exist')

        cy.task('db:setRolePermissions', { accountId: account.accountId, roleName: 'Practitioner', patch: { dashboard_scope: 'none' } })
        cy.visit('/dashboard')
        cy.get('[data-cy=dashboard-none]').should('contain.text', 'No figures on your dashboard')
        cy.get('[data-cy=panel-figures]').should('not.exist')
      })
    })
  })

  it('packages_edit: selling a bono needs it, and the database agrees', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPackageTemplate', { accountId: account.accountId, name: 'Bono 5', sessionCount: 5, priceCents: 20000 })
      // Seeded Front Desk sells bonos (20260925094121); take it away here.
      cy.task('db:setRolePermissions', { accountId: account.accountId, roleName: 'Front Desk', patch: { packages_edit: false } })
      member(account, 'Front Desk', 'Fran Frontdesk').then((me) => {
        patient(account, 'Bea', 'Bono').then((p) => {
          // Front Desk now has billing_access but neither billing_config nor packages_edit.
          cy.login(me.email, PASSWORD)
          cy.visit(`/patients/${p.id}?tab=money`)
          cy.get('[data-cy=packages-empty]', { timeout: 20000 }).should('contain.text', 'Your role does not include selling or editing bonos')
          cy.get('[data-cy=sell-package-form]').should('not.exist')
          cy.task('db:writeAsStaff', {
            email: me.email,
            password: PASSWORD,
            op: 'insertPackagePurchase',
            purchase: { account_id: account.accountId, patient_id: p.id, package_name: 'Bono 5', sessions_total: 5, price_cents: 20000, owed_cents: 20000 },
          }).its('error').should('match', /row-level security/)

          cy.task('db:setRolePermissions', { accountId: account.accountId, roleName: 'Front Desk', patch: { packages_edit: true } })
          cy.reload()
          // By value: the label's price carries formatEur's non-breaking space.
          cy.get('[data-cy=sell-package-form] select', { timeout: 20000 })
            .first()
            .contains('option', 'Bono 5')
            .invoke('attr', 'value')
            .then((value) => cy.get('[data-cy=sell-package-form] select').first().select(value!))
          cy.get('[data-cy=sell-package-form]').contains('button', /^Sell$/).click()
          cy.contains('button', 'Selling…').should('not.exist')
          cy.task('db:packagePurchasesFor', { patientId: p.id }).then((rows: any) => {
            expect(rows).to.have.length(1)
            expect(rows[0].package_name).to.eq('Bono 5')
            expect(rows[0].created_by).to.eq(me.teamMemberId)
          })
        })
      })
    })
  })

  it('billing_history_view: without it the Money tab is not there', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:setRolePermissions', { accountId: account.accountId, roleName: 'Front Desk', patch: { billing_history_view: false } })
      member(account, 'Front Desk', 'Fran Frontdesk').then((me) => {
        patient(account, 'Hugo', 'Historial').then((p) => {
          cy.task('db:createInvoice', { accountId: account.accountId, patientId: p.id, totalCents: 4500, status: 'unpaid' })
          cy.login(me.email, PASSWORD)
          cy.visit(`/patients/${p.id}?tab=money`)
          // By id: "Money" is also the sidebar's section heading.
          cy.get('#tab-overview', { timeout: 20000 }).should('exist')
          cy.get('#tab-money').should('not.exist')
          cy.contains('Account Ledger').should('not.exist')

          cy.task('db:setRolePermissions', { accountId: account.accountId, roleName: 'Front Desk', patch: { billing_history_view: true } })
          cy.reload()
          cy.get('#tab-money', { timeout: 20000 }).should('exist')
        })
      })
    })
  })

  // Any tag, since 20260925094121: the bono-only rule protected nothing,
  // because QuiroFlow never writes bono tags and none matched in production.
  it('patients_tags_remove: without it no tag comes off, but tags can still be added', () => {
    cy.seedStaffAccount().then((account) => {
      // Seeded Front Desk has it now (so nobody lost it); take it away here.
      cy.task('db:setRolePermissions', { accountId: account.accountId, roleName: 'Front Desk', patch: { patients_tags_remove: false } })
      member(account, 'Front Desk', 'Fran Frontdesk').then((me) => {
        patient(account, 'Tomás', 'Tags').then((p) => {
          cy.task('db:setPatientTags', { patientId: p.id, tags: ['2X3 1X6', 'VIP'] })
          cy.login(me.email, PASSWORD)
          cy.visit(`/patients/${p.id}?tab=clinical`)
          // Opens straight into the form: the tags are editable at once.
          cy.contains('button', 'Edit clinical details', { timeout: 20000 }).click()
          cy.get('[data-cy=patient-tag][data-tag="VIP"] [data-cy=patient-tag-remove]').should('not.exist')
          cy.get('[data-cy=patient-tag][data-tag="VIP"] [data-cy=patient-tag-locked]').should('exist')
          cy.get('[data-cy=patient-tag][data-tag="2X3 1X6"] [data-cy=patient-tag-remove]').should('not.exist')

          // The database refuses a removal directly too, and still allows adding.
          cy.task('db:writeAsStaff', { email: me.email, password: PASSWORD, op: 'setPatientTags', patientId: p.id, tags: ['2X3 1X6'] })
            .its('error')
            .should('contain', 'cannot remove patient tags')
          cy.task('db:writeAsStaff', { email: me.email, password: PASSWORD, op: 'setPatientTags', patientId: p.id, tags: ['2X3 1X6', 'VIP', 'Nuevo'] }).its('error').should('eq', null)
          cy.task('db:patientTags', { patientId: p.id }).should('deep.equal', ['2X3 1X6', 'VIP', 'Nuevo'])

          cy.task('db:setRolePermissions', { accountId: account.accountId, roleName: 'Front Desk', patch: { patients_tags_remove: true } })
          cy.task('db:writeAsStaff', { email: me.email, password: PASSWORD, op: 'setPatientTags', patientId: p.id, tags: [] }).its('error').should('eq', null)
          cy.task('db:patientTags', { patientId: p.id }).should('deep.equal', [])
        })
      })
    })
  })

  it('calendar_read_only: no controls to change anything, and the database refuses a delete', () => {
    cy.seedStaffAccount().then((account) => {
      // appointments_delete stays on: read-only has to win over it.
      cy.task('db:setRolePermissions', { accountId: account.accountId, roleName: 'Front Desk', patch: { calendar_read_only: true, appointments_delete: true } })
      member(account, 'Front Desk', 'Fran Frontdesk').then((me) => {
        patient(account, 'Rita', 'Lectura').then((p) => {
          appointment(account, p.id, account.teamMemberId, todayAt(12, 0)).then((appt) => {
            cy.login(me.email, PASSWORD)
            cy.visit('/calendar')
            cy.get('[data-cy=calendar-read-only]', { timeout: 20000 }).should('exist')
            cy.calendarView('day')
            cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')
            // The top bar's "+" offers no appointment to a read-only calendar.
            cy.get('body').then(($body) => {
              if ($body.find('[data-cy=new-menu]').length) cy.clickUntil('[data-cy=new-menu]', '[data-cy=new-menu-list]')
            })
            cy.get('[data-cy=new-menu-appointment]').should('not.exist')
            cy.contains('[data-cy=appt-block]', 'Rita Lectura', { timeout: 20000 }).click()
            cy.get('[data-cy=appt-sheet]').within(() => {
              cy.get('[data-cy=appt-read-only]').should('exist')
              cy.get('[data-cy=appt-edit]').should('not.exist')
              cy.get('[data-cy=cancel-appointment]').should('not.exist')
              cy.get('[data-cy=move-appointment]').should('not.exist')
              cy.get('[data-cy=advance-stage]').should('not.exist')
              cy.get('[data-cy=delete-appointment]').should('not.exist')
            })

            cy.task('db:writeAsStaff', { email: me.email, password: PASSWORD, op: 'deleteAppointment', appointmentId: appt.id }).its('rows').should('eq', 0)
            cy.task('db:writeAsStaff', { email: me.email, password: PASSWORD, op: 'softDeleteAppointment', appointmentId: appt.id }).its('rows').should('eq', 0)
            cy.task('db:appointmentById', { appointmentId: appt.id }).its('deleted_at').should('eq', null)
          })
        })
      })
    })
  })

  it('calendar_read_only on My Day: signs the note, says why the visit stays open, and does not offer to complete it', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:setRolePermissions', { accountId: account.accountId, roleName: 'Practitioner', patch: { calendar_scope: 'own', calendar_read_only: true, visit_notes_access: true, visit_notes_edit: true } })
      member(account, 'Practitioner', 'Paula Lectura', true).then((me) => {
        patient(account, 'Olga', 'Firma').then((p) => {
          appointment(account, p.id, me.teamMemberId, todayAt(11, 0)).then((appt) => {
            cy.intercept({ url: '**/rest/v1/appointments*', method: 'PATCH' }).as('appointmentWrite')
            cy.login(me.email, PASSWORD)
            cy.visit('/practitioner')
            openMyDayVisit('Olga Firma')
            cy.get('[data-cy=soap-subjective]').type('Pain 2/10.')
            cy.get('[data-cy=myday-sign]').should('have.text', 'Sign note').click()
            cy.contains('read-only calendar, so the front desk marks the visit complete').should('be.visible')
            cy.contains("couldn't be marked complete").should('not.exist')
            // Signed is this role's part done: the note closes, without
            // claiming the visit was completed.
            cy.get('[data-cy=soap-subjective]').should('not.exist')
            cy.contains('visit completed').should('not.exist')
            cy.task<{ body: string }[]>('db:selectRows', { table: 'visit_notes', columns: 'body', match: { appointment_id: appt.id } }).its('0.body').should('include', 'Pain 2/10.')
            cy.task('db:appointmentById', { appointmentId: appt.id }).its('status').should('eq', 'booked')
            // No write the database was always going to refuse.
            cy.get('@appointmentWrite.all').should('have.length', 0)
          })
        })
      })
    })
  })

  it('appointments_delete: the panel\'s delete needs it, and so does the database', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:setRolePermissions', { accountId: account.accountId, roleName: 'Practitioner', patch: { calendar_scope: 'all', patients_scope: 'all', appointments_delete: false } })
      member(account, 'Practitioner', 'Paula Propia', true).then((me) => {
        patient(account, 'Dani', 'Borrado').then((p) => {
          appointment(account, p.id, me.teamMemberId, todayAt(12, 0)).then((appt) => {
            cy.login(me.email, PASSWORD)
            cy.visit('/calendar')
            cy.calendarView('day', { timeout: 20000 })
            cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')
            cy.contains('[data-cy=appt-block]', 'Dani Borrado', { timeout: 20000 }).click()
            cy.get('[data-cy=appt-sheet]').within(() => {
              cy.get('[data-cy=appt-edit]').should('exist')
              cy.get('[data-cy=delete-appointment]').should('not.exist')
            })
            cy.task('db:writeAsStaff', { email: me.email, password: PASSWORD, op: 'softDeleteAppointment', appointmentId: appt.id })
              .its('error')
              .should('contain', 'cannot delete appointments')
            cy.task('db:appointmentById', { appointmentId: appt.id }).its('deleted_at').should('eq', null)
          })
        })
      })
    })
  })
})
