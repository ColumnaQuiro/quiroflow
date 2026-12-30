// A form is kept while the patient writes it. It used to reach the clinic only
// with Submit, so closing the page half way lost every answer, and a submit
// refused for a missing question said so at the foot of the page while the
// page scrolled up to the question: a patient told her clinic she had sent a
// form nobody ever received.
const inSpanish = {
  headers: { 'Accept-Language': 'es-ES,es' },
  onBeforeLoad: (win: Window) => Object.defineProperty(win.navigator, 'languages', { value: ['es-ES', 'es'] }),
}

function seedForm() {
  return cy.seedStaffAccount().then((account) =>
    cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Borrador', lastName: 'Formulario' }).then((p) =>
      cy
        .task<{ docId: string; publicToken: string }>('db:createPatientDoc', {
          accountId: account.accountId,
          patientId: p.id,
          title: 'Primera visita',
          fields: [
            { id: 'q-why', type: 'short_text', label: 'Motivo de la visita', value: null },
            { id: 'q-dni', type: 'short_text', label: 'DNI', value: null, patientField: 'national_id' },
            { id: 'q-since', type: 'short_text', label: 'Desde cuándo', value: null, required: true },
          ],
        })
        .then((doc) => ({ ...doc, patientId: p.id })),
    ),
  )
}

const stored = (docId: string) => cy.task<{ fields: any[]; completedAt: string | null }>('db:patientDocFields', { docId })
const field = (id: string) => cy.get(`[data-doc-field="${id}"] input`)

describe('A form the patient has not finished', () => {
  it('keeps the answers, and opens with them again from the same link', () => {
    seedForm().then(({ docId, publicToken, patientId }) => {
      cy.visit(`/doc/${publicToken}`, inSpanish)
      field('q-why').type('Dolor lumbar')
      field('q-dni').type('12345678Z')
      cy.get('[data-cy="doc-draft-state"]', { timeout: 15000 }).should('have.attr', 'data-state', 'saved')
      stored(docId).then(({ fields, completedAt }) => {
        expect(completedAt, 'still open').to.eq(null)
        expect(fields.map((f) => f.value)).to.deep.eq(['Dolor lumbar', '12345678Z', null])
      })
      // Nothing reaches the record, or the activity log, before it is sent.
      cy.task<any[]>('db:selectRows', { table: 'patients', columns: 'national_id', match: { id: patientId } }).then(([p]) => expect(p.national_id).to.eq(null))
      cy.task<any[]>('db:selectRows', { table: 'audit_logs', columns: 'action', match: { entity_id: docId } }).then((rows) => expect(rows.map((r) => r.action)).to.deep.eq(['created']))

      cy.reload()
      field('q-why').should('have.value', 'Dolor lumbar')
    })
  })

  it('says it has not been sent when a question is missing, and is sent once it is answered', () => {
    seedForm().then(({ docId, publicToken }) => {
      cy.visit(`/doc/${publicToken}`, inSpanish)
      field('q-why').type('Dolor lumbar')
      cy.contains('button', 'Enviar').click()
      cy.get('[data-cy="doc-error"]').should('be.visible').and('contain', 'Aún no se ha enviado').and('contain', 'Desde cuándo')
      field('q-since').type('Un mes')
      cy.get('[data-cy="doc-error"]').should('not.exist')
      cy.contains('button', 'Enviar').click()
      cy.contains('h2', 'Gracias').should('be.visible')
      stored(docId).then(({ fields, completedAt }) => {
        expect(completedAt).to.not.eq(null)
        expect(fields[2].value).to.eq('Un mes')
      })
    })
  })

  it('cannot be changed by a draft that arrives after it was sent', () => {
    seedForm().then(({ docId, publicToken }) => {
      cy.task('db:callRpcAsAnon', { fn: 'save_public_patient_doc', args: { p_token: publicToken, p_fields: [{ id: 'q-since', value: 'Un mes' }], p_complete: true } })
      cy.task<{ error: string | null }>('db:callRpcAsAnon', { fn: 'save_public_patient_doc_draft', args: { p_token: publicToken, p_fields: [{ id: 'q-since', value: 'Otra cosa' }] } }).then((r) => {
        expect(r.error).to.contain('already been completed')
      })
      stored(docId).then(({ fields }) => expect(fields[2].value).to.eq('Un mes'))
    })
  })
})
