#!/usr/bin/env node
// Fails on a client read of appointment_types that asks only for what the
// appointment type directory already holds
// (composables/useAppointmentTypeDirectory.ts).
//
// Seventeen screens read that list for themselves on every visit until they
// moved to useAppointmentTypeDirectory().read(). A read that needs another
// column (online booking, the invoice concept, deposits) is not this and
// passes. So does one narrowed to one type, a set of ids, or by a column the
// directory does not filter on (the class types).
//
// A read that has to stay (an importer creating types as it goes) takes
// `type-directory-ok: <why>` on the line above it.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const ROOTS = ['components', 'pages', 'layouts', 'composables', 'mobile/components', 'mobile/pages', 'mobile/layouts', 'mobile/composables']
const DIRECTORY = new Set(['id', 'name', 'color', 'duration_minutes', 'default_price_cents', 'sort_order', 'archived_at', 'stage', 'class_capacity'])
// The select, then the rest of the chain: what follows on its line and any
// lines after it that carry on with a `.`.
const READ = /\.from\(['"]appointment_types['"]\)\s*\.select\(['"]([^'"]*)['"]\)([^\n]*(?:\n\s*\.[^\n]*)*)/g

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
    const rel = relative(root, path)
    if (rel === 'composables/useAppointmentTypeDirectory.ts') continue
    const text = readFileSync(path, 'utf8')
    for (const m of text.matchAll(READ)) {
      const columns = m[1].split(',').map((c) => c.trim().replace(/^\w+:/, ''))
      if (!columns.every((c) => DIRECTORY.has(c))) continue
      // Narrowed by something the directory does not hold (one type, a set
      // of ids, the class types): not the list.
      const narrowed = [...m[2].matchAll(/\.(?:eq|in|neq|not|is)\(['"](\w+)['"]/g)].some((f) => f[1] !== 'archived_at')
      if (narrowed || /\.maybeSingle\(|\.single\(/.test(m[2])) continue
      const line = text.slice(0, m.index).split('\n').length
      const above = text.split('\n')[line - 2] ?? ''
      if (above.includes('type-directory-ok') || m[0].includes('type-directory-ok')) continue
      found.push(`${rel}:${line}  select('${m[1]}')`)
    }
  }
}

if (found.length) {
  console.error('These read the appointment types themselves; use useAppointmentTypeDirectory().read() (all or active):\n')
  for (const f of found) console.error(`  ${f}`)
  console.error('\nIf one must read it fresh, put `type-directory-ok: <why>` on the line above it.')
  process.exit(1)
}
console.log('check-appointment-type-directory: every type list comes from useAppointmentTypeDirectory')
