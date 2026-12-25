// The Growth tier in the shared Inbox, now against real message rows.
//
// Lead conversations are rows in whatsapp_messages carrying a lead_id -- the
// same table the patient threads come from. Two things matter here, and the
// first matters more:
//
//   1. Without the tier, /inbox is exactly what it was. This page serves real
//      clinics today.
//   2. With it, a lead's thread appears in the same list, and the AI can be
//      taken off it by a person.

interface SeededAccount {
  email: string
  password: string
  accountId: string
  clinicId: string
}

function seedConversation(account: SeededAccount, name: string, aiState: string, opts: { lastInboundMinutesAgo?: number } = {}) {
  return cy
    .task('db:createLead', { accountId: account.accountId, fullName: name, stage: 'contacted', phone: '+34600444901', source: 'Meta Ads · Back pain' })
    .then((lead) => {
      const leadId = (lead as { id: string }).id
      cy.task('db:createLeadMessage', {
        accountId: account.accountId,
        leadId,
        direction: 'inbound',
        body: `Hola, soy ${name}`,
        createdAt: new Date(Date.now() - (opts.lastInboundMinutesAgo ?? 5) * 60000).toISOString(),
      })
      if (aiState !== 'none') {
        cy.request({ method: 'POST', url: `/api/growth/leads/${leadId}/ai-state`, body: { state: aiState }, failOnStatusCode: false })
      }
      return cy.wrap(leadId, { log: false })
    })
}

