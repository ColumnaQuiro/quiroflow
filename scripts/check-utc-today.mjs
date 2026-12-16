#!/usr/bin/env node
// Fails on "today" taken from UTC in code that runs in the browser or the app.
//
// `new Date().toISOString().slice(0, 10)` is today in UTC. In Spain that is
// still yesterday until 01:00 (02:00 in summer), so a default date, a "kept
// until", a filter on "from today" or a file's date stamp lands a day early
// in that hour -- and a local Date set to the 1st and read back the same way
// gave the last day of the previous month, which is how a membership payment
// could be filed under the wrong month. Use clinicToday() / useClinicToday()
// and clinicDaysAgo() (utils/clinicClock.ts).
//
// Adding days to a date that is already a calendar date (`Date.UTC(y, m, d + n)`
// or `${day}T12:00:00Z`) and reading it back is fine and is not matched: only
// the clock's own "now" is.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const ROOTS = ['components', 'pages', 'layouts', 'composables', 'plugins', 'middleware', 'mobile/components', 'mobile/pages', 'mobile/composables', 'mobile/layouts', 'mobile/plugins']
const PATTERN = /new Date\((?:Date\.now\(\)[^)]*)?\)\.toISOString\(\)\.slice\(0,\s*10\)/

function* files(dir) {
  let entries
  try { entries = readdirSync(dir) } catch { return }
  for (const name of entries) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) yield* files(path)
    else if (/\.(vue|ts)$/.test(name)) yield path
  }
}

const found = []
for (const r of ROOTS) {
  for (const path of files(join(root, r))) {
    readFileSync(path, 'utf8').split('\n').forEach((line, i) => {
      if (PATTERN.test(line)) found.push(`${relative(root, path)}:${i + 1}: ${line.trim()}`)
    })
  }
}

if (found.length) {
  console.error('Today taken from UTC; use clinicToday() / useClinicToday() or clinicDaysAgo() (utils/clinicClock.ts):\n')
  for (const f of found) console.error(`  ${f}`)
  process.exit(1)
}
console.log('check-utc-today: no UTC "today" in browser or app code')
