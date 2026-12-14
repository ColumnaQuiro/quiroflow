// Settings > Care plans (canvas «Ajustes 8»): the clinic's care plan
// templates (care_plan_templates), edited in a side panel that saves as it
// changes, and what the review at the end of a plan proposes -- which
// template "Keep coming" starts, the membership offered with it and the
// months until a discharged patient is back in Recalls
// (cypress/e2e/calendar/plan-renewal.cy.ts covers the review itself). Then
// the other end: a patient's plan started from a template.
type Settings = {
  maintenance_membership_id: string | null
  maintenance_discharge_recall_months: number
}
const COLUMNS = 'maintenance_membership_id, maintenance_discharge_recall_months'

interface TemplateRow {
  id: string
  name: string
  visits_per_period: number
  frequency_value: number
  frequency_unit: string
  total_visits: number | null
  next_phases: unknown[]
  visit_markers: { at: number; every: number | null }[]
  payment_kind: string
  is_maintenance: boolean
}
const TEMPLATE_COLUMNS = 'id, name, visits_per_period, frequency_value, frequency_unit, total_visits, next_phases, visit_markers, payment_kind, is_maintenance'

const openSettings = () => {
  cy.visit('/settings')
  cy.get('a[href="/settings/care-plans"]').first().click()
  cy.location('pathname').should('eq', '/settings/care-plans')
  cy.get('[data-cy=care-plan-settings][data-ready=true]', { timeout: 20000 })
}

