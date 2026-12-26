import { describe, expect, it } from 'vitest'
import { affected } from '../../scripts/e2e-affected.mjs'

// A clinic app in a dozen files: what a pull request runs is decided by which
// of these its change can reach.
const app: Record<string, string> = {
  'app.vue': '<template><NuxtLayout><NuxtPage /></NuxtLayout></template>',
  'layouts/default.vue': '<template><AppMenu /><slot /></template>',
  'layouts/portal.vue': '<template><slot /></template>',
  'components/AppMenu.vue': '<template><nav /></template>',
  'components/calendar/CalendarGrid.vue': '<script setup>const x = formatHour(1)</script>',
  'components/calendar/Panel.vue': '<template><div /></template>',
  'components/patients/Card.vue': '<template><p /></template>',
  'composables/useBooking.ts': 'export function useBooking() {}',
  'utils/hours.ts': 'export function formatHour(h: number) { return h }',
  'pages/calendar.vue': '<template><CalendarGrid /><LazyCalendarPanel /></template>',
  'pages/patients/index.vue': '<template><patients-card /></template>',
  'pages/patients/[id].vue': '<script setup>\n// CalendarGrid is not used here\nuseBooking()</script>',
  'pages/portal/index.vue': '<script setup>definePageMeta({ layout: \'portal\' })</script>',
  'server/api/book/[slug].post.ts': 'export default defineEventHandler(() => takeSlot())',
  'server/api/other.get.ts': 'import type { Slot } from \'../utils/slots\'\nexport default 1',
  'server/utils/slots.ts': 'export const takeSlot = () => 1\nexport interface Slot {}',
  'docs/notes.md': '',
}
const specs = ['calendar', 'patients', 'patient', 'portal', 'api'].map((n) => `cypress/e2e/${n}.cy.ts`)
const touches = new Map([
  [specs[0], ['page /calendar']],
  [specs[1], ['page /patients', 'route /api/other']],
  [specs[2], ['page /patients/1f-2']],
  [specs[3], ['page /portal']],
  [specs[4], ['route /api/book/my-clinic']],
])
const files = { ...app, ...Object.fromEntries(specs.map((s) => [s, 'cy.visit(\'/\')'])) }

function run(changed: string[], over: { touches?: Map<string, string[]>; files?: Record<string, string> } = {}) {
  const all = over.files ?? files
  const answer = affected({ changed, files: Object.keys(all), specs, touches: over.touches ?? touches, read: (f: string) => all[f] })
  return { ...answer, specs: answer.specs.map((s: string) => s.replace(/.*\/|\.cy\.ts/g, '')) }
}

describe('which browser specs a change can reach', () => {
  it('follows component tags, lazy and kebab ones too', () => {
    expect(run(['components/calendar/CalendarGrid.vue']).specs).toEqual(['calendar'])
    expect(run(['components/calendar/Panel.vue']).specs).toEqual(['calendar'])
    expect(run(['components/patients/Card.vue']).specs).toEqual(['patients'])
  })

  it('follows names imported by themselves, through what uses them', () => {
    expect(run(['utils/hours.ts']).specs).toEqual(['calendar'])
    expect(run(['composables/useBooking.ts']).specs).toEqual(['patient'])
  })

  it('counts a layout for the pages that have it', () => {
    expect(run(['components/AppMenu.vue']).specs).toEqual(['calendar', 'patients', 'patient'])
    expect(run(['layouts/portal.vue']).specs).toEqual(['portal'])
  })

  describe('a shared piece of the interface', () => {
    const many = Array.from({ length: 8 }, (_, i) => `cypress/e2e/calendar-${i}.cy.ts`)
    const more = { ...files, 'components/AppMenu.vue': '<template><nav data-cy="app-menu" /></template>', ...Object.fromEntries(many.map((s) => [s, 'cy.visit(\'/\')'])) }
    const seen = new Map([...touches, ...many.map((s) => [s, ['page /calendar']] as [string, string[]])])
    const pick = (changed: string[], over: Record<string, string> = {}) => {
      const all: Record<string, string> = { ...more, ...over }
      return affected({ changed, files: Object.keys(all), specs: [...specs, ...many], touches: seen, read: (f: string) => all[f] })
    }

    it('runs two specs per screen that has it, and counts the rest', () => {
      const { all, specs: picked, left } = pick(['components/AppMenu.vue'])
      expect(all).toBe(false)
      expect(picked.filter((s: string) => s.includes('calendar'))).toHaveLength(2)
      expect(picked).toEqual(expect.arrayContaining([specs[1], specs[2]]))
      expect(picked).not.toContain(specs[3])
      expect(left).toBe(7)
    })

    it('runs every spec that names what it draws', () => {
      const { specs: picked } = pick(['components/AppMenu.vue'], { [many[7]!]: 'cy.get(\'[data-cy="app-menu"]\')', [many[6]!]: 'cy.get(\'[data-cy="app-menu"]\')', [many[5]!]: 'cy.get(\'[data-cy="app-menu"]\')' })
      expect(picked).toEqual(expect.arrayContaining(many.slice(5)))
      expect(picked.filter((s: string) => s.includes('calendar'))).toHaveLength(3)
    })

    it('still runs all that a page or a helper of its own reaches', () => {
      expect(pick(['components/AppMenu.vue', 'pages/calendar.vue']).specs).toEqual(expect.arrayContaining([specs[0], ...many]))
      expect(pick(['utils/hours.ts']).specs).toEqual([specs[0], ...many])
    })

    it('does the same for one that app.vue itself draws', () => {
      const { all, left } = pick(['components/AppMenu.vue'], { 'app.vue': '<template><AppMenu /><NuxtPage /></template>' })
      expect(all).toBe(false)
      expect(left).toBe(7)
    })
  })

  it('follows a server helper to the specs that call its route, and to the API tests', () => {
    expect(run(['server/utils/slots.ts'])).toMatchObject({ all: false, api: true, specs: ['api'] })
    expect(run(['pages/calendar.vue']).api).toBe(false)
  })

  it('counts a route that is gone', () => {
    const { 'server/api/other.get.ts': _, ...rest } = files
    expect(run(['server/api/other.get.ts'], { files: rest }).specs).toEqual(['patients'])
  })

  it('runs a spec that changed, and one the last pass did not have', () => {
    expect(run([specs[3]!]).specs).toEqual(['portal'])
    const fewer = new Map([...touches].filter(([s]) => s !== specs[4]))
    expect(run(['docs/notes.md'], { touches: fewer }).specs).toEqual(['api'])
  })

  it('leaves out a spec that only talks to the database, until a migration', () => {
    const quiet = new Map([...touches, [specs[4]!, ['ran /']]])
    expect(run(['server/utils/slots.ts'], { touches: quiet }).specs).toEqual([])
    expect(run(['supabase/migrations/1_x.sql'], { touches: quiet }).all).toBe(true)
  })

  it('runs nothing for what the app is not made of', () => {
    expect(run(['docs/notes.md', 'mobile/pages/login.vue', 'tests/unit/x.test.ts'])).toMatchObject({ all: false, specs: [], api: false })
  })

  it('runs everything when it cannot tell', () => {
    for (const file of ['supabase/migrations/1_x.sql', 'package-lock.json', 'nuxt.config.ts', 'app.vue', 'tests/playwright/compat/cy.ts']) {
      expect(run([file]).all, file).toBe(true)
    }
    expect(run(['some-new-thing.toml'], { files: { ...files, 'some-new-thing.toml': '' } }).all).toBe(true)
    expect(run(['docs/notes.md'], { touches: new Map() }).all).toBe(true)
  })
})
