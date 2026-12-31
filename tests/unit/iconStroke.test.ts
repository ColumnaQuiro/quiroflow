import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Every line icon is drawn 1.5px thick by one rule in theme.css, which knows
// an icon by its viewBox. An icon on a grid the rule does not list would keep
// its own stroke and stand out beside the rest, with nothing saying why.
const css = readFileSync('assets/css/theme.css', 'utf8')
const covered = new Set([...css.matchAll(/\[viewBox='([^']+)'\]/g)].map((m) => m[1]))

/** Small grids that are not icons. */
const NOT_ICONS = new Set(['0 0 20 14']) // CountryFlag

const files = execFileSync('git', ['ls-files', '*.vue'], { encoding: 'utf8' }).split('\n').filter(Boolean)

describe('icon stroke', () => {
  it('covers the grid of every stroked icon', () => {
    const missing: string[] = []
    for (const file of files) {
      const source = readFileSync(file, 'utf8')
      for (const [svg] of source.matchAll(/<svg\b[\s\S]*?<\/svg>/g)) {
        const box = svg.match(/\sviewBox="(0 0 ([\d.]+) ([\d.]+))"/)
        if (!box || !svg.includes('stroke=')) continue
        const isSmall = Number(box[2]) <= 32 && Number(box[3]) <= 32
        if (isSmall && !covered.has(box[1]!) && !NOT_ICONS.has(box[1]!)) missing.push(`${file}: ${box[1]}`)
      }
    }
    expect(missing).toEqual([])
  })
})
