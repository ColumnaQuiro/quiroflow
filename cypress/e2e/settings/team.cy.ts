// Settings > Team: the list of everyone who signs in, one page per person,
// invites that say outright who will see patients, and the imported
// PracticeHub names that used to live on Settings > Practitioners.
describe('Settings > Team', () => {
  function openTeam() {
    cy.visit('/settings/team')
    cy.get('[data-cy=team-page]', { timeout: 20000 }).should('have.attr', 'data-ready', 'true')
  }
  function openMember(name: string) {
    openTeam()
    cy.contains('[data-cy=team-member-row]', name).click()
    cy.get('[data-cy=member-page]', { timeout: 20000 }).should('have.attr', 'data-ready', 'true')
    cy.get('[data-cy=member-title]').should('have.text', name)
  }
  function confirm() {
    cy.get('[data-cy=confirm-dialog-confirm]').click()
  }

  it('lists the team and edits one person on their own page, saving each change', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      openTeam()
      cy.contains('[data-cy=team-member-row]', 'Test Owner').within(() => {
        cy.contains('(you)').should('exist')
        cy.get('[data-cy=team-row-owner]').should('exist')
        cy.get('[data-cy=team-row-practitioner]').should('exist')
      })

      openMember('Test Owner')
      // Your own role is not yours to change.
      cy.get('[data-cy=member-role]').should('be.disabled')

      cy.get('[data-cy=member-name]').clear().type('Olga Owner').blur()
      cy.get('[data-cy=member-color-change]').click()
      cy.get('[data-cy=member-color][data-color="#14b8a6"]').click()
      cy.get('[data-cy=settings-saved]').should('have.attr', 'data-state', 'saved')

      // No hours of their own: the week stays hidden rather than reading
      // "Closed" seven times.
      cy.get('[data-cy=detail-tab-agenda]').click()
      cy.get('[data-cy=member-hours-none]').should('contain', 'whenever the location is open')
      cy.get('[data-cy=hours-not-set]').should('not.exist')

      cy.task('db:teamMemberDetail', { teamMemberId: account.teamMemberId }).then((m: any) => {
        expect(m.full_name).to.eq('Olga Owner')
        expect(m.color).to.eq('#14b8a6')
      })
      cy.reload()
      cy.get('[data-cy=member-title]').should('have.text', 'Olga Owner')
    })
  })

  it('turns someone into a practitioner, bookable online, at one clinic, with their own hours', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:addClinic', { accountId: account.accountId, name: 'Sede Norte' }).then((north) => {
        cy.task<{ teamMemberId: string }>('db:createTeamMemberWithRole', {
          accountId: account.accountId,
          clinicId: account.clinicId,
          roleName: 'Front Desk',
          email: `desk-${Date.now()}@example.test`,
          password: 'Test1234!',
          fullName: 'Rita Recepción',
        }).then((desk) => {
          cy.login(account.email, account.password)
          openMember('Rita Recepción')

          // Not a practitioner: nothing about seeing patients is shown.
          cy.get('[data-cy=detail-tab-agenda]').click()
          cy.get('[data-cy=member-online]').should('not.exist')
          cy.get('[data-cy=member-practitioner]').click()
          // Bookable online is on by default once they see patients.
          cy.get('[data-cy=member-online]').should('have.attr', 'aria-checked', 'true')
          cy.contains('[data-cy=member-clinic]', 'Sede Norte').click()
          // One tab per location now that there are two.
          cy.get('[data-cy=member-location]').should('have.length', 2)
          // Their own hours: Monday morning only.
          cy.get('[data-cy=member-hours-set]').click()
          cy.get('[data-cy=hours-not-set]').should('be.visible')
          cy.get('[data-cy=hours-day-toggle]').first().click()
          cy.wait(1200)
          cy.get('[data-cy=settings-saved]').should('have.attr', 'data-state', 'saved')

          cy.task('db:teamMemberDetail', { teamMemberId: desk.teamMemberId }).then((m: any) => {
            expect(m.is_practitioner).to.eq(true)
            expect(m.online_booking_enabled).to.eq(true)
            expect(m.clinicIds).to.have.members([account.clinicId, north.id])
            // With two locations, «Propio» is a week for the location whose
            // tab is open (the first), not their usual week everywhere.
            expect(m.clinicHours[account.clinicId].mon).to.deep.eq([['09:00', '14:00']])
            expect(m.clinicHours[account.clinicId].tue).to.deep.eq([])
            expect(m.clinicHours[north.id]).to.eq(null)
          })

          // Untick every clinic: a practitioner needs at least one.
          cy.contains('[data-cy=member-clinic]', 'Sede Norte').click()
          cy.get('[data-cy=member-clinic]').first().click()
          cy.contains('Pick at least one clinic.').should('be.visible')
          cy.task('db:teamMemberDetail', { teamMemberId: desk.teamMemberId }).its('clinicIds').should('have.length', 1)

          openTeam()
          cy.contains('[data-cy=team-member-row]', 'Rita Recepción').should('contain', 'online booking').and('contain', 'hours per clinic')
        })
      })
    })
  })

  it('invites someone who will not see patients, only to the clinic chosen, and they join that way', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:addClinic', { accountId: account.accountId, name: 'Sede Norte' }).then((north) => {
        const email = `admin-${Date.now()}@example.test`
        cy.login(account.email, account.password)
        cy.intercept('POST', '/api/invites/send', { statusCode: 200, body: { sent: true } }).as('sendInvite')
        openTeam()

        cy.get('[data-cy=team-invite]').click()
        cy.get('[data-cy=invite-email]').type(email).should('have.value', email)
        cy.get('[data-cy=invite-name]').type('Ana Admin')
        cy.get('[data-cy=invite-role]').select('Front Desk')
        cy.get('[data-cy=invite-practitioner]').uncheck()
        cy.get('[data-cy=invite-dialog]').contains('label', 'Sede Norte').click()
        confirm()
        cy.wait('@sendInvite')
        cy.get('[data-cy=invite-sent]').should('contain', email)
        cy.get('[data-cy=invite-link]').invoke('val').should('match', /\/join\?token=/)
        confirm()

        cy.contains('[data-cy=team-invite-row]', email, { timeout: 20000 }).should('contain', 'will not see patients')

        cy.task<any>('db:latestInvite', { accountId: account.accountId }).then((invite) => {
          expect(invite.is_practitioner).to.eq(false)
          expect(invite.role).to.eq('front_desk')
          expect(invite.clinic_ids).to.deep.eq([account.clinicId])
          cy.task('db:createLoneUser', { email, password: 'Test1234!' })
          cy.task<any>('db:acceptInviteAs', { email, password: 'Test1234!', token: invite.token }).then((member) => {
            expect(member.is_practitioner).to.eq(false)
            expect(member.clinicIds).to.deep.eq([account.clinicId])
            expect(member.clinicIds).not.to.include(north.id)
          })
        })
      })
    })
  })

  it('makes a link-only invite, lists it as pending, and revokes it', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      openTeam()
      cy.get('[data-cy=team-invite]').click()
      // Neither an email nor a name: nothing to create yet.
      cy.get('[data-cy=confirm-dialog-confirm]').should('be.disabled')
      cy.get('[data-cy=invite-email]').type('not-an-email')
      cy.get('[data-cy=confirm-dialog-confirm]').should('be.disabled')
      cy.get('[data-cy=invite-email]').clear()
      cy.get('[data-cy=invite-name]').type('Pablo Sinemail')
      confirm()
      cy.get('[data-cy=invite-result]').should('contain', 'Share this link')
      confirm()

      cy.contains('[data-cy=team-invite-row]', 'Pablo Sinemail', { timeout: 20000 }).within(() => {
        cy.contains('will see patients').should('exist')
        cy.get('[data-cy=team-invite-resend]').should('not.exist')
        cy.get('[data-cy=team-invite-revoke]').click()
      })
      cy.get('[data-cy=confirm-dialog]').should('contain', 'Revoke the invite for Pablo Sinemail?')
      confirm()
      cy.get('[data-cy=team-invites]').should('not.exist')
    })
  })

  it('links imported PracticeHub names to someone on the team (formerly Settings > Practitioners)', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<any>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Imp', lastName: 'Orted' }).then((patient) => {
        cy.task('db:createImportedAppointments', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerName: 'Dr. Legacy', count: 3 })
        cy.login(account.email, account.password)

        // The old page lands on this section.
        cy.visit('/settings/practitioners')
        cy.location('pathname').should('eq', '/settings/team')
        cy.location('hash').should('eq', '#importados')

        cy.get('[data-cy=team-page]', { timeout: 20000 }).should('have.attr', 'data-ready', 'true')
        cy.get('[data-cy=team-imported-row][data-name="Dr. Legacy"]').within(() => {
          cy.contains('3 appointments').should('exist')
          cy.get('[data-cy=team-imported-link]').should('be.disabled')
          cy.get('[data-cy=team-imported-target]').select('Test Owner')
          cy.get('[data-cy=team-imported-link]').click()
        })
        cy.get('[data-cy=confirm-dialog]').should('contain', 'Link 3 appointments to Test Owner?')
        confirm()
        cy.contains('3 appointments linked.').should('be.visible')
        cy.get('[data-cy=team-imported]').should('not.exist')
        cy.task<(string | null)[]>('db:importedAppointmentsLinks', { accountId: account.accountId, practitionerName: 'Dr. Legacy' }).then((ids) => {
          expect(ids).to.have.length(3)
          expect(ids.every((id) => id === account.teamMemberId)).to.eq(true)
        })
      })
    })
  })

  // A paying Solo clinic whose one seat is the owner's. "Will see patients"
  // used to start ticked anyway, under a warning, and the invite it created
  // could only ever be refused -- a clinic sent its assistant three of them.
  it('with no practitioner seat left, starts unticked and will not create an invite nobody could accept', () => {
    cy.seedStaffAccount().then((account) => {
      cy.setSubscriptionStatus(account.accountId, 'active')
      cy.login(account.email, account.password)
      cy.intercept('POST', '/api/invites/send', { statusCode: 200, body: { sent: true } }).as('sendInvite')
      openTeam()
      cy.get('[data-cy=team-seats]').should('contain', '1 of 1')

      cy.get('[data-cy=team-invite]').click()
      cy.get('[data-cy=invite-email]').type(`assistant-${Date.now()}@example.test`)
      cy.get('[data-cy=invite-practitioner]').should('not.be.checked')
      cy.get('[data-cy=invite-no-seat]').should('not.exist')
      cy.get('[data-cy=confirm-dialog-confirm]').should('not.be.disabled')

      cy.get('[data-cy=invite-practitioner]').check()
      cy.get('[data-cy=invite-no-seat]').should('be.visible')
      cy.get('[data-cy=confirm-dialog-confirm]').should('be.disabled')

      cy.get('[data-cy=invite-practitioner]').uncheck()
      confirm()
      cy.wait('@sendInvite')
      cy.task<any>('db:latestInvite', { accountId: account.accountId }).its('is_practitioner').should('eq', false)
    })
  })

  it('invites an imported name as a practitioner, carrying the name to link', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<any>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Imp', lastName: 'Orted' }).then((patient) => {
        cy.task('db:createImportedAppointments', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerName: 'Dra. Pasado', count: 2 })
        cy.login(account.email, account.password)
        openTeam()
        cy.get('[data-cy=team-imported-row][data-name="Dra. Pasado"] [data-cy=team-imported-invite]').click()
        cy.get('[data-cy=invite-name]').should('have.value', 'Dra. Pasado')
        cy.get('[data-cy=invite-practitioner]').should('be.checked')
        confirm()
        confirm()
        cy.contains('[data-cy=team-invite-row]', 'Dra. Pasado', { timeout: 20000 }).should('contain', 'gets the imported appointments of "Dra. Pasado"')
        cy.task<any>('db:latestInvite', { accountId: account.accountId }).its('link_practitioner_name').should('eq', 'Dra. Pasado')
        // Spoken for: linking it to anyone now would leave the invitee with
        // nothing when they accept, so the row no longer offers it.
        cy.get('[data-cy=team-imported-row][data-name="Dra. Pasado"]').within(() => {
          cy.get('[data-cy=team-imported-pending]').should('contain', 'they become theirs when they accept')
          cy.get('[data-cy=team-imported-target]').should('not.exist')
          cy.get('[data-cy=team-imported-link]').should('not.exist')
        })
      })
    })
  })

  it('deactivates someone who left, passing their future appointments on, and reactivates them', () => {
    cy.seedStaffAccount().then((account) => {
      const email = `leaver-${Date.now()}@example.test`
      cy.task<{ teamMemberId: string }>('db:createTeamMemberWithRole', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        roleName: 'Practitioner',
        email,
        password: 'Test1234!',
        fullName: 'Leo Leaving',
      }).then((leaver) => {
        cy.task<any>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Fut', lastName: 'Ure' }).then((patient) => {
          const soon = new Date(Date.now() + 3 * 86400000).toISOString()
          cy.task<{ id: string }>('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, startsAt: soon, practitionerId: leaver.teamMemberId }).then((appt) => {
            cy.login(account.email, account.password)
            openMember('Leo Leaving')
            cy.get('[data-cy=member-more]').click()
            cy.get('[data-cy=member-deactivate]').click()
            cy.get('[data-cy=member-deactivate-future]').should('contain', '1 appointments from now on')
            cy.get('[data-cy=member-reassign]').select('Test Owner')
            confirm()
            cy.location('pathname').should('eq', '/settings/team')
            cy.contains('[data-cy=team-member-row]', 'Leo Leaving').should('not.exist')
            cy.contains('[data-cy=team-deactivated-row]', 'Leo Leaving').should('be.visible')

            cy.task<any>('db:teamMemberDetail', { teamMemberId: leaver.teamMemberId }).then((m) => {
              expect(m.deleted_at).to.be.a('string')
              expect(m.online_booking_enabled).to.eq(false)
              expect(new Date(m.bannedUntil).getTime()).to.be.greaterThan(Date.now())
            })
            cy.task<any>('db:appointmentById', { appointmentId: appt.id }).its('practitioner_id').should('eq', account.teamMemberId)

            cy.contains('[data-cy=team-deactivated-row]', 'Leo Leaving').find('[data-cy=team-reactivate]').click()
            cy.contains('Leo Leaving is back.').should('be.visible')
            cy.contains('[data-cy=team-member-row]', 'Leo Leaving').should('exist')
            cy.task<any>('db:teamMemberDetail', { teamMemberId: leaver.teamMemberId }).then((m) => {
              expect(m.deleted_at).to.eq(null)
              expect(m.bannedUntil === null || new Date(m.bannedUntil).getTime() <= Date.now()).to.eq(true)
            })
          })
        })
      })
    })
  })

  // Closing your own login only set deleted_at, and the web booking page
  // filters on online_booking_enabled -- so a practitioner who left that way
  // stayed bookable online. Leaving now switches it off, whichever way.
  it('stops offering someone for online booking once they close their own login', () => {
    cy.seedStaffAccount().then((account) => {
      const email = `leaving-${Date.now()}@example.test`
      cy.task<{ teamMemberId: string }>('db:createTeamMemberWithRole', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        roleName: 'Practitioner',
        email,
        password: 'Test1234!',
        fullName: 'Pepa Sevaya',
        isPractitioner: true,
      }).then((member) => {
        cy.task('db:teamMemberDetail', { teamMemberId: member.teamMemberId }).its('online_booking_enabled').should('eq', true)
        cy.login(email, 'Test1234!')
        cy.request({ method: 'POST', url: '/api/account/delete' }).its('status').should('eq', 200)
        cy.task<any>('db:teamMemberDetail', { teamMemberId: member.teamMemberId }).then((m) => {
          expect(m.deleted_at, 'left').to.be.a('string')
          expect(m.online_booking_enabled, 'no longer bookable online').to.eq(false)
        })
      })
    })
  })

  // The switch stayed on a departed member's page, and ticking it put
  // somebody who would never turn up back on the booking page's list.
  it('offers no "Bookable online" switch for somebody who has left', () => {
    cy.seedStaffAccount().then((account) => {
      cy.setExtraProfessionals(account.accountId, 3)
      cy.task<{ teamMemberId: string }>('db:createTeamMemberWithRole', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        roleName: 'Practitioner',
        email: `ido-${Date.now()}@example.test`,
        password: 'Test1234!',
        fullName: 'Ido Fuera',
        isPractitioner: true,
      }).then((member) => {
        cy.task('db:setTeamMemberBookingFlags', { id: member.teamMemberId, deletedAt: new Date().toISOString() })
        cy.login(account.email, account.password)
        cy.visit(`/settings/team/${member.teamMemberId}`)
        cy.get('[data-cy=member-page]', { timeout: 20000 }).should('have.attr', 'data-ready', 'true')
        cy.get('[data-cy=member-deactivated-chip]').should('be.visible')
        cy.get('[data-cy=detail-tab-agenda]').click()
        cy.get('[data-cy=member-online]').should('not.exist')
        cy.get('[data-cy=member-online-departed]').should('contain.text', 'Reactivate')
      })
    })
  })

  it('lets an owner make someone else an owner, and refuses deactivating yourself', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ teamMemberId: string }>('db:createTeamMemberWithRole', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        roleName: 'Practitioner',
        email: `partner-${Date.now()}@example.test`,
        password: 'Test1234!',
        fullName: 'Paula Partner',
      }).then((partner) => {
        cy.login(account.email, account.password)
        openMember('Paula Partner')
        cy.get('[data-cy=member-owner]').should('have.attr', 'aria-checked', 'false').click()
        cy.get('[data-cy=confirm-dialog]').should('contain', 'Make Paula Partner an owner?')
        confirm()
        cy.get('[data-cy=member-owner]').should('have.attr', 'aria-checked', 'true')
        cy.get('[data-cy=member-owner-chip]').should('exist')
        cy.task('db:teamMemberDetail', { teamMemberId: partner.teamMemberId }).its('is_owner').should('eq', true)

        openMember('Test Owner')
        cy.get('[data-cy=member-more]').click()
        cy.get('[data-cy=member-absence-add]').should('exist')
        cy.get('[data-cy=member-deactivate]').should('not.exist')
        cy.get('[data-cy=member-reset-password]').should('not.exist')
      })
    })
  })
})
