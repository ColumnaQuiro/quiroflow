// "If yes, how many times a week?" (utils/docVisibility.ts): a question that
// shows only after an answer, and answers in a given format. Asked for by a
// clinic whose intake form had forty of them and had to show every one.
//
// The patient's side: the question appears and goes with the answer, what
// was typed into it goes with it, a required one is only asked for while it
// shows, and a number is checked before the form is sent. Required questions
// were never checked on the patient's link at all before this -- only on the
// reception iPad -- so the empty-required case is here too.
//
// The clinic's side: the condition is set on the question in Settings > Docs
// and saved with the form.

const ALCOHOL = '11111111-1111-4111-8111-111111111111'
const TIMES = '22222222-2222-4222-8222-222222222222'
const EMAIL = '33333333-3333-4333-8333-333333333333'

const FIELDS = [
  { id: ALCOHOL, type: 'choice', label: 'Do you drink alcohol?', options: ['Yes', 'No'], required: true, value: null },
  { id: TIMES, type: 'short_text', label: 'How many times per week?', format: 'number', required: true, value: null, showIf: { field: ALCOHOL, options: ['Yes'] } },
  { id: EMAIL, type: 'short_text', label: 'Your email', format: 'email', value: null },
]

function openForm() {
  return cy.seedStaffAccount().then((account) =>
    cy
      .task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Condicional', lastName: 'Prueba' })
      .then((patient) =>
        cy.task<{ docId: string; publicToken: string }>('db:createPatientDoc', { accountId: account.accountId, patientId: patient.id, title: 'New member survey', fields: FIELDS }),
      )
      .then((doc) => {
        cy.visit(`/doc/${doc.publicToken}`)
        cy.contains('New member survey').should('be.visible')
        return cy.wrap(doc.docId)
      }),
  )
}

const question = (id: string) => cy.get(`[data-doc-field="${id}"]`)

describe('Questions that show after an answer', () => {
  it('shows the follow-up only after Yes, clears it on No, and checks answers before sending', () => {
    cy.viewport(390, 844)
    openForm().then((docId) => {
      question(TIMES).should('not.exist')

      // Required, unanswered: the patient is told which question.
      cy.contains('button', 'Submit').click()
      cy.contains('Please answer «Do you drink alcohol?».').should('be.visible')

      question(ALCOHOL).contains('label', 'Yes').click()
      question(TIMES).should('be.visible')
      // The follow-up is now required, and a word is not a number.
      question(TIMES).find('input').should('have.attr', 'inputmode', 'decimal').type('often')
      cy.contains('button', 'Submit').click()
      cy.contains('Write a number in «How many times per week?».').should('be.visible')

      question(TIMES).find('input').clear().type('3')
      // Changing the answer takes the question away, and what was in it.
      question(ALCOHOL).contains('label', 'No').click()
      question(TIMES).should('not.exist')
      question(ALCOHOL).contains('label', 'Yes').click()
      question(TIMES).find('input').should('have.value', '')
      question(ALCOHOL).contains('label', 'No').click()

      question(EMAIL).find('input').should('have.attr', 'type', 'email').type('not-an-email')
      cy.contains('button', 'Submit').click()
      cy.contains('«Your email» needs an email address').should('be.visible')
      question(EMAIL).find('input').clear().type('someone@example.com')

      // Hidden and required: not asked for.
      cy.contains('button', 'Submit').click()
      cy.contains('This document has been completed.').should('be.visible')

      cy.task<{ fields: any[]; completedAt: string | null }>('db:patientDocFields', { docId }).then(({ fields, completedAt }) => {
        expect(completedAt).to.be.a('string')
        const byId = Object.fromEntries(fields.map((f) => [f.id, f]))
        expect(byId[ALCOHOL].value).to.eq('No')
        expect(byId[TIMES].value, 'the 3 typed before changing to No').to.eq(null)
        expect(byId[TIMES].showIf, 'the stored condition').to.deep.eq({ field: ALCOHOL, options: ['Yes'] })
        expect(byId[EMAIL].value).to.eq('someone@example.com')
      })
    })
  })

  it('is set on a question in Settings › Docs and saved with the form', () => {
    cy.seedStaffAccount().then((account) => {
      const fields = FIELDS.map(({ showIf: _none, format: _plain, ...f }) => f)
      cy.task<{ id: string }>('db:createDocTemplate', { accountId: account.accountId, title: 'Intake', fields }).then((template) => {
        cy.login(account.email, account.password)
        cy.visit('/settings/docs')
        cy.get('[data-cy="docs-settings"][data-ready="true"]')
        cy.contains('[data-cy=doc-title]', 'Intake').click()

        cy.get('[data-cy=doc-field-row]').eq(1).find('[data-cy=doc-field-open]').click()
        // The first question has nothing above it to depend on.
        cy.get('[data-cy=doc-field-row]').eq(0).find('[data-cy=doc-field-show-if]').should('not.exist')
        cy.get('[data-cy=doc-field-row]').eq(1).within(() => {
          cy.get('[data-cy=doc-field-format]').select('a number')
          cy.get('[data-cy=doc-field-show-if-question]').select('only if «Do you drink alcohol?»')
          // "Yes", the first option, comes ticked.
          cy.contains('label', 'Yes').find('input').should('be.checked')
          cy.contains('label', 'No').find('input').should('not.be.checked')
          cy.get('[data-cy=doc-field-subtitle]').should('contain', 'Number').and('contain', 'shown if «Do you drink alcohol?»')
        })
        cy.contains('button', 'Save').click()
        cy.contains('Saved').should('be.visible')

        cy.task<any[]>('db:selectRows', { table: 'doc_templates', columns: 'fields', match: { id: template.id } }).then((rows) => {
          const times = rows[0].fields.find((f: any) => f.id === TIMES)
          expect(times.format).to.eq('number')
          expect(times.showIf).to.deep.eq({ field: ALCOHOL, options: ['Yes'] })
        })
      })
    })
  })
})
