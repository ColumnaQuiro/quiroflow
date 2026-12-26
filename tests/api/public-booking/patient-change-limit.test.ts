// How many times a patient may change their visits on their own, set by the
// clinic (accounts.patient_app_max_changes) and kept by the database
// (appointment_change_limit). Called as the app calls it: every version
// already installed uses these same functions.
//
// Changes are counted by day, so one test can only ever reach a count of 1:
// the limit here is 1.
describe('The clinic\'s limit on changes a patient makes on their own', () => {
  const password = 'valencia2026'
  type Rpc = { data: any; error: string | null }

  const inDays = (days: number, hour = 10) => {
    const d = new Date()
    d.setUTCDate(d.getUTCDate() + days)
    d.setUTCHours(hour, 0, 0, 0)
    return d.toISOString()
  }

  // A clinic open every day, a patient of theirs with the app, and a type to book.
  function setUp(maxChanges: number | undefined, run: (x: { account: any; patientId: string; as: (fn: string, args?: Record<string, unknown>) => any; book: (at: string) => any }) => void) {
    const email = `change-limit-${Date.now()}-${Math.floor(Math.random() * 100000)}@example.test`
    cy.seedStaffAccount().then((account: any) => {
      cy.task('db:enableOnlineBooking', { clinicId: account.clinicId, everyDay: true })
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Elena', lastName: 'Ruiz', email }).then((patient) => {
        cy.task('db:givePatientAppLogin', { accountId: account.accountId, patientId: patient.id, email, password })
        cy.task('db:setPatientAppReschedule', { accountId: account.accountId, enabled: true, noticeHours: 0, maxChanges })
        cy.task('db:setPatientCancel', { accountId: account.accountId, enabled: true })
        cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Revisión', durationMinutes: 30, defaultPriceCents: 4000, onlineBookingEnabled: true }).then((type) => {
          const as = (fn: string, args: Record<string, unknown> = {}) => cy.task<Rpc>('db:callRpcAsPatient', { email, password, fn, args })
          const book = (at: string) => as('create_patient_booking', { p_clinic_id: account.clinicId, p_team_member_id: account.teamMemberId, p_appointment_type_id: type.id, p_starts_at: at, p_note: '' })
          run({ account, patientId: patient.id, as, book })
        })
      })
    })
  }

  it('refuses the move after the last one, until the team allows another', () => {
    setUp(1, ({ account, patientId, as, book }) => {
      book(inDays(5)).then((booked: Rpc) => {
        expect(booked.error).to.eq(null)
        const id = booked.data.appointment_id
        const move = (at: string) => as('reschedule_patient_appointment', { p_appointment_id: id, p_starts_at: at })

        move(inDays(6)).its('error').should('eq', null)
        as('get_my_change_allowance').its('data').should('deep.eq', { max: 1, used: 1, cancel_closes_booking: false })
        move(inDays(7)).its('error').should('match', /^No changes left/)

        // «Permitir otro cambio» is the team's, not the patient's.
        as('allow_patient_change', { p_patient_id: patientId }).its('error').should('eq', 'Not permitted')
        cy.task<Rpc>('db:callRpcAs', { email: account.email, password: account.password, fn: 'allow_patient_change', args: { p_patient_id: patientId } })
          .its('data').should('deep.eq', { max: 2, used: 1 })
        move(inDays(7)).its('error').should('eq', null)
      })
    })
  })

  it('always lets them cancel, and sets no limit until the clinic chooses one', () => {
    setUp(1, ({ as, book }) => {
      book(inDays(5)).then((booked: Rpc) => {
        const id = booked.data.appointment_id
        as('reschedule_patient_appointment', { p_appointment_id: id, p_starts_at: inDays(6) }).its('error').should('eq', null)
        as('cancel_patient_appointment', { p_appointment_id: id }).its('error').should('eq', null)
      })
    })
    setUp(undefined, ({ as, book }) => {
      book(inDays(5)).then((booked: Rpc) => {
        const id = booked.data.appointment_id
        for (const day of [6, 7, 8]) as('reschedule_patient_appointment', { p_appointment_id: id, p_starts_at: inDays(day) }).its('error').should('eq', null)
        as('get_my_change_allowance').its('data').should('deep.eq', { max: null, used: 0, cancel_closes_booking: false })
      })
    })
  })
})
