// A new clinic brings its patients and appointments across with nothing but
// the saved PracticeHub connection -- no CSV exports. Run against a stub that
// answers like PracticeHub's Classic API did on 30 Oct 2026.
//
// The three things the CSV route got wrong are what this pins down:
// - a patient with a custom reference (DNI, passport) is stored under their
//   patient number, which every later step matches on;
// - their join date is PracticeHub's, not the day of the import;
// - an appointment at 17:30 in PracticeHub is at 17:30 in the clinic, not
//   at 17:30 UTC or wherever the browser happened to be.
describe('Importing from PracticeHub without exporting anything', () => {
  const routes = {
    '/patients': [
      {
        id: 1,
        patient_number: '202400007',
        custom_reference: 'X4188023T',
        first_name: 'Lucía',
        last_name: 'Ferrer',
        email: 'lucia.ferrer@example.test',
        dob: '1990-04-02',
        created: '2024-03-05T09:15:00.000000Z',
        balance: '0.00',
        locale: 'es',
        note: null,
        numbers: [{ number: '600 11 22 33', type: 'Mobile', iso2: 'es' }],
        communication_preferences: { marketing: { sms: 1, email: 0 } },
        default_practitioners: [],
        referral_source_type: null,
        referral_source_id: null,
      },
    ],
    '/practitioners': [{ id: 9, first_name: 'Marta', last_name: 'Ruiz' }],
    '/referral_sources': [],
    '/appointment_types': [{ id: 3, name: 'Ajuste' }],
    '/appointments': [
      { id: 7001, patient_id: 1, practitioner_id: 9, appointment_type_id: 3, start: '2026-08-06 17:30:00', end: '2026-08-06 18:00:00', status: 'processed', note: null },
    ],
  }

  afterEach(() => {
    cy.task('db:stopPracticeHubStub')
  })

  it('reads patients and appointments straight from the saved connection', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ baseUrl: string }>('db:startPracticeHubStub', { routes }).then(({ baseUrl }) => {
        cy.task('db:setPracticeHubConnection', { accountId: account.accountId, baseUrl })
        cy.login(account.email, account.password)

        const patientsDone = '[data-cy=import-step][data-step=patients][data-state=done] [data-cy=import-step-status]'
        cy.visit('/settings/import?source=practicehub&step=patients&type=patients')
        cy.get('[data-cy=import-settings][data-ready=true]')
        // Nothing imported yet: Patients is the next step, not a done one.
        cy.get('[data-cy=import-next]').should('have.attr', 'data-step', 'patients')
        cy.get(patientsDone).should('not.exist')
        cy.get('[data-cy=import-panel] h2').first().should('have.text', 'Patients · PracticeHub')
        cy.get('[data-cy=ph-patients-from-api]').should('not.be.disabled').click()
        cy.contains('button', /^(Import 1, update 0|Importar 1, actualizar 0)$/).click()
        cy.contains('a', /View patients|Ver pacientes/).should('exist')
        // The table catches up by itself: no reload.
        cy.get(patientsDone).should('have.text', '1')

        cy.task<{ external_reference: string; created_at: string; marketing_channels: string[] }[]>('db:selectRows', {
          table: 'patients',
          columns: 'external_reference, created_at, marketing_channels',
          match: { account_id: account.accountId, email: 'lucia.ferrer@example.test' },
        }).then(([patient]) => {
          expect(patient.external_reference).to.eq('202400007')
          expect(new Date(patient.created_at).toISOString()).to.eq('2024-03-05T09:15:00.000Z')
          expect(patient.marketing_channels).to.deep.eq(['sms'])
        })

        // Back on the page, the next step is the one after Patients in the
        // order a migration runs, and the rest are listed to do. The import's
        // toast sits over the panel's cross, so it goes first, as it would
        // for anyone closing the panel straight away.
        cy.get('[data-cy=toast-dismiss]').click({ multiple: true })
        cy.get('[data-cy=side-panel-close]').click()
        cy.get('[data-cy=import-panel]').should('not.exist')
        cy.get('[data-cy=import-next]').should('have.attr', 'data-step', 'appointment_types')
        cy.get('[data-cy=import-next-open]').click()
        cy.get('[data-cy=import-panel] h2').first().should('have.text', 'Appointment types · PracticeHub')
        cy.get('[data-cy=side-panel-close]').click()
        cy.get('[data-cy=import-step][data-step=appointments][data-state=pending] [data-cy=import-step-open]').click()
        cy.get('[data-cy=import-panel] h2').first().should('have.text', 'Appointments · PracticeHub')
        cy.location('search').should('contain', 'type=appointments')
        // Patients read the patient list a moment ago, so this step says it
        // will reuse it...
        cy.get('[data-cy=ph-reads-held]').should('be.visible')
        cy.get('[data-cy=ph-appointments-from-api]').should('not.be.disabled').click()
        cy.contains('button', /^(Continue|Continuar)$/).click()
        cy.contains('button', /^(Import 1, update 0|Importar 1, actualizar 0)$/).click()
        cy.contains('a', /View calendar|Ver calendario/).should('exist')
        cy.get('[data-cy=import-step][data-step=appointments][data-state=done] [data-cy=import-step-status]').should('have.text', '1')
        // ...and did: PracticeHub was asked for its patients and
        // practitioners once, by Patients, not again by Appointments.
        cy.task<Record<string, number>>('db:practiceHubStubHits').then((hits) => {
          expect(hits['/patients']).to.eq(1)
          expect(hits['/practitioners']).to.eq(1)
          expect(hits['/appointments']).to.eq(1)
        })

        cy.task<{ starts_at: string; practitioner_name: string; status: string }[]>('db:selectRows', {
          table: 'appointments',
          columns: 'starts_at, practitioner_name, status',
          match: { account_id: account.accountId, external_reference: '7001' },
        }).then(([appointment]) => {
          // 17:30 in Madrid in August.
          expect(new Date(appointment.starts_at).toISOString()).to.eq('2026-08-06T15:30:00.000Z')
          expect(appointment.practitioner_name).to.eq('Marta Ruiz')
          expect(appointment.status).to.eq('completed')
        })
      })
    })
  })

  // PracticeHub's patient list carries a signed link to each profile photo.
  // No step read it, so a clinic arrived with initials where its photos had
  // been. Patients brings them across now, once the patients are written.
  it('brings each patient’s profile photo across with the patient', () => {
    const photoLink = 'https://phub-production.s3.amazonaws.com/1/patient/1/photo/?Signature=stub'
    const pdfLink = 'https://phub-production.s3.amazonaws.com/1/patient/2/photo/?Signature=stub'
    const second = { ...routes['/patients'][0], id: 2, patient_number: '202400008', custom_reference: null, first_name: 'Andrés', email: 'andres.ferrer@example.test' }
    const withPhotos = {
      ...routes,
      '/patients': [{ ...routes['/patients'][0], profile_image: photoLink }, { ...second, profile_image: pdfLink }],
    }
    cy.seedStaffAccount().then((account) => {
      cy.task<{ baseUrl: string }>('db:startPracticeHubStub', { routes: withPhotos }).then(({ baseUrl }) => {
        cy.task('db:setPracticeHubConnection', { accountId: account.accountId, baseUrl })
        cy.login(account.email, account.password)

        // The bucket is PracticeHub's, so its answers are stood in for here:
        // a JPEG for one patient, and for the other the PDF somebody once
        // uploaded as a profile picture.
        cy.intercept('POST', '/api/import/practicehub-file', (req) => {
          const pdf = req.body.url === pdfLink
          const bytes = pdf ? [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37] : [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]
          req.reply({ statusCode: 200, headers: { 'content-type': pdf ? 'application/pdf' : 'image/jpeg' }, body: new Uint8Array(bytes).buffer })
        })

        cy.visit('/settings/import?source=practicehub&step=patients&type=patients')
        cy.get('[data-cy=import-settings][data-ready=true]')
        cy.get('[data-cy=ph-patients-from-api]').should('not.be.disabled').click()
        cy.get('[data-cy=ph-patients-photos]').should('contain', '2')
        cy.contains('button', /^(Import 2, update 0|Importar 2, actualizar 0)$/).click()
        cy.contains('a', /View patients|Ver pacientes/).should('exist')
        cy.get('[data-cy=ph-patients-photos-done]').invoke('text').should('match', /(brought over|traídas): 1\./).and('match', /(not a picture|no una imagen): 1\./)

        cy.task<{ email: string; photo_storage_path: string | null }[]>('db:selectRows', {
          table: 'patients',
          columns: 'email, photo_storage_path',
          match: { account_id: account.accountId },
        }).then((patients) => {
          const byEmail = Object.fromEntries(patients.map((p) => [p.email, p.photo_storage_path]))
          expect(byEmail['lucia.ferrer@example.test']).to.match(/\/practicehub\.jpg$/)
          expect(byEmail['andres.ferrer@example.test']).to.eq(null)
        })
      })
    })
  })

  it('says in the Connection step what the saved key reaches, and names a refused key', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ baseUrl: string }>('db:startPracticeHubStub', { routes }).then(({ baseUrl }) => {
        cy.task('db:setPracticeHubConnection', { accountId: account.accountId, baseUrl })
        cy.login(account.email, account.password)
        cy.visit('/settings/import?source=practicehub&type=general')
        cy.get('[data-cy=ph-check]').click()
        cy.get('[data-cy=ph-check-result]').should('have.text', '1 patients · 1 appointments · Marta Ruiz')
      })
      // The same connection, once PracticeHub refuses its key: the Connection
      // step says so in words, and so does a step that tries to read, rather
      // than "PracticeHub API request failed" in both.
      cy.task<{ baseUrl: string }>('db:startPracticeHubStub', { routes, refuse: 'key' }).then(({ baseUrl }) => {
        cy.task('db:setPracticeHubConnection', { accountId: account.accountId, baseUrl })
        cy.visit('/settings/import?source=practicehub&type=general')
        cy.get('[data-cy=ph-check]').click()
        cy.get('[data-cy=ph-check-error]').should('contain.text', 'PracticeHub refused the API key')
        // Sync everything is in the header, and the steps one by one below.
        cy.get('[data-cy=side-panel-close]').click()
        cy.get('[data-cy=import-full]').click()
        cy.get('[data-cy=import-panel] h2').first().should('have.text', 'Sync everything · PracticeHub')
        cy.get('[data-cy=side-panel-close]').click()
        cy.get('[data-cy=import-next]').should('have.attr', 'data-step', 'patients')
        cy.get('[data-cy=import-next-open]').click()
        cy.get('[data-cy=ph-patients-from-api]').click()
        cy.contains('PracticeHub refused the API key').should('be.visible')
      })
    })
  })

  it('starts every other step from the saved connection, without asking for the key again', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ baseUrl: string }>('db:startPracticeHubStub', { routes }).then(({ baseUrl }) => {
        cy.task('db:setPracticeHubConnection', { accountId: account.accountId, baseUrl })
        cy.login(account.email, account.password)
        cy.visit('/settings/import?source=practicehub&step=appointment_types&type=appointment_types')
        cy.get('input[type=password]').should('not.exist')
        cy.get('[data-cy=ph-use-saved-connection]').click()
        // A type PracticeHub uses comes across; nothing asked for a key.
        cy.contains('td', 'Ajuste').should('be.visible')
      })
    })
  })

  // PracticeHub keeps prices on its services, which only the 2.0 API lists,
  // so the types step prices each type from the service of the same name --
  // and only over a 0, never over a price the clinic set here.
  it('brings each type’s price from the PracticeHub service of its name, without replacing one set here', () => {
    const typeRoutes = {
      '/appointment_types': [
        { id: 1, name: 'Ajuste Precio', active: 1 },
        { id: 2, name: 'Visita Propia', active: 1 },
        { id: 3, name: 'Informe Nuevo', active: 1 },
      ],
      '/appointments': [],
    }
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste Precio', defaultPriceCents: 0 })
      cy.task('db:createAppointmentType', { accountId: account.accountId, name: 'Visita Propia', defaultPriceCents: 10000 })
      cy.task<{ baseUrl: string }>('db:startPracticeHubStub', { routes: typeRoutes }).then(({ baseUrl }) => {
        cy.task('db:setPracticeHubConnection', { accountId: account.accountId, baseUrl })
        // As if a phk_ key were saved too, with PracticeHub 2.0 stubbed.
        cy.intercept('GET', '/api/import/practicehub-connection', (req) => req.continue((res) => { res.body = { ...res.body, hasV3Key: true } }))
        cy.intercept('POST', '/api/import/practicehub-v3', (req) => {
          if (req.body.path !== '/billable_items') return req.reply({ statusCode: 404, body: { message: 'not stubbed' } })
          req.reply({
            data: [
              { id: 11, type: 'service', description: 'Ajuste Precio', amount: '55.00', active: null },
              { id: 12, type: 'service', description: 'Visita Propia', amount: '99.00', active: null },
              { id: 13, type: 'service', description: 'Informe Nuevo ', amount: '60.00', active: true },
            ],
            links: { next: null },
          })
        })
        cy.login(account.email, account.password)
        cy.visit('/settings/import?source=practicehub&step=appointment_types&type=appointment_types')
        cy.get('[data-cy=ph-use-saved-connection]').click()
        cy.contains('tr', 'Ajuste Precio').should('contain.text', '55,00')
        cy.contains('tr', 'Visita Propia').should('contain.text', '100,00').and('contain.text', 'kept')
        cy.contains('tr', 'Informe Nuevo').should('contain.text', '60,00')
        cy.contains('button', /^Create 1 type, fill in 1 price/).click()
        cy.contains('a', /Review appointment types|Revisar tipos de cita/).should('exist')

        cy.task<{ name: string; default_price_cents: number }[]>('db:selectRows', {
          table: 'appointment_types',
          columns: 'name, default_price_cents',
          match: { account_id: account.accountId },
        }).then((rows) => {
          const price = Object.fromEntries(rows.map((r) => [r.name, r.default_price_cents]))
          expect(price['Ajuste Precio']).to.eq(5500)
          expect(price['Visita Propia']).to.eq(10000)
          expect(price['Informe Nuevo']).to.eq(6000)
        })
      })
    })
  })
})
