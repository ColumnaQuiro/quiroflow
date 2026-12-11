#!/usr/bin/env node
// `npm run i18n:sort`: rewrites i18n/pt.json and i18n/de.json in sorted
// order, the layout `check:i18n` insists on (see serializeCatalog in
// i18n-extract.mjs for why). Nothing is added or removed.
//
// It also resolves a catalog that git left conflicted. A merge or rebase that
// stops on one of these files leaves conflict markers, so the file no longer
// parses. In that case it reads the three versions git keeps in the index
// (base, ours, theirs) and merges them key by key: a key one side changed
// takes that side's value, and a key both sides added or changed the same way
// is kept once. Only a key both sides changed DIFFERENTLY is a real conflict:
// it keeps ours and lists the key, to be checked by hand. Afterwards
// `git add i18n/` and carry on.
//
// Run it in an open PR that conflicts with the commit that first sorted the
// catalogs, too: merge main, let it conflict, run this.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { LANGS, catalogPath, writeCatalog } from './i18n-extract.mjs'

function stage(n, file) {
  try {
    return JSON.parse(execFileSync('git', ['show', `:${n}:${file}`], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] }))
  } catch {
    return null
  }
}

function mergeHalf(base = {}, ours = {}, theirs = {}, clashes) {
  const out = {}
  for (const key of new Set([...Object.keys(base), ...Object.keys(ours), ...Object.keys(theirs)])) {
    const b = base[key]
    const o = ours[key]
    const t = theirs[key]
    let v
    if (o === t) v = o
    else if (o === b) v = t
    else if (t === b) v = o
    else {
      v = o ?? t
      clashes.push(key)
    }
    if (v !== undefined) out[key] = v
  }
  return out
}

let unresolved = 0
for (const lang of LANGS) {
  const file = `i18n/${lang}.json`
  const text = fs.readFileSync(catalogPath(lang), 'utf8')
  let cat
  try {
    cat = JSON.parse(text)
  } catch {
    const ours = stage(2, file)
    const theirs = stage(3, file)
    if (!ours || !theirs) {
      console.error(`${file} does not parse and git holds no conflicted versions of it to merge.`)
      process.exit(1)
    }
    const base = stage(1, file) ?? { s: {}, p: {} }
    const clashes = []
    cat = {
      s: mergeHalf(base.s, ours.s, theirs.s, clashes),
      p: mergeHalf(base.p, ours.p, theirs.p, clashes),
    }
    console.log(`${file}: merged the conflicted versions key by key.`)
    if (clashes.length) {
      unresolved += clashes.length
      console.log(`  ${clashes.length} key(s) changed differently on both sides; kept ours, check them:`)
      for (const k of clashes) console.log(`  - ${JSON.stringify(k)}`)
    }
  }
  writeCatalog(lang, cat)
  console.log(`${file}: sorted, ${Object.keys(cat.s).length} strings + ${Object.keys(cat.p).length} patterns.`)
}
if (unresolved) process.exitCode = 2
