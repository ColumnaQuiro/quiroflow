import { todayAt } from '../../support/calendar'
import { myDayVisit, openMyDayVisit } from '../../support/myday'

// "Revisión" at the end of a care plan: a plan with two visits or fewer left
// flags the visit on My Day ("Review"), and the visit's last one asks what
// comes next in its window (CalendarCheckoutDialog, "Qué sigue", shared logic
// in usePlanRenewal): the clinic's maintenance (Settings > Care plans), with
// its membership and its habits pack; a new plan from the clinic's templates
// (the same plan again for a clinic with none); or discharge, back into
// Recalls after the clinic's months. From My Day's "Terminar visita"
// maintenance is already chosen; from the calendar nothing is
// (checkout-dialog.cy.ts covers that side).
const daysAgo = (d: number) => {
  const at = new Date(todayAt(10, 0))
  at.setDate(at.getDate() - d)
  return at.toISOString()
}

type PlanRow = { name: string; frequency_value: number; frequency_unit: string; visits_per_period: number; total_visits: number | null; payment_kind: string; package_purchase_id: string | null; patient_membership_id: string | null }
const PLAN_COLUMNS = 'name, frequency_value, frequency_unit, visits_per_period, total_visits, payment_kind, package_purchase_id, patient_membership_id'

describe('Plan renewal at the review', () => {
  // Two visits a week, three in all, two attended, the third today -- of a
  // priced type, so the window's one button charges it on the way.
  function endingPlan() {
    return cy.seedStaffAccount().then((account) =>
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Rita', lastName: 'Revisa' }).then((patient) =>
        cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 30, defaultPriceCents: 4500 }).then((type) => {
          cy.task('db:insertRows', { table: 'care_plans', rows: [{ account_id: account.accountId, patient_id: patient.id, name: 'Plan lumbar', frequency_value: 1, frequency_unit: 'week', visits_per_period: 2, total_visits: 3, started_at: daysAgo(30).slice(0, 10) }] })
          const past = (d: number) => cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, appointmentTypeId: type.id, startsAt: daysAgo(d), status: 'completed' })
          past(14)
          past(7)
          cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, appointmentTypeId: type.id, startsAt: todayAt(10, 0) })
          return cy.wrap({ account, patient })
        }),
      ),
    )
  }
  // Flagged on My Day, opened, and finished: the window comes up on what
  // comes next, maintenance already chosen.
  function finishVisit(account: { email: string; password: string }) {
    cy.login(account.email, account.password)
    cy.visit('/practitioner')
    cy.get('[data-cy=worklist-renewal]', { timeout: 20000 }).should('contain', 'Review')
    openMyDayVisit('Rita Revisa')
    cy.get('[data-cy=myday-sign]').should('contain', 'Finish visit').click()
    cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('be.visible')
    cy.get('[data-cy=checkout-dialog-note-signed]').should('exist')
    cy.get('[data-cy=checkout-dialog-plan]').should('contain', 'Plan lumbar').and('contain', '3/3')
    cy.get('[data-cy=checkout-plan-next]', { timeout: 15000 }).should('contain', 'The plan ends with this visit')
    cy.get('[data-cy=checkout-plan-next-maintenance]').should('have.attr', 'aria-checked', 'true')
  }
  // Inside the window: its one button. The window closing is checked outside it.
  function process() {
    cy.get('[data-cy=checkout-dialog-primary]').should('contain', 'Process').click()
  }
  const closed = () => cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')

  // Every clinic starts with a maintenance template (care_plan_templates),
  // named Mantenimiento: one a month, no end.
  it('proposes the default maintenance -- one a month, no end -- already chosen after Finish visit, and starts it', () => {
    endingPlan().then(({ account, patient }) => {
      finishVisit(account)
      cy.get('[data-cy=checkout-dialog]').within(() => {
        cy.get('[data-cy=checkout-plan-none]').should('not.exist')
        cy.get('[data-cy=checkout-plan-summary]').should('contain', 'Mantenimiento').and('contain', 'in 1 month')
        cy.get('[data-cy=checkout-plan-change]').click()
        cy.get('[data-cy=checkout-plan-every]').should('have.value', '1')
        cy.get('[data-cy=checkout-plan-unit]').should('have.value', 'month')
        cy.get('[data-cy=checkout-plan-no-end]').should('be.checked')
        // Nothing configured, so neither a membership nor a habits pack is offered.
        cy.get('[data-cy=checkout-plan-membership]').should('not.exist')
        cy.get('[data-cy=checkout-plan-habits]').should('not.exist')
        cy.get('[data-cy=checkout-dialog-primary]').should('have.attr', 'title').and('contain', 'start Mantenimiento')
        process()
      })
      closed()
      cy.task<PlanRow[]>('db:selectRows', { table: 'care_plans', columns: PLAN_COLUMNS, match: { patient_id: patient.id, name: 'Mantenimiento' } }).then((rows) => {
        expect(rows).to.have.length(1)
        expect(rows[0]).to.include({ frequency_value: 1, frequency_unit: 'month', visits_per_period: 1, total_visits: null, payment_kind: 'per_visit' })
      })
    })
  })

  it("uses the clinic's maintenance; with no other templates a new plan is the same plan again, paid by the membership, and sends only the new readings", () => {
    endingPlan().then(({ account, patient }) => {
      cy.task<{ id: string }[]>('db:insertRows', { table: 'memberships', rows: [{ account_id: account.accountId, name: 'Cuota de mantenimiento', price_cents: 3500 }] }).then(([membership]) => {
        cy.task<{ id: string; title: string }[]>('db:insertRows', {
          table: 'learn_articles',
          rows: [
            { account_id: account.accountId, title: 'Tu puesto de trabajo en 5 pasos', body: 'Texto.' },
            { account_id: account.accountId, title: 'Cómo dormir para cuidar tu espalda', body: 'Texto.' },
            { account_id: account.accountId, title: 'Levantar peso sin cargar la espalda', body: 'Texto.' },
          ],
        }).then((articles) => {
          const [desk, sleep, lifting] = articles
          // The third was sent before: it is not sent again.
          cy.task('db:insertRows', { table: 'learn_sends', rows: [{ account_id: account.accountId, patient_id: patient.id, article_id: lifting!.id, sent_by: account.teamMemberId }] })
          // The cadence is the maintenance template's; the membership and the
          // habits pack stay on the account.
          cy.task('db:updateRows', {
            table: 'care_plan_templates',
            match: { account_id: account.accountId, is_maintenance: true },
            values: { visits_per_period: 1, frequency_value: 3, frequency_unit: 'week', total_visits: 8 },
          })
          cy.task('db:updateRows', {
            table: 'accounts',
            match: { id: account.accountId },
            values: {
              maintenance_membership_id: membership!.id,
              maintenance_habits_article_ids: [desk!.id, sleep!.id, lifting!.id],
            },
          })
          finishVisit(account)
          cy.get('[data-cy=checkout-dialog]').within(() => {
            cy.get('[data-cy=checkout-plan-summary]').should('contain', 'Mantenimiento').and('contain', 'in 3 weeks')
            cy.get('[data-cy=checkout-plan-change]').click()
            cy.get('[data-cy=checkout-plan-every]').should('have.value', '3')
            cy.get('[data-cy=checkout-plan-unit]').should('have.value', 'week')
            cy.get('[data-cy=checkout-plan-total]').should('have.value', '8')
            // Enrolling in a paid membership is asked for, never assumed, in a
            // window whose one button also charges.
            cy.get('[data-cy=checkout-plan-membership]').should('not.be.checked')
            cy.get('[data-cy=checkout-plan-habits]').should('be.checked').closest('label').should('contain', 'Send the habits pack').and('contain', '2 readings')

            // No template but the maintenance: "Nuevo plan" is the plan ending, again.
            cy.get('[data-cy=checkout-plan-next-new_plan]').click().should('have.attr', 'aria-checked', 'true')
            cy.get('[data-cy=checkout-plan-template]').should('not.exist')
            cy.get('[data-cy=checkout-plan-name]').should('have.value', 'Plan lumbar')
            cy.get('[data-cy=checkout-plan-per-period]').should('have.value', '2')
            cy.get('[data-cy=checkout-plan-every]').should('have.value', '1')
            cy.get('[data-cy=checkout-plan-total]').should('have.value', '3')
            cy.get('[data-cy=checkout-plan-membership]').check()
            cy.get('[data-cy=checkout-dialog-primary]').should('have.attr', 'title').and('contain', 'start Plan lumbar')
            process()
          })
          closed()

          cy.task<{ id: string; membership_id: string; status: string }[]>('db:selectRows', { table: 'patient_memberships', columns: 'id, membership_id, status', match: { patient_id: patient.id } }).then((members) => {
            expect(members).to.have.length(1)
            expect(members[0]).to.include({ membership_id: membership!.id, status: 'active' })
            cy.task<PlanRow[]>('db:selectRows', { table: 'care_plans', columns: PLAN_COLUMNS, match: { patient_id: patient.id, name: 'Plan lumbar' } }).then((rows) => {
              expect(rows).to.have.length(2)
              const renewed = rows.find((r) => r.payment_kind === 'membership')
              expect(renewed, 'the plan again, paid by the membership').to.exist
              expect(renewed).to.include({ frequency_value: 1, frequency_unit: 'week', visits_per_period: 2, total_visits: 3, patient_membership_id: members[0]!.id })
            })
          })
          cy.task<{ article_id: string }[]>('db:selectRows', { table: 'learn_sends', columns: 'article_id', match: { patient_id: patient.id } }).then((sends) => {
            expect(sends.map((s) => s.article_id).sort()).to.deep.equal([desk!.id, sleep!.id, lifting!.id].sort())
          })
        })
      })
    })
  })

  it("starts a new plan from one of the clinic's templates, with its re-exams", () => {
    endingPlan().then(({ account, patient }) => {
      cy.task('db:insertRows', {
        table: 'care_plan_templates',
        rows: [
          // Inserted together, the rows share one column list: a key missing
          // from this row would be sent as null, not left to its default.
          { account_id: account.accountId, name: 'Plan corrector', visits_per_period: 2, frequency_value: 1, frequency_unit: 'week', total_visits: 12, visit_markers: [], sort_order: 1 },
          { account_id: account.accountId, name: 'Plan cervical', visits_per_period: 1, frequency_value: 1, frequency_unit: 'week', total_visits: 6, visit_markers: [{ at: 6, label: 'Reevaluación' }], sort_order: 2 },
        ],
      })
      finishVisit(account)
      cy.get('[data-cy=checkout-dialog]').within(() => {
        cy.get('[data-cy=checkout-plan-next-new_plan]').click().should('have.attr', 'aria-checked', 'true')
        cy.get('[data-cy=checkout-plan-next-maintenance]').should('have.attr', 'aria-checked', 'false')
        // The clinic's templates, its order; the maintenance is its own choice.
        cy.get('[data-cy=checkout-plan-template] option').then((els) => expect([...els].map((e) => e.textContent!.split(' · ')[0]!.trim())).to.deep.equal(['Plan corrector', 'Plan cervical']))
        cy.get('[data-cy=checkout-plan-template] option:selected').should('contain', 'Plan corrector')
        cy.get('[data-cy=checkout-plan-summary]').should('contain', 'Plan corrector').and('contain', 'in 4 days')
        cy.contains('[data-cy=checkout-plan-template] option', 'Plan cervical').then(($o) => {
          cy.get('[data-cy=checkout-plan-template]').select(String($o.val()))
        })
        cy.get('[data-cy=checkout-plan-summary]').should('contain', 'Plan cervical').and('contain', 'in 1 week')
        cy.get('[data-cy=checkout-dialog-primary]').should('have.attr', 'title').and('contain', 'start Plan cervical')
        process()
      })
      closed()
      cy.task<(PlanRow & { visit_markers: { at: number; label?: string }[] })[]>('db:selectRows', { table: 'care_plans', columns: `${PLAN_COLUMNS}, visit_markers`, match: { patient_id: patient.id, name: 'Plan cervical' } }).then((rows) => {
        expect(rows).to.have.length(1)
        expect(rows[0]).to.include({ frequency_value: 1, frequency_unit: 'week', visits_per_period: 1, total_visits: 6 })
        expect(rows[0]!.visit_markers).to.have.length(1)
        expect(rows[0]!.visit_markers[0]).to.include({ at: 6, label: 'Reevaluación' })
      })
    })
  })

  it("discharges them back into Recalls after the clinic's months", () => {
    endingPlan().then(({ account, patient }) => {
      cy.task('db:updateRows', { table: 'accounts', match: { id: account.accountId }, values: { maintenance_discharge_recall_months: 6 } })
      finishVisit(account)
      cy.get('[data-cy=checkout-dialog]').within(() => {
        cy.get('[data-cy=checkout-plan-next-discharge]').click().should('have.attr', 'aria-checked', 'true')
        cy.get('[data-cy=checkout-plan-discharge]').should('contain', 'Back in Recalls in 6 months')
        process()
      })
      closed()
      cy.task<{ recall_snoozed_until: string }[]>('db:selectRows', { table: 'patients', columns: 'recall_snoozed_until', match: { id: patient.id } }).its('0.recall_snoozed_until').then((d) => {
        const days = (Date.parse(`${d}T12:00:00`) - Date.now()) / 86_400_000
        expect(days).to.be.within(178, 185)
      })
      cy.task('db:selectRows', { table: 'care_plans', columns: 'id', match: { patient_id: patient.id } }).should('have.length', 1)
    })
  })

  it('never asks for a review on a plan with no end, and the record says where they are in it', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Mario', lastName: 'Mantiene' }).then((patient) => {
        cy.task('db:insertRows', { table: 'care_plans', rows: [{ account_id: account.accountId, patient_id: patient.id, name: 'Mantenimiento', frequency_value: 1, frequency_unit: 'month', visits_per_period: 1, total_visits: null, started_at: daysAgo(100).slice(0, 10) }] })
        cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, startsAt: daysAgo(60), status: 'completed' })
        cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, startsAt: daysAgo(30), status: 'completed' })
        cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, startsAt: todayAt(10, 0) })
        cy.login(account.email, account.password)
        cy.visit('/practitioner')
        myDayVisit('Mario Mantiene').should('not.contain', 'Review')
        openMyDayVisit('Mario Mantiene')
        cy.get('[data-cy=rail-plan-position]').should('contain', 'maintenance visit 3, since')

        // Nothing booked after today: the record warns.
        cy.task('db:updateRows', { table: 'appointments', match: { patient_id: patient.id, status: 'booked' }, values: { status: 'completed' } })
        cy.visit(`/patients/${patient.id}`)
        cy.get('[data-cy=overview-plan-open-ended]', { timeout: 20000 }).should('contain', 'maintenance visit 3, since')
        cy.get('[data-cy=overview-plan-no-next]').should('contain', 'No next visit booked')
        cy.get('[data-cy=overview-plan-book]').should('contain', 'Book the next 6 visits')
      })
    })
  })
})
