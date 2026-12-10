// QuiroFlow's own WhatsApp templates (Settings › WhatsApp › Templates):
// already written, sent to Meta from the page, and put in the account
// column of their message so each is used the moment Meta approves it.
// Nothing here reaches Meta: the Graph stub records what would have.

type Account = { accountId: string; email: string; password: string }

function connect(account: Account) {
  cy.task('db:setWhatsappBusinessAccount', { accountId: account.accountId, businessAccountId: '232335383285622' })
  cy.task('db:setAccountWhatsappToken', { accountId: account.accountId, token: 'EAAT-stub-token' })
}

type Create = { name: string; language: string; category: string; components: { type: string; format?: string; text?: string }[] }
const creates = () => cy.task<{ creates: Create[]; uploads: unknown[] }>('db:metaGraphStubTemplateCreates')

describe('QuiroFlow’s own WhatsApp templates', () => {
  afterEach(() => cy.task('db:stopMetaGraphStub'))

  it('offers them all on a newly connected number, and sends the ones ticked with any text changed', () => {
    cy.seedStaffAccount().then((seeded) => {
      const account = seeded as unknown as Account
      cy.task('db:startMetaGraphStub', { templates: [], listCreated: true })
      connect(account)
      cy.login(account.email, account.password)
      cy.visit('/settings/whatsapp')
      cy.get('[data-cy="whatsapp-settings"][data-ready="true"]')

      // Nothing at Meta yet: the whole list, ticked except what the clinic does not use.
      cy.get('[data-cy="whatsapp-defaults-first-time"]').should('be.visible')
      cy.get('[data-default-key="confirmation"] [data-cy="whatsapp-default-tick"]').should('be.checked')
      cy.get('[data-default-key="deposit_pending"] [data-cy="whatsapp-default-tick"]').should('not.be.checked')
      cy.get('[data-default-key="deposit_pending"]').should('contain', 'You do not take deposits yet')
      cy.get('[data-default-key="staff_booking"] [data-cy="whatsapp-default-tick"]').should('not.be.checked')
      cy.get('[data-default-key="staff_lead"] [data-cy="whatsapp-default-tick"]').should('not.be.checked')
      cy.get('[data-cy="whatsapp-defaults-send-ticked"]').should('contain', 'Send 4 to Meta')

      // The recall's text, changed before it goes: the blank is its name in brackets.
      cy.get('[data-default-key="recall"] [data-cy="whatsapp-default-view"]').click()
      cy.get('[data-cy="default-template-draft"]').within(() => {
        cy.get('[data-cy="default-template-name"]').should('contain', 'revision_paciente')
        cy.get('[data-cy="default-template-body"]').should('contain.value', '[First name]')
        // Without its blank it cannot go: QuiroFlow fills it on every send.
        cy.get('[data-cy="default-template-body"]').clear().type('Hola, ya toca tu revisión.')
        cy.get('[data-cy="default-template-submit"]').should('contain', 'Save and go back').click()
        cy.get('[data-cy="default-template-problems"]').should('contain', '[First name]')
        cy.get('[data-cy="default-template-body"]').clear().type('Hola [First name], ya toca tu revisión. ¿Te buscamos hora?')
        cy.get('[data-cy="default-template-preview"]').should('contain', 'Hola Laura, ya toca tu revisión.')
        cy.get('[data-cy="default-template-submit"]').click()
      })
      cy.get('[data-cy="default-template-draft"]').should('not.exist')
      cy.get('[data-default-key="recall"]').should('contain', 'text changed')

      // One left out on purpose.
      cy.get('[data-default-key="invoice"] [data-cy="whatsapp-default-tick"]').uncheck()
      cy.intercept('POST', '/api/whatsapp/default-templates').as('send')
      cy.get('[data-cy="whatsapp-defaults-send-ticked"]').should('contain', 'Send 3 to Meta').click()
      cy.wait('@send').its('response.statusCode').should('eq', 200)
      cy.get('[data-cy="whatsapp-defaults-sent"]').should('contain', '3 templates sent to Meta')

      creates().then(({ creates: sent }) => {
        expect(sent.map((c) => `${c.name}.${c.language}`).sort()).to.deep.eq(
          ['confirmacion_cita.en', 'confirmacion_cita.es', 'recordatorio_cita.en', 'recordatorio_cita.es', 'revision_paciente.en', 'revision_paciente.es'].sort(),
        )
        for (const c of sent) expect(c.category).to.eq('UTILITY')
        const recall = sent.find((c) => c.name === 'revision_paciente' && c.language === 'es')!
        expect(recall.components.find((x) => x.type === 'BODY')!.text).to.eq('Hola {{1}}, ya toca tu revisión. ¿Te buscamos hora?')
      })
      // Each is put on its message now, so it is used as soon as Meta approves it.
      cy.task<Record<string, string | null>[]>('db:selectRows', {
        table: 'accounts',
        columns: 'whatsapp_confirmation_template_name, whatsapp_reminder_template_name, whatsapp_recall_template_name, whatsapp_invoice_template_name',
        match: { id: account.accountId },
      }).then(([row]) => {
        expect(row).to.deep.eq({
          whatsapp_confirmation_template_name: 'confirmacion_cita',
          whatsapp_reminder_template_name: 'recordatorio_cita',
          whatsapp_recall_template_name: 'revision_paciente',
          whatsapp_invoice_template_name: null,
        })
      })

      // Meta lists them, in review: the page says they are not sent yet, and
      // what was not sent can still be.
      cy.get('[data-default-key="reminder"] [data-cy="whatsapp-default-status"]').should('contain', 'In review at Meta')
      cy.get('[data-default-key="invoice"] [data-cy="whatsapp-default-status"]').should('contain', 'Not created')
      cy.get('[data-cy="whatsapp-defaults-send-missing"]').should('contain', 'Send the 6 missing')

      // "Save changes" keeps what the send chose rather than writing the old blanks back.
      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
      cy.get('[data-cy="whatsapp-save"]').click()
      cy.wait('@saveAccount').its('request.body.whatsapp_reminder_template_name').should('eq', 'recordatorio_cita')
    })
  })

  it('goes straight to the list after “Not now”, and sends one from its draft', () => {
    cy.seedStaffAccount().then((seeded) => {
      const account = seeded as unknown as Account
      cy.task('db:startMetaGraphStub', { templates: [], listCreated: true })
      connect(account)
      cy.login(account.email, account.password)
      cy.visit('/settings/whatsapp')
      cy.get('[data-cy="whatsapp-defaults-not-now"]').click()
      cy.get('[data-cy="whatsapp-defaults-first-time"]').should('not.exist')
      cy.reload()
      cy.get('[data-cy="whatsapp-settings"][data-ready="true"]')
      cy.get('[data-cy="whatsapp-defaults-first-time"]').should('not.exist')

      cy.get('[data-default-key="invoice"] [data-cy="whatsapp-default-status"]').should('contain', 'Not created')
      cy.get('[data-default-key="invoice"] [data-cy="whatsapp-default-action"]').should('contain', 'Review draft').click()
      cy.get('[data-cy="default-template-draft"]').within(() => {
        // Another language starts from the English, to translate.
        cy.get('[data-cy="default-template-language-add"]').click()
        cy.get('[data-cy="default-template-language-add-select"]').select('pt_PT')
        cy.get('[data-cy="default-template-translate"]').should('be.visible')
        cy.get('[data-cy="default-template-language-remove"]').click()
        cy.get('[data-cy="default-template-language"]').should('have.length', 2)

        // Changed, then put back.
        cy.get('[data-cy="default-template-reset"]').should('not.exist')
        cy.get('[data-cy="default-template-body"]').type(' Gracias.')
        cy.get('[data-cy="default-template-reset"]').click()
        cy.get('[data-cy="default-template-body"]').should('not.contain.value', 'Gracias.')
        cy.get('[data-cy="default-template-submit"]').should('contain', 'Send to Meta').click()
      })
      cy.get('[data-cy="default-template-draft"]').should('not.exist')
      cy.get('[data-cy="whatsapp-defaults-sent"]').should('contain', 'Sent to Meta')

      creates().then(({ creates: sent, uploads }) => {
        expect(sent.map((c) => c.language).sort()).to.deep.eq(['en', 'es'])
        for (const c of sent) {
          expect(c.name).to.eq('documento_cobro')
          expect(c.components[0]).to.deep.include({ type: 'HEADER', format: 'DOCUMENT' })
        }
        // The sample PDF Meta reviews a document header with is made here: nothing to upload.
        expect(uploads).to.have.length(2)
      })
      cy.get('[data-default-key="invoice"] [data-cy="whatsapp-default-status"]').should('contain', 'In review at Meta')
    })
  })

  it('offers a template already at Meta under QuiroFlow’s name for its message', () => {
    cy.seedStaffAccount().then((seeded) => {
      const account = seeded as unknown as Account
      // The stub's default list has recordatorio_cita, approved.
      cy.task('db:startMetaGraphStub', {})
      connect(account)
      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
      cy.login(account.email, account.password)
      cy.visit('/settings/whatsapp')
      cy.get('[data-cy="whatsapp-settings"][data-ready="true"]')
      cy.get('[data-cy="whatsapp-defaults-first-time"]').should('not.exist')

      cy.get('[data-default-key="reminder"] [data-cy="whatsapp-default-status"]').should('contain', 'not chosen')
      cy.get('[data-default-key="reminder"] [data-cy="whatsapp-default-use"]').click()
      cy.get('[data-default-key="reminder"] [data-cy="whatsapp-default-status"]').should('contain', 'Approved · es')
      cy.get('[data-cy="whatsapp-save"]').click()
      cy.wait('@saveAccount').its('request.body').should('deep.include', { whatsapp_reminder_template_name: 'recordatorio_cita', whatsapp_reminder_template_language: 'es' })

      // Not among "Your templates": it is QuiroFlow's.
      cy.get('[data-cy="whatsapp-view-mine"]').click()
      cy.get('[data-cy="whatsapp-own-templates"]').should('not.contain', 'recordatorio_cita')
    })
  })
})
