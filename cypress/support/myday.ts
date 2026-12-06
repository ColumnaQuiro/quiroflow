// Mi Día with nobody open draws the next patient as the "Ahora" card and the
// rest of the day as rows under it. Which of the two a seeded visit lands in
// depends on the time of day the spec runs, so these find it either way.

/** The visit's row, or the "Ahora" card when it is the next one. */
export function myDayVisit(name: string, timeout = 20000): Cypress.Chainable<JQuery<HTMLElement>> {
  return cy
    .contains('[data-cy=myday-row], [data-cy=myday-now-name]', name, { timeout })
    .then(($el) => ($el.is('[data-cy=myday-now-name]') ? $el.closest('[data-cy=myday-next-up]') : $el))
}

/** Opens the visit for charting: its row, or the card's "Start visit". */
export function openMyDayVisit(name: string, timeout = 20000) {
  myDayVisit(name, timeout).then(($el) => {
    if ($el.is('[data-cy=myday-next-up]')) cy.wrap($el).find('[data-cy=myday-start-visit]').click()
    else cy.wrap($el).find('[data-cy=myday-row-open]').click()
  })
}
