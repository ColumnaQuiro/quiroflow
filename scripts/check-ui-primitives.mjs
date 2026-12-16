#!/usr/bin/env node
// Fails if a file already moved onto UiModal / UiSheet draws its own overlay
// again.
//
// 64 files drew a `fixed inset-0` backdrop by hand (structure audit, 15 Dec
// 2026), and they drifted apart: eight z-indexes, six scrim strengths, about
// twenty widths, a few that Escape did not close, and nine modals at z-20
// that could open under the layout. components/ui/Modal.vue and Sheet.vue now
// hold those decisions, and the hand-made ones move onto them a folder at a
// time.
//
// So this checks only what has moved. A file or folder joins MIGRATED in the
// PR that moves it, and from then on a new hand-made overlay in it fails
// preflight. The list only grows; once it covers components/ and pages/, it
// becomes "everywhere but components/ui".
//
// A deliberate exception (a full-screen editor, a command palette) says why
// on the same line: `<!-- ui-primitives-ok: full-screen board -->`.

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const MIGRATED = [
  'components/ContactHistoryModal.vue',
  'components/ShortcutsDialog.vue',
  'components/automations/SegmentActivateDialog.vue',
  'components/automations/TemplatesDialog.vue',
  'components/billing/NewReceiptDialog.vue',
  'components/patients/StripeCardModal.vue',
  'components/settings/SidePanel.vue',
]

const OVERLAY = /\bfixed\s+inset-0\b/

function walk(path) {
  if (/\.vue$/.test(path)) return [path]
  let entries
  try {
    entries = readdirSync(path, { withFileTypes: true })
  } catch {
    return []
  }
  return entries.flatMap((e) => (e.isDirectory() ? walk(join(path, e.name)) : /\.vue$/.test(e.name) ? [join(path, e.name)] : []))
}

const offences = []
for (const entry of MIGRATED) {
  const abs = join(root, entry)
  try {
    statSync(abs)
  } catch {
    offences.push({ file: entry, line: 0, text: 'listed in MIGRATED but does not exist -- remove it from the list or fix the path' })
    continue
  }
  for (const file of walk(abs)) {
    readFileSync(file, 'utf8')
      .split('\n')
      .forEach((line, i) => {
        if (OVERLAY.test(line) && !line.includes('ui-primitives-ok')) offences.push({ file: relative(root, file), line: i + 1, text: line.trim().slice(0, 100) })
      })
  }
}

if (offences.length > 0) {
  console.error(`check-ui-primitives: ${offences.length} hand-made overlay(s) where UiModal / UiSheet is the rule:`)
  for (const o of offences) console.error(`  ${o.file}:${o.line}\n    ${o.text}`)
  console.error('')
  console.error('Use <UiModal> (a centred dialog) or <UiSheet> (a panel from the right).')
  console.error('They bring the layer, scrim, focus trap, Escape, backdrop close and the')
  console.error('phone layout. For a real exception, add `ui-primitives-ok: <why>` on the line.')
  process.exit(1)
}

console.log(`UI primitives: ${MIGRATED.length} migrated paths draw no overlay of their own.`)
