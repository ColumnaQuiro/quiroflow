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
// trigger and a dashed "add" are other things and are not looked at.
//
// And a button or link that is a UiIconBtn in all but name: only an icon, in a
// square with the control radius. About 260 of those were left, in six sizes and
// seven greys, with nineteen drawings of the same bin. A round one (the cross of
// a chip, a floating button), a drag handle, and a toggle are other things.
//
// And one with no box at all: a word in a link's colour, or one that only fills
// when pointed at. About 430 of those were left, in forty mixes of colour, size
// and underline. One whose look follows its state (a `:class` that is worked out)
// is a toggle or a filter, and is not looked at.
//
// A link that looks like a button is one too (<UiBtn to>): 77 were left, and a
// blocked download each did its own way. A plain text link is not looked at.
//
// And a switch drawn by hand: the track and knob are UiSwitch, or UiSwitchTrack
// at the end of a row that is itself the switch, or AppToggleKnob in the app.
//
// And, in the folders that have moved over (FIELD_DIRS), a boxed text field,
// dropdown or textarea that is not UiInput, UiSelect or UiTextarea. 311 looks were
// left on 25 Dec 2026. A field with no box of its own (a search inside a row, a
// title typed in place) is another thing.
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
/** A label with no box: a link (`text` in a colour), or a ghost (fills on hover). */
function isCopiedTextButton(classes) {
  if (has(classes, /\s(w-full|flex-1|w-\S+|absolute|border(-\S+)?|bg-\S+|text-left|shadow|rounded-(full|pill)|truncate)\s/)) return false
  if (has(classes, /\stext-surface(\/\S+)?\s/)) return false // on a dark bar
  const link = has(classes, /\s(underline|hover:underline)\s/) || has(classes, /\stext-(brand-text|danger-text|warning-text)\s/) || has(classes, /\shover:text-(ink-\d+|brand\S*|danger-text)\s/)
  const ghost = has(classes, /\shover:bg-\S+\s/) && has(classes, /\sp[xy]?-\S+\s/)
  return link || ghost
}
/** A link in a button's box, filled, outlined or filling on hover. A card or a row is not one. */
function isButtonLink(classes) {
  if (has(classes, /\s(w-full|rounded-card|border-b|border-t|group)\s/)) return false
  return isCopiedButton(classes) || (has(classes, /\srounded(-ctl|-md)\s/) && has(classes, /\sh-\S+\s/) && has(classes, /\shover:bg-\S+\s/) && has(classes, /\spx-\S+\s/))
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
const NOT_AN_ICON_BUTTON = /\srole="|aria-(pressed|selected|checked|current)=/
function isCopiedIconButton(classes) {
  const side = classes.match(/(?:^|\s)h-(6|7|8|9|10|11|\[3\dpx\])(?=\s|$)/)?.[1]
  if (!side || !has(classes, new RegExp(`\\sw-${side.replace(/[[\]]/g, '\\$&')}\\s`))) return false
  return has(classes, /\srounded(-ctl|-ctlSm|-\[\S+)?\s/) && !has(classes, /\s(absolute|border|cursor-grab)\s/)
}
const buttons = []
const iconButtons = []
for (const file of DIRS.flatMap((d) => walk(join(root, d)))) {
  const rel = relative(root, file)
  if (rel.startsWith(PRIMITIVES)) continue
  const source = readFileSync(file, 'utf8')
  // A whole screen drawn to another scale says so once, at the top.
  if (source.includes('ui-primitives-ok-file:')) continue
  const lines = source.split('\n')
  for (const { index, 1: element } of source.matchAll(/<(button|a|NuxtLink)\b/g)) {
    const end = tagEnd(source, index)
    const tag = source.slice(index, end)
    if (tag.endsWith('/')) continue
    // What it says on screen: not its icon, nor a name only a screen reader gets.
    const label = source.slice(end + 1, source.indexOf(`</${element}>`, end)).replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<(span) class="sr-only">[\s\S]*?<\/span>/g, '').replace(/<[^>]*>/g, '').trim()
    const iconOnly = label.length < 2
    if (iconOnly ? NOT_AN_ICON_BUTTON.test(tag) : NOT_A_PLAIN_BUTTON.test(tag)) continue
    // Its classes, and those of the constant it is bound to (`:class="btn"`).
    let classes = tag.match(/\sclass="([^"]*)"/)?.[1] ?? ''
    const worked = tag.match(/\s:class="([^"]*)"/)?.[1]?.trim()
    const followsState = worked !== undefined && !/^\w+$/.test(worked)
    for (const name of (tag.match(/\s:class="\[?([^"\]?]*)\]?"/)?.[1] ?? '').split(',')) {
      const id = name.trim()
      if (/^\w+$/.test(id)) classes += ` ${source.match(new RegExp(`const ${id}\\s*=\\s*'([^']*)'`))?.[1] ?? ''}`
    }
    if (iconOnly) {
      if (!isCopiedIconButton(classes)) continue
    } else if (element !== 'button') {
      if (!isButtonLink(classes)) continue
    } else if (!isCopiedButton(classes) && (followsState || !isCopiedTextButton(classes))) continue
    const line = source.slice(0, index).split('\n').length
    if (lines.slice(Math.max(0, line - 4), line).some((l) => l.includes('ui-primitives-ok'))) continue
    if (iconOnly) iconButtons.push({ file: rel, line, text: (tag.match(/aria-label="([^"]*)"/)?.[1] ?? 'no accessible name').slice(0, 80) })
    else buttons.push({ file: rel, line, text: label.replace(/\s+/g, ' ').slice(0, 80) })
  }
}
// The folders whose fields have moved over; add one as its last field does.
const FIELD_DIRS = [
  'pages/settings/', 'components/settings/', 'pages/patients/', 'components/patients/', 'pages/billing/', 'components/billing/',
  'pages/automations/', 'components/automations/', 'pages/calendar.vue', 'components/calendar/',
  'components/exercises/', 'pages/growth/', 'components/growth/',
  'pages/reports/', 'components/reports/', 'components/import/',
  'components/staff/', 'pages/personal/', 'components/timeclock/', 'pages/jornada.vue',
  'components/waitlist/', 'pages/waitlist/', 'pages/recalls.vue', 'pages/account.vue',
  'components/inbox/', 'pages/inbox.vue', 'pages/team-chat.vue', 'components/appointments/', 'components/practitioner/', 'components/posture/',
  'components/rom/', 'components/blindspot/', 'pages/blind-spot/', 'components/whiteboard/', 'components/dashboard/', 'pages/dashboard.vue', 'pages/practitioner.vue',
  'components/letters/', 'components/learn/', 'components/account/',
  'components/*.vue', // the files directly in it, not its other folders
]
const NOT_TEXT = /\stype="(checkbox|radio|file|hidden|range|color)"/
// UI_CONTROL_CLASS is the kit's look on a native control; dropClass is the
// borderless filter of Recalls.
const OTHER_LOOK = /\b(UI_CONTROL_CLASS|UI_CONTROL_SM_CLASS|UI_TEXTAREA_CLASS|BODY_TEXTAREA|dropClass)\b|\s(border-0|border-none|bg-transparent)\b|"(border-0|border-none|bg-transparent)\b/
const fields = []
const fieldFiles = (d) => (d.endsWith('/*.vue') ? readdirSync(join(root, dirname(d))).filter((f) => f.endsWith('.vue')).map((f) => join(root, dirname(d), f)) : walk(join(root, d)))
for (const file of FIELD_DIRS.flatMap(fieldFiles)) {
  const source = readFileSync(file, 'utf8')
  if (source.includes('ui-primitives-ok-file:')) continue
  const lines = source.split('\n')
  const template = source.search(/^<template>/m) // a comment in the script may name a <select>
  for (const { index } of source.matchAll(/<(input|select|textarea)\b/g)) {
    if (index < template) continue
    const tag = source.slice(index, tagEnd(source, index))
    if (NOT_TEXT.test(tag) || OTHER_LOOK.test(tag)) continue
    const line = source.slice(0, index).split('\n').length
    if (lines.slice(Math.max(0, line - 4), line).some((l) => l.includes('ui-primitives-ok'))) continue
    fields.push({ file: relative(root, file), line, text: tag.replace(/\s+/g, ' ').slice(0, 100) })
  }
}
if (fields.length) {
  console.error(`check-ui-primitives: ${fields.length} hand-made field(s) where UiInput, UiSelect or UiTextarea is the rule:`)
  for (const f of fields) console.error(`  ${f.file}:${f.line}\n    ${f.text}`)
  console.error(`
Use <UiInput>, <UiSelect> or <UiTextarea> (size="sm", invalid), inside a <UiField>
when it has a label of its own. For a real exception, add
\`ui-primitives-ok: <why>\` just above it.`)
}
// A time field is UiTimeInput and a date or month one UiDateInput: a browser
// draws the native ones in its own language, not the app's (utils/timeField.ts).
const nativeTimes = DIRS.flatMap((d) => walk(join(root, d))).flatMap((file) => {
  const source = readFileSync(file, 'utf8')
  return [...source.matchAll(/<\w+\b/g)]
    .filter(({ index }) => index >= source.search(/^<template>/m) && /\stype="(time|date|month)"/.test(source.slice(index, tagEnd(source, index))))
    .map(({ index }) => `${relative(root, file)}:${source.slice(0, index).split('\n').length}`)
})
if (nativeTimes.length) {
  console.error(`check-ui-primitives: type="time", "date" and "month" are drawn in the browser's language, not the app's. Use <UiTimeInput> or <UiDateInput> (month):`)
  for (const where of nativeTimes) console.error(`  ${where}`)
}
const switches = []
for (const file of [...DIRS, 'mobile/components', 'mobile/pages', 'mobile/layouts'].flatMap((d) => walk(join(root, d)))) {
  const rel = relative(root, file)
  if (rel.startsWith(PRIMITIVES) || rel === 'mobile/components/AppToggleKnob.vue') continue
  readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    // A round knob that slides, or the app's colour of a track that is on.
    if ((/\brounded-full\b/.test(line) && /[\s'"]translate-x-/.test(line)) || /\bbg-switch-on\b/.test(line)) switches.push({ file: rel, line: i + 1, text: line.trim().slice(0, 100) })
  })
}
if (switches.length) {
  console.error(`check-ui-primitives: ${switches.length} hand-made switch(es):`)
  for (const s of switches) console.error(`  ${s.file}:${s.line}\n    ${s.text}`)
  console.error(`
Use <UiSwitch> (size, tone), or <UiSwitchTrack :on> inside a row that is itself
the role="switch" button. In the app, <AppToggleKnob :on>.`)
}
if (buttons.length) {
  console.error(`check-ui-primitives: ${buttons.length} hand-made button(s) where UiBtn is the rule:`)
  for (const b of buttons) console.error(`  ${b.file}:${b.line}\n    ${b.text}`)
  console.error(`
Use <UiBtn> (variant, size, loading; \`to\` makes it a link): it brings the disabled look, the height
under a thumb and the spinner. For a real exception, add
\`ui-primitives-ok: <why>\` just above it.`)
}
if (iconButtons.length) {
  console.error(`check-ui-primitives: ${iconButtons.length} hand-made icon button(s) where UiIconBtn is the rule:`)
  for (const b of iconButtons) console.error(`  ${b.file}:${b.line}\n    ${b.text}`)
  console.error(`
Use <UiIconBtn icon size label> (\`to\` makes it a link): it brings the name a
screen reader needs, the tooltip and the size under a thumb. An icon it does not
know goes in its slot. For a real exception, add \`ui-primitives-ok: <why>\`
just above it.`)
}
if (buttons.length || iconButtons.length || switches.length || fields.length || nativeTimes.length) process.exit(1)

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
