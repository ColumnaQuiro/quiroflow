import type { PrintDaySheet } from '../../utils/calendarPrint'

// The day's sheet as a PDF, to print or send from the phone (the web prints
// the same sheet from the browser, components/print). Written by hand: the
// app ships no PDF library, and this is text and hairlines on A4 in the two
// Helveticas every reader has.
//
// Pure (tests/unit/app-day-pdf.test.ts). The words arrive already in the
// reader's language.

export interface DayPdfWords {
  title: string
  /** Under the title, per sheet: whose it is, the clinic, how many. */
  sub: (sheet: PrintDaySheet) => string
  time: (iso: string) => string
  gap: (from: string, to: string) => string
  empty: string
  /** Under the patient's name: type, bono, what they owe. */
  facts: (visit: Extract<PrintDaySheet['lines'][number], { kind: 'visit' }>['visit']) => string
  footer: string
}

// Helvetica's advance widths for ' ' to '~', in thousandths of the size.
const WIDTHS = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584]
const base = (c: string) => c.normalize('NFD').charCodeAt(0)
export function textWidth(text: string, size: number): number {
  let w = 0
  for (const c of text) w += WIDTHS[base(c) - 32] ?? 556
  return (w * size) / 1000
}

export function wrapText(text: string, size: number, width: number): string[] {
  const out: string[] = []
  for (const paragraph of text.split(/\r?\n/)) {
    let line = ''
    for (let word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word
      if (textWidth(next, size) <= width) {
        line = next
        continue
      }
      if (line) out.push(line)
      // A word longer than the line (a link) is cut rather than run off the page.
      while (textWidth(word, size) > width) {
        let n = word.length - 1
        while (n > 1 && textWidth(word.slice(0, n), size) > width) n--
        out.push(word.slice(0, n))
        word = word.slice(n)
      }
      line = word
    }
    if (line) out.push(line)
  }
  return out
}

// WinAnsi, what the built-in fonts are encoded in: Latin-1 plus these. A
// letter outside it falls back to its unaccented one, then to "?".
const WIN: Record<string, number> = { '€': 0x80, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97 }
export function winAnsiHex(text: string): string {
  let hex = ''
  for (const c of text) {
    const code = c.codePointAt(0)!
    const latin = (code >= 32 && code < 127) || (code >= 160 && code < 256) ? code : (WIN[c] ?? (base(c) >= 32 && base(c) < 127 ? base(c) : 63))
    hex += latin.toString(16).padStart(2, '0')
  }
  return hex
}

const PAGE = { w: 595, h: 842, x: 42, top: 800, bottom: 54 }
const COL = 58
const INK = '0.09 0.09 0.11'
const GREY = '0.42 0.42 0.46'

const pageObject = (contents: number) =>
  `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.w} ${PAGE.h}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contents} 0 R >>`

/** One sheet per person, running onto more pages when the day is long. */
export function dayPdf(sheets: PrintDaySheet[], words: DayPdfWords): string {
  const pages: string[] = []
  let ops = ''
  let y = PAGE.top
  const text = (s: string, x: number, size: number, o: { bold?: boolean; color?: string } = {}) => {
    ops += `BT ${o.color ?? INK} rg /${o.bold ? 'F2' : 'F1'} ${size} Tf ${x} ${y.toFixed(1)} Td <${winAnsiHex(s)}> Tj ET\n`
  }
  const rule = (at: number) => (ops += `0.86 0.86 0.88 RG 0.5 w ${PAGE.x} ${at.toFixed(1)} m ${PAGE.w - PAGE.x} ${at.toFixed(1)} l S\n`)
  const endPage = () => {
    y = 34
    text(words.footer, PAGE.x, 8, { color: GREY })
    pages.push(ops)
    ops = ''
    y = PAGE.top
  }
  for (const sheet of sheets) {
    const head = () => {
      text(words.title, PAGE.x, 17, { bold: true })
      y -= 17
      text(words.sub(sheet), PAGE.x, 10.5, { color: GREY })
      y -= 14
      rule(y)
    }
    head()
    const room = (needed: number) => {
      if (y - needed >= PAGE.bottom) return
      endPage()
      head()
    }
    const width = PAGE.w - PAGE.x * 2 - COL
    if (!sheet.lines.length) {
      y -= 20
      text(words.empty, PAGE.x, 10.5, { color: GREY })
    }
    for (const line of sheet.lines) {
      if (line.kind === 'gap') {
        room(24)
        y -= 16
        text(words.gap(line.from, line.to), PAGE.x + COL, 9.5, { color: GREY })
        y -= 8
        rule(y)
        continue
      }
      const v = line.visit
      const facts = words.facts(v)
      const under = [...(facts ? wrapText(facts, 9.5, width).map((s) => ({ s, color: GREY })) : []), ...[v.note, v.patientNote].flatMap((n) => (n ? wrapText(n, 9.5, width).map((s) => ({ s, color: INK })) : []))]
      room(Math.min(24 + under.length * 12.5, PAGE.top - PAGE.bottom - 40))
      y -= 16
      text(words.time(v.startsAt), PAGE.x, 11)
      text(wrapText(v.patientName, 11, width)[0] ?? '', PAGE.x + COL, 11, { bold: true })
      for (const u of under) {
        room(14)
        y -= 12.5
        text(u.s, PAGE.x + COL, 9.5, { color: u.color })
      }
      y -= 8
      rule(y)
    }
    endPage()
  }

  // Objects 1-4 are the catalog, the page tree and the fonts; then two a page.
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    ...pages.flatMap((content, i) => [pageObject(6 + i * 2), `<< /Length ${content.length} >>\nstream\n${content}endstream`]),
  ]
  // Every character is ASCII (the text is hex), so lengths are byte offsets.
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((body, i) => {
    const at = pdf.length
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`
    return at
  })
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  return `${pdf}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
}
