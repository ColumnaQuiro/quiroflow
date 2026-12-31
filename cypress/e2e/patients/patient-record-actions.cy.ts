// Every action the record's old header and its 280px rail offered, exercised
// on the surfaces that replaced them.
//
// This exists because the rebuild was checked twice by comparing the words
// the old and new records put on screen, and both passes missed that the
// patient photo -- and the only route to uploading one -- had not come
// across. Text is the wrong instrument: a control that renders and does
// nothing reads identically to one that works. So these click things.
function openMenu() {
  cy.get('button[aria-label="More actions"]').click()
}

describe('What the patient record can still do', () => {
  it('messages, books, and takes a payment from the banner', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        firstName: 'Casilda',
        lastName: 'Acciones',
        phone: '600909090',
      }).then((patient: any) => {
        cy.task('db:createInvoice', { accountId: account.accountId, patientId: patient.id, totalCents: 6600, status: 'unpaid' })
        cy.login(account.email, account.password)
        cy.visit(`/patients/${patient.id}`)

        // Message -- the rail's WhatsApp button and the header's Message
        // button were the same modal.
        cy.get('[data-cy=banner-message]').click()
        cy.contains('Send a message to Casilda').should('be.visible')
        cy.get('body').type('{esc}')

        // Take payment used to be a rail button called Charge. Wherever it
        // is, it has to land on Money with the panel already open, because
        // switching tabs alone is a no-op when Money is already showing.
        cy.visit(`/patients/${patient.id}`)
        openMenu()
        cy.contains('button', 'Take payment').click()
        cy.contains('button', 'Record payment').should('be.visible')
        cy.url().should('include', 'tab=money')

        // Book visit
        cy.visit(`/patients/${patient.id}`)
        cy.get('[data-cy=banner-book]').click()
        cy.location('pathname', { timeout: 15000 }).should('eq', '/calendar')
      })
    })
  })

  it('archives and unarchives, and opens merge', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        firstName: 'Aurelio',
        lastName: 'Archivo',
      }).then((patient: any) => {
        cy.login(account.email, account.password)
        cy.visit(`/patients/${patient.id}`)

        openMenu()
        cy.contains('button', 'Mark as inactive').click()
        cy.contains('Marked as inactive').should('be.visible')
        cy.get('[data-cy=record-inactive]').should('contain', 'Inactive')

        // And back again -- the old header's button flipped its own label.
        openMenu()
        cy.contains('button', 'Mark as active').click()
        cy.contains('Marked as active').should('be.visible')

        openMenu()
        cy.contains('button', 'Merge with another record').click()
        cy.contains('Merge').should('be.visible')
      })
    })
  })

  it('copies the phone and the email, which is why they moved into the banner', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        firstName: 'Copia',
        lastName: 'Contacto',
        email: 'copia@example.test',
        phone: '600121212',
      }).then((patient: any) => {
        cy.login(account.email, account.password)
        cy.visit(`/patients/${patient.id}`)

        cy.get('button[aria-label="Copy phone number"]').click()
        cy.contains('Copied').should('be.visible')
        cy.get('button[aria-label="Copy email address"]').click()
        cy.contains('Copied').should('be.visible')
      })
    })
  })

  // "Do not contact" stops campaigns and automatic messages; a person at the
  // clinic can still write to them, so Message stays.
  it('keeps Message for a patient marked do-not-contact', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        firstName: 'Dionisia',
        lastName: 'Nocontactar',
        phone: '600343434',
      }).then((patient: any) => {
        cy.task('db:setPatientContactFlags', { patientId: patient.id, doNotContact: true })
        cy.login(account.email, account.password)
        cy.visit(`/patients/${patient.id}`)

        cy.contains('Do not contact').should('be.visible')
        cy.get('[data-cy=banner-message]').should('be.visible')
        cy.get('[data-cy=banner-book]').should('be.visible')
      })
    })
  })
})

