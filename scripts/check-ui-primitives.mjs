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
//
// The app (mobile/) has its own kit and keeps its own look (decided 21 Dec
// 2026), so it is checked separately and everywhere at once: a bottom sheet
// there is <AppSheet>. The mark of a hand-made one is `v-sheet-drag`, the
// drag-down-to-close that only a sheet panel carries. One built differently
// on purpose says why in a comment just above it:
// `<!-- app-sheet-ok: the backdrop lifts the sheet above the keyboard -->`.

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
  'components/patients/ClinicalTab.vue',
  'components/patients/CreditTransferDialog.vue',
  'components/patients/EditCarePlanModal.vue',
  'components/patients/FlagsDialog.vue',
  'components/patients/NotesDialog.vue',
  'components/patients/PaymentAmountDialog.vue',
  'components/patients/PaymentDateDialog.vue',
  'components/patients/PaymentMethodDialog.vue',
  'components/patients/RecordColumn.vue',
  'components/patients/RefundDialog.vue',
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

const APP_SHEET = 'mobile/components/AppSheet.vue'
const appOffences = []
for (const dir of ['mobile/components', 'mobile/pages', 'mobile/layouts']) {
  for (const file of walk(join(root, dir))) {
    const rel = relative(root, file)
    if (rel === APP_SHEET) continue
    const lines = readFileSync(file, 'utf8').split('\n')
    lines.forEach((line, i) => {
      if (!/\bv-sheet-drag\b/.test(line)) return
      // The panel's opening tag can span a few lines below the comment.
      if (lines.slice(Math.max(0, i - 4), i + 1).some((l) => l.includes('app-sheet-ok'))) return
      appOffences.push({ file: rel, line: i + 1, text: line.trim().slice(0, 100) })
    })
  }
}

if (appOffences.length > 0) {
  console.error(`check-ui-primitives: ${appOffences.length} hand-made bottom sheet(s) in the app:`)
  for (const o of appOffences) console.error(`  ${o.file}:${o.line}\n    ${o.text}`)
  console.error('')
  console.error('Use <AppSheet> (mobile/components/AppSheet.vue): it brings the backdrop, the')
  console.error('panel, the handle, drag and backdrop close, and the tablet card. For a real')
  console.error('exception, add `<!-- app-sheet-ok: <why> -->` just above it.')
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
if (appOffences.length > 0) process.exit(1)

console.log(`UI primitives: ${MIGRATED.length} migrated paths draw no overlay of their own; the app's bottom sheets are AppSheet.`)