describe('Growth in the shared Inbox', () => {
  let account: SeededAccount

  beforeEach(() => {
    cy.seedStaffAccount().then((seeded) => {
      account = seeded as SeededAccount
      cy.login(account.email, account.password)
    })
  })

  it('leaves the Inbox untouched for an account without the tier', () => {
    cy.visit('/inbox?growth=0')

    cy.contains('Inbox').should('be.visible')
    cy.get('[data-test="lead-row"]').should('not.exist')
    cy.get('[data-test="filter-ai-handling"]').should('not.exist')

    // The filters the base plan has always had are still there: Needs reply
    // over the list, on by default, and the rest under the funnel, with no
    // receptionist section. Nothing loads on this page to wait for, so the
    // click can land before hydration and be lost; openInboxFilters retries
    // it until the menu opens.
    cy.get('[data-cy=inbox-filter-needs-reply]').should('have.attr', 'aria-pressed', 'true')
    cy.openInboxFilters()
    cy.get('[data-cy=inbox-filters-menu]').within(() => {
      cy.contains('button', 'Awaiting patient').should('be.visible')
      cy.contains('AI receptionist').should('not.exist')
    })
  })

  it('shows a lead conversation alongside the patient threads', () => {
    cy.visit('/inbox?growth=1')
    seedConversation(account, 'Camila Restrepo', 'handling')
    cy.reload()

    cy.contains('[data-test="lead-row"]', 'Camila Restrepo').should('be.visible')
    cy.contains('[data-test="lead-row"]', 'Hola, soy Camila Restrepo').should('be.visible')
    cy.contains('[data-test="lead-row"]', 'AI stopped').should('be.visible')
    // With the receptionist on, the row says so.
    cy.task('db:setReceptionistEnabled', { accountId: account.accountId, enabled: true })
    cy.reload()
    cy.contains('[data-test="lead-row"]', 'AI answers').should('be.visible')
  })

  // Since the "Assigned to" bar went above the lead thread (#448), a long
  // thread grew past the screen instead of scrolling, and the composer ended
  // up below the bottom edge -- present in the page, invisible to a person.
  // One message (as in the tests below) never showed it.
  it('keeps the composer on screen when a lead thread is long', () => {
    cy.viewport(1440, 900)
    cy.visit('/inbox?growth=1')
    seedConversation(account, 'Larga Conversación', 'paused').then((leadId) => {
      for (let i = 0; i < 30; i++) {
        cy.task('db:createLeadMessage', {
          accountId: account.accountId,
          leadId,
          direction: i % 2 ? 'outbound' : 'inbound',
          body: `Mensaje ${i}: texto suficiente para ocupar una línea entera de la conversación`,
          createdAt: new Date(Date.now() - (60 - i) * 60000).toISOString(),
        })
      }
      cy.reload()
      cy.contains('[data-test="lead-row"]', 'Larga Conversación').click()
      cy.get('[data-test="lead-composer"]').should('exist')
      cy.window().then((win) => {
        cy.get('[data-test="lead-composer"]').should(($bar) => {
          const rect = $bar[0].getBoundingClientRect()
          expect(rect.bottom, 'composer bottom within the window').to.be.at.most(win.innerHeight)
          expect(rect.top, 'composer top within the window').to.be.lessThan(win.innerHeight)
        })
      })
    })
  })

  it('says what a template or a file was, and shows the newest messages of a long thread', () => {
    cy.visit('/inbox?growth=1')
    seedConversation(account, 'Tomasa Plantilla', 'paused', { lastInboundMinutesAgo: 300 }).then((leadId) => {
      cy.task('db:createLeadMessage', { accountId: account.accountId, leadId, direction: 'outbound', body: '', templateName: 'quiroads_welcome_message_2', createdAt: new Date(Date.now() - 290 * 60000).toISOString() })
      cy.task('db:createLeadMessage', { accountId: account.accountId, leadId, direction: 'inbound', body: '', mediaType: 'audio', createdAt: new Date(Date.now() - 280 * 60000).toISOString() })
      // 205 more, so the thread is past the 200 the endpoint returns.
      for (let i = 0; i < 205; i++) {
        cy.task('db:createLeadMessage', { accountId: account.accountId, leadId, direction: 'inbound', body: `Relleno ${i}`, createdAt: new Date(Date.now() - (270 - i) * 60000).toISOString() })
      }
      cy.task('db:createLeadMessage', { accountId: account.accountId, leadId, direction: 'inbound', body: 'El más reciente', createdAt: new Date(Date.now() - 60000).toISOString() })
      cy.reload()
      cy.contains('[data-test="lead-row"]', 'Tomasa Plantilla').click()
      // The newest message is there, not the first 200 ever sent.
      cy.get('[data-test="lead-thread"]').should('contain', 'El más reciente')
    })
    // And a short thread shows the template and the voice note by name.
    seedConversation(account, 'Rita Plantilla', 'paused').then((leadId) => {
      cy.task('db:createLeadMessage', { accountId: account.accountId, leadId, direction: 'outbound', body: '', templateName: 'quiroads_welcome_message_2' })
      cy.task('db:createLeadMessage', { accountId: account.accountId, leadId, direction: 'inbound', body: '', mediaType: 'audio' })
      cy.reload()
      cy.contains('[data-test="lead-row"]', 'Rita Plantilla').click()
      cy.get('[data-test="lead-template-message"]').should('contain', 'Template «quiroads_welcome_message_2»')
      cy.get('[data-test="lead-thread"]').should('contain', 'Voice note')
      // Assigned from the thread's own header (its ··· menu), not a second bar above it.
      cy.get('[data-test="lead-thread"] [data-cy=lead-more]').should('be.visible')
    })
  })

  // Measured at the width where the list is narrowest (xl), with the
  // count production has: "Unassigned 414" once overflowed an equal third.
  it('fits each pill\'s text inside it in the narrowest list', () => {
    cy.viewport(1280, 800)
    cy.visit('/inbox?growth=1')
    cy.get('[data-cy=inbox-pills] button').each(($pill) => {
      // Stand in for a four-digit count, the worst case.
      const count = $pill[0].querySelector('span')
      if (count) count.textContent = '1414'
    })
    cy.get('[data-cy=inbox-pills] button').each(($pill) => {
      const el = $pill[0]
      expect(el.scrollWidth, `${el.textContent} fits its pill`).to.be.at.most(el.clientWidth)
      const pad = parseFloat(getComputedStyle(el).paddingLeft)
      expect(pad, 'side padding').to.be.at.least(8)
    })
    cy.get('[data-cy=inbox-pills]').should(($row) => {
      expect($row[0].scrollWidth, 'pills fit the list').to.be.at.most($row[0].clientWidth)
    })
  })

  it('fits the pills in the list without sideways scrolling', () => {
    cy.viewport(1440, 900)
    cy.visit('/inbox?growth=1')
    // One row: the two pills; everything else is under the funnel.
    cy.get('[data-cy=inbox-pills]').should(($row) => {
      const el = $row[0]
      expect(el.scrollWidth, 'no horizontal overflow').to.be.at.most(el.clientWidth + 1)
      expect(el.getBoundingClientRect().height).to.be.at.most(28 + 1)
    })
    cy.get('[data-cy=inbox-new]').invoke('outerHeight').should('eq', 36)
    cy.get('[data-cy=inbox-filters]').invoke('outerHeight').should('eq', 36)
    cy.get('[data-cy=inbox-filter-needs-reply]').invoke('outerHeight').should('eq', 28)
    // On a touch screen every one of them is a 44px target.
    cy.useTouchScreen()
    cy.get('[data-cy=inbox-new]').invoke('outerHeight').should('eq', 44)
    cy.get('[data-cy=inbox-filters]').invoke('outerHeight').should('eq', 44)
    cy.get('[data-cy=inbox-filter-needs-reply]').invoke('outerHeight').should('eq', 44)
  })

  it('says who answers in the header, and changes it from there', () => {
    cy.visit('/inbox?growth=1')
    seedConversation(account, 'Lucia Moreno', 'handling').then((leadId) => {
      cy.task('db:setReceptionistEnabled', { accountId: account.accountId, enabled: true })
      cy.reload()
      cy.contains('[data-test="lead-row"]', 'Lucia Moreno').click()

      cy.get('[data-test="ai-banner"][data-state="handling"]').should('contain', 'AI answers')
      // The box is open all along: writing in it is what takes it over.
      cy.get('[data-test="lead-composer"]').should('be.visible')

      cy.get('[data-test="ai-banner"]').click()
      cy.get('[data-test="take-over"]').click()
      cy.get('[data-test="ai-banner"][data-state="paused"]').should('contain', 'You answer')
      // The header changes on the click; the toast is what says it saved.
      cy.contains("You have taken over. The AI won't reply here until someone hands it back.").should('be.visible')

      // Persisted, and it records WHO -- two people on one escalated thread
      // is the failure the control exists to prevent.
      cy.task('db:leadAiState', { id: leadId }).should((row) => {
        const state = row as { ai_state: string; ai_handling: boolean; ai_taken_over_by: string | null }
        expect(state.ai_state).to.eq('paused')
        expect(state.ai_taken_over_by, 'the person who took over').to.be.a('string')
        // The legacy boolean the board reads stays in step.
        expect(state.ai_handling).to.eq(false)
      })

      cy.get('[data-test="ai-banner"]').click()
      cy.get('[data-test="hand-back"]').click()
      cy.get('[data-test="ai-banner"][data-state="handling"]').should('be.visible')
      cy.contains('Handed back to the AI.').should('be.visible')
      cy.task('db:leadAiState', { id: leadId }).should((row) => {
        expect((row as { ai_state: string }).ai_state).to.eq('handling')
        expect((row as { ai_taken_over_by: string | null }).ai_taken_over_by, 'cleared on hand back').to.eq(null)
      })
    })
  })

  it('waits with the receptionist draft in the box, and sends nothing by itself', () => {
    // The whole promise of drafting: the model writes, a person decides. If
    // the draft could send itself, none of the rest of this matters.
    cy.visit('/inbox?growth=1')
    seedConversation(account, 'Draft Waiting', 'handling').then((leadId) => {
      cy.task('db:setLeadDraft', { id: leadId, body: 'Hola, tenemos hueco el jueves a las 10:00.' })
      cy.reload()
      cy.contains('[data-test="lead-row"]', 'Draft Waiting').click()

      cy.get('[data-cy=composer-text]').should('have.value', 'Hola, tenemos hueco el jueves a las 10:00.')
      cy.get('[data-cy=draft-placed]').should('contain', "The receptionist's draft")
      cy.get('[data-test="lead-messages"]').should('not.contain', 'tenemos hueco')

      // Still the AI's thread -- a draft is not a takeover.
      cy.get('[data-test="ai-banner"][data-state="handling"]').should('contain', 'Draft ready')
    })
  })

  it('sends what the person edited, not what the model wrote, and clears the draft', () => {
    // Stubbed at the send route on purpose: whether WhatsApp accepts a message
    // is covered where sending lives. What is new here is which text reaches
    // it, and that approving does not leave a draft behind to send twice.
    cy.visit('/inbox?growth=1')
    seedConversation(account, 'Edit Before Send', 'handling').then((leadId) => {
      cy.task('db:setReceptionistEnabled', { accountId: account.accountId, enabled: true })
      cy.task('db:setLeadDraft', { id: leadId, body: 'Te llamamos mañana.' })
      cy.reload()
      cy.intercept('POST', '/api/whatsapp/inbox-send', { statusCode: 200, body: { ok: true } }).as('send')
      cy.intercept('DELETE', '**/draft-reply').as('clearDraft')
      cy.contains('[data-test="lead-row"]', 'Edit Before Send').click()

      cy.get('[data-cy=composer-text]').should('have.value', 'Te llamamos mañana.')
      cy.get('[data-cy=composer-text]').clear().type('Te escribimos mañana por la mañana.')
      cy.get('[data-cy=thread-send]').click()

      cy.wait('@send').its('request.body').should('deep.equal', {
        leadId,
        text: 'Te escribimos mañana por la mañana.',
      })

      // Waited for rather than assumed: the thread reloads twice here.
      cy.wait('@clearDraft').its('response.statusCode').should('eq', 200)
      cy.get('[data-cy=draft-placed]').should('not.exist')
      cy.get('[data-cy=composer-text]').should('have.value', '')
      // Writing took it over from the receptionist, and the header says so.
      cy.get('[data-test="ai-banner"][data-state="paused"]').should('contain', 'You answer')
      cy.task('db:leadAiState', { id: leadId }).should((row) => {
        expect((row as { ai_state: string }).ai_state).to.eq('paused')
      })
      cy.task('db:leadDraft', { id: leadId }).should((row) => {
        const saved = row as { ai_draft_body: string | null; ai_draft_created_at: string | null }
        expect(saved.ai_draft_body, 'cleared once sent').to.be.null
        expect(saved.ai_draft_created_at).to.be.null
      })
    })
  })

  it('leaves nothing behind when a draft is discarded', () => {
    cy.visit('/inbox?growth=1')
    seedConversation(account, 'Discard Me', 'handling').then((leadId) => {
      cy.task('db:setLeadDraft', { id: leadId, body: 'Un borrador que no queremos.' })
      cy.reload()
      cy.intercept('POST', '/api/whatsapp/inbox-send').as('send')
      cy.contains('[data-test="lead-row"]', 'Discard Me').click()

      cy.get('[data-cy=draft-placed-action]').click()
      cy.get('[data-cy=draft-placed]').should('not.exist')
      cy.get('[data-cy=composer-text]').should('have.value', '')

      cy.task('db:leadDraft', { id: leadId }).should((row) => {
        expect((row as { ai_draft_body: string | null }).ai_draft_body).to.be.null
      })
      // Discarding is not a quiet send.
      cy.get('@send.all').should('have.length', 0)
    })
  })

  it('does not offer drafting once the 24h window has closed', () => {
    // Approving would only ever fail there, so the button that leads to it
    // should not be on screen. The receptionist is switched ON here on
    // purpose: with it off the button is hidden anyway, and the test would
    // pass without proving anything about the window.
    cy.visit('/inbox?growth=1')
    cy.task('db:setReceptionistEnabled', { accountId: account.accountId, enabled: true })
    seedConversation(account, 'Too Late To Draft', 'handling', { lastInboundMinutesAgo: 60 * 48 })
    cy.reload()
    cy.contains('[data-test="lead-row"]', 'Too Late To Draft').click()
    cy.get('[data-test="window-closed"]').should('be.visible')
    cy.get('[data-cy=composer-attach]').should('not.exist')
  })

  it('offers drafting only while the receptionist is switched on', () => {
    // The switch used to record an intention and gate nothing. A control that
    // controls nothing is worse than no control: it reads as one somebody has
    // already used.
    cy.visit('/inbox?growth=1')
    seedConversation(account, 'Switch Check', 'handling').then((leadId) => {
      cy.task('db:setReceptionistEnabled', { accountId: account.accountId, enabled: false })
      cy.reload()
      cy.contains('[data-test="lead-row"]', 'Switch Check').click()
      cy.get('[data-cy=composer-attach]').click()
      cy.get('[data-cy=composer-menu-saved]').should('be.visible')
      cy.get('[data-cy=composer-menu-draft]').should('not.exist')

      // And refused server-side too -- the button being hidden is not the
      // protection, it is the courtesy.
      cy.request({
        method: 'POST',
        url: `/api/growth/leads/${leadId}/draft-reply`,
        failOnStatusCode: false,
      }).then((res) => {
        expect(res.status).to.eq(400)
        expect(JSON.stringify(res.body)).to.contain('switched off')
      })

      cy.task('db:setReceptionistEnabled', { accountId: account.accountId, enabled: true })
      cy.reload()
      cy.contains('[data-test="lead-row"]', 'Switch Check').click()
      cy.get('[data-cy=composer-attach]').click()
      cy.get('[data-cy=composer-menu-draft]').should('be.visible')
    })
  })

  // Answered on its own (#714): labelled for the team, so nobody takes it for
  // a colleague's reply. The lead got the message alone.
  it("labels the receptionist's own replies in a lead's thread", () => {
    cy.visit('/inbox?growth=1')
    seedConversation(account, 'AI Answered', 'handling').then((leadId) => {
      cy.task('db:createLeadMessage', { accountId: account.accountId, leadId, direction: 'outbound', body: 'La primera visita son 70 €.', sentByAi: true })
      cy.task('db:createLeadMessage', { accountId: account.accountId, leadId, direction: 'outbound', body: 'Te llamo yo mañana.' })
      cy.reload()
      // Answered last by the clinic: not in Needs reply.
      cy.showAllConversations()
      cy.contains('[data-test="lead-row"]', 'AI Answered').click()
      cy.get('[data-test="lead-thread"]').within(() => {
        cy.contains('[data-cy=thread-message]', 'La primera visita son 70 €.').find('[data-test="lead-message-ai"]').should('contain', 'Receptionist')
        cy.contains('[data-cy=thread-message]', 'Te llamo yo mañana.').find('[data-test="lead-message-ai"]').should('not.exist')
      })
    })
  })

  it('does not show a message the dry run only recorded as one that was sent', () => {
    // A rule in test mode writes what it WOULD have sent as an outbound row,
    // which is the same shape as a real one. This screen is where somebody
    // decides whether the automation is working, so a message nobody received
    // must not read as one that was.
    cy.visit('/inbox?growth=1')
    seedConversation(account, 'Dry Run Thread', 'handling').then((leadId) => {
      // Ordered deliberately: the dry-run row is the NEWEST, which is the
      // normal state of a lead on a rule in test mode and the case where the
      // list would otherwise claim the clinic said something it never did.
      cy.task('db:createLeadMessage', {
        accountId: account.accountId,
        leadId,
        direction: 'outbound',
        body: 'Esta sí salió.',
        status: 'delivered',
        createdAt: new Date(Date.now() - 4 * 60000).toISOString(),
      })
      cy.task('db:createLeadMessage', {
        accountId: account.accountId,
        leadId,
        direction: 'outbound',
        body: 'Bienvenida que solo se registró.',
        status: 'would_send',
        createdAt: new Date(Date.now() - 3 * 60000).toISOString(),
      })
      cy.reload()
      cy.showAllConversations()
      cy.contains('[data-test="lead-row"]', 'Dry Run Thread').click()

      cy.get('[data-test="lead-thread"]').within(() => {
        cy.contains('Test run · not sent').should('be.visible')
        // The raw enum never reaches the screen.
        cy.contains('would_send').should('not.exist')
        // A genuinely sent message carries its ticks, as a patient thread's do.
        cy.get('[data-test="lead-message-status"][data-status="delivered"]').should('exist')
      })

      // Only the recorded one is marked; the real one keeps the normal bubble.
      cy.get('[data-test="dry-run-message"]').should('have.length', 1).and('contain', 'Bienvenida que solo se registró.')

      // And the row in the list, which is what somebody scans first. The
      // newest row on a lead in test mode is routinely a message nobody
      // received, so an unmarked preview says the clinic said it.
      cy.contains('[data-test="lead-row"]', 'Dry Run Thread').should('contain', 'Not sent ·')
    })
  })

  it('says which threads have a draft waiting, and can show only those', () => {
    // Since the tick began writing drafts unprompted, a draft can appear on a
    // thread nobody opened. Without this the drafts are found only by opening
    // conversations one at a time -- which is the work drafting was meant to
    // remove.
    cy.visit('/inbox?growth=1')
    seedConversation(account, 'Draft Is Ready', 'handling').then((leadId) => {
      seedConversation(account, 'Nothing Waiting', 'handling')
      cy.task('db:setLeadDraft', { id: leadId, body: 'Te propongo el jueves a las 10:00.' })
      cy.reload()

      cy.contains('[data-test="lead-row"]', 'Draft Is Ready').find('[data-test="draft-ready-badge"]').should('be.visible')
      cy.contains('[data-test="lead-row"]', 'Nothing Waiting').find('[data-test="draft-ready-badge"]').should('not.exist')

      cy.openInboxFilters()
      cy.get('[data-test="filter-draft-ready"]').should('contain', '1').click()
      cy.contains('[data-test="lead-row"]', 'Draft Is Ready').should('be.visible')
      cy.contains('[data-test="lead-row"]', 'Nothing Waiting').should('not.exist')
    })
  })

  it('shows no draft count when nothing is waiting', () => {
    // A count reading "0" every day teaches people to stop looking at it,
    // and this is the one that means somebody has work waiting.
    cy.visit('/inbox?growth=1')
    seedConversation(account, 'No Drafts Here', 'handling')
    cy.reload()
    cy.contains('[data-test="lead-row"]', 'No Drafts Here').should('be.visible')
    cy.openInboxFilters()
    cy.get('[data-test="filter-draft-ready"]').invoke('text').should('not.match', /\d/)
  })

  it('says why a reply failed instead of showing an empty toast', () => {
    // err.statusMessage looks like the right property and is not: ofetch maps
    // it to the response's statusText, and HTTP/2 has no reason phrases, so
    // in production it is always ''. `?? fallback` does not catch an empty
    // string, so a failed reply showed a toast with no words in it -- no
    // message, no clue, nothing to report. Locally it reads as working,
    // because the dev server is HTTP/1.1 and statusText is "Bad Request".
    cy.visit('/inbox?growth=1')
    seedConversation(account, 'Send Will Fail', 'paused').then((leadId) => {
      cy.reload()
      cy.intercept('POST', '/api/whatsapp/inbox-send', {
        statusCode: 400,
        body: { statusMessage: 'This lead has no phone number to reply to' },
      }).as('send')
      cy.contains('[data-test="lead-row"]', 'Send Will Fail').click()
      cy.get('[data-test="lead-composer"]').find('textarea').type('Hola{enter}')
      cy.wait('@send')

      // The server's words, not a blank rectangle.
      cy.contains('This lead has no phone number to reply to').should('be.visible')
      expect(leadId).to.be.a('string')
    })
  })

  it('shows a reply at once with a clock, without blanking the thread', () => {
    // A reply used to clear the thread and read it again: the panel blinked
    // to a skeleton and came back scrolled to the top, and the message only
    // appeared once the round trip was over, with no clock in the meantime.
    cy.visit('/inbox?growth=1')
    seedConversation(account, 'No Blink', 'paused').then(() => {
      cy.reload()
      cy.intercept('POST', '/api/whatsapp/inbox-send', (req) => {
        req.reply({ delay: 1500, statusCode: 200, body: { ok: true } })
      }).as('send')
      // The lead's thread is read straight from the database (utils/leadThread.ts).
      cy.intercept('GET', /\/rest\/v1\/whatsapp_messages\?.*lead_id=eq\./).as('thread')
      cy.contains('[data-test="lead-row"]', 'No Blink').click()
      cy.wait('@thread')

      // Marked, so a remount -- the blink -- would show as a fresh element.
      cy.get('[data-test="lead-messages"]').then(($el) => { $el[0]!.dataset.mark = 'same' })
      cy.get('[data-test="lead-composer"]').find('textarea').type('Te esperamos el jueves{enter}')

      cy.contains('[data-test="lead-messages"] p', 'Te esperamos el jueves').should('be.visible')
      cy.get('[data-test="lead-message-status"][data-status="pending"]').should('exist')

      cy.wait('@send')
      cy.wait('@thread')
      cy.get('[data-test="lead-thread-loading"]').should('not.exist')
      cy.get('[data-test="lead-messages"]').should('have.attr', 'data-mark', 'same')
    })
  })

  it('offers a lead what a patient thread offers: a file, a voice note, a saved reply', () => {
    // The lead composer was a bare box and a Send button.
    cy.visit('/inbox?growth=1')
    seedConversation(account, 'Has A Toolbar', 'paused').then((leadId) => {
      cy.reload()
      cy.intercept('POST', '/api/whatsapp/inbox-send', { statusCode: 200, body: { success: true } }).as('send')
      cy.contains('[data-test="lead-row"]', 'Has A Toolbar').click()

      cy.get('[data-test="lead-composer"]').within(() => {
        cy.get('[data-cy="composer-voice"]').should('be.visible')
        // Saved replies and the attachments live behind the +, as in WhatsApp.
        cy.get('[data-cy="composer-attach"]').should('be.visible').click()
        cy.get('[data-cy="composer-menu-saved"]').should('be.visible')
        cy.get('[data-cy="composer-menu-media"]').should('be.visible')
        cy.get('[data-cy="composer-attach"]').click()
        // The patient thread's bar, not a look-alike.
        cy.get('[data-cy=composer-text]').should('be.visible')
        cy.get('[data-cy="composer-file"]').selectFile(
          { contents: Cypress.Buffer.from('%PDF-1.4 test'), fileName: 'presupuesto.pdf', mimeType: 'application/pdf' },
          { force: true },
        )
      })

      // Seen first, with room for a caption, and only then sent.
      cy.get('[data-cy=file-preview]').should('contain', 'presupuesto.pdf')
      cy.get('[data-cy=file-preview-caption]').type('Lo que hablamos')
      cy.get('[data-cy=file-preview-send]').click()

      // Sent as the lead's, through the route every attachment takes.
      cy.wait('@send').its('request.body').should((body) => {
        expect(body.leadId).to.eq(leadId)
        expect(body.mediaKind).to.eq('document')
        expect(body.mediaFilename).to.eq('presupuesto.pdf')
        expect(body.caption).to.eq('Lo que hablamos')
        expect(body.mediaBase64).to.be.a('string').and.not.be.empty
      })
    })
  })

  it('offers a template once the 24 hours are up, addressed to the lead', () => {
    cy.visit('/inbox?growth=1')
    seedConversation(account, 'Template Time', 'paused', { lastInboundMinutesAgo: 60 * 48 })
    cy.reload()
    cy.contains('[data-test="lead-row"]', 'Template Time').click()

    cy.get('[data-test="window-closed"]').find('[data-test="lead-send-template"]').click()
    cy.contains('Send WhatsApp message').should('be.visible')
  })

  it('refuses a free-text reply more than 24 hours after they last wrote', () => {
    cy.visit('/inbox?growth=1')
    // Two days since the last inbound message, which is outside WhatsApp's
    // customer-service window.
    seedConversation(account, 'Stale Thread', 'paused', { lastInboundMinutesAgo: 60 * 48 })
    cy.reload()

    cy.contains('[data-test="lead-row"]', 'Stale Thread').click()

    // Said before anyone types, not discovered on send.
    cy.get('[data-test="window-closed"]').should('be.visible')
    cy.get('[data-test="lead-composer"]').should('not.exist')
  })

  it('shows the lead rail, and says the patient record does not exist yet', () => {
    cy.viewport(1440, 900)
    cy.visit('/inbox?growth=1')
    seedConversation(account, 'Rail Check', 'paused')
    cy.reload()

    cy.contains('[data-test="lead-row"]', 'Rail Check').click()

    cy.get('[data-test="lead-rail"]').within(() => {
      cy.contains('In QuiroFlow').should('be.visible')
      cy.contains('Patient record').should('be.visible')
      cy.contains('Not created').should('be.visible')
      // A lead has no balance, so no balance row is drawn rather than 0,00 €.
      cy.contains('Balance').should('not.exist')
    })
  })

  it('marks a lead conversation unread again from its header', () => {
    // Patient threads had this button and lead threads did not. Answered
    // last by the clinic, too: marked unread holds whoever wrote last.
    cy.visit('/inbox?growth=1')
    seedConversation(account, 'Back To Unread', 'paused').then((leadId) => {
      cy.task('db:createLeadMessage', { accountId: account.accountId, leadId, direction: 'outbound', body: 'Hola, te llamamos mañana', createdAt: new Date().toISOString() })
    })
    cy.reload()
    cy.showAllConversations()

    cy.contains('[data-test="lead-row"]', 'Back To Unread').click()
    cy.contains('[data-test="lead-row"] span', 'Back To Unread').should('have.class', 'font-normal')

    cy.get('[data-cy=lead-more]').click()
    cy.get('[data-cy="lead-mark-unread"]').click()
    cy.get('[data-test="lead-thread"]').should('not.exist')
    cy.contains('[data-test="lead-row"] span', 'Back To Unread').should('have.class', 'font-semibold')

    // Mine, and stored: still unread after a reload -- and so back in Needs
    // reply, which the Inbox opens on, although the clinic wrote last.
    cy.reload()
    cy.get('[data-cy=inbox-filter-needs-reply]').should('have.attr', 'aria-pressed', 'true')
    cy.contains('[data-test="lead-row"] span', 'Back To Unread').should('have.class', 'font-semibold')
  })

  it('opens that lead from the rail, not just the board', () => {
    // The button linked to /growth/leads with nothing after it, so it landed
    // on the whole pipeline and left the receptionist to find the person
    // again. ?lead= is what opens that lead's drawer.
    cy.viewport(1440, 900)
    cy.visit('/inbox?growth=1')
    seedConversation(account, 'Open From Rail', 'paused').then((leadId) => {
      cy.reload()
      cy.contains('[data-test="lead-row"]', 'Open From Rail').click()

      cy.get('[data-test="lead-rail"]').contains('Open lead').click()

      cy.location('pathname').should('eq', '/growth/leads')
      cy.location('search').should('eq', `?lead=${leadId}`)
      cy.get('[data-test="convert-lead"]').should('be.visible')
    })
  })

  it('filters to just what the AI is handling', () => {
    cy.visit('/inbox?growth=1')
    seedConversation(account, 'Handled By Ai', 'handling')
    seedConversation(account, 'Taken Over', 'paused')
    cy.reload()

    // Wait for the list: a click before the page has started is lost.
    cy.contains('[data-test="lead-row"]', 'Taken Over').should('be.visible')
    cy.openInboxFilters()
    cy.get('[data-test="filter-ai-handling"]').click()
    // The funnel says a filter under it is on.
    cy.get('[data-cy=inbox-filters-count]').should('have.text', '1')
    cy.contains('[data-test="lead-row"]', 'Handled By Ai').should('be.visible')
    cy.contains('[data-test="lead-row"]', 'Taken Over').should('not.exist')
  })

  // Leads and patient threads share one list in date order -- but on a day
  // with a lead-ad campaign running, "has a PATIENT written to us" becomes a
  // scrolling exercise. These are the answer: a badge for reading, a chip
  // for narrowing.
  describe('telling leads and patients apart', () => {
    function seedPatientConversation(firstName: string, lastName: string, body: string, opts: { minutesAgo?: number } = {}) {
      return cy
        .task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName, lastName })
        .then((patient) => {
          cy.task('db:createWhatsappMessage', {
            accountId: account.accountId,
            patientId: (patient as { id: string }).id,
            direction: 'inbound',
            bodyPreview: body,
            ...(opts.minutesAgo !== undefined ? { createdAt: new Date(Date.now() - opts.minutesAgo * 60000).toISOString() } : {}),
          })
        })
    }

    // Leads used to sit above every patient thread, so a lead from last week
    // outranked a patient who had just written. The list is one list, so it
    // is ordered like one: newest message first, whoever sent it.
    it('orders leads and patients together by their last message', () => {
      cy.visit('/inbox?growth=1')
      seedConversation(account, 'Older Lead', 'handling', { lastInboundMinutesAgo: 120 })
      seedPatientConversation('Newest', 'Patient', 'Acabo de escribir', { minutesAgo: 1 })
      seedPatientConversation('Oldest', 'Patient', 'Escribí ayer', { minutesAgo: 24 * 60 })
      cy.reload()

      cy.contains('[data-test="lead-row"]', 'Older Lead').should('be.visible')
      // Leads and patient threads load from different endpoints, so the lead
      // row can be on screen before the patient rows are. Reading the order
      // then finds no 'Oldest Patient' at all (index -1) and fails at random;
      // wait for every row the assertion names first.
      cy.contains('[data-cy="inbox-row"]', 'Newest Patient').should('be.visible')
      cy.contains('[data-cy="inbox-row"]', 'Oldest Patient').should('exist')
      cy.get('[data-test="lead-row"], [data-cy="inbox-row"]').then((rows) => {
        const names = [...rows].map((r) => r.textContent ?? '')
        const at = (name: string) => names.findIndex((n) => n.includes(name))
        expect(at('Newest Patient'), 'newest patient above the lead').to.be.lessThan(at('Older Lead'))
        expect(at('Older Lead'), 'lead above the oldest patient').to.be.lessThan(at('Oldest Patient'))
      })
    })

    // A lead's messages live in whatsapp_messages with a phone number and no
    // patient_id, so they also grouped by phone into a second, nameless
    // "Unknown" conversation among the patient threads. Every lead appeared
    // twice. This is the half of the problem a filter cannot fix.
    it('does not also list a lead as a nameless phone-number conversation', () => {
      cy.visit('/inbox?growth=1')
      seedConversation(account, 'Nuria Lead', 'handling')
      cy.reload()

      cy.contains('[data-test="lead-row"]', 'Nuria Lead').should('be.visible')
      cy.contains('Unknown').should('not.exist')
      // The phone the lead wrote from must not open a thread of its own.
      cy.contains('+34600444901').should('not.exist')
    })

    it('badges the lead rows and leaves the patient rows alone', () => {
      cy.visit('/inbox?growth=1')
      seedConversation(account, 'Nuria Lead', 'handling')
      seedPatientConversation('Real', 'Patient', 'Necesito cambiar mi cita')
      cy.reload()

      cy.contains('[data-test="lead-row"]', 'Nuria Lead').find('[data-test="lead-badge"]').should('be.visible')
      // The badge is what makes the distinction readable without touching a
      // filter, so a patient row carrying one would be worse than no badge.
      cy.contains('Real Patient').should('be.visible')
      cy.get('[data-test="lead-row"]').should('have.length', 1)
    })

    it('narrows to one side and back', () => {
      cy.visit('/inbox?growth=1')
      seedConversation(account, 'Nuria Lead', 'handling')
      seedPatientConversation('Real', 'Patient', 'Necesito cambiar mi cita')
      cy.reload()

      cy.openInboxFilters()
      cy.get('[data-test="filter-patients-only"]').click()
      cy.contains('Real Patient').should('be.visible')
      cy.get('[data-test="lead-row"]').should('not.exist')

      cy.openInboxFilters()
      cy.get('[data-test="filter-leads-only"]').click()
      cy.contains('[data-test="lead-row"]', 'Nuria Lead').should('be.visible')
      cy.contains('Real Patient').should('not.exist')

      // Picking the ticked one clears it, the way every other filter here
      // behaves -- otherwise there is no way back to both without a reload.
      cy.openInboxFilters()
      cy.get('[data-test="filter-leads-only"]').click()
      cy.contains('[data-test="lead-row"]', 'Nuria Lead').should('be.visible')
      cy.contains('Real Patient').should('be.visible')
    })

    it('opens a thread that the filter then hides, without closing it', () => {
      cy.visit('/inbox?growth=1')
      seedConversation(account, 'Nuria Lead', 'handling')
      cy.reload()

      cy.contains('[data-test="lead-row"]', 'Nuria Lead').click()
      cy.openInboxFilters()
      cy.get('[data-test="filter-patients-only"]').click()

      // The row goes; the open conversation must not. Resolving the
      // selection against the filtered list is what emptied the panel
      // mid-reply when the AI chips were added.
      cy.get('[data-test="lead-row"]').should('not.exist')
      cy.get('[data-test="lead-thread"], [data-test="lead-thread-loading"]').should('exist')
    })

    it('offers no such chips to an account without the tier', () => {
      cy.visit('/inbox?growth=0')
      cy.openInboxFilters()

      cy.get('[data-test="filter-patients-only"]').should('not.exist')
      cy.get('[data-test="filter-leads-only"]').should('not.exist')
    })
  })

  // Only leads carried an ai_state, so a patient the receptionist was
  // answering showed nothing on the row.
  it('marks a patient conversation the receptionist is answering', () => {
    cy.task('db:setReceptionistEnabled', { accountId: account.accountId, enabled: true })
    cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Ana', lastName: 'Answered' }).then((patient) => {
      cy.task('db:createWhatsappMessage', { accountId: account.accountId, patientId: patient.id, phoneNumber: '+34600555101', direction: 'inbound', bodyPreview: '¿Puedo cambiar la cita?', createdAt: new Date(Date.now() - 120000).toISOString() })
      cy.task('db:createWhatsappMessage', { accountId: account.accountId, patientId: patient.id, phoneNumber: '+34600555101', direction: 'outbound', bodyPreview: 'Claro, tengo el jueves a las 10:00.', sentByAi: true })
    })
    cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Bea', lastName: 'Staffed' }).then((patient) => {
      cy.task('db:createWhatsappMessage', { accountId: account.accountId, patientId: patient.id, phoneNumber: '+34600555102', direction: 'inbound', bodyPreview: 'Hola', createdAt: new Date(Date.now() - 120000).toISOString() })
      cy.task('db:createWhatsappMessage', { accountId: account.accountId, patientId: patient.id, phoneNumber: '+34600555102', direction: 'outbound', bodyPreview: 'Hola Bea, dime.' })
    })
    cy.visit('/inbox?growth=1')
    cy.showAllConversations()

    cy.contains('[data-cy=inbox-row]', 'Ana Answered').find('[data-cy=inbox-row-ai-handling]').should('be.visible')
    cy.contains('[data-cy=inbox-row]', 'Bea Staffed').find('[data-cy=inbox-row-ai-handling]').should('not.exist')
  })
})

