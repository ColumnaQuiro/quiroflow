#!/usr/bin/env node
// Fails if a screen draws its own overlay instead of using UiModal / UiSheet.
//
// 64 files drew a `fixed inset-0` backdrop by hand (structure audit, 15 Dec
// 2026), and they drifted apart: eight z-indexes, six scrim strengths, about
// twenty widths, a few that Escape did not close, and nine modals at z-20
// that could open under the layout. components/ui/Modal.vue and Sheet.vue now
// hold those decisions. The hand-made ones moved onto them a folder at a time;
// the last did on 24 Dec 2026, so this covers every web component, page and
// layout except components/ui itself.
//
// A deliberate exception (a full-screen editor, a command palette) says why
// on the same line, or in a comment just above it:
// `<!-- ui-primitives-ok: full-screen board -->`.
//
// It also refuses a <button> that is a UiBtn in all but name: a label, on a
// solid brand, ink or red fill, or in a control border. More than a hundred of
// those were left on 24 Dec 2026, in three radii and nine heights, most without a
// disabled look and none that said it was working. A toggle, a tab, a menu
// trigger, a dashed "add" and an icon are other things and are not looked at.
//
// The app (mobile/) has its own kit and keeps its own look (decided 21 Dec
// 2026), so it is checked separately and everywhere at once: a bottom sheet
// there is <AppSheet>. The mark of a hand-made one is `v-sheet-drag`, the
// drag-down-to-close that only a sheet panel carries. One built differently
// on purpose says why in a comment just above it:
// `<!-- app-sheet-ok: the backdrop lifts the sheet above the keyboard -->`.

import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const DIRS = ['components', 'pages', 'layouts', 'app.vue']
// Where the overlays are meant to be.
const PRIMITIVES = 'components/ui/'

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
let checked = 0
for (const file of DIRS.flatMap((d) => walk(join(root, d)))) {
  const rel = relative(root, file)
  if (rel.startsWith(PRIMITIVES)) continue
  checked++
  const lines = readFileSync(file, 'utf8').split('\n')
  lines.forEach((line, i) => {
    if (!OVERLAY.test(line)) return
    // An opening tag can span a few lines below its comment.
    if (lines.slice(Math.max(0, i - 4), i + 1).some((l) => l.includes('ui-primitives-ok'))) return
    offences.push({ file: rel, line: i + 1, text: line.trim().slice(0, 100) })
  })
}
// A renamed folder must not turn this into a check of nothing.
if (checked < 100) {
  console.error(`check-ui-primitives: only ${checked} files found under ${DIRS.join(', ')}; the paths are wrong.`)
  process.exit(1)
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

// ---- Buttons ----------------------------------------------------------------
const NOT_A_PLAIN_BUTTON = /\srole="|aria-(pressed|selected|checked|current|haspopup)=/
const has = (classes, re) => re.test(` ${classes} `)
function isCopiedButton(classes) {
  if (!has(classes, /\s(rounded(-\S+)?)\s/) || has(classes, /\s(absolute|border-dashed|text-left|rounded-full|rounded-pill)\s/)) return false
  const solid = has(classes, /\sbg-(brand|ink-900|danger-text)\s/) && has(classes, /\stext-(brand-on|surface|danger-on)\s/)
  const outlined = has(classes, /\sborder\s/) && has(classes, /\sborder-line-control\s/)
  return solid || outlined
}
/** Where the opening tag that starts at `from` ends, quotes respected. */
function tagEnd(source, from) {
  let quote = null
  for (let i = from; i < source.length; i++) {
    const c = source[i]
    if (quote) quote = c === quote ? null : quote
    else if (c === '"' || c === "'") quote = c
    else if (c === '>') return i
  }
  return source.length
}
const buttons = []
for (const file of DIRS.flatMap((d) => walk(join(root, d)))) {
  const rel = relative(root, file)
  if (rel.startsWith(PRIMITIVES)) continue
  const source = readFileSync(file, 'utf8')
  // A whole screen drawn to another scale says so once, at the top.
  if (source.includes('ui-primitives-ok-file:')) continue
  const lines = source.split('\n')
  for (const { index } of source.matchAll(/<button\b/g)) {
    const end = tagEnd(source, index)
    const tag = source.slice(index, end)
    if (NOT_A_PLAIN_BUTTON.test(tag)) continue
    const label = source.slice(end + 1, source.indexOf('</button>', end)).replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]*>/g, '').trim()
    if (label.length < 2) continue
    // Its classes, and those of the constant it is bound to (`:class="btn"`).
    let classes = tag.match(/\sclass="([^"]*)"/)?.[1] ?? ''
    for (const name of (tag.match(/\s:class="\[?([^"\]?]*)\]?"/)?.[1] ?? '').split(',')) {
      const id = name.trim()
      if (/^\w+$/.test(id)) classes += ` ${source.match(new RegExp(`const ${id}\\s*=\\s*'([^']*)'`))?.[1] ?? ''}`
    }
    if (!isCopiedButton(classes)) continue
    const line = source.slice(0, index).split('\n').length
    if (lines.slice(Math.max(0, line - 4), line).some((l) => l.includes('ui-primitives-ok'))) continue
    buttons.push({ file: rel, line, text: label.replace(/\s+/g, ' ').slice(0, 80) })
  }
}
if (buttons.length) {
  console.error(`check-ui-primitives: ${buttons.length} hand-made button(s) where UiBtn is the rule:`)
  for (const b of buttons) console.error(`  ${b.file}:${b.line}\n    ${b.text}`)
  console.error(`
Use <UiBtn> (variant, size, loading): it brings the disabled look, the height
under a thumb and the spinner. For a real exception, add
\`ui-primitives-ok: <why>\` just above it.`)
  process.exit(1)
}

if (offences.length > 0) {
  console.error(`check-ui-primitives: ${offences.length} hand-made overlay(s) where UiModal / UiSheet is the rule:`)
  for (const o of offences) console.error(`  ${o.file}:${o.line}\n    ${o.text}`)
  console.error('')
  console.error('Use <UiModal> (a centred dialog) or <UiSheet> (a panel from the right).')
  console.error('They bring the layer, scrim, focus trap, Escape, backdrop close and the')
  console.error('phone layout. For a real exception, add `ui-primitives-ok: <why>` on the line or just above.')
  process.exit(1)
}
if (appOffences.length > 0) process.exit(1)

console.log(`UI primitives: ${checked} files draw no overlay or button of their own; the app's bottom sheets are AppSheet.`)
