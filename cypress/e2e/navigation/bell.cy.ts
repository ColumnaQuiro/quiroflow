import { todayAt } from '../../support/calendar'

// The bell in the top bar: what there is to do and what there is to know, in a
// panel beside the page (20261228104500_bell_tasks_and_notices.sql). Tasks used
// to be a list on My Day, which the desk and the owner never open.

interface Account { email: string; password: string; accountId: string; clinicId: string; teamMemberId: string }
interface TaskRow { id: string; title: string; done_at: string | null; done_by: string | null; deleted_at: string | null; deleted_by: string | null; snoozed_until: string | null; team_member_id: string | null; role_id: string | null; created_by: string | null; patient_id: string | null }

const rowsOf = (accountId: string) =>
  cy.task<TaskRow[]>('db:selectRows', { table: 'staff_tasks', columns: 'id, title, done_at, done_by, deleted_at, deleted_by, snoozed_until, team_member_id, role_id, created_by, patient_id', match: { account_id: accountId } })
const insert = (table: string, rows: Record<string, unknown>[]) => cy.task<{ id: string }[]>('db:insertRows', { table, rows })
const saved = (alias: `@${string}`) => cy.wait(alias).its('response.statusCode').should('be.lessThan', 300)

function colleague(account: Account, fullName: string, roleName = 'Front Desk') {
  const email = `bell-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.test`
  const password = 'Test1234!'
  return cy
    .task<{ teamMemberId: string }>('db:createTeamMemberWithRole', { accountId: account.accountId, clinicId: account.clinicId, roleName, email, password, fullName })
    .then((m) => ({ email, password, teamMemberId: m.teamMemberId }))
}
function patient(account: Account, firstName: string, lastName: string) {
  return cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName, lastName })
}
function openBell(path = '/patients') {
  cy.visit(path)
  cy.get('[data-cy=sidebar]', { timeout: 20000 }).should('have.attr', 'data-ready', 'true')
  cy.get('[data-cy=top-bar-bell]').click()
  cy.get('[data-cy=bell-panel]').should('be.visible')
}

