// A form question linked to one of the clinic's own patient fields writes its
// answer there when the patient completes the form
// (20261230190000_form_answers_fill_custom_fields.sql).
type Attribute = { id: string; key: string }

const attribute = (accountId: string, key: string, kind: string, options: string[] = []) =>
  cy
    .task<Attribute[]>('db:insertRows', { table: 'patient_attributes', rows: [{ account_id: accountId, label: key, key, section: 'admin', kind, options }] })
    .then(() => cy.task<Attribute[]>('db:selectRows', { table: 'patient_attributes', columns: 'id, key', match: { account_id: accountId, key } }))
    .then((rows) => rows[0]!)

const save = (token: string, answers: Record<string, unknown>, complete = true) =>
  cy
    .task<{ error: string | null }>('db:callRpcAsAnon', {
      fn: 'save_public_patient_doc',
      args: { p_token: token, p_fields: Object.entries(answers).map(([id, value]) => ({ id, value })), p_complete: complete },
    })
    .then((r) => expect(r.error).to.eq(null))

const valueOf = (patientId: string, attributeId: string) =>
  cy
    .task<{ value: string }[]>('db:selectRows', { table: 'patient_attribute_values', columns: 'value', match: { patient_id: patientId, attribute_id: attributeId } })
    .then((rows) => rows[0]?.value ?? null)

describe('A form question linked to a custom field', () => {
  it('saves each kind of answer, and only once the form is completed', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Megan', lastName: 'Fields' }).then((patient) => {
        attribute(account.accountId, 'state', 'text').then((state) => {
          attribute(account.accountId, 'side', 'choice', ['Left', 'Right']).then((side) => {
            attribute(account.accountId, 'photos', 'boolean').then((photos) => {
              attribute(account.accountId, 'visits', 'number').then((visits) => {
                cy.task<{ publicToken: string }>('db:createPatientDoc', {
                  accountId: account.accountId,
                  patientId: patient.id,
                  title: 'New patient',
                  fields: [
                    { id: 'state', type: 'short_text', label: 'State', value: null, patientField: 'attr_state' },
                    // Sent in Spanish: the record keeps the original's wording.
                    { id: 'side', type: 'choice', label: 'Lado', options: ['Izquierda', 'Derecha'], sourceOptions: ['Left', 'Right'], value: null, patientField: 'attr_side' },
                    { id: 'photos', type: 'checkbox', label: 'Photos', value: false, patientField: 'attr_photos' },
                    // Not a number: stays on the form, and the form is still accepted.
                    { id: 'visits', type: 'short_text', label: 'Visits', value: null, patientField: 'attr_visits' },
                  ],
                }).then((doc) => {
                  const answers = { state: ' Texas ', side: 'Derecha', photos: true, visits: 'a few' }
                  save(doc.publicToken, answers, false)
                  valueOf(patient.id, state.id).then((v) => expect(v, 'nothing while it is being written').to.eq(null))
                  save(doc.publicToken, answers)
                  valueOf(patient.id, state.id).then((v) => expect(v).to.eq('Texas'))
                  valueOf(patient.id, side.id).then((v) => expect(v).to.eq('Right'))
                  valueOf(patient.id, photos.id).then((v) => expect(v).to.eq('true'))
                  valueOf(patient.id, visits.id).then((v) => expect(v).to.eq(null))
                })
              })
            })
          })
        })
      })
    })
  })

  it('takes no link from the caller, and a blank answer clears nothing', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Aaron', lastName: 'Pike' }).then((patient) => {
        attribute(account.accountId, 'state', 'text').then((state) => {
          cy.task('db:insertRows', { table: 'patient_attribute_values', rows: [{ account_id: account.accountId, patient_id: patient.id, attribute_id: state.id, value: 'Texas' }] })
          cy.task<{ publicToken: string }>('db:createPatientDoc', {
            accountId: account.accountId,
            patientId: patient.id,
            title: 'Update',
            fields: [
              { id: 'state', type: 'short_text', label: 'State', value: null, patientField: 'attr_state' },
              { id: 'other', type: 'short_text', label: 'Other', value: null },
            ],
          }).then((doc) => {
            cy.task('db:callRpcAsAnon', {
              fn: 'save_public_patient_doc',
              args: { p_token: doc.publicToken, p_fields: [{ id: 'state', value: '' }, { id: 'other', value: 'Ohio', patientField: 'attr_state' }], p_complete: true },
            })
            valueOf(patient.id, state.id).then((v) => expect(v).to.eq('Texas'))
          })
        })
      })
    })
  })
})
