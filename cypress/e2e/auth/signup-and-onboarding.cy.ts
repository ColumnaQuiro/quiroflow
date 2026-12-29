import { faker } from '@faker-js/faker'

describe('Signup and onboarding', () => {
  // The form is server-rendered, so it is on screen before Vue has hydrated
  // it, and keystrokes typed in that window are lost: the account is then
  // created under the rest of the address ("-1797…@example.test") and every
  // lookup by the full one finds nobody. Wait for hydration, as
  // signup-states.cy.ts does, and check the field holds the whole address.
  const signUp = (email: string, password: string) => {
    cy.visit('/signup')
    cy.get('#__nuxt').should(($root) => {
      expect(($root[0] as any).__vue_app__?.$nuxt?.isHydrating, 'Nuxt hydrating').to.equal(false)
    })
    cy.get('#email').type(email).should('have.value', email)
    cy.get('#password').type(password)
  }

  it('signs up, completes onboarding, and lands on the dashboard with a working account', () => {
    const email = `signup-${Date.now()}-${Math.floor(Math.random() * 100000)}@example.test`
    const password = 'Test1234!'
    const ownerName = faker.person.fullName()
    const clinicName = `${faker.company.name()} Clinic`

    signUp(email, password)
    // What is being agreed to is linked before the button is pressed.
    cy.get('[data-cy=signup-legal] a[href="/legal/terms"]').should('be.visible')
    cy.get('[data-cy=signup-legal] a[href="/legal/dpa"]').should('be.visible')
    cy.get('[data-cy=signup-legal] a[href="/legal/privacy"]').should('be.visible')
    cy.contains('button', 'Create account').click()

    cy.location('pathname', { timeout: 15000 }).should('eq', '/onboarding')

    // And the acceptance is on record, against this user, with the version
    // of the text they were shown. Nothing was stored at all before.
    cy.task('db:legalAcceptances', email).then((rows: any) => {
      expect(rows).to.have.length(1)
      expect(rows[0].version).to.match(/^\d{4}-\d{2}-\d{2}$/)
      expect(rows[0].user_id).to.be.a('string')
    })

    cy.get('#owner-name').type(ownerName)
    cy.get('#owner-phone').type('600 00 00 00')
    // One name: the account and its first clinic both start with it.
    cy.get('#clinic-name').type(clinicName)

    // The field's own description and the right panel both show the booking
    // address the name builds, before anything is committed.
    cy.contains('.app.quiroflow.com').should('exist')
    cy.contains(clinicName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')).should('exist')

    // The clinic's country is asked here rather than assumed: it is stored on
    // the clinic, and every number the account later stores without a dial
    // code falls back to it. Picking a non-default proves the choice actually
    // reaches the account.
    //
    // Driven entirely from the keyboard: this replaced a native <select>, and
    // a custom combobox that can only be used with a mouse would be a
    // regression no visual check would catch.
    cy.get('#clinic-country').focus().type('{enter}')
    cy.get('#clinic-country').should('have.attr', 'aria-expanded', 'true')

    // Escape closes it and hands focus back to the trigger rather than
    // dropping it at the top of the document.
    cy.focused().type('{esc}')
    cy.get('#clinic-country').should('have.attr', 'aria-expanded', 'false').and('have.focus')

    // Reopen, filter by name, and take the first match with Enter.
    cy.get('#clinic-country').type('{enter}')
    cy.focused().type('Portugal')
    cy.get('#clinic-country-listbox').find('[role="option"]').first().should('contain', 'Portugal')
    cy.focused().type('{enter}')
    cy.get('#clinic-country').should('contain', 'Portugal').and('have.attr', 'aria-expanded', 'false')

    // Arrows open it and move between options, so the list is reachable
    // without knowing what to type.
    cy.get('#clinic-country').focus().type('{downarrow}')
    cy.get('#clinic-country').should('have.attr', 'aria-expanded', 'true')
    cy.focused().type('{esc}')
    cy.get('#clinic-country').should('contain', 'Portugal')

    cy.contains('button', 'Create clinic').click()

    // Step 3: what kind of clinic. Several can be ticked, and the starting
    // appointment types are those of every kind ticked, each name once.
    cy.contains('h1', 'What kind of clinic is it?', { timeout: 15000 }).should('be.visible')
    cy.get('[data-cy=onboarding-step]').should('contain', 'Step 3 of 6')
    cy.get('[data-test=clinic-type-physiotherapy]').click().should('have.attr', 'aria-checked', 'true')
    cy.get('[data-test=clinic-type-nutrition]').click().should('have.attr', 'aria-checked', 'true')
    // The panel answers the question as it is ticked: a session and a
    // consultation, and nutrition's measurements among what comes switched on.
    cy.get('[data-cy=onboarding-type-preview-visits]').should('contain', 'Session').and('contain', 'Consultation').and('contain', 'physiotherapist')
    cy.get('[data-cy=onboarding-type-preview-modules]').should('contain', 'Measurements with a chart').and('not.contain', 'Spinal listings')
    cy.get('[data-test=type-continue]').click()

    // Step 4: when the clinic opens. A clinic that finished onboarding without
    // hours had a booking page offering nobody, so it is asked, starting from
    // a typical week. The zone beside it comes from the country -- every
    // clinic used to be created in Madrid's, wherever it was.
    cy.contains('h1', `When is ${clinicName} open?`, { timeout: 15000 }).should('be.visible')
    cy.get('[data-cy=onboarding-timezone-label]').should('contain', 'Lisboa')
    cy.get('[data-cy=hours-day][data-day=mon] [data-cy=hours-range]').should('have.length', 2)
    cy.get('[data-cy=hours-day][data-day=sat] [data-cy=hours-day-toggle]').should('have.attr', 'aria-checked', 'false').click()
    cy.get('[data-test=hours-continue]').click()

    cy.contains('h1', 'Who sees patients at the clinic?', { timeout: 15000 }).should('be.visible')
    cy.task<{ clinicTypes: string[]; hiddenModules: string[]; appointmentTypes: { name: string; stage: string }[] }>('db:ownerClinicTypes', { email }).then((stored) => {
      expect(stored.clinicTypes).to.deep.eq(['physiotherapy', 'nutrition'])
      // Neither uses spinal listings, so they start switched off.
      expect(stored.hiddenModules).to.deep.eq(['listings'])
      expect(stored.appointmentTypes.map((a) => a.name)).to.deep.eq(['First session', 'First consultation', 'Session', 'Consultation'])
      expect(stored.appointmentTypes.map((a) => a.stage)).to.deep.eq(['first_visit', 'first_visit', 'adjustment', 'adjustment'])
    })
    cy.task<{ timezone: string; business_hours: Record<string, [string, string][]> }>('db:ownerFirstClinic', { email }).then((clinic) => {
      expect(clinic.timezone).to.eq('Europe/Lisbon')
      expect(clinic.business_hours.mon).to.deep.eq([['09:00', '14:00'], ['16:00', '20:00']])
      expect(clinic.business_hours.sat).to.deep.eq([['09:00', '14:00']])
      expect(clinic.business_hours.sun).to.deep.eq([])
    })

    // Back returns step by step with every answer kept. By this point the
    // account exists, and create_account_with_owner refuses a second one
    // outright, so submitting again has to edit what is there rather than
    // re-run the RPC -- the button label is what says which of the two is
    // about to happen.
    const renamed = `${clinicName} Renamed`
    cy.contains('button', 'Back').click()
    cy.contains('h1', `When is ${clinicName} open?`).should('be.visible')
    cy.get('[data-cy=hours-day][data-day=sat] [data-cy=hours-day-toggle]').should('have.attr', 'aria-checked', 'true')
    cy.contains('button', 'Back').click()
    // A different answer replaces the starting types rather than adding a
    // second set beside them.
    cy.contains('h1', 'What kind of clinic is it?').should('be.visible')
    cy.get('[data-test=clinic-type-physiotherapy]').should('have.attr', 'aria-checked', 'true')
    cy.get('[data-test=clinic-type-nutrition]').should('have.attr', 'aria-checked', 'true').click()
    cy.contains('button', 'Back').click()
    cy.contains('h1', 'Your clinic').should('be.visible')
    cy.get('#owner-name').should('have.value', ownerName)
    cy.get('#clinic-name').should('have.value', clinicName)
    cy.get('#clinic-country').should('contain', 'Portugal')
    cy.get('#owner-phone').should('have.value', '600 00 00 00')
    cy.get('#clinic-name').clear().type(renamed)
    cy.contains('button', 'Save and continue').click()

    cy.contains('h1', 'What kind of clinic is it?', { timeout: 15000 }).should('be.visible')
    cy.get('[data-test=clinic-type-nutrition]').should('have.attr', 'aria-checked', 'false')
    cy.get('[data-test=type-continue]').click()

    cy.contains('h1', `When is ${renamed} open?`, { timeout: 15000 }).should('be.visible')
    cy.task<{ clinicTypes: string[]; appointmentTypes: { name: string }[] }>('db:ownerClinicTypes', { email }).then((stored) => {
      expect(stored.clinicTypes).to.deep.eq(['physiotherapy'])
      expect(stored.appointmentTypes.map((a) => a.name)).to.deep.eq(['First session', 'Session'])
    })
    cy.get('[data-test=hours-continue]').click()

    // Step 5: who sees patients. A colleague added without an email is an
    // invite waiting in Settings › Team, listed here with no address.
    cy.contains('h1', 'Who sees patients at the clinic?', { timeout: 15000 }).should('be.visible')
    const colleague = faker.person.fullName()
    cy.get('#colleague-name').type(colleague)
    cy.get('[data-test=colleague-add]').click()
    cy.get('[data-cy=onboarding-colleague]').should('have.length', 1).and('contain', colleague).and('contain', 'No email')
    cy.get('[data-test=team-continue]').click()

    cy.contains('h1', "You're all set", { timeout: 15000 }).should('be.visible')
    // The rename reached the account rather than being dropped by a submit
    // that only knows how to create.
    cy.get('[data-cy=onboarding-launch-summary]').should('contain', renamed)
    cy.get('[data-test=launch-dashboard]').click()

    cy.location('pathname', { timeout: 15000 }).should('eq', '/dashboard')
    // Greeting is time-of-day dependent ("Good morning/afternoon/evening, {firstName}") -- match loosely.
    cy.contains(new RegExp(`Good (morning|afternoon|evening), ${ownerName.split(' ')[0]}`)).should('be.visible')
    // The Panel no longer prints the clinic's name under the greeting (the
    // rename above already proved it reached the account); wait for the
    // Panel itself instead.
    cy.get('[data-cy=dashboard-choose]').should('be.visible')

    // A fresh account isn't stuck re-onboarding on the next visit.
    cy.visit('/dashboard')
    cy.location('pathname').should('eq', '/dashboard')
    cy.get('[data-cy=dashboard-choose]').should('be.visible')

    // The country chosen during onboarding is what a new number defaults to
    // -- not Spain, which is what every account got before it was asked. It
    // is set in Settings › Ficha del paciente › Campos, beside the phone field.
    cy.visit('/settings/fields')
    cy.get('[data-cy="fields-settings"][data-ready="true"]')
    cy.get('[data-cy="default-phone-country"]').should('have.value', 'PT')

    // The colleague is an open invite, under their name.
    cy.visit('/settings/team')
    cy.contains(colleague).should('be.visible')
  })

  // Every owner used to be made a practitioner. Right for a chiropractor who
  // owns the clinic, so yes stays the default -- wrong for a practice run by a
  // manager, who then had a calendar column, a bookable slot and the plan's
  // one included seat spent on someone who treats nobody. The question is
  // "I see patients too" on the team step.
  it('lets a manager say they do not see patients, and hours can wait', () => {
    const email = `signup-mgr-${Date.now()}-${Math.floor(Math.random() * 100000)}@example.test`

    signUp(email, 'Test1234!')
    cy.contains('button', 'Create account').click()
    cy.location('pathname', { timeout: 15000 }).should('eq', '/onboarding')

    // Nothing typed: every empty field says so, and focus goes to the first.
    cy.contains('button', 'Create clinic').click()
    cy.get('#owner-name').should('have.focus').and('have.attr', 'aria-invalid', 'true')
    cy.get('#owner-name-error').should('contain', 'Enter your name')
    cy.get('#clinic-name-error').should('contain', 'Name your clinic')
    cy.contains('h1', 'Your clinic').should('be.visible')

    cy.get('#owner-name').type(faker.person.fullName())
    cy.get('#clinic-name').type(`${faker.company.name()} Clinic`)

    // The phone is checked before the account exists: a number nobody can
    // dial looks like one we have.
    cy.contains('button', 'Create clinic').click()
    cy.get('#owner-phone').should('have.attr', 'aria-invalid', 'true').and('have.focus')
    cy.contains('[role="alert"]', 'Enter a phone number we can reach you on').should('be.visible')
    cy.get('#owner-phone').type('612 345 678')
    cy.contains('button', 'Create clinic').click()

    // The kind of clinic has no default: nothing ticked is not an answer.
    cy.get('[data-cy=onboarding-type]', { timeout: 15000 }).should('be.visible')
    cy.get('[data-test=type-continue]').click()
    cy.get('[data-cy=onboarding-type-error]').should('contain', 'Tick at least one')
    cy.get('[data-test=clinic-type-chiropractic]').click()
    cy.get('[data-test=type-continue]').click()
    cy.get('[data-cy=onboarding-hours]', { timeout: 15000 }).should('be.visible')
    cy.task<{ clinicTypes: string[]; hiddenModules: string[]; appointmentTypes: { name: string; duration_minutes: number; stage: string }[] }>('db:ownerClinicTypes', { email }).then((stored) => {
      expect(stored.clinicTypes).to.deep.eq(['chiropractic'])
      expect(stored.hiddenModules).to.deep.eq([])
      expect(stored.appointmentTypes).to.deep.eq([
        { name: 'First visit', duration_minutes: 45, stage: 'first_visit' },
        { name: 'Adjustment', duration_minutes: 15, stage: 'adjustment' },
      ])
    })

    // A week with every day closed is the empty week this step exists to
    // avoid, so it is not accepted.
    for (const day of ['mon', 'tue', 'wed', 'thu', 'fri']) {
      cy.get(`[data-cy=hours-day][data-day=${day}] [data-cy=hours-day-toggle]`).click()
    }
    cy.get('[data-test=hours-continue]').click()
    cy.get('[data-cy=onboarding-hours-error]').should('contain', 'Switch on at least one day')

    // "Set up later" still leaves the clinic bookable: it saves the typical
    // week, and the setup list is told to ask about the hours again.
    cy.get('[data-test=hours-later]').click()
    cy.get('[data-cy=onboarding-team]', { timeout: 15000 }).should('be.visible')
    cy.task<{ business_hours: Record<string, [string, string][]> }>('db:ownerFirstClinic', { email }).then((clinic) => {
      expect(clinic.business_hours.mon).to.deep.eq([['09:00', '14:00'], ['16:00', '20:00']])
      expect(clinic.business_hours.sat).to.deep.eq([])
    })
    cy.window().then((win) => {
      const key = Object.keys(win.localStorage).find((k) => k.startsWith('setup-hours-review:'))
      expect(key, 'hours flagged for review').to.be.a('string')
    })

    cy.get('[data-test=owner-treats]').should('have.attr', 'aria-checked', 'true').click()
    cy.get('[data-test=owner-treats]').should('have.attr', 'aria-checked', 'false')
    cy.get('[data-test=team-continue]').click()
    cy.contains('h1', "You're all set", { timeout: 15000 }).should('be.visible')

    cy.task('db:ownerIsPractitioner', { email }).should('eq', false)

    // Each program opens its own importer.
    cy.get('[data-test=launch-import-practicehub]').click()
    cy.location('pathname', { timeout: 15000 }).should('eq', '/settings/import')
    cy.location('search').should('contain', 'source=practicehub')
  })
})
