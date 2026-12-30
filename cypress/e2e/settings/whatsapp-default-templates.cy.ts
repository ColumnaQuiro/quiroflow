// QuiroFlow's own WhatsApp templates, one per message it sends on its own
// (Settings › Messages, which Settings › WhatsApp merged into on 11 Dec
// 2026): already written, sent to Meta from the page, and put in the account
// column of their message so each is used the moment Meta approves it.
// Nothing here reaches Meta: the Graph stub records what would have.

type Account = { accountId: string; email: string; password: string }

function connect(account: Account) {
  cy.task('db:setWhatsappBusinessAccount', { accountId: account.accountId, businessAccountId: '232335383285622' })
  cy.task('db:setAccountWhatsappToken', { accountId: account.accountId, token: 'EAAT-stub-token' })
}

function ready() {
  cy.get('[data-cy="messages-settings"][data-ready="true"]')
}

const row = (key: string) => cy.get(`[data-cy="whatsapp-default-row"][data-default-key="${key}"]`)

type Create = { name: string; language: string; category: string; components: { type: string; format?: string; text?: string }[] }
const creates = () => cy.task<{ creates: Create[]; uploads: unknown[] }>('db:metaGraphStubTemplateCreates')

describe('QuiroFlow’s own WhatsApp templates', () => {
  afterEach(() => cy.task('db:stopMetaGraphStub'))

  it('says none is at Meta on a newly connected number, and sends the missing ones, one with its text changed first', () => {
    cy.seedStaffAccount().then((seeded) => {
      const account = seeded as unknown as Account
      cy.task('db:startMetaGraphStub', { templates: [], listCreated: true })
      connect(account)
      cy.login(account.email, account.password)
      cy.visit('/settings/messages')
      ready()

      // Nothing at Meta yet: every message says so, and one button sends them all.
      cy.get('[data-cy="whatsapp-defaults-count"]').should('contain', '0 of 10')
      cy.get('[data-cy="whatsapp-default-row"][data-state="missing"]').should('have.length', 10)
      row('invoice').find('[data-cy="whatsapp-default-status"]').should('contain', 'Not created')
      cy.get('[data-cy="whatsapp-defaults-send-missing"]').should('contain', 'Send the 10 to Meta')

      // The recall's text, changed before it goes: the blank is its name in brackets.
      row('recall').find('[data-cy="message-open"]').click()
      cy.get('[data-cy="message-panel"] [data-cy="whatsapp-default-action"]').should('contain', 'Review draft').click()
      cy.get('[data-cy="default-template-draft"]').within(() => {
        cy.get('[data-cy="default-template-name"]').should('contain', 'revision_paciente')
        cy.get('[data-cy="default-template-body"]').should('contain.value', '[First name]')
        // Without its blank it cannot go: QuiroFlow fills it on every send.
        // Taking the blank out is fine: it is just not filled.
        cy.get('[data-cy="default-template-body"]').clear().type('Hola, ya toca tu revisión.')
        cy.get('[data-cy="default-template-problems"]').should('not.exist')
        cy.get('[data-cy="default-template-preview"]').should('contain', 'Hola, ya toca tu revisión.')
        cy.get('[data-cy="default-template-body"]').clear().type('Hola [First name], ya toca tu revisión. ¿Te buscamos hora?')
        cy.get('[data-cy="default-template-preview"]').should('contain', 'Hola Laura, ya toca tu revisión.')
        cy.get('[data-cy="default-template-submit"]').click()
      })
      cy.get('[data-cy="default-template-draft"]').should('not.exist')
      cy.get('[data-cy="whatsapp-defaults-sent"]').should('contain', 'Sent to Meta')
      row('recall').should('have.attr', 'data-state', 'review')

      // The rest, at once.
      cy.reload()
      ready()
      cy.intercept('POST', '/api/whatsapp/default-templates').as('send')
      cy.get('[data-cy="whatsapp-defaults-send-missing"]').should('contain', 'Send the 9 to Meta').click()
      cy.wait('@send').its('response.statusCode').should('eq', 200)
      cy.get('[data-cy="whatsapp-defaults-sent"]').should('contain', 'templates sent to Meta')

      creates().then(({ creates: sent }) => {
        const names = sent.map((c) => `${c.name}.${c.language}`)
        for (const expected of ['confirmacion_cita.en', 'confirmacion_cita.es', 'recordatorio_cita.en', 'recordatorio_cita.es', 'revision_paciente.en', 'revision_paciente.es', 'documento_cobro.es', 'enlace_de_pago_o_tarjeta.es', 'aviso_reserva.es', 'aviso_lead.es']) {
          expect(names).to.include(expected)
        }
        for (const c of sent.filter((x) => ['confirmacion_cita', 'recordatorio_cita', 'revision_paciente'].includes(x.name))) expect(c.category).to.eq('UTILITY')
        // The recall went once, with the text changed.
        const recalls = sent.filter((c) => c.name === 'revision_paciente' && c.language === 'es')
        expect(recalls).to.have.length(1)
        expect(recalls[0]!.components.find((x) => x.type === 'BODY')!.text).to.eq('Hola {{1}}, ya toca tu revisión. ¿Te buscamos hora?')
      })
      // Each is put on its message now, so it is used as soon as Meta approves it.
      cy.task<Record<string, string | null>[]>('db:selectRows', {
        table: 'accounts',
        columns: 'whatsapp_confirmation_template_name, whatsapp_reminder_template_name, whatsapp_recall_template_name, whatsapp_invoice_template_name',
        match: { id: account.accountId },
      }).then(([saved]) => {
        expect(saved).to.deep.eq({
          whatsapp_confirmation_template_name: 'confirmacion_cita',
          whatsapp_reminder_template_name: 'recordatorio_cita',
          whatsapp_recall_template_name: 'revision_paciente',
          whatsapp_invoice_template_name: 'documento_cobro',
        })
      })

      // Meta lists them, in review: the page says they are not sent yet, and
      // there is nothing left to send.
      row('reminder').find('[data-cy="whatsapp-default-status"]').should('contain', 'In review at Meta')
      cy.get('[data-cy="whatsapp-default-row"][data-state="missing"]').should('not.exist')
      cy.get('[data-cy="whatsapp-defaults-send-missing"]').should('not.exist')
    })
  })

  it('sends one from its draft, in the languages chosen', () => {
    cy.seedStaffAccount().then((seeded) => {
      const account = seeded as unknown as Account
      cy.task('db:startMetaGraphStub', { templates: [], listCreated: true })
      connect(account)
      cy.login(account.email, account.password)
      cy.visit('/settings/messages?open=invoice')
      ready()

      cy.get('[data-cy="message-panel"]').within(() => {
        cy.get('[data-cy="whatsapp-default-status"]').should('contain', 'Not created')
        cy.get('[data-cy="whatsapp-default-action"]').should('contain', 'Review draft').click()
      })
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
      row('invoice').find('[data-cy="whatsapp-default-status"]').should('contain', 'In review at Meta')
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
      cy.visit('/settings/messages')
      ready()

      row('reminder').should('have.attr', 'data-state', 'unchosen')
      row('reminder').find('[data-cy="whatsapp-default-status"]').should('contain', 'not chosen')
      row('reminder').find('[data-cy="message-open"]').click()
      // Chosen with one click, and saved with it.
      cy.get('[data-cy="message-panel"] [data-cy="whatsapp-default-use"]').click()
      cy.wait('@saveAccount').its('request.body').should('deep.eq', { whatsapp_reminder_template_name: 'recordatorio_cita', whatsapp_reminder_template_language: 'es' })
      cy.get('[data-cy="message-panel"] [data-cy="whatsapp-default-status"]').should('contain', 'Ready')
      row('reminder').should('have.attr', 'data-state', 'approved')

      // Not among "Your templates": it is QuiroFlow's.
      cy.get('[data-cy="side-panel-close"]').click()
      cy.get('[data-cy="whatsapp-own-templates"]').within(() => {
        cy.get('[data-template-name="recordatorio_cita"]').should('not.exist')
        cy.get('[data-cy="own-templates-empty"]').should('exist')
      })
    })
  })
})