describe('The bell', () => {
  beforeEach(() => {
    cy.viewport(1440, 900)
    cy.intercept('PATCH', '**/rest/v1/staff_tasks*').as('change')
  })

  it('counts what is to do, and a task is done, taken back, deleted and undone from it', () => {
    cy.seedStaffAccount().then((account) => {
      patient(account, 'Iris', 'Molina').then((p) => {
        insert('staff_tasks', [
          { account_id: account.accountId, team_member_id: account.teamMemberId, patient_id: p.id, title: 'Send the report' },
          { account_id: account.accountId, team_member_id: account.teamMemberId, title: 'Order towels' },
        ])
        cy.login(account.email, account.password)
        openBell()
        cy.get('[data-cy=top-bar-bell] [data-cy=bell-count]').should('have.text', '2')
        cy.get('[data-cy=bell-task]').should('have.length', 2)

        cy.contains('[data-cy=bell-task]', 'Order towels').find('[data-cy=bell-task-toggle]').click()
        cy.contains('[data-cy=bell-task-title]', 'Order towels').should('have.class', 'line-through')
        cy.get('[data-cy=top-bar-bell] [data-cy=bell-count]').should('have.text', '1')
        saved('@change')
        rowsOf(account.accountId).then((rows) => expect(rows.find((r) => r.title === 'Order towels')!.done_by).to.eq(account.teamMemberId))
        cy.contains('[data-cy=bell-task]', 'Order towels').find('[data-cy=bell-task-toggle]').click()
        cy.get('[data-cy=top-bar-bell] [data-cy=bell-count]').should('have.text', '2')
        saved('@change')

        cy.contains('[data-cy=bell-task]', 'Order towels').find('[data-cy=bell-task-delete]').click({ force: true })
        cy.get('[data-cy=bell-task]').should('have.length', 1)
        saved('@change')
        rowsOf(account.accountId).then((rows) => expect(rows.find((r) => r.title === 'Order towels')!.deleted_by).to.eq(account.teamMemberId))
        cy.get('[data-cy=bell-undo]').should('contain.text', 'Task deleted').find('[data-cy=bell-undo-button]').click()
        cy.get('[data-cy=bell-task]').should('have.length', 2)
        saved('@change')
        rowsOf(account.accountId).then((rows) => expect(rows.every((r) => !r.done_at && !r.deleted_at)).to.eq(true))

        // The patient it is about opens beside the panel, which stays.
        cy.contains('[data-cy=bell-task-title]', 'Send the report · Iris Molina').click()
        cy.location('pathname').should('eq', `/patients/${p.id}`)
        cy.get('[data-cy=bell-panel]').should('be.visible')
        cy.get('[data-cy=bell-close]').click()
        cy.get('[data-cy=bell-panel]').should('not.exist')
      })
    })
  })

  it('selects several, puts one off, and leaves month-old ones out of the count', () => {
    cy.seedStaffAccount().then((account) => {
      const mine = { account_id: account.accountId, team_member_id: account.teamMemberId }
      const old = new Date(Date.now() - 45 * 86_400_000).toISOString()
      insert('staff_tasks', [
        ...['One', 'Two', 'Three'].map((title) => ({ ...mine, title, created_at: new Date().toISOString() })),
        ...['Four', 'Five'].map((title) => ({ ...mine, title, created_at: old })),
      ])
      cy.login(account.email, account.password)
      openBell()
      cy.get('[data-cy=top-bar-bell] [data-cy=bell-count]').should('have.text', '3')
      cy.get('[data-cy=bell-old]').should('contain.text', '2 tasks are over a month old')

      cy.contains('[data-cy=bell-task]', 'Three').find('[data-cy=bell-task-more]').click({ force: true })
      cy.get('[data-cy=bell-snooze-tomorrow]').click()
      cy.get('[data-cy=bell-menu]').should('not.exist')
      cy.get('[data-cy=bell-task]').should('have.length', 2)
      saved('@change')

      cy.get('[data-cy=bell-select]').click()
      cy.contains('[data-cy=bell-task]', 'One').find('[data-cy=bell-task-toggle]').click().should('have.attr', 'aria-checked', 'true')
      cy.get('[data-cy=bell-select-all]').should('have.text', 'All (1 of 2)').click().should('have.text', 'All (2 of 2)')
      cy.get('[data-cy=bell-select-done]').click()
      cy.get('[data-cy=top-bar-bell] [data-cy=bell-count]').should('not.exist')
      saved('@change')

      cy.get('[data-cy=bell-old-close]').click()
      cy.get('[data-cy=bell-old]').should('not.exist')
      cy.get('[data-cy=bell-undo]').should('contain.text', '2 tasks closed')
      saved('@change')
      rowsOf(account.accountId).then((rows) => {
        const by = (title: string) => rows.find((r) => r.title === title)!
        expect(by('One').done_at).to.be.a('string')
        expect(by('One').deleted_at).to.eq(null)
        expect(by('Three').snoozed_until).to.be.a('string')
        expect(by('Three').done_at).to.eq(null)
        expect(by('Four').deleted_at).to.be.a('string')
      })
    })
  })

  it('a task for a role is seen by all of it, and whoever asked hears when it is done', () => {
    cy.seedStaffAccount().then((account) => {
      colleague(account, 'Luis Soto').then((luis) => {
        cy.login(account.email, account.password)
        cy.intercept('POST', '**/rest/v1/staff_tasks*').as('created')
        openBell()
        cy.get('[data-cy=bell-new-task]').click()
        cy.get('[data-cy=bell-task-title-input]').type('Call the supplier')
        cy.get('[data-cy=bell-task-for] option').contains('Front Desk').then(($o) => cy.get('[data-cy=bell-task-for]').select($o.val() as string))
        cy.get('[data-cy=bell-task-form]').should('contain.text', 'Everyone in Front Desk gets it')
        cy.get('[data-cy=bell-task-save]').click()
        saved('@created')
        cy.get('[data-cy=bell-task-form]').should('not.exist')
        rowsOf(account.accountId).then(([row]) => {
          expect(row!.created_by).to.eq(account.teamMemberId)
          expect(row!.role_id).to.be.a('string')
          cy.task('auto:taskWriteAsStaff', { ...luis, taskId: row!.id, patch: { done_at: new Date().toISOString() } }).its('rows').should('eq', 1)
        })
        cy.reload()
        cy.get('[data-cy=top-bar-bell] [data-cy=bell-dot]', { timeout: 20000 }).should('exist')
        cy.get('[data-cy=top-bar-bell]').click()
        // Nothing to do and something to read: it opens on the notices.
        cy.get('[data-cy=bell-tab-notices]').should('have.attr', 'aria-selected', 'true')
        cy.get('[data-cy=bell-notice]').should('have.length', 1).and('contain.text', 'Luis did your task').and('contain.text', 'Call the supplier')
        cy.intercept('PATCH', '**/rest/v1/staff_notices*').as('read')
        cy.get('[data-cy=bell-read-all]').click()
        saved('@read')
        cy.get('[data-cy=top-bar-bell] [data-cy=bell-dot]').should('not.exist')
        cy.get('[data-cy=bell-delete-read]').click()
        cy.get('[data-cy=bell-no-notices]').should('be.visible')
      })
    })
  })

  it('a chat somebody passes on is a task, passed further or closed by the answer', () => {
    cy.seedStaffAccount().then((account) => {
      colleague(account, 'Luis Soto').then((luis) => {
        patient(account, 'Iris', 'Molina').then((p) => {
          insert('inbox_assignments', [{ account_id: account.accountId, conversation_key: p.id, team_member_id: account.teamMemberId, assigned_by: luis.teamMemberId }])
          cy.login(account.email, account.password)
          openBell()
          cy.get('[data-cy=bell-task-title]').should('have.text', 'Luis passed you Iris Molina’s chat').click()
          cy.location().should((l) => expect(l.pathname + l.search).to.contain(`/inbox?open=${p.id}`))

          cy.intercept('POST', '**/rpc/reassign_staff_task').as('passed')
          cy.get('[data-cy=bell-task-more]').click({ force: true })
          cy.get('[data-cy=bell-pass]').click()
          cy.get('[data-cy=bell-pass-to]').select('Luis Soto')
          cy.get('[data-cy=bell-pass-save]').click()
          saved('@passed')
          cy.get('[data-cy=bell-all-done]').should('be.visible')
          const open = () => rowsOf(account.accountId).then((rows) => rows.filter((r) => !r.done_at))
          open().then((rows) => {
            expect(rows).to.have.length(1)
            expect(rows[0]!.team_member_id).to.eq(luis.teamMemberId)
          })
          cy.task('db:selectRows', { table: 'inbox_assignments', columns: 'team_member_id', match: { conversation_key: p.id } }).its('0.team_member_id').should('eq', luis.teamMemberId)

          insert('whatsapp_messages', [{ account_id: account.accountId, patient_id: p.id, direction: 'outbound', body_preview: 'Hola', status: 'sent' }])
          open().should('have.length', 0)
        })
      })
    })
  })

  it('an owner decides a leave from it, and the person is told', () => {
    cy.seedStaffAccount().then((account) => {
      colleague(account, 'Luis Soto').then((luis) => {
        insert('staff_absences', [{ account_id: account.accountId, team_member_id: luis.teamMemberId, kind: 'vacation', starts_on: '2031-03-03', ends_on: '2031-03-07', status: 'pending' }])
        cy.login(account.email, account.password)
        openBell()
        cy.get('[data-cy=bell-count]').should('have.text', '1')
        cy.get('[data-cy=bell-absence]').should('contain.text', 'Luis Soto asks for holidays, from 3 March to 7 March')
        cy.get('[data-cy=bell-absence-visits]').click()
        cy.location('pathname').should('eq', '/calendar')
        cy.get('[data-cy=bell-absence-approve]').click()
        cy.get('[data-cy=bell-absence]').should('not.exist')
        cy.task<{ kind: string; data: { status?: string } }[]>('db:selectRows', { table: 'staff_notices', columns: 'kind, data', match: { team_member_id: luis.teamMemberId } }).then((n) => {
          expect(n).to.have.length(1)
          expect(n[0]!.kind).to.eq('absence_decided')
        })
      })
    })
  })

  it('is not on My Day any more', () => {
    cy.seedStaffAccount().then((account) => {
      patient(account, 'Iris', 'Molina').then((p) => {
        cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: p.id, practitionerId: account.teamMemberId, startsAt: todayAt(10, 0) })
      })
      cy.task('db:createHandoverTask', { accountId: account.accountId, title: 'Enviar presupuesto' })
      cy.login(account.email, account.password)
      cy.visit('/practitioner')
      cy.contains('Iris Molina', { timeout: 20000 }).should('be.visible')
      cy.get('[data-cy=bell-count]').should('have.text', '1')
      cy.get('main').should('not.contain.text', 'Enviar presupuesto')
    })
  })
})
