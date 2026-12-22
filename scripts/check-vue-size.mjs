#!/usr/bin/env node
// Fails when a .vue file grows past its size budget.
//
// The structure audit (Dec 2026) found the screens that are hardest to change
// safely are the longest ones: the calendar page at 5,400 lines, the billing
// tab at 2,800, the inbox at 2,700. Each cleanup since has moved a dialog, a
// panel or a composable out of one of them, and each time the file grew back
// a little with the next feature, because nothing said it should not.
//
// A .vue file may have up to LIMIT lines. The ones longer than that today are
// listed in scripts/vue-size-baseline.json with their length, and may not
// grow. When a cleanup shortens one, run
// `node scripts/check-vue-size.mjs --write` to lower its budget, so the lines
// cannot creep back.
//
// A feature that really belongs in one of those files and makes it longer
// raises that file's number in the JSON, in the same PR, and says why in the
// PR: the budget is a line in the diff somebody sees, not a wall. The better
// fix is nearly always to move the new part into a component or composable of
// its own.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const BASELINE = join(root, 'scripts/vue-size-baseline.json')
const ROOTS = ['components', 'pages', 'layouts', 'mobile/components', 'mobile/pages', 'mobile/layouts']
const LIMIT = 600

function* files(dir) {
  let entries
  try { entries = readdirSync(dir) } catch { return }
  for (const name of entries) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) yield* files(path)
    else if (name.endsWith('.vue')) yield path
  }
}

// Lines as `wc -l` counts them.
const linesOf = (text) => (text.match(/\n/g) ?? []).length

const sizes = {}
for (const r of ROOTS) {
  for (const path of files(join(root, r))) {
    const n = linesOf(readFileSync(path, 'utf8'))
    if (n > LIMIT) sizes[relative(root, path)] = n
  }
}

const readBaseline = () => {
  try { return JSON.parse(readFileSync(BASELINE, 'utf8')) } catch { return null }
}

if (process.argv.includes('--write')) {
  // Only ever lowers a budget (or drops a file that is back under the limit):
  // raising one is a decision, made by editing the JSON by hand. With no
  // baseline yet, today's lengths become it.
  const old = readBaseline() ?? {}
  const next = {}
  for (const [f, n] of Object.entries(sizes).sort(([a], [b]) => a.localeCompare(b))) next[f] = old[f] === undefined ? n : Math.min(n, old[f])
  writeFileSync(BASELINE, `${JSON.stringify(next, null, 2)}\n`)
  console.log(`vue-size: baseline written, ${Object.keys(next).length} files over ${LIMIT} lines`)
  process.exit(0)
}

const baseline = readBaseline()
if (!baseline) {
  console.error(`vue-size: cannot read ${relative(root, BASELINE)}`)
  process.exit(1)
}
const over = Object.entries(sizes).filter(([f, n]) => n > (baseline[f] ?? LIMIT))
if (over.length) {
  console.error(`A .vue file grew past its size budget (${LIMIT} lines, or its length in scripts/vue-size-baseline.json):\n`)
  for (const [f, n] of over) console.error(`  ${f}: ${n} lines (budget ${baseline[f] ?? LIMIT})`)
  console.error('\nMove the new part into a component or composable of its own. If it really belongs there, raise that')
  console.error("file's number in scripts/vue-size-baseline.json in this PR and say why in the PR.")
  process.exit(1)
}
const lower = Object.keys(baseline).filter((f) => (sizes[f] ?? 0) < baseline[f]).length
console.log(`vue-size: ${Object.keys(sizes).length} files over ${LIMIT} lines, none past its budget${lower ? `; ${lower} shorter than their budget (node scripts/check-vue-size.mjs --write lowers it)` : ''}`)