// What a person sees when the receptionist stops, and how they clear it. A
// lead handed over used to stay "Needs human" for ever, with no reason on
// screen and nothing to press; a patient's conversation had no banner at all.
describe('Handovers and the receptionist in the Inbox', () => {
  let account: SeededAccount

  beforeEach(() => {
    cy.seedStaffAccount().then((seeded) => {
      account = seeded as SeededAccount
      cy.login(account.email, account.password)
      cy.task('db:setReceptionistEnabled', { accountId: account.accountId, enabled: true })
    })
  })

  it('says why a lead was handed over, and lets a person hand it back', () => {
    cy.visit('/inbox?growth=1')
    seedConversation(account, 'Handed Over Lead', 'needs_human').then((leadId) => {
      cy.task('db:createReceptionistNote', { accountId: account.accountId, conversationKey: `lead:${leadId}`, body: 'He pasado esta conversación a una persona. Motivo: Quiere hablar con el quiropráctico.' })
      cy.reload()
      cy.contains('[data-test="lead-row"]', 'Handed Over Lead').should('contain', 'Your turn').click()

      cy.get('[data-test="ai-banner"][data-state="needs_human"]').should('be.visible')
      cy.get('[data-test="ai-banner-reason"]').should('contain', 'Quiere hablar con el quiropráctico').and('not.contain', 'He pasado')
      // The composer is open: there is nobody to take over from.
      cy.get('[data-test="lead-composer"]').should('be.visible')

      // Handed back: the AI's again.
      cy.get('[data-test="ai-banner"]').click()
      cy.get('[data-test="hand-back"]').click()
      cy.get('[data-test="ai-banner"][data-state="handling"]').should('be.visible')
      cy.contains('Handed back to the AI.').should('be.visible')
      cy.task('db:leadAiState', { id: leadId }).should((row) => {
        expect((row as { ai_state: string }).ai_state).to.eq('handling')
      })
    })
  })

  it('clears "Your turn" once a person marks a lead handled', () => {
    cy.visit('/inbox?growth=1')
    seedConversation(account, 'Dealt With Lead', 'needs_human').then((leadId) => {
      cy.reload()
      cy.contains('[data-test="lead-row"]', 'Dealt With Lead').click()
      cy.get('[data-test="mark-handled"]').click()
      cy.get('[data-test="ai-banner"][data-state="none"]').should('be.visible')
      cy.get('[data-test="mark-handled"]').should('not.exist')
      cy.contains('[data-test="lead-row"]', 'Dealt With Lead').should('not.contain', 'Your turn')
      cy.contains('Marked as handled.').should('be.visible')
      cy.task('db:leadAiState', { id: leadId }).should((row) => {
        expect((row as { ai_state: string }).ai_state).to.eq('none')
      })
    })
  })

  // A lead as a WhatsApp one really arrives: the number as digits (the way
  // the webhook and Meta's lead ads store it), and their last message filed
  // under that number, which is what the send route's 24-hour check reads.
  // seedConversation leaves the message without a number, so a real send to
  // its lead is refused as outside the window.
  function whatsappLead(name: string, aiState: string) {
    const digits = `346${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`
    return cy
      .task<{ id: string }>('db:createLead', { accountId: account.accountId, fullName: name, stage: 'contacted', phone: digits })
      .then((lead) => {
        cy.task('db:createWhatsappMessage', { accountId: account.accountId, leadId: lead.id, phoneNumber: digits, direction: 'inbound', bodyPreview: 'Hola' })
        cy.request({ method: 'POST', url: `/api/growth/leads/${lead.id}/ai-state`, body: { state: aiState } })
        return cy.wrap(lead.id, { log: false })
      })
  }

  function connectWhatsapp() {
    cy.task('db:startMetaGraphStub', {})
    cy.task('db:setWhatsappPhoneNumberId', { accountId: account.accountId, phoneNumberId: `pnid-${Date.now()}-${Math.floor(Math.random() * 1e9)}` })
    cy.task('db:setAccountWhatsappToken', { accountId: account.accountId, token: 'wa-test-token' })
  }

  it('clears "Your turn" when a person replies to the lead, without handing it back to the AI', () => {
    // The reply is the resolution: patients already worked this way, and a
    // second click after answering is bookkeeping nobody does. Sent through
    // the real route against the local Graph stub, so the route's own update
    // is what is tested.
    connectWhatsapp()
    whatsappLead('Answered By Staff', 'needs_human').then((leadId) => {
      cy.request({ method: 'POST', url: '/api/whatsapp/inbox-send', body: { leadId, text: 'Te llamo ahora mismo' } }).its('status').should('eq', 200)
      cy.task('db:leadAiState', { id: leadId }).should((row) => {
        // Nobody's: not flagged, and not the AI's until someone hands it back.
        expect((row as { ai_state: string }).ai_state).to.eq('none')
      })
    })
    cy.task('db:stopMetaGraphStub')
  })

  it('leaves a lead somebody took over as it was when a person writes', () => {
    connectWhatsapp()
    whatsappLead('Taken Over Then Answered', 'paused').then((leadId) => {
      cy.request({ method: 'POST', url: '/api/whatsapp/inbox-send', body: { leadId, text: 'Hola' } }).its('status').should('eq', 200)
      cy.task('db:leadAiState', { id: leadId }).should((row) => {
        expect((row as { ai_state: string }).ai_state).to.eq('paused')
      })
    })
    cy.task('db:stopMetaGraphStub')
  })

  it("shows a patient's handover in the same place, and clears it the same way", () => {
    cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Paciente', lastName: 'Traspasada' }).then((patient) => {
      cy.task('db:createPatientAppMessage', { accountId: account.accountId, patientId: patient.id, direction: 'inbound', body: 'Quiero cancelar mi cita' })
      cy.task('db:setPatientHandedOver', { accountId: account.accountId, patientId: patient.id })
      cy.task('db:createReceptionistNote', { accountId: account.accountId, conversationKey: patient.id, body: 'He pasado esta conversación a una persona. Motivo: Quiere cancelar una cita.' })
      cy.visit('/inbox?growth=1')
      cy.contains('[data-cy=inbox-row]', 'Paciente Traspasada').find('[data-cy=inbox-row-needs-human]').should('be.visible')
      // And the filter that means somebody has work waiting counts it.
      cy.openInboxFilters()
      cy.get('[data-test="filter-needs-human"]').should('contain', '1')
      cy.get('body').type('{esc}')

      cy.contains('[data-cy=inbox-row]', 'Paciente Traspasada').click()
      cy.get('[data-test="ai-banner"][data-state="needs_human"]').should('be.visible')
      cy.get('[data-test="ai-banner-reason"]').should('contain', 'Quiere cancelar una cita')
      cy.get('[data-test="mark-handled"]').click()
      cy.get('[data-test="ai-banner"][data-state="needs_human"]').should('not.exist')
      cy.task('db:patientHandedOverAt', { patientId: patient.id }).should('be.null')
      cy.openInboxFilters()
      cy.get('[data-test="filter-needs-human"]').invoke('text').should('not.match', /\d/)
    })
  })

  // "Tomar el control" for a patient, as a lead has: the receptionist
  // writes nothing there until somebody hands it back (inbox_ai_pauses).
  it("takes a patient's conversation off the AI, says who has it, and hands it back", () => {
    cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Paciente', lastName: 'A Mano' }).then((patient) => {
      // The receptionist wrote last for the clinic (handling); they wrote
      // after it, so the conversation is in the list waiting on a reply.
      cy.task('db:createPatientAppMessage', { accountId: account.accountId, patientId: patient.id, direction: 'outbound', body: 'Hola, ¿en qué te ayudo?', sentByAi: true })
      cy.task('db:createPatientAppMessage', { accountId: account.accountId, patientId: patient.id, direction: 'inbound', body: 'Tengo una duda delicada' })
      cy.visit('/inbox?growth=1')
      cy.contains('[data-cy=inbox-row]', 'Paciente A Mano').find('[data-cy=inbox-row-ai-handling]').should('be.visible')
      cy.contains('[data-cy=inbox-row]', 'Paciente A Mano').click()

      cy.get('[data-test="ai-banner"][data-state="handling"]').click()
      cy.get('[data-test="take-over"]').click()
      cy.get('[data-test="ai-banner"][data-state="paused"]').should('contain', 'You answer')
      cy.contains('[data-cy=inbox-row]', 'Paciente A Mano').find('[data-cy=inbox-row-ai-paused]').should('be.visible')
      // The header changes on the click; the toast is what says it saved.
      cy.contains("You have taken over. The AI won't reply here until someone hands it back.").should('be.visible')
      cy.task('db:patientAiPausedBy', { patientId: patient.id }).should('not.be.null')

      // Still paused after a reload: it is the database's, not the page's.
      cy.reload()
      cy.contains('[data-cy=inbox-row]', 'Paciente A Mano').click()
      cy.get('[data-test="ai-banner"][data-state="paused"]').click()
      cy.get('[data-test="hand-back"]').click()
      cy.get('[data-test="ai-banner"][data-state="handling"]').should('be.visible')
      cy.contains('Handed back to the AI.').should('be.visible')
      cy.task('db:patientAiPausedBy', { patientId: patient.id }).should('be.null')
    })
  })

  it("lets a person take a patient's conversation before the AI has written in it", () => {
    cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Paciente', lastName: 'Sin IA' }).then((patient) => {
      cy.task('db:createPatientAppMessage', { accountId: account.accountId, patientId: patient.id, direction: 'inbound', body: 'Hola' })
      cy.visit('/inbox?growth=1')
      cy.contains('[data-cy=inbox-row]', 'Paciente Sin IA').click()
      cy.get('[data-test="ai-banner"][data-state="none"]').click()
      cy.get('[data-test="take-over"]').click()
      cy.get('[data-test="ai-banner"][data-state="paused"]').should('be.visible')
      cy.contains("You have taken over. The AI won't reply here until someone hands it back.").should('be.visible')
      cy.task('db:patientAiPausedBy', { patientId: patient.id }).should('not.be.null')
    })
  })

  it("counts a patient's waiting draft as a draft ready, and puts it in the box as a lead's", () => {
    cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Paciente', lastName: 'Con Borrador' }).then((patient) => {
      cy.task('db:createPatientAppMessage', { accountId: account.accountId, patientId: patient.id, direction: 'inbound', body: '¿Tenéis hueco el jueves?' })
      cy.task('db:createStoredReplyDraft', { accountId: account.accountId, patientId: patient.id, body: 'Sí, el jueves a las 17:00 tenemos hueco.' })
      cy.visit('/inbox?growth=1')
      cy.contains('[data-cy=inbox-row]', 'Paciente Con Borrador').find('[data-test="draft-ready-badge"]').should('be.visible')
      cy.openInboxFilters()
      cy.get('[data-test="filter-draft-ready"]').should('contain', '1').click()
      cy.contains('[data-cy=inbox-row]', 'Paciente Con Borrador').should('be.visible').click()

      cy.get('[data-cy=draft-placed]').should('be.visible')
      cy.get('[data-cy=composer-text]').should('have.value', 'Sí, el jueves a las 17:00 tenemos hueco.')
    })
  })

  it('says in the thread when the receptionist is off, and when it has hit its monthly limit', () => {
    cy.visit('/inbox?growth=1')
    seedConversation(account, 'Quiet Lead', 'none').then(() => {
      cy.task('db:setReceptionistEnabled', { accountId: account.accountId, enabled: false })
      cy.reload()
      cy.contains('[data-test="lead-row"]', 'Quiet Lead').click()
      cy.get('[data-test="ai-banner"]').click()
      cy.get('[data-test="ai-quiet"][data-why="off"]').should('contain', 'switched off')

      cy.task('db:setReceptionistEnabled', { accountId: account.accountId, enabled: true })
      cy.task('db:seedReceptionistReplies', { accountId: account.accountId, count: 120 })
      cy.request({ method: 'PUT', url: '/api/growth/receptionist/config', body: { monthlyReplyLimit: 100 } }).its('status').should('eq', 200)
      cy.reload()
      cy.contains('[data-test="lead-row"]', 'Quiet Lead').click()
      cy.get('[data-test="ai-banner"]').click()
      cy.get('[data-test="ai-quiet"][data-why="limit"]').should('contain', 'monthly reply limit')
      cy.get('[data-test="ai-quiet"] a').should('have.attr', 'href', '/growth/receptionist')
    })
  })

  it("says in the thread when a trial has used its 200 replies", () => {
    cy.visit('/inbox?growth=1')
    seedConversation(account, 'Trial Lead', 'none').then(() => {
      cy.task('db:setGrowthAddon', { accountId: account.accountId, enabled: false })
      cy.setSubscriptionStatus(account.accountId, 'trialing')
      cy.task('db:setReceptionistEnabled', { accountId: account.accountId, enabled: true })
      cy.task('db:seedReceptionistReplies', { accountId: account.accountId, count: 200 })
      cy.reload()
      cy.contains('[data-test="lead-row"]', 'Trial Lead').click()
      cy.get('[data-test="ai-banner"]').click()
      cy.get('[data-test="ai-quiet"][data-why="trial"]').should('contain', "free trial's 200 replies")
    })
  })
})
