#!/usr/bin/env node
// Fails if a web screen brings back an uppercase label or a card shadow.
//
// The app is «lujo y simplicidad»: section labels and table headers are grey
// sentence case, and what does not float above the page gets a hairline, not
// a shadow (DESIGN.md). Both were cleaned out of ~190 files on 28 Dec 2026,
// after three weeks of redesigned screens in which older markup kept being
// copied into new ones. Nothing else would notice one coming back.
//
// `uppercase` is still right where the characters themselves are capitals: a
// code or a tax number somebody types, a hex colour, a language code. Those
// are listed below, with how many each file has. mobile/ is not covered.

import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const DIRS = ['pages', 'components', 'layouts', 'composables', 'utils']

const CAPITALS = {
  'components/automations/email/EmailBuilder.vue': 1, // a hex colour
  'components/calendar/AvailabilityBlockModal.vue': 1, // the letter of a weekday
  'components/calendar/BlockColorField.vue': 1, // a hex colour
  'components/calendar/ColorPicker.vue': 1, // a hex colour
  'components/patients/CommunicationsTab.vue': 2, // a channel's and a template's language code
  'components/patients/RedeemGiftVoucher.vue': 1, // a voucher code
  'components/settings/VerifactuSignDialog.vue': 1, // a NIF
  'pages/book/[slug].vue': 2, // voucher and discount codes
  'pages/check-in/[token].vue': 2, // a DNI/NIE, and the language buttons
  'pages/settings/online-booking.vue': 1, // a discount code
  'pages/settings/superbills.vue': 1, // a CPT code
}

// `first-letter:uppercase` is a capital first letter, which is sentence case.
const UPPERCASE = /(?<![\w:-])(?!first-letter:)(?:[\w-]+:)*uppercase(?![\w-])/g
const SHADOW = /(?<![\w-])shadow-(?:card|sm|md)(?![\w-])/g
// Prose is not markup: only what sits inside quotes can be a class.
const QUOTED = /(["'`])(?:(?!\1).)*\1/g

function walk(dir) {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const path = `${dir}/${e.name}`
    if (e.isDirectory()) return walk(path)
    return /\.(vue|ts)$/.test(e.name) ? [path] : []
  })
}

const offences = []
for (const file of DIRS.flatMap(walk)) {
  const capitals = []
  readFileSync(join(root, file), 'utf8').split('\n').forEach((line, i) => {
    if (/^\s*(\/\/|\*|<!--)/.test(line)) return
    const quoted = (line.match(QUOTED) ?? []).join(' ')
    const at = { file, line: i + 1, text: line.trim().slice(0, 100) }
    if (quoted.match(UPPERCASE)) capitals.push({ ...at, what: 'uppercase' })
    if (quoted.match(SHADOW)) offences.push({ ...at, what: 'card shadow' })
  })
  if (capitals.length > (CAPITALS[file] ?? 0)) offences.push(...capitals)
}

if (offences.length > 0) {
  console.error(`check-quiet-style: ${offences.length} line(s) with an uppercase label or a card shadow:`)
  for (const o of offences) console.error(`  ${o.file}:${o.line}  ${o.what}\n    ${o.text}`)
  console.error('')
  console.error('A label is `text-[13px] font-normal text-ink-muted` (a table header 12.5px), in')
  console.error('sentence case. A card is `border border-line`, with no shadow; a menu or a')
  console.error('dialog is `shadow-popover`. If the characters really are capitals (a code, a')
  console.error('NIF), add the file to CAPITALS in scripts/check-quiet-style.mjs.')
  process.exit(1)
}
console.log('check-quiet-style: no uppercase labels or card shadows')