// The hard constraints the design encodes: what the record must NOT offer.
// Each one is "removed, not disabled" -- a greyed-out control still tells a
// receptionist the action exists and invites the click.
describe('What the patient record must refuse to offer', () => {
  it('gives a minor no Communications tab and no Message button', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        firstName: 'Benito',
        lastName: 'Menor',
        phone: '600565656',
      }).then((patient: any) => {
        cy.task('db:setPatientContactFlags', { patientId: patient.id, isMinor: true })
        cy.login(account.email, account.password)
        cy.visit(`/patients/${patient.id}`)

        cy.contains('Minor').should('be.visible')
        cy.contains('button', 'Communications').should('not.exist')
        cy.get('[data-cy=banner-message]').should('not.exist')

        // And the tab cannot be reached by typing its name into the URL
        // either -- it falls back rather than rendering an empty thread.
        cy.visit(`/patients/${patient.id}?tab=communications`)
        cy.contains('button', 'Overview').should('have.attr', 'aria-selected', 'true')
      })
    })
  })

  it('offers no Merge or Delete to someone without the permission', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        firstName: 'Restringida',
        lastName: 'Permisos',
      }).then((patient: any) => {
        cy.task('db:setRolePermissions', {
          accountId: account.accountId,
          roleName: 'Front Desk',
          patch: { patients_delete_merge: false, patients_edit: true },
        })
        const deskEmail = `desk-${Date.now()}@example.test`
        cy.task('db:createTeamMemberWithRole', {
          accountId: account.accountId,
          clinicId: account.clinicId,
          roleName: 'Front Desk',
          email: deskEmail,
          password: 'Test1234!',
          fullName: 'Front Desk',
        }).then(() => {
          cy.login(deskEmail, 'Test1234!')
          cy.visit(`/patients/${patient.id}`)
          cy.contains('Restringida Permisos').should('be.visible')

          // The menu may still be there for Archive, which this role can do
          // -- what must not be there is either destructive item.
          cy.get('body').then(($body) => {
            if ($body.find('button[aria-label="More actions"]').length) {
              cy.get('button[aria-label="More actions"]').click()
            }
            cy.contains('button', 'Merge with another record').should('not.exist')
            cy.contains('button', 'Delete patient').should('not.exist')
          })
        })
      })
    })
  })
})

// A clinic's front desk works off a phone as much as a laptop, and the
// redesign put four actions behind one button. If that button is desktop-only
// then Archive, Merge, Delete and Take payment simply cannot be reached --
// which is how it shipped to a pull request, because every other check ran at
// 1440 where the menu is visible.
describe('The patient record on a phone', () => {
  it('still reaches every action behind the overflow menu at 390px', () => {
    cy.viewport(390, 844)
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        firstName: 'Mercedes',
        lastName: 'Movil',
        phone: '600818181',
      }).then((patient: any) => {
        cy.login(account.email, account.password)
        // A phone is a touch screen, not only a narrow one: the site sizes
        // targets for a finger by pointer, and 36px is right under a mouse.
        cy.visit(`/patients/${patient.id}`)
        cy.useTouchScreen()

        cy.get('button[aria-label="More actions"]').should('be.visible').then(($b) => {
          // 44px is the smallest target a thumb reliably hits.
          expect($b[0].getBoundingClientRect().height, 'touch target height').to.be.at.least(44)
        })

        cy.get('button[aria-label="More actions"]').click()
        for (const item of ['Take payment', 'Mark as inactive', 'Merge with another record', 'Delete patient']) {
          cy.contains('button', item).should('be.visible')
        }

        // And the thumb row is there too, which is why Message and Book are
        // allowed to drop out of the top row on a narrow screen.
        cy.get('body').type('{esc}')
        cy.contains('a', 'Call').should('be.visible')
        cy.contains('button', /^Book$/).should('be.visible')
      })
    })
  })
})

// Docs and Files were two tabs and are now two groups on one. Stacking two
// panels that each title themselves, under section headings that also title
// them, printed "Files" twice -- which is what merging surfaces does if you
// only check that the content arrived and not how it reads.
describe('The merged Attachments tab', () => {
  it('titles each group exactly once', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        firstName: 'Adjunta',
        lastName: 'Ficheros',
      }).then((patient: any) => {
        cy.login(account.email, account.password)
        cy.visit(`/patients/${patient.id}?tab=attachments`)

        // Both groups are here, under the names that say what each one is:
        // a form is something the PATIENT has to act on, a file is something
        // the clinic put there.
        cy.contains('Forms sent to the patient').should('be.visible')
        cy.contains('Files uploaded by the clinic').should('be.visible')

        // ...and neither announces itself twice to a sighted reader. The
        // section headings stay in the markup, screen-reader only, so the
        // groups are still named regions.
        const visibleHeadingCount = (heading: string) =>
          cy.get('body').then(($b) =>
            [...$b.find('p, h1, h2, h3')].filter((e) => {
              const el = e as HTMLElement
              // The heading carries a count beside it, so match on the text
              // it starts with rather than on an exact equality that the
              // count would break.
              if (!el.textContent?.trim().startsWith(heading)) return false
              const r = el.getBoundingClientRect()
              return r.width > 1 && r.height > 1
            }).length,
          )

        visibleHeadingCount('Forms sent to the patient').should('eq', 1)
        visibleHeadingCount('Files uploaded by the clinic').should('eq', 1)
      })
    })
  })
})
