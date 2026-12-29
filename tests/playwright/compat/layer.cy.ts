/// <reference types="cypress" />
// The command layer itself, on a page that needs no server: run it after
// touching cy.ts, remote.ts or page-lib.js.
//   npx playwright test --project layer

const PAGE = `<!doctype html><title>Layer</title><body>
<h1>Hello   <b>World</b></h1>
<ul><li data-cy=item>One</li><li data-cy=item>Two</li><li data-cy=item style="display:none">Three</li></ul>
<button id=late>Add</button><div id=out></div>
<form id=f><input id=name value="ab"><input type=checkbox id=box><input type=date id=day>
<select id=sel><option value=a>First</option><option value=b>Second one</option></select><input type=file id=file></form>
<button id=ask onclick="out.textContent = confirm('sure?') ? 'yes' : 'no'">Ask</button>
<button id=open onclick="const w = window.open('x'); w.location.href = '/there'">Open</button>
<button id=load onclick="fetch('/api/thing', { method: 'POST', body: JSON.stringify({ a: 1 }) }).then(r => r.json()).then(j => out.textContent = j.said)">Load</button>
<script>late.onclick = () => setTimeout(() => { out.innerHTML = '<p class="new" data-n="7">Arrived</p>' }, 300)
name_ = document.getElementById('name'); name_.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); out.textContent = 'enter:' + name_.value } }
window.seenAtStart = localStorage.getItem('k')</script>`

const open = (options = {}) => {
  cy.intercept('GET', '/layer', { headers: { 'content-type': 'text/html' }, body: PAGE })
  cy.visit('/layer', options)
}

describe('The Cypress command layer', () => {
  it('finds, checks and waits', () => {
    open()
    cy.contains('h1', 'Hello World').should('be.visible').find('b').should('have.text', 'World')
    cy.get('[data-cy=item]').should('have.length', 3).first().should('contain', 'One').and('not.contain', 'Two')
    cy.contains('[data-cy=item]', /^Three$/).should('not.be.visible')
    cy.get('.new').should('not.exist')
    cy.get('#late').click()
    cy.get('.new').should('have.attr', 'data-n').and('match', /^\d$/)
    cy.get('.new').invoke('text').should('eq', 'Arrived')
    cy.get('ul').within(() => { cy.get('li').eq(1).should('have.text', 'Two'); cy.get('h1').should('not.exist') })
    cy.location('pathname').should('eq', '/layer')
    cy.title().should('eq', 'Layer')
  })

  it('types, picks and ticks', () => {
    open()
    cy.get('#name').type('c{enter}')
    cy.get('#out').should('have.text', 'enter:abc')
    cy.get('#name').clear().type('new').should('have.value', 'new')
    cy.get('#name').type('{selectall}x').should('have.value', 'x').blur()
    cy.get('#day').type('2026-02-03').should('have.value', '2026-02-03')
    cy.get('#sel').select('Second one').should('have.value', 'b').select('a').find('option:selected').should('have.text', 'First')
    cy.get('#box').check().should('be.checked').uncheck().should('not.be.checked')
    cy.get('#file').selectFile({ contents: Cypress.Buffer.from('hi'), fileName: 'a.txt', mimeType: 'text/plain' }).then(($f) => expect(($f[0] as HTMLInputElement).files![0]!.name).to.eq('a.txt'))
    cy.get('#ask').click()
    cy.get('#out').should('have.text', 'yes')
  })

  it('gives the page a value, and refuses a getter that would keep stopping it', () => {
    open()
    cy.document().then((doc) => {
      Object.defineProperty(doc, 'visibilityState', { configurable: true, value: 'hidden' })
      expect(doc.visibilityState).to.eq('hidden')
      expect(() => Object.defineProperty(doc, 'visibilityState', { configurable: true, get: () => 'visible' })).to.throw('a value, not a getter')
    })
  })

  // Chromium answers nothing about a page while it is being replaced, and the
  // answer to an intercepted page comes from here: asking for the window has to
  // leave this side free to give it.
  it('reads the window while the page is being replaced', () => {
    open()
    cy.intercept('GET', '/next', { headers: { 'content-type': 'text/html' }, body: '<title>Next</title>', delay: 300 })
    cy.window().then((win: any) => { win.before = true; win.location.href = '/next' })
    cy.window().its('before').should('be.undefined')
    cy.document().its('title').should('eq', 'Next')
  })

  it('lets a callback read the page', () => {
    open({ onBeforeLoad: (win: any) => win.localStorage.setItem('k', 'v') })
    cy.window().its('seenAtStart').should('eq', 'v')
    cy.get('[data-cy=item]').should(($li) => {
      expect($li).to.have.length(3)
      expect($li[0]!.getBoundingClientRect().height).to.be.greaterThan(5)
      expect($li.eq(1).text()).to.eq('Two')
      expect($li.toArray().map((el) => el.textContent)).to.deep.eq(['One', 'Two', 'Three'])
      expect([...$li].map((el) => el.tagName)).to.deep.eq(['LI', 'LI', 'LI'])
      expect($li.map((_, el) => el.textContent).get().join()).to.eq('One,Two,Three')
    })
    cy.get('[data-cy=item]').each(($li, i) => cy.wrap($li).should('contain', ['One', 'Two', 'Three'][i]))
    cy.window().then((win) => new Cypress.Promise<void>((resolve) => win.setTimeout(resolve, 0)))
    cy.window().then(async (win) => { const r = await win.fetch('/layer'); expect(await r.text()).to.contain('Layer') })
  })

  it('hands data and functions to the page and back', () => {
    open({ onBeforeLoad: (win: any) => { win.double = (n: number) => ({ twice: n * 2, list: [n, { n }] }); win.bytes = () => new Float32Array([0.5, 1]) } })
    cy.window().then((win: any) => {
      expect(win.double(4).list[1].n).to.eq(4)
      expect(Array.from(win.bytes())).to.deep.eq([0.5, 1])
      expect(win.eval('double(3).twice + bytes()[0]')).to.eq(6.5)
    })
    cy.get('#name').invoke('val', 'set').trigger('input').should('have.value', 'set')
  })

  it('intercepts and stubs', () => {
    open()
    cy.intercept('POST', '/api/thing', (req) => { expect(req.body.a).to.eq(1); req.reply({ said: 'stubbed' }) }).as('thing')
    cy.get('#load').click()
    cy.wait('@thing').its('request.body').should('deep.equal', { a: 1 })
    cy.get('@thing.all').should('have.length', 1)
    cy.get('#out').should('have.text', 'stubbed')
    const tab = { location: { href: '' } }
    cy.window().then((win) => cy.stub(win, 'open').as('open').returns(tab))
    cy.get('#open').click()
    cy.get('@open').should('have.been.calledOnce')
    cy.wrap(tab).its('location.href').should('eq', '/there')
  })

  it('runs what a callback queues before what follows it', () => {
    const order: string[] = []
    cy.wrap(1).then((n) => { cy.wrap(n + 1).then((m) => { order.push(`inner ${m}`) }); return cy.wrap('x') }).then((x) => { order.push(`outer ${x}`) })
    cy.wrap(order).should('deep.equal', ['inner 2', 'outer x'])
  })
})
