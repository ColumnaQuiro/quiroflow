import { todayAt } from '../../support/calendar'
import { openMyDayVisit } from '../../support/myday'

// A visit note on a clinic's own template (Settings > Note templates) instead
// of the four SOAP boxes: the visit opens on the template set for its
// appointment type, a field arrives holding what the patient answered on the
// intake form and says so, and the note is saved as its fields AND as text.
// A visit of any other type is charted exactly as before.

describe('Note templates', () => {
  it('opens a first visit on its template, filled in from the intake form, and saves it both ways', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'First visit' }).then((type) => {
        cy.task<{ id: string }[]>('db:insertRows', { table: 'doc_templates', rows: [{ account_id: account.accountId, title: 'Intake', fields: [{ id: 'q-reason', type: 'short_text', label: 'What brings you in?', value: null }] }] }).then(([form]) => {
          cy.task('db:insertRows', {
            table: 'note_templates',
            rows: [
              {
                account_id: account.accountId,
                name: 'First visit note',
                appointment_type_ids: [type.id],
                fields: [
                  { id: 'h1', type: 'heading', label: 'Condition' },
                  { id: 'reason', type: 'long_text', label: 'Reason for visit', value: null, fillFrom: `${form!.id}:q-reason` },
                  { id: 'pain', type: 'scale', label: 'Pain', value: null },
                  { id: 'h2', type: 'heading', label: 'Exam' },
                  { id: 'shoulders', type: 'short_text', label: 'Shoulders', value: null },
                ],
              },
            ],
          })
          cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Nora', lastName: 'Plantilla' }).then((patient) => {
            cy.task('db:createPatientDoc', {
              accountId: account.accountId,
              patientId: patient.id,
              title: 'Intake',
              completed: true,
              templateId: form!.id,
              fields: [{ id: 'q-reason', type: 'short_text', label: 'What brings you in?', value: 'Low back pain' }],
            })
            cy.task<{ id: string }>('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, startsAt: todayAt(10, 0), appointmentTypeId: type.id }).as('visit')
          })
          // Another patient, on a visit with no template set for its type.
          cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Sara', lastName: 'Soap' }).then((other) => {
            cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: other.id, practitionerId: account.teamMemberId, startsAt: todayAt(11, 0) })
          })

          cy.intercept({ url: '**/rest/v1/visit_notes*', method: /^(POST|PATCH)$/ }).as('noteSave')
          cy.login(account.email, account.password)
          cy.visit('/practitioner')
          openMyDayVisit('Nora Plantilla')

          // The template, not the SOAP boxes; chosen by the appointment type.
          cy.get('[data-cy=templated-note][data-ready=true]', { timeout: 20000 }).should('be.visible')
          cy.get('[data-cy=soap-subjective]').should('not.exist')
          cy.get('[data-cy=myday-note-template]').should('have.text', 'First visit note')

          // What the patient answered is already there, and marked as theirs.
          cy.contains('[data-cy=templated-note] label', 'Reason for visit').parent().find('textarea').should('have.value', 'Low back pain')
          cy.get('[data-cy=note-field-origin][data-origin=patient]').should('have.length', 1).and('contain.text', 'From the patient')
          cy.get('[data-cy=templated-note-prefilled]').should('contain.text', '1 field arrives filled in')

          cy.contains('[data-cy=templated-note] label', 'Pain').parent().contains('button', /^\s*7\s*$/).click()
          cy.contains('[data-cy=templated-note] label', 'Shoulders').parent().find('input').type('Right low')
          cy.wait('@noteSave')
          cy.get('[data-cy=myday-today] [data-cy=myday-save-status]').should('contain.text', 'Saved')
          // Written on a template now: the visit's note stays on it.
          cy.get('[data-cy=myday-note-template]').should('be.disabled')

          cy.get<{ id: string }>('@visit').then((visit) => {
            cy.task<{ body: string; template_name: string; fields: { id: string; value: unknown; origin?: string }[] }[]>('db:selectRows', { table: 'visit_notes', columns: 'body, template_name, fields', match: { appointment_id: visit.id } }).should((rows) => {
              expect(rows).to.have.length(1)
              // Readable by everything that only knows the text.
              expect(rows[0]!.body).to.eq('Condition\nReason for visit: Low back pain\nPain: 7/10\n\nExam\nShoulders: Right low')
              expect(rows[0]!.template_name).to.eq('First visit note')
              expect(rows[0]!.fields.find((f) => f.id === 'reason')).to.include({ value: 'Low back pain', origin: 'patient' })
              expect(rows[0]!.fields.find((f) => f.id === 'pain')!.value).to.eq(7)
            })
          })

          // The history reads it section by section, the patient's own words marked.
          cy.get('[data-cy=myday-history-expand]').click()
          cy.get('[data-cy=myday-history-panel-filter-note]').click()
          cy.get('[data-cy=note-templated]').should('have.length', 1)
          cy.get('[data-cy=note-template-section]').should('have.length', 2).first().should('contain.text', 'Condition').and('contain.text', 'Low back pain')
          cy.get('[data-cy=note-template-from-patient]').should('have.length', 1)
          cy.get('[data-cy=note-history-item]').should('contain.text', 'First visit note')

          // A visit with no template is the SOAP note it always was. My Day is
          // loaded afresh: with a visit open its list folds down to initials,
          // and the other patient's name is no longer in it to click.
          cy.visit('/practitioner')
          openMyDayVisit('Sara Soap')
          cy.get('[data-cy=soap-subjective]', { timeout: 20000 }).should('be.visible')
          cy.get('[data-cy=templated-note]').should('not.exist')
          cy.get('[data-cy=myday-note-template]').should('have.text', 'SOAP')
        })
      })
    })
  })

  it('builds a template in Settings: its name, its appointment type and a field that starts from a form answer', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createAppointmentType', { accountId: account.accountId, name: 'Re-exam' })
      cy.task('db:insertRows', { table: 'doc_templates', rows: [{ account_id: account.accountId, title: 'Intake', fields: [{ id: 'q-sleep', type: 'short_text', label: 'How do you sleep?', value: null }] }] })

      cy.login(account.email, account.password)
      cy.visit('/settings/note-templates')
      cy.get('[data-cy=note-templates-settings][data-ready=true]', { timeout: 20000 }).should('contain.text', 'No templates yet')

      cy.get('[data-cy=note-template-new]').click()
      cy.get('[data-cy=note-template-name-input]').type('Re-exam note')
      cy.contains('[data-cy=note-template-type]', 'Re-exam').click().should('have.attr', 'aria-pressed', 'true')
      cy.get('[data-cy=doc-add-block]').click()
      cy.contains('[data-cy=doc-add-block-menu] button', 'Short answer').click()
      cy.get('[data-cy=note-template-editor] input[placeholder="Question / label…"]').type('Sleep')
      // The question on the clinic's form this field starts from.
      cy.get('[data-cy=note-field-fill-from]').find('option').contains('How do you sleep?').then((option) => {
        cy.get('[data-cy=note-field-fill-from]').select(option.val() as string)
      })
      cy.get('[data-cy=note-field-remember]').check()
      cy.get('[data-cy=note-template-save]').click()
      // Created: from here on it saves as it changes, and the button goes.
      cy.get('[data-cy=note-template-save]').should('not.exist')
      cy.get('[data-cy=doc-field-subtitle]').should('contain.text', 'linked with «How do you sleep?»').and('contain.text', 'remembers the last note')
      cy.get('[data-cy=note-template-back]').click()

      cy.contains('[data-cy=note-template-row]', 'Re-exam note').should('contain.text', 'Opens on its own in Re-exam')
      cy.task<{ name: string; appointment_type_ids: string[]; fields: { label: string; fillFrom?: string; remember?: boolean }[] }[]>('db:selectRows', { table: 'note_templates', columns: 'name, appointment_type_ids, fields', match: { account_id: account.accountId } }).should((rows) => {
        expect(rows).to.have.length(1)
        expect(rows[0]!.appointment_type_ids).to.have.length(1)
        expect(rows[0]!.fields[0]).to.include({ label: 'Sleep', remember: true })
        expect(rows[0]!.fields[0]!.fillFrom).to.match(/:q-sleep$/)
      })
    })
  })
})
