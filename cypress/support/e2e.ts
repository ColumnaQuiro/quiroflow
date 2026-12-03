import './commands'

// Chart.js (used on Dashboard/Reports) triggers a benign, well-known
// "ResizeObserver loop completed with undelivered notifications" error in
// headless Chrome when a chart's container resizes during render. It's not
// an app bug -- swallow only this specific message so smoke tests don't
// fail on it while still failing on any other uncaught error.
Cypress.on('uncaught:exception', (err) => {
  if (/ResizeObserver loop/.test(err.message)) return false
})

// A click on a visit opens its salida (CalendarCheckoutDialog) -- every visit,
// with no setting to change it (utils/calendarView, clickOpensPanel). The
// suite's specs were written against the visit's full panel, so the suite
// pins clicks there with the one key the app reads for it and nothing in the
// app sets; a spec about the salida stores '0' before the page loads
// (checkout-dialog.cy.ts).
Cypress.on('window:before:load', (win) => {
  try {
    if (win.localStorage.getItem('quiroflow-calendar-click-opens-panel') === null) win.localStorage.setItem('quiroflow-calendar-click-opens-panel', '1')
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