describe('Settings > Care plans', () => {
  it('lists templates as phases, and creates, edits and deletes them in a panel', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      openSettings()

      // A clinic starts with no templates -- not even a maintenance one: each
      // makes the ones it wants.
      cy.get('[data-cy=template-row]').should('not.exist')
      cy.get('[data-cy=templates-empty]').should('contain', 'No templates yet')
      cy.get('[data-cy=maintenance-template] option:selected').should('have.text', 'None')
      cy.task<TemplateRow[]>('db:selectRows', { table: 'care_plan_templates', columns: 'id', match: { account_id: account.accountId } }).should('have.length', 0)

      // A set course with a phase after it and a re-exam, saved as it changes.
      cy.get('[data-cy=template-new-first]').click()
      cy.get('[data-cy=template-panel]').should('contain', 'New template')
      cy.get('[data-cy=template-name-input]').should('have.value', '').type('Fase inicial')
      cy.get('[data-cy=template-save]').click()
      cy.get('[data-cy=template-row]').should('have.length', 1)
      cy.get('[data-cy=templates-empty]').should('not.exist')
      cy.get('[data-cy=template-phase]').first().within(() => {
        cy.get('[data-cy=template-phase-visits]').clear().type('2').blur()
        cy.get('[data-cy=template-phase-every]').clear().type('1').blur()
        cy.get('[data-cy=template-phase-total]').clear().type('12').blur()
      })
      cy.get('[data-cy=template-phase-add]').click()
      cy.get('[data-cy=template-phase]').should('have.length', 2)
      cy.get('[data-cy=template-phase]').eq(1).find('[data-cy=template-phase-total]').clear().type('6').blur()
      cy.get('[data-cy=template-marker-add]').click()
      cy.get('[data-cy=settings-saved][data-state=saved]')
      cy.get('[data-cy=side-panel-close]').click()

      cy.contains('[data-cy=template-row]', 'Fase inicial').find('[data-cy=template-phase-pill]').then((els) => expect([...els].map((e) => e.textContent?.trim())).to.deep.equal(['2× a week · 12 visits', 'weekly · 6 visits']))
      const readTemplate = (tries: number): void => {
        cy.task<TemplateRow[]>('db:selectRows', { table: 'care_plan_templates', columns: TEMPLATE_COLUMNS, match: { account_id: account.accountId, name: 'Fase inicial' } }).then((rows) => {
          const row = rows[0]!
          if (tries > 0 && (row.next_phases.length !== 1 || row.visit_markers.length !== 1)) {
            cy.wait(250)
            readTemplate(tries - 1)
            return
          }
          expect(row).to.include({ visits_per_period: 2, frequency_value: 1, frequency_unit: 'week', total_visits: 12, is_maintenance: false })
          expect(row.next_phases).to.deep.equal([{ visits_per_period: 1, frequency_value: 1, frequency_unit: 'week', total_visits: 6 }])
          expect(row.visit_markers).to.have.length(1)
        })
      }
      readTemplate(40)

      // The last phase with no end.
      cy.contains('[data-cy=template-row]', 'Fase inicial').find('[data-cy=template-edit]').click()
      cy.get('[data-cy=template-name-input]').should('have.value', 'Fase inicial').clear().type('Fase intensiva').blur()
      cy.get('[data-cy=template-last-open]').check()
      cy.get('[data-cy=template-phase-open]').should('exist')
      cy.get('[data-cy=side-panel-close]').click()
      cy.contains('[data-cy=template-row]', 'Fase intensiva').should('contain', 'weekly · no end')
      cy.task<TemplateRow[]>('db:selectRows', { table: 'care_plan_templates', columns: 'id', match: { account_id: account.accountId } }).should('have.length', 1)

      // Deleted, after asking -- the maintenance one too, which goes back to «None».
      cy.contains('[data-cy=maintenance-template] option', 'Fase intensiva').then(($o) => {
        cy.get('[data-cy=maintenance-template]').select(String($o.val()))
      })
      cy.get('[data-cy=settings-saved][data-state=saved]')
      cy.contains('[data-cy=template-row]', 'Fase intensiva').find('[data-cy=template-delete]').click()
      cy.contains('[role=dialog]', 'It is the maintenance plan')
      cy.contains('button', 'Delete template').click()
      cy.get('[data-cy=template-row]').should('have.length', 0)
      cy.get('[data-cy=templates-empty]').should('exist')
      cy.get('[data-cy=maintenance-template] option:selected').should('have.text', 'None')
    })
  })

  it('saves which template is the maintenance, the membership and discharge as they change', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }[]>('db:insertRows', { table: 'memberships', rows: [{ account_id: account.accountId, name: 'Cuota de mantenimiento', price_cents: 3500 }] }).then(([membership]) => {
        cy.task<{ id: string }[]>('db:insertRows', {
          table: 'care_plan_templates',
          rows: [{ account_id: account.accountId, name: 'Bienestar', visits_per_period: 1, frequency_value: 3, frequency_unit: 'week', total_visits: 8 }],
        }).then(([wellness]) => {
          cy.login(account.email, account.password)
          openSettings()

          // The defaults: no maintenance template until one is chosen.
          cy.get('[data-cy=maintenance-template] option:selected').should('have.text', 'None')
          cy.get('[data-cy=maintenance-recall-months]').should('have.value', '3')
          cy.get('[data-cy=habits-pack]').should('not.exist')

          cy.get('[data-cy=maintenance-template]').select(wellness!.id)
          cy.get('[data-cy=maintenance-membership]').select(membership!.id)
          cy.get('[data-cy=maintenance-recall-months]').clear().type('4').blur()

          const expected: Settings = { maintenance_membership_id: membership!.id, maintenance_discharge_recall_months: 4 }
          const readUntilSaved = (tries: number): void => {
            cy.task<Settings[]>('db:selectRows', { table: 'accounts', columns: COLUMNS, match: { id: account.accountId } }).then((rows) => {
              if (tries > 0 && !Cypress._.isEqual(rows[0], expected)) {
                cy.wait(250)
                readUntilSaved(tries - 1)
                return
              }
              expect(rows[0]).to.deep.equal(expected)
            })
          }
          readUntilSaved(40)
          // One maintenance: it moved.
          cy.task<TemplateRow[]>('db:selectRows', { table: 'care_plan_templates', columns: 'id, is_maintenance', match: { account_id: account.accountId, is_maintenance: true } })
            .should('have.length', 1)
            .its('0.id')
            .should('eq', wellness!.id)
        })
      })
    })
  })

  it('is clinic settings in the database: a member with them may change it, one without may not', () => {
    const PASSWORD = 'Test1234!'
    cy.seedStaffAccount().then((account) => {
      const member = (clinicConfig: boolean) => {
        const email = `care-plans-${clinicConfig}-${Date.now()}@example.test`
        cy.task('db:setRolePermissions', { accountId: account.accountId, roleName: 'Front Desk', patch: { settings_access: true, clinic_config: clinicConfig } })
        return cy.task('db:createTeamMemberWithRole', { accountId: account.accountId, clinicId: account.clinicId, roleName: 'Front Desk', email, password: PASSWORD, fullName: 'Guard Test' }).then(() => email)
      }
      const write = (email: string, table: string, op: 'insert' | 'update', values: Record<string, unknown>, match?: Record<string, unknown>) =>
        cy.task<{ changed: number; error: string | null }>('db:settingsWriteAsStaff', { email, password: PASSWORD, table, op, values, match })
      cy.task('db:insertRows', { table: 'care_plan_templates', rows: [{ account_id: account.accountId, name: 'Fase inicial', total_visits: 12 }] })
      member(false).then((email) => {
        write(email, 'accounts', 'update', { maintenance_discharge_recall_months: 2 }, { id: account.accountId }).its('error').should('match', /needs clinic_config/)
        write(email, 'care_plan_templates', 'insert', { account_id: account.accountId, name: 'No' }).its('error').should('match', /row-level security/)
        // Everyone reads them, to start a plan from one.
        cy.task<{ rows: unknown[] }>('db:selectAsStaff', { email, password: PASSWORD, table: 'care_plan_templates', columns: 'id', inColumn: 'account_id', inValues: [account.accountId] })
          .its('rows')
          .should('have.length', 1)
      })
      member(true).then((email) => {
        write(email, 'accounts', 'update', { maintenance_discharge_recall_months: 2, maintenance_habits_on_discharge: true }, { id: account.accountId }).its('changed').should('eq', 1)
        write(email, 'care_plan_templates', 'insert', { account_id: account.accountId, name: 'Correctivo', total_visits: 24 }).its('changed').should('eq', 1)
      })
    })
  })

  it("starts a patient's plan from a template, which can still be changed for them", () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:insertRows', {
        table: 'care_plan_templates',
        rows: [
          {
            account_id: account.accountId,
            name: 'Fase inicial',
            visits_per_period: 2,
            frequency_value: 1,
            frequency_unit: 'week',
            total_visits: 12,
            next_phases: [{ visits_per_period: 1, frequency_value: 1, frequency_unit: 'week', total_visits: 6 }],
            visit_markers: [{ at: 12, every: null, appointment_type_id: null, label: 'Revisión' }],
          },
        ],
      })
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Nora', lastName: 'Plantilla' }).then((patient) => {
        cy.login(account.email, account.password)
        cy.visit(`/patients/${patient.id}?tab=clinical`)
        cy.get('[data-cy="care-plan-edit"]').click()
        cy.get('[data-cy=plan-template-select] option').should('contain', 'Fase inicial').and('not.contain', 'Mantenimiento')
        cy.get('[data-cy=plan-template-select]').select('Fase inicial · 2× a week · 12 visits → weekly · 6 visits')
        cy.get('[data-cy=plan-name]').should('have.value', 'Fase inicial')
        cy.get('[data-cy=plan-visits-per-period]').should('have.value', '2')
        cy.get('[data-cy=plan-total-visits]').should('have.value', '12')
        cy.get('[data-cy=plan-phases-summary]').should('have.text', '2× a week · 12 visits → weekly · 6 visits')
        cy.get('[data-cy=plan-marker]').should('have.length', 1)
        // Changed for this patient only.
        cy.get('[data-cy=plan-total-visits]').clear().type('10')
        cy.contains('[role=dialog] button', 'Save').click()

        cy.task<{ name: string; visits_per_period: number; total_visits: number; next_phases: unknown[]; visit_markers: unknown[] }[]>('db:selectRows', {
          table: 'care_plans',
          columns: 'name, visits_per_period, total_visits, next_phases, visit_markers',
          match: { patient_id: patient.id },
        })
          .its('0')
          .should((plan) => {
            expect(plan).to.include({ name: 'Fase inicial', visits_per_period: 2, total_visits: 10 })
            expect(plan.next_phases).to.have.length(1)
            expect(plan.visit_markers).to.have.length(1)
          })
        // The template is as it was.
        cy.task<TemplateRow[]>('db:selectRows', { table: 'care_plan_templates', columns: 'total_visits', match: { account_id: account.accountId, name: 'Fase inicial' } })
          .its('0.total_visits')
          .should('eq', 12)
      })
    })
  })
})
