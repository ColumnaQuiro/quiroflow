import './commands'

// Chart.js (used on Dashboard/Reports) triggers a benign, well-known
// "ResizeObserver loop completed with undelivered notifications" error in
// headless Chrome when a chart's container resizes during render. It's not
// an app bug -- swallow only this specific message so smoke tests don't
// fail on it while still failing on any other uncaught error.
Cypress.on('uncaught:exception', (err) => {
  if (/ResizeObserver loop/.test(err.message)) return false
})

// A click on a visit the patient is in the clinic for, or one left
// unprocessed, opens the one-screen checkout by default (utils/calendarView,
// openOn 'checkout'). The suite's visits are seeded at fixed hours of today,
// so whether one has already ended depends on when the run happens -- and the
// specs written for the visit's panel would open one or the other by the
// clock. The suite pins the panel; a spec about the checkout asks for it by
// storing its own view before the page loads (checkout-dialog.cy.ts).
Cypress.on('window:before:load', (win) => {
  try {
    if (!win.localStorage.getItem('quiroflow-calendar-view')) win.localStorage.setItem('quiroflow-calendar-view', JSON.stringify({ openOn: 'panel' }))
  } catch {
    // Storage blocked: the app's own default stands.
  }
})

// cy.useTouchScreen() emulates through Chrome's DevTools protocol, which a
// new test does not reset -- switch it off so it cannot leak into the next.
afterEach(() => {
  cy.wrap(
    Cypress.automation('remote:debugger:protocol', {
      command: 'Emulation.setTouchEmulationEnabled',
      params: { enabled: false },
    }).catch(() => null),
    { log: false },
  )
})
