// Every figure a report or dashboard widget shows, read off the page as text,
// plus the numbers behind every chart -- so a spec can pin all of them at
// once and a change that moves any one of them fails.
//
// Recorded rather than hand-written. The report-figures specs seed a
// generated clinic (scripts/lib/report-dataset.mjs) against a fixed instant,
// freeze the browser's Date to it, and compare each page with
// cypress/fixtures/<spec>.json. With CYPRESS_RECORD_REPORT_FIGURES=1 they
// write that file instead; that is how it was made, from the pages as they
// were before the reports were reworked for speed, and it is only ever
// re-recorded on purpose, when a figure is meant to change.
//
// What is deliberately NOT pinned:
//
//   - the order of rows that tie. Lists, tables and chart points are compared
//     as sorted sets of "label | value" lines, because two practitioners with
//     the same takings, or two visit types with the same count, come out in
//     whatever order the database returned the rows -- which no query
//     promises, and which differs between an empty CI database and a busy
//     local one. Every value and the label beside it are still compared.
//   - widgets whose figures are measured against the database's own clock
//     (days since a last visit, days overdue), not the frozen browser one.
//     Those are compared against the view directly, in their own test.
//     Monthly goals is one too: its month is the server's this month
//     (/api/goals), and dashboard/monthly-goals.cy.ts pins it instead.
export const SERVER_CLOCK_WIDGETS = ['Recalls due', 'Care plans behind schedule', 'Monthly goals']

export interface FigureSnapshot {
  lines: string[]
  charts: string[]
}

// The page's figures: the Panel marks its own (data-figures-region); the
// report pages are the grey scrolling area.
function figuresRegion(doc: Document): HTMLElement | null {
  return doc.querySelector<HTMLElement>('[data-figures-region]') ?? doc.querySelector<HTMLElement>('.overflow-y-auto.bg-surface-page')
}

/**
 * Runs inside the page (readFigures sends its source there), so it uses
 * nothing from outside itself: it visits every element and every vnode, which
 * is far quicker beside them than across from the test.
 */
function snapshotRegion(region: HTMLElement | null, serverClock: string[]): FigureSnapshot {
  function lineOf(el: HTMLElement): string {
    return el.innerText.replace(/\s*\n\s*/g, ' | ').replace(/[ \t]+/g, ' ').trim()
  }

  function rendered(el: Element): boolean {
    return (el as HTMLElement).getClientRects().length > 0
  }

  // The data each vue-chartjs chart was handed, found on the rendered vnode
  // tree (the canvas itself holds only pixels). Each dataset becomes its sorted
  // "label=value" pairs, and the datasets are sorted too -- see above on ties.
  function chartData(doc: Document): string[] {
    const charts: string[] = []
    const seen = new Set<unknown>()
    const walk = (vnode: any) => {
      if (!vnode || typeof vnode !== 'object' || seen.has(vnode)) return
      seen.add(vnode)
      const data = vnode.props?.data
      if (data && Array.isArray(data.datasets) && Array.isArray(data.labels)) {
        const sets = data.datasets
          .map((s: { label?: string; data: unknown[] }) => `${s.label ?? ''}: ${data.labels.map((l: unknown, i: number) => `${l}=${JSON.stringify(s.data[i] ?? null)}`).sort().join(', ')}`)
          .sort()
        charts.push(sets.join(' || '))
      }
      if (vnode.component) walk(vnode.component.subTree)
      if (vnode.suspense) walk(vnode.suspense.activeBranch)
      if (Array.isArray(vnode.children)) vnode.children.forEach(walk)
    }
    walk((doc.querySelector('#__nuxt') as any)?._vnode)
    return [...new Set(charts)].sort()
  }

  const lines: string[] = []
  const visit = (el: HTMLElement) => {
    if (!rendered(el)) return
    // A block that says so itself (the Panel's "Para mirar").
    const clock = el.getAttribute('data-server-clock')
    if (clock) {
      lines.push(`${clock}: (server clock)`)
      return
    }
    // h3 on the report pages; a dashboard widget's title is an h2 (WidgetFrame).
    const title = el.matches('.rounded-card, [data-widget-frame]') ? (el.querySelector('h3') ?? el.querySelector('h2'))?.textContent?.trim() : undefined
    if (title && serverClock.includes(title)) {
      lines.push(`${title}: (server clock)`)
      return
    }
    // A bar drawn to scale says its figure only in its height.
    if (el.style.height && !el.innerText.trim()) {
      lines.push(`height ${el.style.height}`)
      return
    }
    // Rows built from divs rather than <li> -- the same flex row repeated --
    // are a list too, and tie the same way.
    const kids = [...el.children] as HTMLElement[]
    const rowList = kids.length >= 2 && kids.every((k) => k.tagName === 'DIV' && k.className === kids[0].className && /\bflex\b/.test(k.className) && k.innerText.trim())
    if (el.matches('ul, ol, tbody') || rowList) {
      const items = [...el.children].filter(rendered).map((c) => lineOf(c as HTMLElement)).filter(Boolean).sort()
      lines.push(`[${items.join(' ; ')}]`)
      return
    }
    if (el.matches('li, tr')) {
      const line = lineOf(el)
      if (line) lines.push(line)
      return
    }
    if (el.matches('select')) {
      const select = el as HTMLSelectElement
      lines.push(`<select: ${select.selectedOptions[0]?.textContent?.trim() ?? ''}>`)
      return
    }
    for (const node of el.childNodes) {
      if (node.nodeType === 3) {
        const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim()
        if (text) lines.push(text)
      } else if (node.nodeType === 1) {
        visit(node as HTMLElement)
      }
    }
  }
  if (region) visit(region)
  return { lines, charts: chartData(document) }
}

