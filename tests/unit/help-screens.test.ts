import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { HELP_GUIDES, HELP_SCREENS, helpGuide, helpScreenCrumb, helpScreenOf, helpSuggestions } from '../../utils/helpScreens'

// The help assistant sends people to these screens and points at these
// controls. A page renamed or a data-cy removed would leave it pointing at
// nothing, with no error anywhere.
const pageOf = (root: string, path: string) => [join(root, `${path}.vue`), join(root, path, 'index.vue')].some(existsSync)
function sources(dir: string): string {
  return readdirSync(dir).map((f) => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? sources(p) : p.endsWith('.vue') ? readFileSync(p, 'utf8') : ''
  }).join('\n')
}

describe('help screens', () => {
  it('exist, on the web and in the app', () => {
    for (const s of HELP_SCREENS) {
      expect(pageOf('pages', s.path), s.path).toBe(true)
      if (s.app) expect(pageOf('mobile/pages', s.app), s.app).toBe(true)
    }
  })
  it('are found from where the person is, the closest one first', () => {
    expect(helpScreenOf('/settings/clinics/abc')?.path).toBe('/settings/clinics')
    expect(helpScreenOf('/my-day')?.path).toBe('/practitioner')
    expect(helpScreenOf('/nowhere')).toBeNull()
    expect(helpScreenCrumb(helpScreenOf('/settings/packages')!, (_en, es) => es)).toMatch(/^Ajustes › .+ › Bonos$/)
  })
  it('have their own suggestions, or the general ones', () => {
    expect(helpSuggestions('/calendar', false).items[0]![1]).toBe('Cerrar los días festivos')
    expect(helpSuggestions('/calendar', true).items[0]![1]).toBe('Mover una cita')
    expect(helpSuggestions('/dashboard', false).here).toBe(false)
  })
})

describe('help guides', () => {
  const code = sources('pages') + sources('components')
  it('point at controls that are there', () => {
    for (const g of HELP_GUIDES) {
      expect(HELP_SCREENS.some((s) => s.path === g.screen), g.key).toBe(true)
      for (const s of g.steps) expect(code.includes(`cy="${s.target}"`), `${g.key}: ${s.target}`).toBe(true)
    }
  })
  it('go to the location the person is in', () => {
    expect(helpGuide('holidays')!.path!({ clinicId: 'c1' })).toBe('/settings/clinics/c1#cierres')
    expect(helpGuide('holidays')!.path!({ clinicId: null })).toBe('/settings/clinics')
    expect(helpGuide('nothing')).toBeNull()
  })
})
