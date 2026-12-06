// Reports › Birthdays (pages/reports/birthdays.vue, utils/birthdayReport.ts):
// one patient has their birthday today and is booked on a later birthday,
// one has it tomorrow, and two more have it today but are archived or
// anonymised. The report lists the first two -- today on its own, both over a
// custom two-day range -- with the age they turn, their phone, last visit and
// the cake on the booking that falls on the birthday. It says whether a
// birthday automation is on.
//
// Dates are the clinic's (Europe/Madrid), as the report reads them. The birth
// years are a multiple of four back, so a run on 29 February still has a
// date of birth that exists.
const madridDate = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
const addDays = (date: string, n: number) => {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

describe('Birthdays report', () => {
  it('lists whose birthday falls in the period, and leaves out archived and anonymised patients', () => {
    const today = madridDate(new Date())
    const tomorrow = addDays(today, 1)
    const year = Number(today.slice(0, 4))
    const md = today.slice(5)
    const dobToday = `${year - 32}-${md}`
    const dobTomorrow = `${Number(tomorrow.slice(0, 4)) - 40}-${tomorrow.slice(5)}`

    cy.seedStaffAccount().then((account) => {
      const mk = (firstName: string, dateOfBirth: string, phone?: string) =>
        cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName, lastName: 'Cumple', dateOfBirth, ...(phone ? { phone, phoneCountryCode: 'ES' } : {}) })

      mk('Ana', dobToday, '600111222').then((ana) => {
        // Last came a month ago; next booked on a birthday four years on.
        cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: ana.id, practitionerId: account.teamMemberId, startsAt: new Date(Date.now() - 30 * 86_400_000).toISOString(), status: 'completed' })
        cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: ana.id, practitionerId: account.teamMemberId, startsAt: `${year + 4}-${md}T10:00:00Z` })
      })
      mk('Dario', dobTomorrow)
      mk('Bruno', dobToday).then((bruno) => cy.task('db:updateRows', { table: 'patients', values: { status: 'inactive' }, match: { id: bruno.id } }))
      mk('Carla', dobToday).then((carla) => cy.task('db:updateRows', { table: 'patients', values: { anonymized_at: new Date().toISOString() }, match: { id: carla.id } }))

      cy.login(account.email, account.password)
      cy.visit('/reports/birthdays')
      cy.get('[data-cy=birthdays-report][data-ready=true]', { timeout: 20000 })

      // This week, the default: Ana's is today, so it is in it.
      cy.get('[data-cy=birthdays-period-week]').should('have.attr', 'aria-pressed', 'true')
      cy.contains('[data-cy=birthday-row]', 'Ana Cumple').should('exist')
      cy.get('[data-cy=birthdays-table]').should('not.contain', 'Bruno').and('not.contain', 'Carla')

      cy.get('[data-cy=birthdays-period-today]').click()
      cy.get('[data-cy=birthdays-count]').should('have.text', '1')
      cy.get('[data-cy=birthday-row]').should('have.length', 1).first().as('ana')
      cy.get('@ana').should('have.attr', 'data-date', today)
      cy.get('@ana').find('[data-cy=birthday-patient]').should('have.text', 'Ana Cumple').and('have.attr', 'href').and('match', /^\/patients\//)
      cy.get('@ana').find('[data-cy=birthday-turns]').should('have.text', '32')
      cy.get('@ana').should('contain', '600111222')
      cy.get('@ana').find('[data-cy=birthday-next-cake]').should('exist')

      // Today and tomorrow, as a month-day range (it may run into January).
      cy.get('[data-cy=birthdays-period-custom]').click()
      cy.get('[data-cy=birthdays-from-month]').select(String(Number(today.slice(5, 7))))
      cy.get('[data-cy=birthdays-from-day]').select(String(Number(today.slice(8, 10))))
      cy.get('[data-cy=birthdays-to-month]').select(String(Number(tomorrow.slice(5, 7))))
      cy.get('[data-cy=birthdays-to-day]').select(String(Number(tomorrow.slice(8, 10))))
      cy.get('[data-cy=birthdays-count]').should('have.text', '2')
      cy.get('[data-cy=birthday-row]').should('have.length', 2)
      cy.get('[data-cy=birthday-row]').eq(0).should('contain', 'Ana Cumple')
      cy.get('[data-cy=birthday-row]').eq(1).should('contain', 'Dario Cumple').and('have.attr', 'data-date', tomorrow)
      cy.get('[data-cy=birthday-row]').eq(1).find('[data-cy=birthday-turns]').should('have.text', '40')
      cy.get('[data-cy=birthday-row]').eq(1).find('[data-cy=birthday-next-cake]').should('not.exist')

      // Nobody is greeted automatically yet; with a birthday automation on,
      // the report says so.
      cy.get('[data-cy=birthdays-automation]').should('have.attr', 'data-active', 'false')
      cy.get('[data-cy=birthdays-automation-create]').should('have.attr', 'href', '/automations?templates=1')
      cy.task('db:insertRows', {
        table: 'automation_rules',
        rows: [{ account_id: account.accountId, name: 'Felicitación de prueba', trigger_event: 'patient.birthday', enabled: true, entry_mode: 'every_time' }],
      })
      cy.reload()
      cy.get('[data-cy=birthdays-report][data-ready=true]', { timeout: 20000 })
      cy.get('[data-cy=birthdays-automation]').should('have.attr', 'data-active', 'true').and('contain', 'Felicitación de prueba')
    })
  })
})
