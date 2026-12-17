#!/usr/bin/env node
// Fails on a screen that writes out its own copy of the day helpers in
// utils/localDates.ts: toDateKey, startOfDay, startOfWeek, startOfMonth,
// addDays, addMonths and isSameDay (isSameDate was the calendar's name for it).
//
// Nine screens each had their own, all the same, until they moved there. A
// local copy also hides the shared one from everything in its file, which is
// how an exported addDays(string) once went unused by five screens with an
// addDays(Date) of their own. Something that does a different job under one
// of these names takes `local-date-ok: <why>` on its line.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const ROOTS = ['components', 'pages', 'layouts', 'composables', 'mobile/components', 'mobile/pages', 'mobile/layouts', 'mobile/composables']
const NAMES = '(?:toDateKey|startOfDay|startOfWeek|startOfMonth|addDays|addMonths|isSameDay|isSameDate)'
const DEF = new RegExp(String.raw`^\s*(?:function\s+${NAMES}\s*\(|const\s+${NAMES}\s*=\s*(?:\(|\w+\s*=>))`)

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
    const lines = readFileSync(path, 'utf8').split('\n')
    lines.forEach((line, i) => {
      if (DEF.test(line) && !line.includes('local-date-ok')) found.push(`${relative(root, path)}:${i + 1}  ${line.trim()}`)
    })
  }
}

if (found.length) {
  console.error('These write out a day helper utils/localDates.ts already has (it is auto-imported):\n')
  for (const f of found) console.error(`  ${f}`)
  console.error('\nIf one really does something else, rename it, or put `local-date-ok: <why>` on its line.')
  process.exit(1)
}
console.log('check-local-dates: no screen keeps its own copy of the day helpers')
