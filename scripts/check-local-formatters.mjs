#!/usr/bin/env node
// Fails when a component defines its own formatter beyond what it had.
//
// Hundreds of screens formatted dates, euros, percentages, names and initials
// with a function of their own (`function formatDate`, `const euros = …`,
// `const pct = …`), each a little different: a trailing space when there is
// no surname, "42 %" beside "42%", the day before near midnight. The shared
// ones live in utils/ -- formatMoney (utils/money.ts), formatPercent (utils/billing.ts),
// fullNameOf and nameInitials (utils/people.ts), useDates(), clinicToday().
//
// The files that have local ones today are listed in
// scripts/local-formatters-baseline.json with how many. A file not listed may
// have none; a listed one may not gain any. When a cleanup removes some, run
// `node scripts/check-local-formatters.mjs --write` to lower the baseline, so
// the count cannot creep back. A formatter with a reason to be local (it
// formats something no shared helper does) takes `local-formatter-ok` on its
// line. A value worked out with a shared one, such as
// `const fullName = computed(() => fullNameOf(patient.value))`, is not a
// formatter and does not count.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const BASELINE = join(root, 'scripts/local-formatters-baseline.json')
const ROOTS = ['components', 'pages', 'layouts', 'mobile/components', 'mobile/pages', 'mobile/layouts']
const NAMES = String.raw`(?:format[A-Z]\w*|fmt[A-Z]?\w*|formatted|pct|percent|initials|fullName|patientName|nameOf|eur|euros|money|price)`
const DEF = new RegExp(String.raw`^\s*(?:async\s+)?(?:function\s+${NAMES}\s*\(|const\s+${NAMES}\s*=\s*(?:computed\s*\(|\(|async\s*\(|\w+\s*=>))`)
const VALUE = /=\s*computed\(\(\)\s*=>\s*(?:fullNameOf|nameInitials|formatMoney|formatPercent|percentDone|importJobPercent)\(/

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

const counts = {}
for (const r of ROOTS) {
  for (const path of files(join(root, r))) {
    const n = readFileSync(path, 'utf8').split('\n').filter((l) => DEF.test(l) && !VALUE.test(l) && !l.includes('local-formatter-ok')).length
    if (n) counts[relative(root, path)] = n
  }
}

if (process.argv.includes('--write')) {
  const sorted = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)))
  writeFileSync(BASELINE, `${JSON.stringify(sorted, null, 2)}\n`)
  const total = Object.values(counts).reduce((a, b) => a + b, 0)
  console.log(`local-formatters: baseline written, ${total} in ${Object.keys(counts).length} files`)
  process.exit(0)
}

const baseline = JSON.parse(readFileSync(BASELINE, 'utf8'))
const over = Object.entries(counts).filter(([f, n]) => n > (baseline[f] ?? 0))
if (over.length) {
  console.error('A component defines its own formatter; use the shared ones in utils/ (formatMoney, formatPercent, fullNameOf, nameInitials, useDates, clinicToday):\n')
  for (const [f, n] of over) console.error(`  ${f}: ${n} (baseline ${baseline[f] ?? 0})`)
  console.error('\nIf one has to stay local, mark its line `local-formatter-ok` and say why.')
  process.exit(1)
}
const total = Object.values(counts).reduce((a, b) => a + b, 0)
const allowed = Object.values(baseline).reduce((a, b) => a + b, 0)
console.log(`check-local-formatters: ${total} local formatters (baseline ${allowed})${total < allowed ? ' -- lower it with --write' : ''}`)
