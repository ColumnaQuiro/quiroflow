import { todayAt } from '../../support/calendar'
import { openMyDayVisit } from '../../support/myday'

// Quick text (Settings › Quick text, note_phrases): a clinic's short sentences,
// added to the visit note on My Day with a button above the note -- this
// visit type's own and those for every type -- or by typing "/" and the start
// of the name in any box, then Enter.

// The visit's one note, polled until it holds every piece: autosave writes it
// a moment after the last keystroke.
function expectNoteWith(appointmentId: string, pieces: string[], tries = 30) {
  cy.task<{ body: string }[]>('db:selectRows', { table: 'visit_notes', columns: 'body', match: { appointment_id: appointmentId } }).then((rows) => {
    const done = rows.length === 1 && pieces.every((p) => rows[0]!.body.includes(p))
    if (done || tries <= 0) {
      expect(rows).to.have.length(1)
      for (const p of pieces) expect(rows[0]!.body).to.include(p)
    } else cy.wait(300).then(() => expectNoteWith(appointmentId, pieces, tries - 1))
  })
}

describe('Quick text', () => {
  it('is made in Settings, and written into the note from a button or with "/"', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Exam' }).then((exam) => {
        cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Adjustment' }).then((adjustment) => {
          cy.task('db:insertRows', {
            table: 'note_phrases',
            rows: [
              { account_id: account.accountId, name: 'ADJ', body: 'Adjusted as charted, tolerated well.', section: 'Action', appointment_type_ids: [adjustment.id] },
              { account_id: account.accountId, name: 'ROF', body: 'Report of findings given; care plan agreed.', section: 'Plan', appointment_type_ids: [] },
            ],
          })

          cy.login(account.email, account.password)

          // Settings: a new phrase, shown on Exam visits, going to Subjective.
          cy.visit('/settings/note-phrases')
          cy.get('[data-cy=note-phrases-settings][data-ready=true]', { timeout: 20000 }).find('[data-cy=note-phrase-row]').should('have.length', 2)
          cy.get('[data-cy=note-phrase-new]').click()
          cy.get('[data-cy=note-phrase-name-input]').type('EXAM')
          cy.get('[data-cy=note-phrase-body-input]').type('The patient came in for an initial exam.', { delay: 0 })
          cy.get('[data-cy=note-phrase-section]').select('Subjective')
          cy.contains('[data-cy=note-phrase-type]', 'Exam').click().should('have.attr', 'aria-pressed', 'true')
          cy.get('[data-cy=note-phrase-save]').click()
          cy.get('[data-cy=note-phrase-save]').should('not.exist')
          cy.get('[data-cy=note-phrase-back]').click()
          cy.contains('[data-cy=note-phrase-row]', 'EXAM').should('contain.text', 'Subjective · Exam')
          cy.task<{ name: string; section: string; appointment_type_ids: string[] }[]>('db:selectRows', { table: 'note_phrases', columns: 'name, section, appointment_type_ids', match: { account_id: account.accountId, name: 'EXAM' } })
            .its(0).should('deep.equal', { name: 'EXAM', section: 'Subjective', appointment_type_ids: [exam.id] })

          // An Exam visit on My Day: EXAM and ROF as buttons, not ADJ.
          cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Nora', lastName: 'Prieto' }).then((patient) => {
            cy.task<{ id: string }>('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, startsAt: todayAt(10, 0), appointmentTypeId: exam.id }).then((today) => {
              cy.intercept({ url: '**/rest/v1/visit_notes*', method: /^(POST|PATCH)$/ }).as('noteSave')
              cy.visit('/practitioner')
              openMyDayVisit('Nora Prieto')
              cy.get('[data-cy=myday-today] [data-cy=note-phrases] [data-cy=note-phrase]').then((buttons) => {
                expect([...buttons].map((b) => b.textContent?.trim())).to.deep.equal(['EXAM', 'ROF'])
              })

              // Nothing clicked yet: EXAM goes to its own section.
              cy.contains('[data-cy=myday-today] [data-cy=note-phrase]', 'EXAM').click()
              cy.get('[data-cy=soap-subjective]').should('have.value', 'The patient came in for an initial exam.')

              // Typed after it: "/ro" and Enter writes ROF in place of "/ro".
              cy.get('[data-cy=soap-plan]').type('Weekly. /ro', { delay: 0 })
              cy.get('[data-cy=note-phrase-menu] [data-cy=note-phrase-option]').should('have.length', 1).and('contain.text', 'ROF')
              cy.get('[data-cy=soap-plan]').type('{enter}', { delay: 0 })
              cy.get('[data-cy=note-phrase-menu]').should('not.exist')
              cy.get('[data-cy=soap-plan]').should('have.value', 'Weekly. Report of findings given; care plan agreed.')

              // A slash inside a word is just a slash.
              cy.get('[data-cy=soap-action]').type('C5 L/R', { delay: 0 })
              cy.get('[data-cy=note-phrase-menu]').should('not.exist')

              cy.wait('@noteSave')
              expectNoteWith(today.id, ['The patient came in for an initial exam.', 'Weekly. Report of findings given; care plan agreed.'])
            })
          })
        })
      })
    })
  })
})
