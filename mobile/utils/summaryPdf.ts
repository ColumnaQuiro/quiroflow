// A one-page PDF of a title, a line under it, rows of label and value, and a
// note: the day's cash, to share or print from the phone. The app ships no
// PDF library and this needs none -- PDF's own Helvetica, black text and
// hairlines.
//
// Text is written in WinAnsi (Latin-1 plus the €), which is all English,
// Spanish, Portuguese and German need; anything else becomes "?".

export interface SummaryPdfRow {
  label: string
  value: string
  strong?: boolean
}

const PAGE = { width: 595, height: 842, margin: 56 }

/** WinAnsi bytes of a text, spaces of any width as a plain one. */
function winAnsi(text: string): number[] {
  return [...text.replace(/[\u00a0\u2007\u2009\u202f]/g, ' ').replace(/\u2212/g, '-')].map((ch) => {
    const code = ch.codePointAt(0)!
    if (ch === '€') return 0x80
    if (ch === '–') return 0x96
    if (ch === '—') return 0x97
    return (code >= 0x20 && code < 0x7f) || (code >= 0xa0 && code <= 0xff) ? code : 0x3f
  })
}
/** As a PDF hex string, so no character needs escaping. */
const hex = (text: string) => `<${winAnsi(text).map((b) => b.toString(16).padStart(2, '0')).join('')}>`

// Helvetica's widths (per 1000) for what a value is made of -- digits, signs,
// currency -- which is what has to line up on the right. The bold face has
// the same digits.
const NARROW: Record<string, number> = { ' ': 278, '.': 278, ',': 278, '-': 333 }
export function summaryValueWidth(value: string, size: number): number {
  return (winAnsi(value).reduce((w, b) => w + (NARROW[String.fromCharCode(b)] ?? 556), 0) * size) / 1000
}

/** Words kept whole, lines of at most `max` characters. */
export function wrapWords(text: string, max: number): string[] {
  const out: string[] = []
  for (const paragraph of text.split(/\r?\n/)) {
    let line = ''
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      if (line && line.length + 1 + word.length > max) {
        out.push(line)
        line = word
      } else line = line ? `${line} ${word}` : word
    }
    if (line) out.push(line)
  }
  return out
}

export function summaryPdf(doc: { title: string; sub?: string; rows: readonly SummaryPdfRow[]; note?: string }): Blob {
  const right = PAGE.width - PAGE.margin
  const ops: string[] = []
  const text = (font: 'F1' | 'F2', size: number, x: number, y: number, s: string) => ops.push(`BT /${font} ${size} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td ${hex(s)} Tj ET`)
  let y = PAGE.height - PAGE.margin - 16
  for (const line of wrapWords(doc.title, 52)) {
    text('F2', 17, PAGE.margin, y, line)
    y -= 22
  }
  if (doc.sub) {
    text('F1', 11, PAGE.margin, y, doc.sub)
    y -= 16
  }
  y -= 14
  for (const r of doc.rows) {
    const font = r.strong ? 'F2' : 'F1'
    text(font, 11, PAGE.margin, y, r.label)
    text(font, 11, right - summaryValueWidth(r.value, 11), y, r.value)
    ops.push(`0.85 G 0.5 w ${PAGE.margin} ${(y - 8).toFixed(2)} m ${right} ${(y - 8).toFixed(2)} l S`)
    y -= 24
  }
  y -= 8
  for (const line of wrapWords(doc.note ?? '', 85)) {
    if (y < PAGE.margin) break
    text('F1', 11, PAGE.margin, y, line)
    y -= 16
  }

  const stream = ops.join('\n')
  const font = (name: string) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>`,
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    font('Helvetica'),
    font('Helvetica-Bold'),
  ]
  // Everything written is ASCII, so a string's length is its byte offset.
  let file = '%PDF-1.4\n'
  const offsets = objects.map((body, i) => {
    const at = file.length
    file += `${i + 1} 0 obj\n${body}\nendobj\n`
    return at
  })
  const xref = file.length
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return new Blob([file], { type: 'application/pdf' })
}
