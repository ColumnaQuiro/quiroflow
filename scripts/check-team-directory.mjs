#!/usr/bin/env node
// Fails on a client read of team_members that asks only for what the team
// directory already holds (composables/useTeamDirectory.ts): id, full_name,
// color, is_practitioner, deleted_at.
//
// Seventeen screens read that list for themselves on every visit -- the same
// dozen rows, one more request per navigation -- until they moved to
// useTeamDirectory().read(), which reads it once and shares it. A read that
// needs another column (business hours, a role, a photo) is not this and
// passes. So does one narrowed to a single person or a set of ids.
//
// A read that has to stay (it must see rows the directory has not caught up
// with yet, like an importer creating team members as it goes) takes
// `team-directory-ok: <why>` on the line above it.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const ROOTS = ['components', 'pages', 'layouts', 'composables', 'mobile/components', 'mobile/pages', 'mobile/layouts', 'mobile/composables']
const DIRECTORY = new Set(['id', 'full_name', 'color', 'is_practitioner', 'deleted_at'])
// The select, then the rest of the chain: what follows on its line and any
// lines after it that carry on with a `.`.
const READ = /\.from\(['"]team_members['"]\)\s*\.select\(['"]([^'"]*)['"]\)([^\n]*(?:\n\s*\.[^\n]*)*)/g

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
    if (rel === 'composables/useTeamDirectory.ts') continue
    const text = readFileSync(path, 'utf8')
    for (const m of text.matchAll(READ)) {
      const columns = m[1].split(',').map((c) => c.trim().replace(/^\w+:/, ''))
      if (!columns.every((c) => DIRECTORY.has(c))) continue
      // Narrowed by something the directory does not hold (one person, a set
      // of ids, online booking, another account): not the list.
      const narrowed = [...m[2].matchAll(/\.(?:eq|in|neq|not)\(['"](\w+)['"]/g)].some((f) => f[1] !== 'is_practitioner' && f[1] !== 'deleted_at')
      if (narrowed || /\.maybeSingle\(|\.single\(/.test(m[2])) continue
      const line = text.slice(0, m.index).split('\n').length
      const above = text.split('\n')[line - 2] ?? ''
      if (above.includes('team-directory-ok') || m[0].includes('team-directory-ok')) continue
      found.push(`${rel}:${line}  select('${m[1]}')`)
    }
  }
}

if (found.length) {
  console.error('These read the team list themselves; use useTeamDirectory().read() (all, active or practitioners):\n')
  for (const f of found) console.error(`  ${f}`)
  console.error('\nIf one must read it fresh, put `team-directory-ok: <why>` on the line above it.')
  process.exit(1)
}
console.log('check-team-directory: every team list comes from useTeamDirectory')