function readFigures(region: HTMLElement): string {
  const win = region.ownerDocument.defaultView as unknown as { eval: (code: string) => (region: HTMLElement, serverClock: string[]) => string }
  return win.eval(`(region, serverClock) => JSON.stringify((${snapshotRegion.toString()})(region, serverClock))`)(region, SERVER_CLOCK_WIDGETS)
}

/**
 * Waits until the page has finished loading what it shows: nothing still
 * drawing a skeleton or marked busy, and the figures unchanged for a moment
 * (a filter change starts its load a tick after the click, so "no skeleton"
 * alone can be read in the gap before it begins).
 */
export function settledSnapshot(): Cypress.Chainable<FigureSnapshot> {
  let last = ''
  let since = 0
  return cy
    .document({ log: false, timeout: 30000 })
    .should((doc) => {
      const region = figuresRegion(doc)
      expect(region, 'report region').to.exist
      expect(region!.querySelector('.skeleton-shimmer, [aria-busy="true"]'), 'still loading').to.equal(null)
      const snapshot = readFigures(region!)
      const now = performance.now()
      if (snapshot !== last) {
        last = snapshot
        since = now
      }
      expect(now - since, 'figures stable').to.be.greaterThan(800)
    })
    .then(() => JSON.parse(last) as FigureSnapshot)
}

const recording = () => !!Cypress.env('RECORD_REPORT_FIGURES')

// The lines that differ, named in the failure -- a deep-equal of two long
// arrays otherwise says only that they are not equal.
function firstDifferences(actual: string[], recorded: string[]): string {
  const out: string[] = []
  for (let i = 0; i < Math.max(actual.length, recorded.length) && out.length < 4; i++) {
    if (actual[i] !== recorded[i]) out.push(`\n  #${i} page:     ${actual[i]}\n  #${i} recorded: ${recorded[i]}`)
  }
  return out.join('')
}

/** Compares the settled page with the recorded figures under `key` (or records them). */
export function expectFigures(fixture: string, recorded: Record<string, FigureSnapshot>, key: string) {
  settledSnapshot().then((actual) => {
    if (recording()) {
      recorded[key] = actual
      return
    }
    cy.fixture(fixture).then((all: Record<string, FigureSnapshot>) => {
      expect(all[key], `recorded figures for ${key}`).to.exist
      expect(actual.lines, `${key}: what the page shows${firstDifferences(actual.lines, all[key].lines)}`).to.deep.equal(all[key].lines)
      expect(actual.charts, `${key}: what the charts were given${firstDifferences(actual.charts, all[key].charts)}`).to.deep.equal(all[key].charts)
    })
  })
}

export function saveRecordedFigures(fixture: string, recorded: Record<string, FigureSnapshot>) {
  if (recording()) cy.writeFile(`cypress/fixtures/${fixture}`, recorded)
}

/**
 * Formats every date and number the page leaves to "the browser's locale" in
 * one fixed locale, for the page about to load.
 *
 * The app no longer leaves any to it (scripts/check-browser-locale.mjs), so
 * this only covers what a library formats on its own: Electron answers that
 * from the machine it runs on, and the pinned text would differ between a Mac
 * set up in Spain and the CI runner. Pass as
 * cy.visit's onBeforeLoad. Only the default is replaced -- anything the app
 * formats in an explicit locale ('es-ES', 'en-GB') is left exactly as it is.
 */
export function defaultLocale(win: Cypress.AUTWindow, locale = 'en-US') {
  const w = win as any
  const withDefault = (proto: any, name: string) => {
    const original = proto[name]
    proto[name] = function (this: unknown, locales?: unknown, options?: unknown) {
      return original.call(this, locales ?? locale, options)
    }
  }
  withDefault(w.Date.prototype, 'toLocaleDateString')
  withDefault(w.Date.prototype, 'toLocaleTimeString')
  withDefault(w.Date.prototype, 'toLocaleString')
  withDefault(w.Number.prototype, 'toLocaleString')
  for (const name of ['DateTimeFormat', 'NumberFormat']) {
    const Original = w.Intl[name]
    const Wrapped = function (locales?: unknown, options?: unknown) {
      return new Original(locales ?? locale, options)
    }
    Wrapped.prototype = Original.prototype
    Wrapped.supportedLocalesOf = Original.supportedLocalesOf
    w.Intl[name] = Wrapped
  }
}

/** The same preset every report's range picker offers. */
export function pickPreset(label: 'Last 7 days' | 'Last 30 days' | 'This month' | 'Last month') {
  // clickUntil, not click: the button can be in the server-rendered HTML
  // before Vue has hydrated it. See cypress/support/commands.ts.
  // Two presets side by side, not one label: the trigger shows the label of
  // the preset its range matches, and on the 8th of a month "This month"
  // (1st-8th) IS "Last 7 days" -- so a "Last 7 days" button is on screen
  // with the panel still shut, and a click lost to hydration never retries.
  cy.clickUntil('button:contains("month"), button:contains("days")', 'button:contains("Last 7 days") + button:contains("Last 30 days")')
  cy.contains('button', label).click()
}
