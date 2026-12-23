#!/usr/bin/env node
// Fails on a date, time or number written in the BROWSER's language instead of
// the one chosen in QuiroFlow: toLocaleDateString(), toLocaleTimeString([]),
// toLocaleString(undefined, …) and Intl.DateTimeFormat(undefined, …).
//
// With no locale these follow the computer. A clinic using QuiroFlow in
// Spanish on a machine set to English read "Dec 23, 2026" and "03:30 PM" on
// Patients, the Inbox, My Day and the cash close, in some 45 places.
//
// Use useDates() (formatShortDate, formatShortDateYear, formatDateTime…) or
// formatTime(); for any other shape, regionalLocale(t('en-GB', 'es-ES')) as the
// locale. One that really wants the browser's takes `browser-locale-ok: <why>`
// on its line.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const ROOTS = ['components', 'pages', 'layouts', 'composables', 'utils', 'mobile/components', 'mobile/pages', 'mobile/layouts', 'mobile/composables']
// The one empty call that is fine asks the browser for its time zone.
const USE = /\.toLocale(?:Date|Time)?String\(\s*(?:\)|undefined\b|\[\])|Intl\.(?:DateTimeFormat|NumberFormat)\(\s*(?:undefined\b|\[\]|\)(?!\.resolvedOptions))/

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
      if (/^\s*(?:\/\/|\*|\/\*)/.test(line) || line.includes('browser-locale-ok')) return
      if (USE.test(line)) found.push(`${relative(root, path)}:${i + 1}  ${line.trim().slice(0, 140)}`)
    })
  }
}

if (found.length) {
  console.error("These format in the browser's language, not the one chosen in QuiroFlow:\n")
  for (const f of found) console.error(`  ${f}`)
  console.error("\nUse useDates() or formatTime(), or pass regionalLocale(t('en-GB', 'es-ES')) as the locale.")
  process.exit(1)
}
console.log("check-browser-locale: every date and number follows QuiroFlow's language")
