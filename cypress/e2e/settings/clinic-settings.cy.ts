import type { StaffAccount } from '../../support/commands'

// Settings -> Clinics -> <clinic>: one page per location, in two tabs («La
// sede», «Horario y calendario»), each change saved as it is made, and a way
// to close a location that keeps its history
// (20260924164000_clinic_contact_and_archive). Every value is checked in the
// database, not only on screen.

function daysFromNow(n: number) {
  const d = new Date()
  d.setDate(d.getDate() + n)
  d.setHours(10, 0, 0, 0)
  return d.toISOString()
}

function openClinic(clinicId: string, hash = '') {
  cy.visit(`/settings/clinics/${clinicId}${hash}`)
  cy.get('[data-cy=clinic-page]').should('have.attr', 'data-ready', 'true')
}

function day(key: string) {
  return cy.get(`[data-cy=hours-day][data-day="${key}"]`)
}

function saved() {
  cy.get('[data-cy=settings-saved]').should('have.attr', 'data-state', 'saved')
}

function withPatient(account: StaffAccount) {
  return cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Clara', lastName: 'Sede' })
}

describe('A clinic\'s settings page', () => {
  it('saves each change to a location as it is made, and online booking reads the same hours', () => {
    cy.seedStaffAccount({ comped: true }).then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/clinics')
      cy.get('[data-cy=clinics-page]').should('have.attr', 'data-ready', 'true')
      cy.get('[data-cy=clinic-card-missing-nif]').should('exist')
      cy.get(`[data-cy=clinic-card][data-clinic-id="${account.clinicId}"]`).should('contain.text', 'No opening hours set').click()
      cy.get('[data-cy=clinic-page]').should('have.attr', 'data-ready', 'true')

      cy.get('[data-cy=clinic-name]').clear().type('Clínica Centro').blur()
      saved()
      cy.get('[data-cy=clinic-address]').clear().type('Calle de Colón 14, 46004 Valencia').blur()
      cy.get('[data-cy=clinic-phone]').type('963 12 34 56').blur()
      cy.get('[data-cy=clinic-email]').type('centro@').blur()
      cy.contains('That does not look like an email address.').should('be.visible')
      cy.get('[data-cy=clinic-email]').type('columnaquiro.com').blur()
      cy.contains('That does not look like an email address.').should('not.exist')
      saved()

      cy.get('[data-cy=detail-tab-horario]').click()
      cy.location('hash').should('eq', '#horario')
      cy.get('[data-cy=hours-not-set]').should('contain.text', 'marks no time as closed')

      // Monday: morning and afternoon. Saturday: a range typed backwards.
      day('mon').find('[data-cy=hours-day-toggle]').then(($t) => {
        if ($t.attr('aria-checked') !== 'true') cy.wrap($t).click()
      })
      cy.get('[data-cy=hours-not-set]').should('not.exist')
      day('mon').find('[data-cy=hours-range]').first().find('input[data-time-field]').eq(0).clear().type('09:00')
      day('mon').find('[data-cy=hours-range]').first().find('input[data-time-field]').eq(1).clear().type('14:00')
      day('mon').find('[data-cy=hours-add-range]').click()
      day('mon').find('[data-cy=hours-range]').eq(1).find('input[data-time-field]').eq(1).clear().type('20:00')
      // An afternoon whose opening time is, for a keystroke, earlier than the
      // morning's stays where it is: a time field passes through 01:00 on the
      // way to 15:00, and the range used to jump to the front under the cursor.
      day('mon').find('[data-cy=hours-range]').eq(1).find('input[data-time-field]').eq(0).clear().type('01:00')
      day('mon').find('[data-cy=hours-range]').eq(1).find('input[data-time-field]').eq(0).should('have.value', '01:00')
      day('mon').find('[data-cy=hours-range]').eq(0).find('input[data-time-field]').eq(0).should('have.value', '09:00')
      day('mon').find('[data-cy=hours-range]').eq(1).find('input[data-time-field]').eq(0).clear().type('14:00')
      day('sun').find('[data-cy=hours-day-toggle]').then(($t) => {
        if ($t.attr('aria-checked') === 'true') cy.wrap($t).click()
      })
      day('sat').find('[data-cy=hours-day-toggle]').then(($t) => {
        if ($t.attr('aria-checked') !== 'true') cy.wrap($t).click()
      })
      day('sat').find('input[data-time-field]').eq(0).clear().type('13:00')
      day('sat').find('input[data-time-field]').eq(1).clear().type('10:00')
      day('sat').find('[data-cy=hours-problem]').should('contain.text', 'A range ends before it starts.')

      // Nothing about the week saves while a day is wrong.
      cy.wait(1500)
      cy.task<any>('db:clinicRow', { clinicId: account.clinicId }).then((row) => {
        expect(row.business_hours?.sat ?? []).to.deep.equal([])
      })

      day('sat').find('input[data-time-field]').eq(0).clear().type('10:00')
      day('sat').find('input[data-time-field]').eq(1).clear().type('13:00')
      day('sat').find('[data-cy=hours-problem]').should('not.exist')

      cy.get('[data-cy=tz-picker-button]').click()
      cy.get('[data-cy=tz-picker-search]').type('canar')
      cy.get('[data-cy=tz-option][data-zone="Atlantic/Canary"]').click()
      cy.get('[data-cy=tz-picker-button]').should('contain.text', 'Canary Islands')
      cy.get('[data-cy=clinic-slot][data-minutes="30"]').click()
      saved()

      // The fiscal data is edited in Invoicing, one row per location; the
      // location's page links there.
      cy.get('[data-cy=detail-tab-sede]').click()
      cy.get('[data-cy=clinic-fiscal-edit]').click()
      cy.location('pathname').should('eq', '/settings/invoicing')
      cy.get(`#fiscal-${account.clinicId} [data-cy=clinic-legal-name]`).type('Columna Quiro Valencia S.L.').blur()
      cy.get(`#fiscal-${account.clinicId} [data-cy=clinic-tax-id]`).type('B12345678').blur()
      cy.get('[data-cy=clinic-fiscal-incomplete]').should('not.exist')
      saved()

      cy.task<any>('db:clinicRow', { clinicId: account.clinicId }).then((row) => {
        expect(row.name).to.equal('Clínica Centro')
        expect(row.address).to.equal('Calle de Colón 14, 46004 Valencia')
        expect(row.phone).to.equal('963 12 34 56')
        expect(row.email).to.equal('centro@columnaquiro.com')
        expect(row.timezone).to.equal('Atlantic/Canary')
        expect(row.slot_duration_minutes).to.equal(30)
        expect(row.legal_name).to.equal('Columna Quiro Valencia S.L.')
        expect(row.tax_id).to.equal('B12345678')
        // Same stored shape the calendar and the booking page read: every
        // day present, a closed day an empty list.
        expect(row.business_hours).to.deep.equal({
          mon: [['09:00', '14:00'], ['14:00', '20:00']],
          tue: [],
          wed: [],
          thu: [],
          fri: [],
          sat: [['10:00', '13:00']],
          sun: [],
        })
      })

      // Online booking shows those hours and sends you here to change them.
      cy.visit('/settings/online-booking')
      // One page now, no tabs: the clinics are a section of it.
      cy.get('[data-cy=booking-settings][data-ready="true"]')
      cy.get(`[data-cy=booking-clinic][data-clinic-id="${account.clinicId}"]`).within(() => {
        cy.get('[data-cy=booking-clinic-hours]').should('contain.text', '9:00–14:00 and 14:00–20:00').and('contain.text', '10:00–13:00')
        cy.get('[data-cy=booking-clinic-edit-hours]').click()
      })
      cy.location('pathname').should('eq', `/settings/clinics/${account.clinicId}`)
    })
  })

  it('says whose hours these are, since a practitioner\'s own hours win', () => {
    cy.seedStaffAccount({ comped: true }).then((account) => {
      const stamp = Date.now()
      cy.task<{ teamMemberId: string }>('db:createTeamMemberWithRole', {
        accountId: account.accountId, clinicId: account.clinicId, roleName: 'Practitioner', isPractitioner: true,
        email: `own-${stamp}@example.test`, password: 'Test1234!', fullName: 'Olga Propio',
      }).then((olga) => {
        cy.task('db:setTeamMemberHours', { teamMemberId: olga.teamMemberId, hours: { mon: [['15:00', '20:00']] } })
      })
      cy.task('db:createTeamMemberWithRole', {
        accountId: account.accountId, clinicId: account.clinicId, roleName: 'Practitioner', isPractitioner: true,
        email: `none-${stamp}@example.test`, password: 'Test1234!', fullName: 'Nico Sede',
      })
      cy.login(account.email, account.password)
      openClinic(account.clinicId, '#horario')
      cy.get('[data-cy=clinic-own-hours]')
        .should('contain.text', 'have their own hours')
        .and('contain.text', 'Nico Sede')
        .and('not.contain.text', 'Olga')
    })
  })

  it('keeps a change when the page is left straight after it', () => {
    cy.seedStaffAccount({ comped: true }).then((account) => {
      cy.login(account.email, account.password)
      openClinic(account.clinicId)
      cy.get('[data-cy=clinic-phone]').type('600 123 456').blur()
      cy.get('[data-cy=clinic-back]').click()
      cy.location('pathname').should('eq', '/settings/clinics')
      cy.task<any>('db:clinicRow', { clinicId: account.clinicId }).its('phone').should('equal', '600 123 456')
    })
  })

  it('archives a location only once nothing is booked ahead, keeps its history, and brings it back', () => {
    cy.seedStaffAccount({ comped: true }).then((account) => {
      cy.task<{ id: string }>('db:addClinic', { accountId: account.accountId, name: 'Sede Norte' }).then((north) => {
        cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: north.id, firstName: 'Nora', lastName: 'Norte' }).then((p) => {
          cy.task<{ id: string }>('db:createAppointment', { accountId: account.accountId, clinicId: north.id, patientId: p.id, practitionerId: account.teamMemberId, startsAt: daysFromNow(-20), status: 'completed' })
          cy.task<{ id: string }>('db:createAppointment', { accountId: account.accountId, clinicId: north.id, patientId: p.id, practitionerId: account.teamMemberId, startsAt: daysFromNow(3) }).then((ahead) => {
            cy.login(account.email, account.password)
            openClinic(north.id)

            cy.get('[data-cy=clinic-more]').click()
            cy.get('[data-cy=clinic-archive]').click()
            cy.get('[data-cy=clinic-archive-upcoming]').should('contain.text', 'It has 1 appointments from today on.')
            cy.get('[data-cy=confirm-dialog-confirm]').should('be.disabled')
            cy.get('[data-cy=confirm-dialog-cancel]').click()

            // Once the one ahead is cancelled, it can go.
            cy.task('db:setAppointmentStatus', { appointmentId: ahead.id, status: 'cancelled' })
            openClinic(north.id)
            cy.get('[data-cy=clinic-more]').click()
            cy.get('[data-cy=clinic-archive]').click()
            cy.get('[data-cy=clinic-archive-upcoming]').should('not.exist')
            cy.get('[data-cy=confirm-dialog-confirm]').click()

            cy.location('pathname').should('eq', '/settings/clinics')
            cy.get(`[data-cy=clinic-card][data-clinic-id="${north.id}"]`).should('not.exist')
            // Archived locations are folded away under «Archivadas (1)».
            cy.get('[data-cy=clinics-archived-toggle]').should('contain.text', 'Archived (1)').click()
            cy.get(`[data-cy=clinic-archived-row][data-clinic-id="${north.id}"]`).should('contain.text', '2 appointments and 1 patients kept')
            cy.task<any>('db:clinicRow', { clinicId: north.id }).then((row) => {
              expect(row.archived_at).to.not.equal(null)
              expect(row.online_booking_enabled).to.equal(false)
            })

            // Out of the clinic switcher: one clinic left, so it is not a menu.
            cy.get('[data-cy=clinic-switcher]').should('not.have.attr', 'aria-haspopup')

            cy.get(`[data-cy=clinic-archived-row][data-clinic-id="${north.id}"]`).find('[data-cy=clinic-reactivate]').click()
            cy.get(`[data-cy=clinic-card][data-clinic-id="${north.id}"]`).should('exist')
            cy.task<any>('db:clinicRow', { clinicId: north.id }).then((row) => expect(row.archived_at).to.equal(null))
            cy.get('[data-cy=clinic-switcher]').should('have.attr', 'aria-haspopup', 'menu')
          })
        })
      })
    })
  })

  it('deletes only a location with no appointments, by typing its name', () => {
    cy.seedStaffAccount({ comped: true }).then((account) => {
      withPatient(account).then((p) => {
        cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: p.id, practitionerId: account.teamMemberId, startsAt: daysFromNow(-5), status: 'completed' })
      })
      cy.task<{ id: string }>('db:addClinic', { accountId: account.accountId, name: 'Valencia prueba' }).then((spare) => {
        cy.login(account.email, account.password)

        // The main clinic has a diary: deleting it is not on offer at all.
        openClinic(account.clinicId)
        cy.get('[data-cy=clinic-more]').click()
        cy.get('[data-cy=clinic-delete]').should('be.disabled')
        cy.get('[data-cy=clinic-delete-unavailable]').should('contain.text', 'has 1 appointments')

        openClinic(spare.id)
        cy.get('[data-cy=clinic-more]').click()
        cy.get('[data-cy=clinic-delete]').should('not.be.disabled').click()
        cy.get('[data-cy=confirm-dialog-confirm]').should('be.disabled')
        cy.get('[data-cy=confirm-dialog-word]').type('Valencia prueba')
        cy.get('[data-cy=confirm-dialog-confirm]').click()
        cy.location('pathname').should('eq', '/settings/clinics')
        cy.task('db:clinicRow', { clinicId: spare.id }).then((row) => expect(row).to.equal(null))
        cy.task<any>('db:clinicRow', { clinicId: account.clinicId }).should('not.equal', null)
      })
    })
  })

  it('closes the whole location for whole days, in its own time zone', () => {
    cy.seedStaffAccount({ comped: true }).then((account) => {
      cy.task('db:updateClinic', { clinicId: account.clinicId, timezone: 'Atlantic/Canary' })
      withPatient(account).then((p) => {
        cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: p.id, practitionerId: account.teamMemberId, startsAt: '2027-12-24T10:00:00Z', status: 'booked' })
      })
      cy.login(account.email, account.password)
      openClinic(account.clinicId, '#cierres')
      cy.get('[data-cy=clinic-closures]').should('contain.text', 'No closures coming up.')
      cy.get('[data-cy=closure-add]').click()
      cy.get('[data-cy=closure-from]').type('{selectall}2027-12-24')
      cy.get('[data-cy=closure-to]').type('{selectall}2027-12-26')
      cy.get('[data-cy=closure-note]').type('Navidad')
      // Something is already booked in those days: said before saving.
      cy.get('[data-cy=closure-booked]').should('contain.text', '1 appointments are already booked')
      cy.get('[data-cy=closure-save]').click()
      cy.get('[data-cy=clinic-closure]').should('have.length', 1).and('contain.text', 'Navidad')
      cy.task<any[]>('db:clinicClosures', { clinicId: account.clinicId }).then((rows) => {
        expect(rows).to.have.length(1)
        // Midnight on the 24th to midnight after the 26th, Canary time (UTC+0 in winter).
        expect(new Date(rows[0].starts_at).toISOString()).to.equal('2027-12-24T00:00:00.000Z')
        expect(new Date(rows[0].ends_at).toISOString()).to.equal('2027-12-27T00:00:00.000Z')
        expect(rows[0].practitioner_id).to.equal(null)
        expect(rows[0].room_id).to.equal(null)
      })
      cy.get('[data-cy=clinic-closure-remove]').click()
      cy.get('[data-cy=confirm-dialog]').contains('button', 'Remove closure').click()
      cy.get('[data-cy=clinic-closure]').should('not.exist')
    })
  })

  it('lists active clinics in the public API, with their contact details', () => {
    cy.seedStaffAccount({ comped: true }).then((account) => {
      cy.task('db:updateClinic', { clinicId: account.clinicId, phone: '+34 963 12 34 56' })
      cy.task<{ id: string }>('db:addClinic', { accountId: account.accountId, name: 'Closed Branch' }).then((closed) => {
        cy.task('db:updateClinic', { clinicId: closed.id, archivedAt: new Date().toISOString() })
        cy.task<{ token: string }>('db:createApiToken', { accountId: account.accountId, scopes: ['catalog:read'] }).then(({ token }) => {
          cy.request({ url: '/api/public/v1/clinics', headers: { Authorization: `Bearer ${token}` } }).then((res) => {
            const ids = (res.body.data as { id: string }[]).map((c) => c.id)
            expect(ids).to.include(account.clinicId)
            expect(ids, 'an archived clinic is not listed').to.not.include(closed.id)
            const main = (res.body.data as { id: string; phone: string | null }[]).find((c) => c.id === account.clinicId)!
            expect(main.phone).to.equal('+34 963 12 34 56')
          })
        })
      })
    })
  })
})
