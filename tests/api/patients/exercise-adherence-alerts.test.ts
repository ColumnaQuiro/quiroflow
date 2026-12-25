// "Home exercises not being done": patients with the app and an active home
// exercise who have ticked nothing for 5+ days, counted from the later of
// their last tick and their newest assignment (exercise_adherence_alerts).
// Each patient below is one edge of that rule. The web listed them on Care
// Plan Alerts until that page became Recalls › Care plans late; the view is
// still what the staff app's plan alerts and the "Tu día" push read, so it is
// checked here directly.

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000)
const dayAgo = (n: number) => daysAgo(n).toISOString().slice(0, 10)

describe('Exercise adherence alerts', () => {
  it('lists the patients who stopped ticking, and nobody else', () => {
    const stamp = Date.now()
    cy.seedStaffAccount().then((account) => {
      const patient = (firstName: string, withApp: boolean) =>
        cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName, lastName: 'Prueba' }).then((p) => {
          if (withApp) cy.task('db:givePatientAppLogin', { accountId: account.accountId, patientId: p.id, email: `adh-${firstName.toLowerCase()}-${stamp}@example.test`, password: 'valencia2026' })
          return cy.wrap(p)
        })
      const assign = (patientId: string, exerciseId: string, assignedDaysAgo: number, ticked: number[] = []) =>
        cy.task<{ id: string }[]>('db:insertRows', {
          table: 'patient_exercises',
          rows: [{ account_id: account.accountId, patient_id: patientId, exercise_id: exerciseId, created_at: daysAgo(assignedDaysAgo).toISOString() }],
        }).then(([pe]) => {
          if (ticked.length) cy.task('db:insertRows', { table: 'patient_exercise_logs', rows: ticked.map((d) => ({ account_id: account.accountId, patient_exercise_id: pe.id, done_on: dayAgo(d) })) })
        })

      cy.task<{ id: string }[]>('db:insertRows', { table: 'exercises', rows: [{ account_id: account.accountId, name: 'Puente' }, { account_id: account.accountId, name: 'Plancha' }] }).then(([ex, ex2]) => {
        patient('Lapsed', true).then((p) => assign(p.id, ex.id, 10, [9, 7]))      // last tick 7 days ago: listed, 7 days
        patient('Never', true).then((p) => assign(p.id, ex.id, 8))               // given 8 days ago, never ticked: listed
        patient('Today', true).then((p) => assign(p.id, ex.id, 10, [0]))         // ticked today
        patient('Noapp', false).then((p) => assign(p.id, ex.id, 10))             // cannot tick without the app
        patient('Fresh', true).then((p) => assign(p.id, ex.id, 2))               // given two days ago
        patient('Renewed', true).then((p) => {                                    // old one lapsed, but given a new one yesterday
          assign(p.id, ex.id, 20, [15])
          assign(p.id, ex2.id, 1)
        })
      })

      type Alert = { first_name: string; days_without: number; last_done_on: string | null }
      cy.task<Alert[]>('db:selectRows', { table: 'exercise_adherence_alerts', columns: 'first_name, days_without, last_done_on', match: { account_id: account.accountId } }).then((rows) => {
        const byName = Object.fromEntries(rows.map((r) => [r.first_name, r]))
        expect(Object.keys(byName).sort()).to.deep.equal(['Lapsed', 'Never'])
        expect(byName.Never!.last_done_on).to.equal(null)
        expect(byName.Never!.days_without).to.equal(8)
        expect(byName.Lapsed!.days_without).to.equal(7)
      })
    })
  })
})
